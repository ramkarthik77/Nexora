import fs from "node:fs";
import path from "node:path";
export default async function globalTeardown() {
  const pidFile = path.join(process.cwd(), "var/e2e/worker.pid");
  if (!fs.existsSync(pidFile)) return;
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ } }
}
