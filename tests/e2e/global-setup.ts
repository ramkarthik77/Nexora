import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Fresh e2e database + isolated estate copies + a real background worker process. */
export default async function globalSetup() {
  const root = process.cwd();
  const db = process.env.E2E_DATABASE_URL ?? "postgres://nexora:nexora@localhost:5432/nexora_e2e";
  const admin = db.replace(/\/[^/]+$/, "/postgres");
  const name = db.split("/").pop()!;
  execSync(`psql "${admin}" -v ON_ERROR_STOP=1 -c "drop database if exists ${name} with (force)" -c "create database ${name}"`, { stdio: "inherit" });
  const e2eDir = path.join(root, "var/e2e");
  fs.rmSync(e2eDir, { recursive: true, force: true });
  fs.mkdirSync(e2eDir, { recursive: true });
  fs.cpSync(path.join(root, "estate"), path.join(e2eDir, "estate"), { recursive: true });
  fs.cpSync(path.join(root, "estate-unseen"), path.join(e2eDir, "estate-unseen"), { recursive: true });
  const env = { ...process.env, DATABASE_URL: db, NEXORA_ALLOWED_ROOTS: e2eDir, NEXORA_REFERENCE_DATE: "2026-12-01", NEXORA_AI_PROVIDER: "mock" };
  execSync(`npx tsx scripts/seed.ts ${path.join(e2eDir, "estate")}`, { stdio: "inherit", env });
  const log = fs.openSync(path.join(root, "test-results-worker.log"), "w");
  const worker = spawn("npx", ["tsx", "src/worker/main.ts"], { env, stdio: ["ignore", log, log], detached: true });
  fs.writeFileSync(path.join(e2eDir, "worker.pid"), String(worker.pid));
  worker.unref();
}
