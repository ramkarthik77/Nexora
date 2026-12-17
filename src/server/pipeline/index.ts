// STRATUM Intelligence Engine — 9-stage pipeline orchestrator (spec §7).
// State is persisted in pipeline_runs / pipeline_stages / pipeline_run_documents. Every stage is idempotent, so a
// run interrupted by a crash resumes at the first unfinished stage when another worker re-claims the job.
import { getPool, one, q, tx } from "../db";
import { HttpError } from "../auth";
import { audit } from "../audit";
import { enqueue } from "../jobs";
import { authorizeFolder } from "../paths";
import { log } from "../log";
import { PIPELINE_STAGES, type PipelineStage } from "@/lib/domain";
import { CancelledError, makeContext, type RunContext } from "./context";
import { discoverStage } from "./stages/discover";
import { understandStage } from "./stages/understand";
import { extractStage } from "./stages/extract";
import { correlateStage } from "./stages/correlate";
import { validateStage } from "./stages/validate";
import { reviewStage } from "./stages/review";
import { confirmStage } from "./stages/confirm";
import { assessStage } from "./stages/assess";
import { exploreStage } from "./stages/explore";

export interface StageResult { stats: Record<string, unknown>; message?: string }
type StageFn = (ctx: RunContext) => Promise<StageResult>;

const STAGES: Record<PipelineStage, StageFn> = {
  discover: discoverStage, understand: understandStage, extract: extractStage, correlate: correlateStage,
  validate: validateStage, review: reviewStage, confirm: confirmStage, assess: assessStage, explore: exploreStage,
};

export const ACTIVE_RUN_STATUSES = ["queued", "running", "cancelling"] as const;
export const PROBLEM_DOC_STATUSES = ["unsupported", "encrypted", "unreadable", "empty", "rejected", "failed"];

/** Thrown by test hooks to emulate a worker dying mid-run: state is left exactly as a crash would leave it. */
export class SimulatedCrash extends Error {}
export class RunBusyError extends Error {}

export interface StartRunInput { workspaceId: string; rootId: string; userId: string | null; mode?: "incremental" | "full"; enqueueJob?: boolean }

/** Create a queued run with its 9 stage checkpoints and enqueue the background job. One active run per root. */
export async function startRun(input: StartRunInput): Promise<{ id: string; jobId: string | null }> {
  const root = await one<{ id: string; path: string; label: string }>(`select id, path, label from evidence_roots where id = $1 and workspace_id = $2`, [input.rootId, input.workspaceId]);
  if (!root) throw new HttpError(404, "Evidence folder not found in this workspace.");
  authorizeFolder(root.path); // the root must still be inside NEXORA_ALLOWED_ROOTS
  const active = await one<{ id: string }>(`select id from pipeline_runs where root_id = $1 and status in ('queued','running','cancelling')`, [root.id]);
  if (active) throw new HttpError(409, `A build is already in progress for "${root.label}". Wait for it to finish or cancel it before starting another.`, { runId: active.id });
  try {
    return await tx(async (c) => {
      const run = await one<{ id: string }>(
        `insert into pipeline_runs(workspace_id, root_id, mode, created_by, status) values ($1,$2,$3,$4,'queued') returning id`,
        [input.workspaceId, root.id, input.mode ?? "incremental", input.userId], c);
      await q(`insert into pipeline_stages(run_id, stage, ordinal) select $1, s, o from unnest($2::text[]) with ordinality as t(s, o)`, [run!.id, PIPELINE_STAGES as unknown as string[]], c);
      let jobId: string | null = null;
      if (input.enqueueJob !== false) {
        const job = await enqueue("pipeline.run", { runId: run!.id }, { workspaceId: input.workspaceId, idempotencyKey: `pipeline.run:${run!.id}`, maxAttempts: 5 }, c);
        jobId = job?.id ?? null;
      }
      await audit({ workspaceId: input.workspaceId, userId: input.userId, action: "pipeline.run_started", targetType: "pipeline_run", targetId: run!.id, details: { root: root.label, mode: input.mode ?? "incremental" } }, c);
      return { id: run!.id, jobId };
    });
  } catch (e: any) {
    if (e?.code === "23505" && String(e?.constraint ?? "").includes("pipeline_runs_one_active")) {
      throw new HttpError(409, `A build is already in progress for "${root.label}". Wait for it to finish or cancel it before starting another.`);
    }
    throw e;
  }
}

/** Request cancellation. The running worker stops at the next checkpoint; a queued run is cancelled at once. */
export async function requestCancel(runId: string, workspaceId: string, userId: string | null) {
  const run = await one<{ id: string; status: string }>(`select id, status from pipeline_runs where id = $1 and workspace_id = $2`, [runId, workspaceId]);
  if (!run) throw new HttpError(404, "Run not found.");
  if (!ACTIVE_RUN_STATUSES.includes(run.status as any)) throw new HttpError(409, `This run has already finished (${run.status}).`);
  await tx(async (c) => {
    await q(`update pipeline_runs set cancel_requested = true, status = case when status = 'running' then 'cancelling' else status end where id = $1`, [runId], c);
    if (run.status === "queued") {
      // Not yet picked up: cancel immediately so the folder is free for a new run.
      await q(`update pipeline_runs set status = 'cancelled', finished_at = now() where id = $1 and status = 'queued'`, [runId], c);
      await q(`update pipeline_stages set status = 'skipped', message = 'Not run: build cancelled before it started.' where run_id = $1 and status = 'pending'`, [runId], c);
      await q(`update jobs set status = 'cancelled', updated_at = now() where idempotency_key = $1 and status = 'queued'`, [`pipeline.run:${runId}`], c);
    }
    await audit({ workspaceId, userId, action: "pipeline.run_cancel_requested", targetType: "pipeline_run", targetId: runId }, c);
  });
  return { ok: true };
}

export interface RunOptions {
  heartbeat?: () => Promise<void>;
  /** Test hook, called before and after every stage. Throw SimulatedCrash to emulate process death. */
  onStage?: (stage: PipelineStage, phase: "start" | "end", runId: string) => Promise<void> | void;
}

/** Execute (or resume) a run. Safe to call again after a crash: finished stages are skipped. */
export async function runPipeline(runId: string, opts: RunOptions = {}): Promise<{ status: string }> {
  // A session-level advisory lock guarantees a single executor even if a lease expired while the first
  // worker was merely slow.
  const lockClient = await getPool().connect();
  let locked = false;
  try {
    const l = await lockClient.query(`select pg_try_advisory_lock(hashtext('nexora.run'), hashtext($1)) as ok`, [runId]);
    locked = l.rows[0].ok;
    if (!locked) throw new RunBusyError(`Run ${runId} is being executed by another worker.`);
    return await execute(runId, opts);
  } finally {
    if (locked) await lockClient.query(`select pg_advisory_unlock(hashtext('nexora.run'), hashtext($1))`, [runId]).catch(() => {});
    lockClient.release();
  }
}

async function execute(runId: string, opts: RunOptions): Promise<{ status: string }> {
  const run = await one<any>(`select r.*, e.path as root_path from pipeline_runs r join evidence_roots e on e.id = r.root_id where r.id = $1`, [runId]);
  if (!run) throw new Error(`Run ${runId} not found`);
  if (!ACTIVE_RUN_STATUSES.includes(run.status)) return { status: run.status };
  const t0 = performance.now();
  let rootPath: string;
  try {
    rootPath = authorizeFolder(run.root_path);
  } catch (e) {
    await q(`update pipeline_runs set status = 'failed', error = $2, finished_at = now() where id = $1`, [runId, (e as Error).message]);
    await q(`update pipeline_stages set status = 'skipped', message = 'Not run: evidence folder is not authorized.' where run_id = $1 and status in ('pending','running')`, [runId]);
    return { status: "failed" };
  }
  await q(`update pipeline_runs set status = case when cancel_requested then 'cancelling' else 'running' end, started_at = coalesce(started_at, now()) where id = $1`, [runId]);
  const fresh = await one<any>(`select * from pipeline_runs where id = $1`, [runId]);
  log.info("pipeline run started", { runId, workspaceId: run.workspace_id, mode: run.mode, resumed: !!run.started_at });

  const stages = await q<{ stage: PipelineStage; status: string }>(`select stage, status from pipeline_stages where run_id = $1 order by ordinal`, [runId]);
  let current: PipelineStage | null = null;
  try {
    for (const s of stages) {
      if (s.status === "completed" || s.status === "skipped") continue;
      current = s.stage;
      const ctx = makeContext(fresh, rootPath, s.stage, opts.heartbeat);
      await ctx.checkpoint();
      await q(`update pipeline_stages set status = 'running', started_at = coalesce(started_at, now()), message = null where run_id = $1 and stage = $2`, [runId, s.stage]);
      await q(`update pipeline_runs set current_stage = $2 where id = $1`, [runId, s.stage]);
      await opts.onStage?.(s.stage, "start", runId);
      const st = performance.now();
      const res = await STAGES[s.stage](ctx);
      const ms = Math.round(performance.now() - st);
      await q(`update pipeline_stages set status = 'completed', stats = $3, message = $4, finished_at = now() where run_id = $1 and stage = $2`,
        [runId, s.stage, JSON.stringify({ ...res.stats, duration_ms: ms }), res.message ?? null]);
      log.info("pipeline stage completed", { runId, stage: s.stage, ms, message: res.message });
      await opts.onStage?.(s.stage, "end", runId);
    }
    const problems = await one<{ n: number }>(`select count(*)::int as n from pipeline_run_documents where run_id = $1 and status = any($2)`, [runId, PROBLEM_DOC_STATUSES]);
    const status = (problems?.n ?? 0) > 0 ? "partial" : "completed";
    const total = Math.round(performance.now() - t0);
    await q(`update pipeline_runs set status = $2, current_stage = null, finished_at = now(), stats = stats || $3::jsonb where id = $1`,
      [runId, status, JSON.stringify({ duration_ms: total, documents_with_limitations: problems?.n ?? 0 })]);
    await audit({ workspaceId: run.workspace_id, userId: run.created_by, action: "pipeline.run_finished", targetType: "pipeline_run", targetId: runId, details: { status, duration_ms: total } });
    log.info("pipeline run finished", { runId, status, ms: total });
    return { status };
  } catch (e) {
    if (e instanceof SimulatedCrash) throw e;
    if (e instanceof CancelledError) {
      await tx(async (c) => {
        if (current) await q(`update pipeline_stages set status = 'cancelled', message = 'Cancelled by user; changes made by completed documents are kept, nothing partial was committed.', finished_at = now() where run_id = $1 and stage = $2`, [runId, current], c);
        await q(`update pipeline_stages set status = 'skipped', message = 'Not run: build was cancelled.' where run_id = $1 and status = 'pending'`, [runId], c);
        await q(`update pipeline_runs set status = 'cancelled', current_stage = null, finished_at = now() where id = $1`, [runId], c);
        await audit({ workspaceId: run.workspace_id, userId: run.created_by, action: "pipeline.run_cancelled", targetType: "pipeline_run", targetId: runId, details: { stage: current } }, c);
      });
      log.info("pipeline run cancelled", { runId, stage: current });
      return { status: "cancelled" };
    }
    const msg = (e as Error)?.message ?? String(e);
    log.error("pipeline stage failed", { runId, stage: current, err: msg, stack: (e as Error)?.stack });
    await q(`update pipeline_stages set status = 'failed', message = $3, finished_at = now() where run_id = $1 and stage = $2`, [runId, current, `Stage failed: ${msg}`.slice(0, 1000)]).catch(() => {});
    await q(`update pipeline_stages set status = 'skipped', message = 'Not run: an earlier stage failed.' where run_id = $1 and status = 'pending'`, [runId]).catch(() => {});
    await q(`update pipeline_runs set status = 'failed', error = $2, current_stage = null, finished_at = now() where id = $1`, [runId, `${current ?? "pipeline"}: ${msg}`.slice(0, 2000)]).catch(() => {});
    throw e;
  }
}

/** Run detail for the UI: run, stages, capability runs and per-document statuses. */
export async function getRunDetail(runId: string, workspaceId: string, opts: { includeRootPath?: boolean } = {}) {
  const run = await one(`select r.*, e.label as root_label, case when $3 then e.path end as root_path from pipeline_runs r join evidence_roots e on e.id = r.root_id where r.id = $1 and r.workspace_id = $2`, [runId, workspaceId, !!opts.includeRootPath]);
  if (!run) throw new HttpError(404, "Run not found.");
  const [stages, capabilities, documents] = await Promise.all([
    q(`select stage, ordinal, status, stats, message, started_at, finished_at from pipeline_stages where run_id = $1 order by ordinal`, [runId]),
    q(`select capability, status, inputs, outputs, message, created_at from capability_runs where run_id = $1 and workspace_id = $2 order by capability`, [runId, workspaceId]),
    q(`select d.id, d.rel_path, d.file_name, d.format, d.classification, d.processing_status, d.processing_message, d.duplicate_of, d.topics, d.flags,
              rd.change, rd.status, rd.message, rd.claims, rd.process
         from pipeline_run_documents rd join documents d on d.id = rd.document_id
        where rd.run_id = $1 and rd.workspace_id = $2 order by d.rel_path`, [runId, workspaceId]),
  ]);
  return { run, stages, capabilities, documents };
}
