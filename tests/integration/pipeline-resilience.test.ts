// Intelligence Engine — run lifecycle: one active run per folder (409), cancellation mid-run with accurate
// stage states, worker crash + lease expiry + resume by another in-process worker, and transactional
// rollback when the database fails mid-document.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { claimJob } from "@/server/jobs";
import { runPipeline, requestCancel, SimulatedCrash, startRun } from "@/server/pipeline";
import { runWorker } from "@/worker/loop";
import { UNSEEN_GROUND_TRUTH as GT } from "@/server/estate-gen/ground-truth";
import { addRoot, build, counts, makeEstate, makeWorkspace, stageStats, type BFixture } from "./fixtures/agent-b";

let dir = "";
beforeAll(async () => { await migrate(); dir = await makeEstate("unseen", "resil"); }, 120_000);
afterAll(async () => { fs.rmSync(dir, { recursive: true, force: true }); await closePool(); });

const appCount = async (ws: string) => (await one<{ n: number }>(`select count(*)::int as n from entities where workspace_id = $1 and type = 'application'`, [ws]))!.n;

describe("run lifecycle", () => {
  it("allows one active run per folder (409 with the active run id); a queued run cancels at once", async () => {
    const f = await makeWorkspace("busy");
    const root = await addRoot(f.ws, dir);
    const a = await startRun({ workspaceId: f.ws, rootId: root, userId: f.analyst, mode: "full", enqueueJob: false });
    const err = await startRun({ workspaceId: f.ws, rootId: root, userId: f.analyst, mode: "full", enqueueJob: false }).catch((e) => e);
    expect(err.status).toBe(409);
    expect(err.details?.runId).toBe(a.id);
    await requestCancel(a.id, f.ws, f.analyst);
    const run = await one<{ status: string }>(`select status from pipeline_runs where id = $1`, [a.id]);
    expect(run!.status).toBe("cancelled");
    const st = await stageStats(a.id);
    expect(Object.values(st).every((s) => s.status === "skipped")).toBe(true);
    const again = await startRun({ workspaceId: f.ws, rootId: root, userId: f.analyst, mode: "full", enqueueJob: false });
    expect(again.id).not.toBe(a.id);
    await requestCancel(again.id, f.ws, f.analyst);
  });

  it("cancels mid-run at a checkpoint with accurate per-stage states and no partial commits; the next run completes", async () => {
    const f = await makeWorkspace("cancel");
    const root = await addRoot(f.ws, dir);
    const { id } = await startRun({ workspaceId: f.ws, rootId: root, userId: f.analyst, mode: "full", enqueueJob: false });
    const res = await runPipeline(id, { onStage: async (stage, phase) => { if (stage === "extract" && phase === "start") await requestCancel(id, f.ws, f.analyst); } });
    expect(res.status).toBe("cancelled");
    const st = await stageStats(id);
    expect(st.discover.status).toBe("completed");
    expect(st.understand.status).toBe("completed");
    expect(st.extract.status).toBe("cancelled");
    for (const s of ["correlate", "validate", "review", "confirm", "assess", "explore"]) expect(st[s].status, s).toBe("skipped");
    // Extraction stopped between documents: every extracted document committed its claims completely.
    const docs = await q<{ status: string; claims: number; actual: number }>(
      `select rd.status, rd.claims, (select count(*)::int from claims c where c.version_id = rd.version_id) as actual from pipeline_run_documents rd where rd.run_id = $1 and rd.process`, [id]);
    for (const d of docs) {
      if (d.status === "extracted") expect(d.actual).toBeGreaterThan(0);
      else expect(d.actual).toBe(0);
    }
    expect(await appCount(f.ws)).toBe(0); // correlation never ran
    const audit = await one(`select 1 from audit_log where workspace_id = $1 and action = 'pipeline.run_cancelled'`, [f.ws]);
    expect(audit).toBeTruthy();

    const r2 = await build(f, root, "incremental");
    expect(["completed", "partial"]).toContain(r2.status);
    expect(await appCount(f.ws)).toBe(GT.applications.length);
  });

  it("recovers from a worker crash: the lease expires, another worker resumes from the checkpoints", async () => {
    const f = await makeWorkspace("crash");
    const root = await addRoot(f.ws, dir);
    // Keep the shared test queue to this job only.
    await q(`update jobs set status = 'cancelled' where status in ('queued','running')`);
    const { id, jobId } = await startRun({ workspaceId: f.ws, rootId: root, userId: f.analyst, mode: "full" });
    const job = await claimJob("worker-a");
    expect(job?.id).toBe(jobId);
    // Worker A dies at the start of Correlate (Extract finished and checkpointed).
    const crash = await runPipeline(id, { onStage: (stage, phase) => { if (stage === "correlate" && phase === "start") throw new SimulatedCrash("worker-a died"); } }).catch((e) => e);
    expect(crash).toBeInstanceOf(SimulatedCrash);
    const mid = await stageStats(id);
    expect(mid.extract.status).toBe("completed");
    expect(mid.correlate.status).toBe("running");
    const extractedAt = await one<{ finished_at: string }>(`select finished_at from pipeline_stages where run_id = $1 and stage = 'extract'`, [id]);
    const claimsBefore = (await counts(f.ws)).claims;
    // While the lease is valid nobody else can take the job.
    expect(await claimJob("worker-b")).toBeNull();
    await q(`update jobs set locked_until = now() - interval '1 second' where id = $1`, [jobId]);

    const processed = await runWorker({ workerId: "worker-b", exitWhenIdle: true, heartbeatMs: 500 });
    expect(processed).toBe(1);
    const run = await one<{ status: string }>(`select status from pipeline_runs where id = $1`, [id]);
    expect(["completed", "partial"]).toContain(run!.status);
    const jobRow = await one<{ status: string; attempts: number; locked_by: string | null }>(`select status, attempts, locked_by from jobs where id = $1`, [jobId]);
    expect(jobRow!.status).toBe("completed");
    expect(jobRow!.attempts).toBe(2);
    const st = await stageStats(id);
    for (const s of Object.values(st)) expect(s.status).toBe("completed");
    // Completed stages were not re-run; the interrupted one re-ran idempotently.
    const extractedAfter = await one<{ finished_at: string }>(`select finished_at from pipeline_stages where run_id = $1 and stage = 'extract'`, [id]);
    expect(String(extractedAfter!.finished_at)).toBe(String(extractedAt!.finished_at));
    expect((await counts(f.ws)).claims).toBe(claimsBefore);
    expect(await appCount(f.ws)).toBe(GT.applications.length);
  });

  it("rolls back a document's writes completely when the database fails mid-transaction", async () => {
    const f = await makeWorkspace("rollback");
    const root = await addRoot(f.ws, dir);
    const target = GT.files.certRegister;
    // Fail the last statement of the per-document Extract transaction, after its claims were inserted.
    await q(`create or replace function pg_temp_b_fail() returns trigger language plpgsql as $$
             begin
               if new.status = 'extracted' and new.workspace_id = '${f.ws}'::uuid
                  and exists (select 1 from documents d where d.id = new.document_id and d.rel_path = '${target}') then
                 raise exception 'simulated database failure';
               end if;
               return new;
             end $$`);
    await q(`create trigger b_fail_extract before update on pipeline_run_documents for each row execute function pg_temp_b_fail()`);
    let failedRun = "";
    try {
      const { id } = await startRun({ workspaceId: f.ws, rootId: root, userId: f.analyst, mode: "full", enqueueJob: false });
      failedRun = id;
      const err = await runPipeline(id).catch((e) => e);
      expect(String(err?.message)).toMatch(/simulated database failure/);
    } finally {
      await q(`drop trigger if exists b_fail_extract on pipeline_run_documents`);
      await q(`drop function if exists pg_temp_b_fail()`);
    }
    const run = await one<{ status: string; error: string }>(`select status, error from pipeline_runs where id = $1`, [failedRun]);
    expect(run!.status).toBe("failed");
    expect(run!.error).toMatch(/extract/);
    const st = await stageStats(failedRun);
    expect(st.extract.status).toBe("failed");
    expect(st.correlate.status).toBe("skipped");
    const doc = await one<{ current_version_id: string }>(`select current_version_id from documents where workspace_id = $1 and rel_path = $2`, [f.ws, target]);
    const partial = await one<{ n: number }>(`select count(*)::int as n from claims where version_id = $1`, [doc!.current_version_id]);
    expect(partial!.n).toBe(0);
    // The folder is free again and a new build completes with the document's claims.
    const r = await build(f, root, "incremental");
    expect(["completed", "partial"]).toContain(r.status);
    const ok = await one<{ n: number }>(`select count(*)::int as n from claims where version_id = $1`, [doc!.current_version_id]);
    expect(ok!.n).toBeGreaterThan(0);
  });
});
