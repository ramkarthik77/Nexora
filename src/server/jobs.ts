import os from "node:os";
import { q, one, type Queryable, getPool } from "./db";

export const WORKER_ID = `${os.hostname()}:${process.pid}`;
const LEASE_SECONDS = 60;

export async function enqueue(kind: string, payload: Record<string, unknown>, opts: { workspaceId?: string; idempotencyKey?: string; maxAttempts?: number } = {}, db: Queryable = getPool()) {
  // Idempotency key prevents duplicate commits of the same logical job.
  return one<{ id: string }>(
    `insert into jobs(kind, payload, workspace_id, idempotency_key, max_attempts) values ($1,$2,$3,$4,$5)
     on conflict (idempotency_key) do update set updated_at = jobs.updated_at returning id`,
    [kind, JSON.stringify(payload), opts.workspaceId ?? null, opts.idempotencyKey ?? null, opts.maxAttempts ?? 3],
    db,
  );
}

export interface ClaimedJob { id: string; kind: string; payload: any; attempts: number; workspace_id: string | null }

/** Atomically claim the next runnable job. Expired leases (crashed workers) become claimable again. */
export async function claimJob(workerId = WORKER_ID): Promise<ClaimedJob | null> {
  // A job whose worker crashed after its final attempt must not crash-loop forever: fail it, and its pipeline run.
  const exhausted = await q<{ id: string; payload: any }>(
    `update jobs set status = 'failed', locked_by = null, locked_until = null, updated_at = now(),
            last_error = coalesce(last_error, 'Worker stopped responding on every attempt (crashed or killed).')
      where status = 'running' and locked_until < now() and attempts >= max_attempts
      returning id, payload`);
  for (const j of exhausted) {
    if (j.payload?.runId) {
      await q(`update pipeline_runs set status = 'failed', error = 'The background worker stopped responding on every attempt; no further retries.', finished_at = now()
                where id = $1 and status in ('queued','running','cancelling')`, [j.payload.runId]);
    }
  }
  return one<ClaimedJob>(
    `update jobs set status = 'running', locked_by = $1, locked_until = now() + ($2 || ' seconds')::interval,
            attempts = attempts + 1, updated_at = now()
      where id = (
        select id from jobs
         where (status = 'queued' and run_after <= now())
            or (status = 'running' and locked_until < now() and attempts < max_attempts)
         order by created_at
         for update skip locked limit 1)
      returning id, kind, payload, attempts, workspace_id`,
    [workerId, String(LEASE_SECONDS)],
  );
}

export async function heartbeat(jobId: string, workerId = WORKER_ID) {
  await q(`update jobs set locked_until = now() + ($3 || ' seconds')::interval, updated_at = now() where id = $1 and locked_by = $2`, [jobId, workerId, String(LEASE_SECONDS)]);
}

export async function completeJob(jobId: string) {
  await q(`update jobs set status = 'completed', locked_by = null, locked_until = null, updated_at = now() where id = $1`, [jobId]);
}

export async function failJob(jobId: string, error: string, retry: boolean) {
  await q(
    `update jobs set status = case when $3 and attempts < max_attempts then 'queued' else 'failed' end,
            run_after = now() + interval '5 seconds', last_error = $2, locked_by = null, locked_until = null, updated_at = now()
      where id = $1`,
    [jobId, error.slice(0, 2000), retry],
  );
}

export async function cancelJob(jobId: string) {
  await q(`update jobs set status = 'cancelled', locked_by = null, locked_until = null, updated_at = now() where id = $1`, [jobId]);
}
