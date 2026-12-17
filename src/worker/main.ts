// STRATUM background worker: `npm run worker`. Applies migrations, then claims jobs from the Postgres queue
// (FOR UPDATE SKIP LOCKED, leases + heartbeats). SIGINT/SIGTERM stop claiming; the current job finishes its stage
// checkpoint, or — if the process is killed — its lease expires and another worker resumes it.
import "../../scripts/load-env";
import { migrate } from "../server/migrate";
import { closePool } from "../server/db";
import { log } from "../server/log";
import { WORKER_ID } from "../server/jobs";
import { runWorker } from "./loop";

export { runWorker, processJob } from "./loop";

async function main() {
  const applied = await migrate();
  if (applied.length) log.info("migrations applied", { applied });
  const signal = { stopped: false };
  let stopping = false;
  const stop = (sig: string) => {
    if (stopping) { log.warn("forced exit", { sig }); process.exit(1); }
    stopping = true;
    signal.stopped = true;
    log.info("worker stopping: no new jobs will be claimed; the current job will finish", { sig });
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("unhandledRejection", (e) => log.error("unhandled rejection", { err: String(e) }));
  log.info("STRATUM worker started", { workerId: WORKER_ID });
  const n = await runWorker({ signal });
  log.info("worker stopped", { processed: n });
  await closePool();
}

if (process.argv[1] && /worker[\\/]main\.ts$/.test(process.argv[1])) {
  main().catch(async (e) => { log.error("worker crashed", { err: String(e), stack: (e as Error).stack }); await closePool().catch(() => {}); process.exit(1); });
}
