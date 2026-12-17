// Intelligence Engine — incremental processing and dynamic framework versioning on a private copy of the
// primary estate: one changed document is the only one reprocessed (history kept); a new section added to the
// framework workbook yields a new framework version without any code change.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { PRIMARY_GROUND_TRUTH as GT } from "@/server/estate-gen/ground-truth";
import { addRoot, build, counts, makeEstate, makeWorkspace, stageStats, type BFixture } from "./fixtures/agent-b";

let f: BFixture; let dir = ""; let rootId = "";

beforeAll(async () => {
  await migrate();
  f = await makeWorkspace("incr");
  dir = await makeEstate("primary", "incr");
  rootId = await addRoot(f.ws, dir);
  const r = await build(f, rootId, "full");
  expect(r.status).toBe("partial");
}, 240_000);
afterAll(async () => { fs.rmSync(dir, { recursive: true, force: true }); await closePool(); });

describe("incremental build", () => {
  it("reprocesses only the modified document, records a new version and keeps history", async () => {
    const file = GT.files.dnsExport;
    const doc = await one<{ id: string; current_version_id: string }>(`select id, current_version_id from documents where workspace_id = $1 and rel_path = $2`, [f.ws, file]);
    const oldClaims = await one<{ n: number }>(`select count(*)::int as n from claims where version_id = $1 and status <> 'superseded'`, [doc!.current_version_id]);
    const before = await counts(f.ws);
    fs.appendFileSync(path.join(dir, file), "aurelian.example.com,newsroom-cdn,CNAME,news-edge.globaledge.example.net.,300,2026-11-30\n");

    const r = await build(f, rootId, "incremental");
    const st = await stageStats(r.runId);
    expect(st.discover.stats.changed).toBe(1);
    expect(st.discover.stats.unchanged).toBe(GT.fileCount - 1);
    expect(st.discover.stats.to_process).toBe(1);
    const processed = await q<{ document_id: string; status: string }>(`select document_id, status from pipeline_run_documents where run_id = $1 and process`, [r.runId]);
    expect(processed.map((p) => p.document_id)).toEqual([doc!.id]);
    const skipped = await one<{ n: number }>(`select count(*)::int as n from pipeline_run_documents where run_id = $1 and status = 'skipped'`, [r.runId]);
    expect(skipped!.n).toBeGreaterThan(25);

    const versions = await q<{ id: string; version_no: number }>(`select id, version_no from document_versions where document_id = $1 order by version_no`, [doc!.id]);
    expect(versions.map((v) => v.version_no)).toEqual([1, 2]);
    const now = await one<{ current_version_id: string }>(`select current_version_id from documents where id = $1`, [doc!.id]);
    expect(now!.current_version_id).toBe(versions[1].id);
    // History preserved: v1 claims still exist, superseded; v2 carries the new record.
    const v1 = await one<{ n: number; sup: number }>(`select count(*)::int as n, count(*) filter (where status = 'superseded')::int as sup from claims where version_id = $1`, [versions[0].id]);
    expect(v1!.n).toBe(v1!.sup);
    expect(v1!.n).toBeGreaterThanOrEqual(oldClaims!.n);
    const v2 = await one<{ n: number }>(`select count(*)::int as n from claims where version_id = $1 and status <> 'superseded'`, [versions[1].id]);
    expect(v2!.n).toBeGreaterThan(oldClaims!.n);
    const rec = await one(`select 1 from claims where version_id = $1 and value::text ilike '%news-edge.globaledge%'`, [versions[1].id]);
    expect(rec).toBeTruthy();
    const after = await counts(f.ws);
    expect(after.versions).toBe(before.versions + 1);
    expect(after.findings).toBe(before.findings);
    expect(after.framework_versions).toBe(before.framework_versions);
  });

  it("a new framework section creates a new framework version — no code change", async () => {
    const fw = GT.frameworks[0];
    const file = path.join(dir, fw.file);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    wb.getWorksheet("Sections")!.addRow([21, "Generative AI Usage", 2]);
    const ctl = wb.getWorksheet(fw.sheet)!;
    ctl.addRow(["21.1", "21. Generative AI Usage", "AI provider approval", "Only approved AI providers process enterprise content.", "All platforms", "All environments", "AI provider register", "Annual", 2]);
    ctl.addRow(["21.2", "21. Generative AI Usage", "Prompt data minimisation", "Prompts sent to AI providers exclude secrets and personal data.", "All platforms", "Production", "Prompt logging review", "Annual", 2]);
    await wb.xlsx.writeFile(file);

    const prev = await one<{ id: string; framework_id: string }>(
      `select v.id, v.framework_id from framework_versions v join frameworks f on f.id = v.framework_id where f.workspace_id = $1 and f.name = $2 and v.status = 'active'`, [f.ws, fw.name]);
    const r = await build(f, rootId, "incremental");
    expect(r.status).toBe("completed"); // unchanged unsupported files are not re-examined incrementally
    const versions = await q<{ id: string; version_no: number; status: string }>(`select id, version_no, status from framework_versions where framework_id = $1 order by version_no`, [prev!.framework_id]);
    expect(versions.map((v) => [v.version_no, v.status])).toEqual([[1, "superseded"], [2, "active"]]);
    expect(versions[0].id).toBe(prev!.id);
    const top = await q<{ original_id: string; title: string }>(`select original_id, title from framework_sections where framework_version_id = $1 and parent_id is null`, [versions[1].id]);
    expect(top.length).toBe(fw.sections + 1);
    expect(top.find((s) => s.original_id === "21")?.title).toMatch(/Generative AI Usage/);
    const controls = await q<{ original_id: string; section: string | null }>(
      `select c.original_id, s.original_id as section from controls c left join framework_sections s on s.id = c.section_id where c.framework_version_id = $1`, [versions[1].id]);
    expect(controls.length).toBe(fw.controls + 2);
    expect(controls.filter((c) => c.section === "21").map((c) => c.original_id).sort()).toEqual(["21.1", "21.2"]);
    // Previous version and its controls are preserved.
    const old = await one<{ n: number }>(`select count(*)::int as n from controls where framework_version_id = $1`, [versions[0].id]);
    expect(old!.n).toBe(fw.controls);
    // A default assessment exists for the new version, with no human outcome and no Pass suggestion.
    const res = await q<{ outcome: string; suggested_outcome: string | null }>(
      `select r.outcome, r.suggested_outcome from control_results r join assessments a on a.id = r.assessment_id where a.framework_version_id = $1`, [versions[1].id]);
    expect(res.length).toBe(fw.controls + 2);
    expect(res.every((x) => x.outcome === "not_assessed" && x.suggested_outcome !== "pass")).toBe(true);
    // Rebuilding the unchanged workbook does not create a third version.
    await build(f, rootId, "full");
    const again = await one<{ n: number }>(`select count(*)::int as n from framework_versions where framework_id = $1`, [prev!.framework_id]);
    expect(again!.n).toBe(2);
  });

  it("a removed document is marked missing with history kept; restoring it reuses the version", async () => {
    const file = path.join(dir, GT.files.runbook);
    const content = fs.readFileSync(file);
    fs.rmSync(file);
    await build(f, rootId, "incremental");
    const d = await one<{ id: string; status: string; current_version_id: string }>(`select id, status, current_version_id from documents where workspace_id = $1 and rel_path = $2`, [f.ws, GT.files.runbook]);
    expect(d!.status).toBe("missing");
    fs.writeFileSync(file, content);
    const r = await build(f, rootId, "incremental");
    expect((await stageStats(r.runId)).discover.stats.restored).toBe(1);
    const d2 = await one<{ status: string; current_version_id: string }>(`select status, current_version_id from documents where id = $1`, [d!.id]);
    expect(d2).toEqual({ status: "active", current_version_id: d!.current_version_id });
    const vs = await one<{ n: number }>(`select count(*)::int as n from document_versions where document_id = $1`, [d!.id]);
    expect(vs!.n).toBe(1);
  });
});
