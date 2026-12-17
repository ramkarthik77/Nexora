import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { q, closePool } from "@/server/db";
import { exportReport, generateSnapshot, getSnapshot, listSnapshots } from "@/server/reports";
import { REPORT_KINDS, EXPORT_FORMATS, type ReportModel } from "@/server/reports/model";
import { regenerateRoadmap } from "@/server/roadmap";
import { buildFixture, dropFixture, type EFixture } from "./fixtures/agent-e";

let f: EFixture;
const models = new Map<string, ReportModel>();
beforeAll(async () => {
  f = await buildFixture();
  await regenerateRoadmap(f.ws, f.admin.id);
  for (const k of REPORT_KINDS) {
    const params = k.kind === "incident_impact" ? { entityId: f.entities["dsp-01"] } : k.kind === "assessment" ? { frameworkVersionId: f.frameworkVersionId } : {};
    models.set(k.kind, (await generateSnapshot(f.analyst, k.kind, params)).model);
  }
});
afterAll(async () => { if (f) await dropFixture(f); await closePool(); });

const metric = (m: ReportModel, label: string) => m.metrics.find((x) => x.label === label)?.value;
const tableOf = (m: ReportModel, id: string) => m.sections.flatMap((s) => s.tables ?? []).find((t) => t.id === id)!;
const n = async (sql: string, params: unknown[]) => (await q<{ n: number }>(sql, params))[0].n;

describe("reports engine", () => {
  it("persists a snapshot for each of the 11 report kinds", async () => {
    expect(REPORT_KINDS.length).toBe(11);
    const snaps = await listSnapshots(f.ws);
    expect(new Set(snaps.map((s) => s.kind)).size).toBe(11);
    const other = await listSnapshots(f.otherWs);
    expect(other.length).toBe(0);
    await expect(getSnapshot(f.otherWs, snaps[0].id)).rejects.toThrow(/not found/i);
  });

  it("executive summary numbers match direct SQL", async () => {
    const m = models.get("executive_summary")!;
    expect(metric(m, "Applications")).toBe(await n(`select count(*)::int n from entities where workspace_id = $1 and type = 'application'`, [f.ws]));
    expect(metric(m, "Websites & domains")).toBe(await n(`select count(*)::int n from entities where workspace_id = $1 and type in ('website','domain')`, [f.ws]));
    expect(metric(m, "Open risks")).toBe(await n(`select count(*)::int n from findings where workspace_id = $1 and duplicate_of is null and status not in ('closed','false_positive','validated')`, [f.ws]));
    expect(metric(m, "Critical open risks")).toBe(await n(`select count(*)::int n from findings where workspace_id = $1 and severity = 'critical' and status not in ('closed','false_positive','validated')`, [f.ws]));
    expect(metric(m, "Open evidence gaps")).toBe(await n(`select count(*)::int n from evidence_gaps where workspace_id = $1 and status = 'open'`, [f.ws]));
    const withEv = await n(`select count(*)::int n from entities e where workspace_id = $1 and exists (select 1 from entity_evidence x where x.entity_id = e.id)`, [f.ws]);
    const total = await n(`select count(*)::int n from entities where workspace_id = $1`, [f.ws]);
    expect(metric(m, "Evidence coverage")).toBe(`${Math.round((withEv / total) * 1000) / 10}%`);
    expect(JSON.stringify(m)).not.toContain("Isolated critical exposure");
    expect(m.findings!.length).toBe(metric(m, "Open risks"));
  });

  it("inventory, application, platform, assessment, coverage, engineering, dependency, incident, roadmap and audit numbers match", async () => {
    expect(tableOf(models.get("estate_inventory")!, "entities").rows.length).toBe(await n(`select count(*)::int n from entities where workspace_id = $1`, [f.ws]));
    const apps = tableOf(models.get("application_security")!, "applications");
    expect(apps.rows.length).toBe(4);
    expect(apps.rows.find((r) => r.name === "Customer Portal")!.critical).toBe(1);
    expect(tableOf(models.get("platform_security")!, "infrastructure").rows.find((r) => r.name === "Shared Dispatcher DSP-01")!.dependents).toBe(15); // 3 apps + 12 sites (the CDN routes_to the dispatcher, so the dispatcher depends on it)
    const assess = models.get("assessment")!;
    expect(metric(assess, "Controls")).toBe(3);
    expect(metric(assess, "Fail")).toBe(1);
    expect(metric(assess, "Without evidence")).toBe(2);
    expect(metric(models.get("evidence_coverage")!, "Open evidence gaps")).toBe(1);
    expect(metric(models.get("engineering_health")!, "Open")).toBe(await n(`select count(*)::int n from tech_debt where workspace_id = $1 and status not in ('done','wont_fix')`, [f.ws]));
    expect(metric(models.get("dependency")!, "Known CVEs")).toBe(1);
    const inc = models.get("incident_impact")!;
    expect(metric(inc, "Verified applications")).toBe(3);
    expect(metric(inc, "Websites (verified + potential)")).toBe(12);
    expect(metric(inc, "Missing recovery procedures")).toBe(1);
    expect(tableOf(models.get("remediation_roadmap")!, "roadmap").rows.length).toBe(await n(`select count(*)::int n from roadmap_items where workspace_id = $1`, [f.ws]));
    const auditModel = models.get("audit")!;
    expect(metric(auditModel, "Audit events")).toBe(await n(`select count(*)::int n from audit_log where workspace_id = $1 and created_at > now() - interval '90 days' and created_at <= $2`, [f.ws, auditModel.generatedAt]));
  });

  it("exports every format with valid output", async () => {
    for (const [kind, model] of models) {
      for (const format of EXPORT_FORMATS) {
        const sarifCapable = REPORT_KINDS.find((k) => k.kind === kind)!.sarif;
        if (format === "sarif" && !sarifCapable) { await expect(exportReport(model, format)).rejects.toMatchObject({ status: 400 }); continue; }
        const file = await exportReport(model, format);
        expect(file.fileName.endsWith(`.${format}`)).toBe(true);
        if (format === "pdf") expect((file.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
        if (format === "html") { expect(String(file.body)).toMatch(/^<!doctype html>/); expect(String(file.body)).toContain(model.title); expect(String(file.body)).not.toMatch(/<script src=|<link [^>]*href=/); }
        if (format === "json") expect(JSON.parse(String(file.body)).kind).toBe(kind);
        if (format === "csv") { const lines = String(file.body).trim().split("\r\n"); expect(lines.length).toBeGreaterThanOrEqual(1); }
        if (format === "xlsx") {
          const wb = new ExcelJS.Workbook();
          await wb.xlsx.load(file.body as any);
          const tables = model.sections.flatMap((s) => s.tables ?? []);
          expect(wb.worksheets.length).toBe(1 + tables.length);
          if (tables[0]) {
            const sheet = wb.worksheets[1];
            expect(sheet.getRow(1).getCell(1).value).toBe(tables[0].columns[0].label);
            expect(sheet.getRow(1).font?.bold).toBe(true);
            expect(sheet.actualRowCount).toBe(1 + tables[0].rows.length);
          }
        }
        if (format === "sarif") {
          const s = JSON.parse(String(file.body));
          expect(s.version).toBe("2.1.0");
          expect(s.$schema).toMatch(/sarif-2\.1\.0/);
          expect(s.runs[0].tool.driver.name).toBe("STRATUM");
          expect(s.runs[0].results.length).toBe(model.findings!.length);
          for (const r of s.runs[0].results) {
            expect(["error", "warning", "note"]).toContain(r.level);
            expect(s.runs[0].tool.driver.rules[r.ruleIndex].id).toBe(r.ruleId);
            expect(r.locations[0].physicalLocation.artifactLocation.uri).toBeTruthy();
          }
        }
      }
    }
    const csv = String((await exportReport(models.get("estate_inventory")!, "csv")).body).split("\r\n");
    expect(csv.length - 2).toBe(tableOf(models.get("estate_inventory")!, "entities").rows.length);
    const sarif = JSON.parse(String((await exportReport(models.get("dependency")!, "sarif")).body));
    expect(sarif.runs[0].results.some((r: any) => r.ruleId === "CVE-2021-44228")).toBe(true);
  });

  it("neutralises spreadsheet formula injection in exports", async () => {
    await q(`update entities set name = '=HYPERLINK("http://evil")' where id = $1`, [f.entities["internal-wiki"]]);
    const { model } = await generateSnapshot(f.analyst, "estate_inventory");
    const csv = String((await exportReport(model, "csv")).body);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    const html = String((await exportReport(model, "html")).body);
    expect(html).not.toContain('<a href="http://evil"');
    await q(`update entities set name = 'Internal Wiki' where id = $1`, [f.entities["internal-wiki"]]);
  });
});
