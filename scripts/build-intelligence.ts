// `npm run build-intelligence [-- --root <path>] [--full] [--workspace <slug>]`
// Seeds if needed, starts a STRATUM build for the workspace's evidence folder and runs it synchronously
// (no worker needed), printing per-stage statistics.
import "./load-env";
import path from "node:path";
import { migrate } from "../src/server/migrate";
import { seed } from "../src/server/seed";
import { closePool, one, q } from "../src/server/db";
import { runPipeline, startRun } from "../src/server/pipeline";
import { authorizeFolder } from "../src/server/paths";

function arg(name: string): string | undefined { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; }

(async () => {
  await migrate();
  const slug = arg("workspace") ?? "demo";
  let ws = await one<{ id: string }>(`select id from workspaces where slug = $1`, [slug]);
  if (!ws && slug === "demo") { await seed({}); ws = await one<{ id: string }>(`select id from workspaces where slug = 'demo'`); }
  if (!ws) throw new Error(`Workspace "${slug}" not found. Run npm run db:seed first.`);
  const rootPath = authorizeFolder(path.resolve(arg("root") ?? path.join(process.cwd(), "estate")));
  let root = await one<{ id: string }>(`select id from evidence_roots where workspace_id = $1 and path = $2`, [ws.id, rootPath]);
  if (!root) root = await one<{ id: string }>(`insert into evidence_roots(workspace_id, path, label) values ($1,$2,$3) returning id`, [ws.id, rootPath, path.basename(rootPath)]);
  // A run left active by a crashed process is resumed rather than blocking the build.
  const active = await one<{ id: string }>(`select id from pipeline_runs where root_id = $1 and status in ('queued','running','cancelling')`, [root!.id]);
  const runId = active?.id ?? (await startRun({ workspaceId: ws.id, rootId: root!.id, userId: null, mode: process.argv.includes("--incremental") ? "incremental" : "full", enqueueJob: false })).id;
  if (active) { console.log(`Resuming active run ${runId}`); await q(`update jobs set status = 'cancelled' where idempotency_key = $1 and status in ('queued','running')`, [`pipeline.run:${runId}`]); }
  console.log(`STRATUM — Build Estate Intelligence\nworkspace: ${slug}  root: ${rootPath}  run: ${runId}\n`);
  const t0 = performance.now();
  const r = await runPipeline(runId);
  const ms = Math.round(performance.now() - t0);
  const stages = await q<{ stage: string; status: string; message: string | null; stats: any }>(`select stage, status, message, stats from pipeline_stages where run_id = $1 order by ordinal`, [runId]);
  for (const s of stages) {
    console.log(`■ ${s.stage.padEnd(10)} ${s.status.padEnd(9)} ${String(s.stats?.duration_ms ?? "").padStart(6)} ms  ${s.message ?? ""}`);
    const { duration_ms, progress, ...rest } = s.stats ?? {};
    console.log(`  ${JSON.stringify(rest)}`);
  }
  const run = await one<{ stats: any }>(`select stats from pipeline_runs where id = $1`, [runId]);
  console.log(`\nRun ${r.status} in ${(ms / 1000).toFixed(1)} s`);
  console.log(`Final: ${JSON.stringify(run?.stats?.final ?? {})}`);
  await closePool();
})().catch(async (e) => { console.error(e); await closePool().catch(() => {}); process.exit(1); });
