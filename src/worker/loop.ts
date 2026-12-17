// Worker loop (importable for tests): claim → dispatch → heartbeat → complete/fail. Crash-safe: a job whose worker
// dies keeps its lease until it expires, then another worker re-claims it and the pipeline resumes from its
// checkpoints (completed stages are skipped, the in-progress stage re-runs idempotently).
import { claimJob, completeJob, failJob, heartbeat, WORKER_ID, type ClaimedJob } from "../server/jobs";
import { RunBusyError, runPipeline } from "../server/pipeline";
import { q } from "../server/db";
import { log } from "../server/log";

export interface WorkerOptions {
  workerId?: string;
  pollMs?: number;
  heartbeatMs?: number;
  /** Stop after this many jobs (tests). */
  maxJobs?: number;
  /** Stop when the queue is empty (tests / one-shot runs). */
  exitWhenIdle?: boolean;
  signal?: { stopped: boolean };
}

const HANDLERS: Record<string, (job: ClaimedJob, beat: () => Promise<void>) => Promise<unknown>> = {
  "pipeline.run": async (job, beat) => {
    const runId = String(job.payload?.runId ?? "");
    if (!runId) throw new Error("pipeline.run job without runId");
    return runPipeline(runId, { heartbeat: beat });
  },
};

export async function processJob(job: ClaimedJob, workerId = WORKER_ID, heartbeatMs = 10_000): Promise<"completed" | "failed" | "retry"> {
  const handler = HANDLERS[job.kind];
  if (!handler) { await failJob(job.id, `No handler for job kind ${job.kind}`, false); return "failed"; }
  const beat = () => heartbeat(job.id, workerId);
  const timer = setInterval(() => { beat().catch((e) => log.warn("heartbeat failed", { jobId: job.id, err: String(e) })); }, heartbeatMs);
  const t0 = Date.now();
  try {
    log.info("job started", { jobId: job.id, kind: job.kind, attempt: job.attempts, workerId });
    await handler(job, beat);
    await completeJob(job.id);
    log.info("job completed", { jobId: job.id, kind: job.kind, ms: Date.now() - t0 });
    return "completed";
  } catch (e) {
    if (e instanceof RunBusyError) {
      // Another worker still executes this run (slow, not dead): give the job back without consuming an attempt.
      await q(`update jobs set status = 'queued', attempts = greatest(attempts - 1, 0), locked_by = null, locked_until = null, run_after = now() + interval '15 seconds' where id = $1`, [job.id]);
      return "retry";
    }
    const msg = (e as Error)?.message ?? String(e);
    log.error("job failed", { jobId: job.id, kind: job.kind, err: msg });
    await failJob(job.id, msg, true);
    return "failed";
  } finally {
    clearInterval(timer);
  }
}

/** Run the worker loop until stopped. Returns the number of jobs processed. */
export async function runWorker(opts: WorkerOptions = {}): Promise<number> {
  const workerId = opts.workerId ?? WORKER_ID;
  const signal = opts.signal ?? { stopped: false };
  let processed = 0;
  while (!signal.stopped) {
    let job: ClaimedJob | null = null;
    try { job = await claimJob(workerId); } catch (e) { log.error("claim failed", { err: String(e) }); }
    if (!job) {
      if (opts.exitWhenIdle) break;
      await new Promise((r) => setTimeout(r, opts.pollMs ?? 1000));
      continue;
    }
    await processJob(job, workerId, opts.heartbeatMs);
    processed++;
    if (opts.maxJobs && processed >= opts.maxJobs) break;
  }
  return processed;
}
