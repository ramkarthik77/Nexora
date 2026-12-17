// Fixture for Intelligence Engine (pipeline) integration tests: an isolated workspace with users, default
// control policies and a synthetic estate generated into its own temporary folder (authorized via
// NEXORA_ALLOWED_ROOTS), plus helpers to build synchronously.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { one, q } from "@/server/db";
import { DEFAULT_POLICIES } from "@/server/seed";
import { generateEstate, type EstateVariant } from "@/server/estate-gen";
import { runPipeline, startRun, type RunOptions } from "@/server/pipeline";

/** All test estates live below this folder, which is added to the authorized roots. */
export const TEST_ROOT_BASE = path.join(os.tmpdir(), "stratum-agent-b-tests");
fs.mkdirSync(TEST_ROOT_BASE, { recursive: true });
process.env.NEXORA_ALLOWED_ROOTS = [TEST_ROOT_BASE, ...(process.env.NEXORA_ALLOWED_ROOTS ?? path.join(process.cwd(), "estate")).split(",")].join(",");
process.env.NEXORA_REFERENCE_DATE = "2026-12-01";

export interface BFixture { ws: string; admin: string; analyst: string; tag: string }

export async function makeWorkspace(label: string): Promise<BFixture> {
  const tag = crypto.randomBytes(4).toString("hex");
  const ws = (await one<{ id: string }>(`insert into workspaces(slug, name) values ($1,$2) returning id`, [`${label}-${tag}`, `${label} ${tag}`]))!.id;
  const mk = async (role: string) => {
    const u = (await one<{ id: string }>(`insert into users(email, name, password_hash) values ($1,$2,'x') returning id`, [`${role}-${label}-${tag}@b-test.local`, `${role} ${tag}`]))!.id;
    await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,$3)`, [ws, u, role]);
    return u;
  };
  const admin = await mk("admin");
  const analyst = await mk("analyst");
  for (const p of DEFAULT_POLICIES) {
    await q(`insert into control_policies(workspace_id, key, version, contract, name, expected, severity) values ($1,$2,1,$3,$4,$5,$6) on conflict do nothing`,
      [ws, p.key, p.contract, p.name, JSON.stringify(p.expected), p.severity]);
  }
  return { ws, admin, analyst, tag };
}

/** Generate a synthetic estate into a fresh folder under TEST_ROOT_BASE. */
export async function makeEstate(variant: EstateVariant, label: string): Promise<string> {
  const dir = fs.mkdtempSync(path.join(TEST_ROOT_BASE, `${label}-`));
  await generateEstate(dir, variant, { clean: true });
  return dir;
}

export async function addRoot(ws: string, dir: string, label = "Test estate"): Promise<string> {
  return (await one<{ id: string }>(`insert into evidence_roots(workspace_id, path, label) values ($1,$2,$3) returning id`, [ws, fs.realpathSync(dir), label]))!.id;
}

/** Start and run a build synchronously (no worker). */
export async function build(f: BFixture, rootId: string, mode: "full" | "incremental" = "full", opts: RunOptions = {}) {
  const { id } = await startRun({ workspaceId: f.ws, rootId, userId: f.analyst, mode, enqueueJob: false });
  const t0 = performance.now();
  const r = await runPipeline(id, opts);
  return { runId: id, status: r.status, ms: Math.round(performance.now() - t0) };
}

export async function stageStats(runId: string): Promise<Record<string, { status: string; stats: any; message: string | null }>> {
  const rows = await q<{ stage: string; status: string; stats: any; message: string | null }>(`select stage, status, stats, message from pipeline_stages where run_id = $1 order by ordinal`, [runId]);
  return Object.fromEntries(rows.map((r) => [r.stage, { status: r.status, stats: r.stats, message: r.message }]));
}

/** Row counts of the main intelligence tables for a workspace (duplicate detection across reruns). */
export async function counts(ws: string) {
  const r = await one<any>(
    `select (select count(*) from claims where workspace_id = $1)::int as claims,
            (select count(*) from entities where workspace_id = $1)::int as entities,
            (select count(*) from relationships where workspace_id = $1)::int as relationships,
            (select count(*) from findings where workspace_id = $1)::int as findings,
            (select count(*) from tech_debt where workspace_id = $1)::int as debt,
            (select count(*) from conflicts where workspace_id = $1)::int as conflicts,
            (select count(*) from evidence_gaps where workspace_id = $1)::int as gaps,
            (select count(*) from document_versions where workspace_id = $1)::int as versions,
            (select count(*) from framework_versions where workspace_id = $1)::int as framework_versions,
            (select count(*) from controls where workspace_id = $1)::int as controls,
            (select count(*) from control_mappings where workspace_id = $1)::int as mappings,
            (select count(*) from assessments where workspace_id = $1)::int as assessments,
            (select count(*) from observations where workspace_id = $1)::int as observations`, [ws]);
  return r as Record<string, number>;
}

export async function entity(ws: string, type: string, key: string) {
  return one<{ id: string; name: string; attributes: any; verification_status: string }>(`select id, name, attributes, verification_status from entities where workspace_id = $1 and type = $2 and key = $3`, [ws, type, key]);
}
