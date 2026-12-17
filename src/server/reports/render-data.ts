// Excel (exceljs), CSV and SARIF 2.1.0 renderers.
import ExcelJS from "exceljs";
import type { ReportModel, ReportTable, CellValue } from "./model";

/** Neutralise spreadsheet formula injection for untrusted text cells. */
export function safeCell(v: CellValue): CellValue {
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
  return v;
}

export async function renderXlsx(m: ReportModel): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "STRATUM"; wb.created = new Date(m.generatedAt); wb.title = m.title;
  const summary = wb.addWorksheet("Summary", { views: [{ showGridLines: false }] });
  summary.columns = [{ width: 38 }, { width: 28 }, { width: 50 }];
  summary.addRow([m.title]).font = { bold: true, size: 16 };
  summary.addRow([`${m.workspace} · ${m.subtitle}`]).font = { color: { argb: "FF5D6472" } };
  summary.addRow([`Generated ${m.generatedAt}${m.generatedBy ? ` by ${m.generatedBy}` : ""} — computed from the STRATUM database`]).font = { color: { argb: "FF7D8390" }, size: 9 };
  for (const n of m.notes) summary.addRow([n]);
  summary.addRow([]);
  const h = summary.addRow(["Metric", "Value", "Note"]);
  h.font = { bold: true, color: { argb: "FFFFFFFF" } };
  h.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4F46E5" } }; });
  for (const x of m.metrics) summary.addRow([x.label, x.value, x.hint ?? ""]);
  if (m.citations.length) {
    summary.addRow([]);
    summary.addRow(["Source references"]).font = { bold: true };
    for (const c of m.citations) summary.addRow([c.fileName, c.locatorLabel, safeCell(c.snippet)]);
  }

  const used = new Set(["Summary"]);
  const sheetName = (title: string) => {
    let base = title.replace(/[\\/?*[\]:]/g, " ").slice(0, 28).trim() || "Table";
    let name = base, i = 2;
    while (used.has(name.toLowerCase()) || used.has(name)) name = `${base.slice(0, 26)} ${i++}`;
    used.add(name.toLowerCase()); used.add(name);
    return name;
  };
  const tables: ReportTable[] = m.sections.flatMap((s) => s.tables ?? []);
  for (const tb of tables) {
    const ws = wb.addWorksheet(sheetName(tb.title), { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = tb.columns.map((c) => ({ header: c.label, key: c.key, width: Math.min(60, Math.max(10, c.label.length + 2, ...tb.rows.slice(0, 200).map((r) => String(r[c.key] ?? "").length + 2))) }));
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: "FF141A26" } };
    header.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8E7FD" } }; cell.border = { bottom: { style: "thin", color: { argb: "FF4F46E5" } } }; });
    for (const r of tb.rows) ws.addRow(Object.fromEntries(tb.columns.map((c) => [c.key, c.type === "number" || c.type === "percent" ? (r[c.key] == null ? null : Number(r[c.key])) : safeCell(r[c.key] ?? null)])));
    if (tb.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: tb.columns.length } };
    if (tb.truncatedFrom) ws.addRow([`Truncated: ${tb.rows.length} of ${tb.truncatedFrom} rows. Use the JSON export for the full dataset.`]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function renderCsv(m: ReportModel): string {
  const tables = m.sections.flatMap((s) => s.tables ?? []);
  const tb = tables.find((x) => x.id === m.mainTableId) ?? tables[0];
  if (!tb) return "message\r\nThis report has no tabular data.\r\n";
  const q = (v: CellValue) => { const s = String(safeCell(v) ?? ""); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [tb.columns.map((c) => q(c.label)).join(","), ...tb.rows.map((r) => tb.columns.map((c) => q(r[c.key] ?? null)).join(","))].join("\r\n") + "\r\n";
}

const SARIF_LEVEL: Record<string, "error" | "warning" | "note"> = { critical: "error", high: "error", medium: "warning", low: "note", info: "note" };
const SECURITY_SEVERITY: Record<string, string> = { critical: "9.5", high: "8.0", medium: "5.5", low: "3.0", info: "1.0" };

export function renderSarif(m: ReportModel, version: string) {
  const findings = m.findings ?? [];
  const ruleIds = new Map<string, number>();
  const rules: any[] = [];
  for (const f of findings) {
    const id = f.cve ?? `stratum/${f.domain}/${f.ref}`;
    if (ruleIds.has(id)) continue;
    ruleIds.set(id, rules.length);
    rules.push({
      id, name: f.title.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 80) || f.ref,
      shortDescription: { text: f.title }, fullDescription: { text: f.description || f.title },
      ...(f.remediation ? { help: { text: f.remediation } } : {}),
      properties: { tags: ["security", f.domain, ...(f.cve ? ["cve"] : [])], "security-severity": SECURITY_SEVERITY[f.severity] ?? "5.0" },
      defaultConfiguration: { level: SARIF_LEVEL[f.severity] ?? "warning" },
    });
  }
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "STRATUM", fullName: "STRATUM Enterprise Security & Intelligence Platform", version, informationUri: "https://stratum.local/docs", rules } },
      automationDetails: { id: `${m.kind}/${m.generatedAt}` },
      properties: { workspace: m.workspace, report: m.title, generatedAt: m.generatedAt },
      results: findings.map((f) => {
        const id = f.cve ?? `stratum/${f.domain}/${f.ref}`;
        return {
          ruleId: id, ruleIndex: ruleIds.get(id), level: SARIF_LEVEL[f.severity] ?? "warning",
          message: { text: `${f.ref}: ${f.title}${f.entities.length ? ` (affects ${f.entities.join(", ")})` : ""}` },
          locations: (f.locations.length ? f.locations : [{ fileName: "estate", locator: {}, locatorLabel: "", snippet: "" }]).map((l) => ({
            physicalLocation: { artifactLocation: { uri: encodeURI(l.fileName) }, ...(typeof (l.locator as any).page === "number" || typeof (l.locator as any).row === "number" ? { region: { startLine: Number((l.locator as any).row ?? (l.locator as any).page), ...(l.snippet ? { snippet: { text: l.snippet } } : {}) } } : l.snippet ? { region: { snippet: { text: l.snippet } } } : {}) },
            ...(l.locatorLabel ? { message: { text: l.locatorLabel } } : {}),
          })),
          partialFingerprints: { stratumFindingId: f.id },
          properties: { ref: f.ref, severity: f.severity, status: f.status, sourceKind: f.sourceKind, confidence: f.confidence, ...(f.cve ? { cve: f.cve } : {}), affectedEntities: f.entities },
        };
      }),
    }],
  };
}
