import fs from "node:fs";
import path from "node:path";
import { q, one } from "../db";
import { audit } from "../audit";
import { HttpError, type SessionUser } from "../auth";
import { buildReport, SHARED_INFRA } from "./builders";
import { renderHtml } from "./render-html";
import { renderPdf } from "./render-pdf";
import { renderCsv, renderSarif, renderXlsx } from "./render-data";
import { REPORT_KINDS, type ExportFormat, type ReportKind, type ReportModel } from "./model";

export { REPORT_KINDS };

export function appVersion(): string {
  try { return JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8")).version ?? "0.0.0"; } catch { return "0.0.0"; }
}

export async function generateSnapshot(user: SessionUser, kind: ReportKind, params: Record<string, unknown> = {}) {
  const model = await buildReport(user.workspaceId, kind, params, user);
  const row = await one<{ id: string; created_at: string }>(`insert into report_snapshots(workspace_id, kind, title, params, data, created_by) values ($1,$2,$3,$4,$5,$6) returning id, created_at`,
    [user.workspaceId, kind, `${model.title}${model.subtitle && model.subtitle !== REPORT_KINDS.find((k) => k.kind === kind)!.purpose ? ` — ${model.subtitle}` : ""}`, JSON.stringify(model.params), JSON.stringify(model), user.id]);
  await audit({ workspaceId: user.workspaceId, userId: user.id, action: "report.generated", targetType: "report_snapshot", targetId: row!.id, details: { kind, params: model.params } });
  return { id: row!.id, createdAt: row!.created_at, model };
}

export async function listSnapshots(workspaceId: string, limit = 50) {
  return q<any>(`select s.id, s.kind, s.title, s.params, s.created_at, u.name as created_by,
      jsonb_array_length(coalesce(s.data->'findings', '[]'::jsonb)) as findings
     from report_snapshots s left join users u on u.id = s.created_by where s.workspace_id = $1 order by s.created_at desc limit $2`, [workspaceId, limit]);
}

export async function getSnapshot(workspaceId: string, id: string): Promise<{ id: string; model: ReportModel; created_at: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "Report not found.");
  const row = await one<any>(`select id, data, created_at from report_snapshots where id = $1 and workspace_id = $2`, [id, workspaceId]);
  if (!row) throw new HttpError(404, "Report not found.");
  return { id: row.id, model: row.data, created_at: row.created_at };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

export async function exportReport(model: ReportModel, format: ExportFormat): Promise<{ body: Buffer | string; contentType: string; fileName: string }> {
  const base = `stratum-${slug(model.kind)}-${model.generatedAt.slice(0, 10)}`;
  switch (format) {
    case "html": return { body: renderHtml(model), contentType: "text/html; charset=utf-8", fileName: `${base}.html` };
    case "pdf": return { body: await renderPdf(model), contentType: "application/pdf", fileName: `${base}.pdf` };
    case "xlsx": return { body: await renderXlsx(model), contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName: `${base}.xlsx` };
    case "csv": return { body: renderCsv(model), contentType: "text/csv; charset=utf-8", fileName: `${base}.csv` };
    case "json": return { body: JSON.stringify(model, null, 2), contentType: "application/json; charset=utf-8", fileName: `${base}.json` };
    case "sarif": {
      if (!REPORT_KINDS.find((k) => k.kind === model.kind)?.sarif) throw new HttpError(400, "SARIF export applies to security findings reports (executive summary, application, platform and dependency reports).");
      return { body: JSON.stringify(renderSarif(model, appVersion()), null, 2), contentType: "application/sarif+json; charset=utf-8", fileName: `${base}.sarif` };
    }
    default: throw new HttpError(400, `Unsupported export format: ${format}`);
  }
}

export function downloadResponse(file: { body: Buffer | string; contentType: string; fileName: string }, inline = false): Response {
  const body = typeof file.body === "string" ? file.body : new Uint8Array(file.body);
  return new Response(body, {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${file.fileName}"`,
      "cache-control": "no-store",
      ...(file.contentType.startsWith("text/html") ? { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-popups" } : {}),
    },
  });
}

/** Parameter choices for the report catalog (applications, shared infrastructure, framework versions + sections). */
export async function reportOptions(workspaceId: string) {
  const [applications, infrastructure, frameworks, sections] = await Promise.all([
    q<any>(`select id, name from entities where workspace_id = $1 and type = 'application' order by name limit 500`, [workspaceId]),
    q<any>(`select e.id, e.name, e.type, (select count(*)::int from relationships r where r.workspace_id = $1 and (r.target_id = e.id or r.source_id = e.id)) as links
       from entities e where e.workspace_id = $1 and e.type = any($2::text[]) order by links desc, e.name limit 200`, [workspaceId, SHARED_INFRA]),
    q<any>(`select v.id, f.name, v.version_no, v.status from framework_versions v join frameworks f on f.id = v.framework_id where v.workspace_id = $1 order by f.name, v.version_no desc`, [workspaceId]),
    q<any>(`select id, framework_version_id, original_id, title, parent_id from framework_sections where workspace_id = $1 order by framework_version_id, ordinal`, [workspaceId]),
  ]);
  return { applications, infrastructure, frameworks: frameworks.map((f) => ({ ...f, sections: sections.filter((s) => s.framework_version_id === f.id).map(({ framework_version_id, ...s }) => s) })) };
}
