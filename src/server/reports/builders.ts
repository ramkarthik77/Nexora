// Report builders: every number comes from a query against the workspace's records at generation time.
import { q, one } from "../db";
import { HttpError } from "../auth";
import { ENTITY_TYPES, ENTITY_TYPE_LABELS, OUTCOME_LABELS, SEVERITIES, type ControlOutcome, type EntityType } from "@/lib/domain";
import { snippet } from "../ai/safety";
import { computeImpact, dependentCounts, loadGraph } from "../ai/graph";
import { controlCitations, entityCitations, findingCitations, mergeCitations } from "../ai/citations";
import { listRoadmap, planRoadmap, phaseWindows } from "../roadmap";
import { REPORT_KINDS, type CellValue, type ReportKind, type ReportModel, type ReportSection, type ReportTable, type SarifFinding } from "./model";

const MAX_ROWS = 5000;
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const typeLabel = (t: string) => ENTITY_TYPE_LABELS[t as EntityType] ?? t;
const iso = (d: any) => (d ? new Date(d).toISOString().slice(0, 10) : null);

function table(id: string, title: string, columns: ReportTable["columns"], rows: Record<string, CellValue>[], note?: string): ReportTable {
  return { id, title, columns, rows: rows.slice(0, MAX_ROWS), note, ...(rows.length > MAX_ROWS ? { truncatedFrom: rows.length } : {}) };
}

export const SHARED_INFRA = ["dispatcher", "cdn", "waf", "hosting", "dns_zone", "load_balancer", "platform", "certificate", "aem_tier", "environment"];
const OPEN_FINDING = `f.duplicate_of is null and f.status not in ('closed','false_positive','validated')`;

async function openFindings(ws: string, extraWhere = "", params: unknown[] = []) {
  return q<any>(`select f.id, f.ref, f.title, f.description, f.severity, f.status, f.source_kind, f.domain, f.cve, f.owner, f.confidence, f.remediation, f.sla_due_at, f.first_seen_at,
      coalesce((select string_agg(e.name, ', ' order by e.name) from finding_entities fe join entities e on e.id = fe.entity_id and e.workspace_id = $1 where fe.finding_id = f.id), '') as affected,
      (select count(*)::int from finding_evidence x where x.finding_id = f.id) as evidence
     from findings f where f.workspace_id = $1 and ${OPEN_FINDING} ${extraWhere}
     order by array_position(array['critical','high','medium','low','info'], f.severity), f.ref`, [ws, ...params]);
}

async function sarifFindings(ws: string, rows: any[]): Promise<SarifFinding[]> {
  const cites = await findingCitations(ws, rows.map((r) => r.id), 3);
  return rows.map((r) => ({
    id: r.id, ref: r.ref, title: r.title, description: r.description, severity: r.severity, domain: r.domain, cve: r.cve, status: r.status, sourceKind: r.source_kind,
    remediation: r.remediation, confidence: Number(r.confidence), entities: r.affected ? String(r.affected).split(", ") : [],
    locations: cites.filter((c) => c.findingId === r.id).map((c) => ({ fileName: c.fileName, locator: c.locator, locatorLabel: c.locatorLabel, snippet: c.snippet })),
  }));
}

const findingColumns: ReportTable["columns"] = [
  { key: "ref", label: "Ref" }, { key: "title", label: "Title" }, { key: "severity", label: "Severity", type: "severity" }, { key: "status", label: "Status", type: "status" },
  { key: "source", label: "Source" }, { key: "domain", label: "Domain" }, { key: "cve", label: "CVE" }, { key: "owner", label: "Owner" }, { key: "affected", label: "Affected entities" },
  { key: "sla", label: "SLA due", type: "date" }, { key: "evidence", label: "Evidence", type: "number" },
];
const findingRow = (f: any) => ({ ref: f.ref, title: f.title, severity: f.severity, status: f.status, source: f.source_kind.replace(/_/g, " "), domain: f.domain, cve: f.cve, owner: f.owner ?? "Unassigned", affected: f.affected, sla: iso(f.sla_due_at), evidence: f.evidence });

function severityBars(rows: any[]) {
  return SEVERITIES.map((s) => ({ label: s[0].toUpperCase() + s.slice(1), value: rows.filter((r) => r.severity === s).length, tone: s }));
}

// ─────────────────────────────────────────────────────────────────────────────
async function executiveSummary(ws: string): Promise<Partial<ReportModel>> {
  const [types, evidenceCov, findings, gaps, controls, roadmap, docs] = await Promise.all([
    q<any>(`select type, count(*)::int n, count(*) filter (where verification_status = 'confirmed')::int confirmed from entities where workspace_id = $1 and verification_status <> 'stale' group by type`, [ws]),
    one<any>(`select count(*)::int total, count(*) filter (where exists (select 1 from entity_evidence x where x.entity_id = e.id))::int with_evidence from entities e where e.workspace_id = $1`, [ws]),
    openFindings(ws),
    q<any>(`select gap_type, severity, count(*)::int n from evidence_gaps where workspace_id = $1 and status = 'open' group by gap_type, severity order by n desc`, [ws]),
    q<any>(`select f.name as framework, v.version_no, v.id,
        (select count(*)::int from controls c where c.framework_version_id = v.id) as controls,
        (select count(distinct m.control_id)::int from control_mappings m join controls c on c.id = m.control_id where c.framework_version_id = v.id and m.status in ('approved','proposed')) as with_evidence,
        (select json_object_agg(o, n) from (select r.outcome o, count(*)::int n from control_results r where r.assessment_id = (select id from assessments a where a.framework_version_id = v.id and a.workspace_id = $1 order by a.created_at desc limit 1) group by r.outcome) t) as outcomes
       from framework_versions v join frameworks f on f.id = v.framework_id where v.workspace_id = $1 and v.status = 'active' order by f.name`, [ws]),
    q<any>(`select phase, count(*)::int n from roadmap_items where workspace_id = $1 group by phase`, [ws]),
    one<any>(`select count(*)::int total, count(*) filter (where processing_status = 'parsed')::int parsed from documents where workspace_id = $1 and status = 'active'`, [ws]),
  ]);
  const count = (...t: string[]) => types.filter((x) => t.includes(x.type)).reduce((s, x) => s + x.n, 0);
  const crit = findings.filter((f) => f.severity === "critical").length;
  const totalControls = controls.reduce((s, c) => s + c.controls, 0);
  const evControls = controls.reduce((s, c) => s + c.with_evidence, 0);
  const w = phaseWindows();
  const categories = new Map<string, number>();
  for (const t of types) { const c = ENTITY_TYPES[t.type as EntityType] ?? "Other"; categories.set(c, (categories.get(c) ?? 0) + t.n); }
  return {
    metrics: [
      { label: "Applications", value: count("application") },
      { label: "Websites & domains", value: count("website", "domain") },
      { label: "Open risks", value: findings.length, tone: findings.length ? "high" : "ok" },
      { label: "Critical open risks", value: crit, tone: crit ? "critical" : "ok" },
      { label: "Evidence coverage", value: `${pct(evidenceCov.with_evidence, evidenceCov.total)}%`, hint: `${evidenceCov.with_evidence} of ${evidenceCov.total} entities have source evidence` },
      { label: "Controls with evidence", value: `${pct(evControls, totalControls)}%`, hint: `${evControls} of ${totalControls} controls` },
      { label: "Open evidence gaps", value: gaps.reduce((s, g) => s + g.n, 0), tone: gaps.length ? "medium" : "ok" },
      { label: "Documents processed", value: `${docs.parsed} / ${docs.total}` },
    ],
    sections: [
      { id: "risk", title: "Risk overview", description: "Open findings (not closed, validated or false positive), by severity.", bars: { title: "Open findings by severity", items: severityBars(findings) },
        tables: [table("top_risks", "Top open risks", findingColumns, findings.slice(0, 15).map(findingRow))] },
      { id: "estate", title: "Estate", tables: [table("estate_categories", "Inventory by category", [{ key: "category", label: "Category" }, { key: "count", label: "Entities", type: "number" }], [...categories.entries()].sort((a, b) => b[1] - a[1]).map(([category, n]) => ({ category, count: n })))] },
      { id: "assessments", title: "Assessments", tables: [table("frameworks", "Framework results (latest assessment)", [
        { key: "framework", label: "Framework" }, { key: "version", label: "Version", type: "number" }, { key: "controls", label: "Controls", type: "number" }, { key: "evidence", label: "With evidence", type: "percent" },
        { key: "pass", label: "Pass", type: "number" }, { key: "fail", label: "Fail", type: "number" }, { key: "partial", label: "Partial", type: "number" }, { key: "open", label: "Not decided", type: "number" },
      ], controls.map((c) => { const o = c.outcomes ?? {}; const decided = (o.pass ?? 0) + (o.fail ?? 0) + (o.partial ?? 0) + (o.not_applicable ?? 0); return { framework: c.framework, version: c.version_no, controls: c.controls, evidence: pct(c.with_evidence, c.controls), pass: o.pass ?? 0, fail: o.fail ?? 0, partial: o.partial ?? 0, open: c.controls - decided }; }))] },
      { id: "gaps", title: "Evidence gaps", tables: [table("gap_types", "Open evidence gaps by type", [{ key: "gap", label: "Gap type" }, { key: "severity", label: "Severity", type: "severity" }, { key: "count", label: "Open", type: "number" }], gaps.map((g) => ({ gap: g.gap_type.replace(/_/g, " "), severity: g.severity, count: g.n })))] },
      { id: "roadmap", title: "Remediation roadmap", description: roadmap.length ? undefined : "The roadmap has not been generated yet (Reports → Remediation roadmap).",
        tables: [table("roadmap_phases", "Roadmap items by phase", [{ key: "phase", label: "Phase" }, { key: "theme", label: "Theme" }, { key: "count", label: "Items", type: "number" }], (["immediate", "q1", "q2", "q3", "q4"] as const).map((p) => ({ phase: w[p].label, theme: w[p].theme, count: roadmap.find((r) => r.phase === p)?.n ?? 0 })))] },
    ],
    mainTableId: "top_risks",
    findings: await sarifFindings(ws, findings),
    citations: await findingCitations(ws, findings.slice(0, 10).map((f) => f.id), 1),
  };
}

async function estateInventory(ws: string): Promise<Partial<ReportModel>> {
  const rows = await q<any>(`select e.id, e.name, e.type, e.verification_status, e.first_seen_at, e.last_seen_at, e.attributes,
      (select count(*)::int from entity_evidence x where x.entity_id = e.id) as evidence,
      (select count(*)::int from relationships r where r.workspace_id = $1 and (r.source_id = e.id or r.target_id = e.id)) as relationships
     from entities e where e.workspace_id = $1 order by e.type, e.name`, [ws]);
  const by = (s: string) => rows.filter((r) => r.verification_status === s).length;
  const byType = new Map<string, number>();
  for (const r of rows) byType.set(r.type, (byType.get(r.type) ?? 0) + 1);
  return {
    metrics: [{ label: "Entities", value: rows.length }, { label: "Confirmed", value: by("confirmed"), tone: "ok" }, { label: "Proposed", value: by("proposed") }, { label: "Conflicting", value: by("conflicting"), tone: by("conflicting") ? "high" : "ok" }, { label: "Stale", value: by("stale") }, { label: "Without evidence", value: rows.filter((r) => !r.evidence).length, tone: rows.some((r) => !r.evidence) ? "medium" : "ok" }],
    sections: [
      { id: "types", title: "Entity types", tables: [table("types", "Entities by type", [{ key: "category", label: "Category" }, { key: "type", label: "Type" }, { key: "count", label: "Entities", type: "number" }], [...byType.entries()].map(([t, n]) => ({ category: ENTITY_TYPES[t as EntityType] ?? "Other", type: typeLabel(t), count: n })).sort((a, b) => String(a.category).localeCompare(String(b.category))))] },
      { id: "inventory", title: "Inventory", tables: [table("entities", "All entities", [
        { key: "name", label: "Name" }, { key: "type", label: "Type" }, { key: "category", label: "Category" }, { key: "status", label: "Verification", type: "status" }, { key: "owner", label: "Owner" },
        { key: "evidence", label: "Evidence", type: "number" }, { key: "relationships", label: "Relationships", type: "number" }, { key: "first_seen", label: "First seen", type: "date" }, { key: "last_seen", label: "Last seen", type: "date" },
      ], rows.map((r) => ({ name: r.name, type: typeLabel(r.type), category: ENTITY_TYPES[r.type as EntityType] ?? "Other", status: r.verification_status, owner: r.attributes?.owner ?? r.attributes?.business_owner ?? null, evidence: r.evidence, relationships: r.relationships, first_seen: iso(r.first_seen_at), last_seen: iso(r.last_seen_at) })))] },
    ],
    mainTableId: "entities",
    citations: await entityCitations(ws, rows.slice(0, 10).map((r) => r.id), 1),
  };
}

async function applicationSecurity(ws: string, params: { entityId?: string }): Promise<Partial<ReportModel>> {
  const apps = await q<any>(`select id, name, attributes, verification_status from entities where workspace_id = $1 and type = 'application' and verification_status <> 'stale' ${params.entityId ? "and id = $2" : ""} order by name`, params.entityId ? [ws, params.entityId] : [ws]);
  if (params.entityId && !apps.length) throw new HttpError(404, "Application not found in this workspace.");
  const appIds = apps.map((a) => a.id);
  // Findings on the application itself or on anything it directly relates to.
  const links = await q<any>(`select distinct a.id as app_id, f.id as finding_id from entities a
     join relationships r on r.workspace_id = $1 and (r.source_id = a.id or r.target_id = a.id)
     join finding_entities fe on fe.entity_id in (a.id, r.source_id, r.target_id)
     join findings f on f.id = fe.finding_id and f.workspace_id = $1 and ${OPEN_FINDING}
     where a.id = any($2::uuid[])
     union select fe.entity_id, f.id from finding_entities fe join findings f on f.id = fe.finding_id and f.workspace_id = $1 and ${OPEN_FINDING} where fe.entity_id = any($2::uuid[])`, [ws, appIds]);
  const findings = await openFindings(ws, `and f.id = any($2::uuid[])`, [[...new Set(links.map((l) => l.finding_id))]]);
  const gaps = await q<any>(`select entity_id, count(*)::int n from evidence_gaps where workspace_id = $1 and status = 'open' and entity_id = any($2::uuid[]) group by entity_id`, [ws, appIds]);
  const fById = new Map(findings.map((f) => [f.id, f]));
  const appRows = apps.map((a) => {
    const fs = links.filter((l) => l.app_id === a.id).map((l) => fById.get(l.finding_id)).filter(Boolean);
    const c = (s: string) => fs.filter((f: any) => f.severity === s).length;
    return { name: a.name, criticality: a.attributes?.criticality ?? null, owner: a.attributes?.owner ?? null, status: a.verification_status, critical: c("critical"), high: c("high"), medium: c("medium"), low: c("low"), gaps: gaps.find((g) => g.entity_id === a.id)?.n ?? 0 };
  });
  const findingApps = new Map<string, string[]>();
  for (const l of links) { const n = apps.find((a) => a.id === l.app_id)!.name; findingApps.set(l.finding_id, [...(findingApps.get(l.finding_id) ?? []), n]); }
  return {
    subtitle: params.entityId ? apps[0].name : `${apps.length} applications`,
    metrics: [{ label: "Applications", value: apps.length }, { label: "Open findings", value: findings.length, tone: findings.length ? "high" : "ok" }, { label: "Critical", value: findings.filter((f) => f.severity === "critical").length, tone: "critical" }, { label: "Applications with critical/high risk", value: appRows.filter((r) => r.critical + r.high > 0).length }],
    sections: [
      { id: "apps", title: "Applications", tables: [table("applications", "Risk by application", [
        { key: "name", label: "Application" }, { key: "criticality", label: "Business criticality" }, { key: "owner", label: "Owner" }, { key: "status", label: "Verification", type: "status" },
        { key: "critical", label: "Critical", type: "number" }, { key: "high", label: "High", type: "number" }, { key: "medium", label: "Medium", type: "number" }, { key: "low", label: "Low", type: "number" }, { key: "gaps", label: "Evidence gaps", type: "number" },
      ], appRows)] },
      { id: "findings", title: "Findings", description: "Open findings on the application or on infrastructure/components it directly relates to.", bars: { title: "By severity", items: severityBars(findings) },
        tables: [table("app_findings", "Application findings", [...findingColumns, { key: "applications", label: "Applications" }], findings.map((f) => ({ ...findingRow(f), applications: (findingApps.get(f.id) ?? []).join(", ") })))] },
    ],
    mainTableId: "applications",
    findings: await sarifFindings(ws, findings),
    citations: mergeCitations([await entityCitations(ws, appIds.slice(0, 10), 1), await findingCitations(ws, findings.slice(0, 8).map((f) => f.id), 1)]),
  };
}

async function platformSecurity(ws: string): Promise<Partial<ReportModel>> {
  const g = await loadGraph(ws);
  const counts = dependentCounts(g);
  const infra = g.nodeList.filter((n) => SHARED_INFRA.includes(n.type));
  const ids = infra.map((n) => n.id);
  const [findings, obs, evals] = await Promise.all([
    openFindings(ws, `and exists (select 1 from finding_entities fe where fe.finding_id = f.id and fe.entity_id = any($2::uuid[]))`, [ids]),
    q<any>(`select o.entity_id, e.name, o.contract, o.observed, o.observed_at from observations o join entities e on e.id = o.entity_id where o.workspace_id = $1 order by o.contract, e.name`, [ws]),
    q<any>(`select p.name as policy, p.key, p.version, p.severity, e.name as entity, pe.verdict, pe.evaluated_at from policy_evaluations pe join control_policies p on p.id = pe.policy_id join observations o on o.id = pe.observation_id join entities e on e.id = o.entity_id where pe.workspace_id = $1 order by pe.verdict, p.name, e.name`, [ws]),
  ]);
  const fByEntity = new Map<string, any[]>();
  const fe = await q<any>(`select finding_id, entity_id from finding_entities where finding_id = any($1::uuid[])`, [findings.map((f) => f.id)]);
  for (const x of fe) fByEntity.set(x.entity_id, [...(fByEntity.get(x.entity_id) ?? []), findings.find((f) => f.id === x.finding_id)]);
  const worst = (fs: any[]) => SEVERITIES.find((s) => fs.some((f) => f.severity === s)) ?? null;
  return {
    metrics: [{ label: "Shared infrastructure components", value: infra.length }, { label: "Open platform findings", value: findings.length, tone: findings.length ? "high" : "ok" }, { label: "Policy violations", value: evals.filter((e) => e.verdict === "violation").length, tone: evals.some((e) => e.verdict === "violation") ? "critical" : "ok" }, { label: "Unknown policy verdicts", value: evals.filter((e) => e.verdict === "unknown").length }],
    sections: [
      { id: "infra", title: "Shared infrastructure", tables: [table("infrastructure", "Components and their dependents", [
        { key: "name", label: "Component" }, { key: "type", label: "Type" }, { key: "status", label: "Verification", type: "status" }, { key: "dependents", label: "Direct dependents", type: "number" }, { key: "findings", label: "Open findings", type: "number" }, { key: "worst", label: "Worst severity", type: "severity" },
      ], infra.sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0)).map((n) => ({ name: n.name, type: typeLabel(n.type), status: n.verification_status, dependents: counts.get(n.id) ?? 0, findings: (fByEntity.get(n.id) ?? []).length, worst: worst(fByEntity.get(n.id) ?? []) })))] },
      { id: "observations", title: "Observed conditions", description: "Observations from shared assessment contracts, kept separate from policy verdicts.", tables: [table("observations", "Observations", [{ key: "entity", label: "Entity" }, { key: "contract", label: "Contract" }, { key: "observed", label: "Observed" }, { key: "at", label: "Observed at", type: "date" }], obs.map((o) => ({ entity: o.name, contract: o.contract, observed: JSON.stringify(o.observed), at: iso(o.observed_at) })))] },
      { id: "policies", title: "Policy verdicts", tables: [table("policy_verdicts", "Versioned policy evaluations", [{ key: "policy", label: "Policy" }, { key: "version", label: "Version", type: "number" }, { key: "entity", label: "Entity" }, { key: "verdict", label: "Verdict", type: "status" }, { key: "severity", label: "Severity", type: "severity" }], evals.map((e) => ({ policy: e.policy, version: e.version, entity: e.entity, verdict: e.verdict, severity: e.severity })))] },
      { id: "findings", title: "Platform findings", bars: { title: "By severity", items: severityBars(findings) }, tables: [table("platform_findings", "Findings on shared infrastructure", findingColumns, findings.map(findingRow))] },
    ],
    mainTableId: "infrastructure",
    findings: await sarifFindings(ws, findings),
    citations: mergeCitations([await entityCitations(ws, infra.slice(0, 10).map((n) => n.id), 1), await findingCitations(ws, findings.slice(0, 8).map((f) => f.id), 1)]),
  };
}

async function assessmentReport(ws: string, params: { frameworkVersionId?: string; sectionId?: string }): Promise<Partial<ReportModel>> {
  const versions = await q<any>(`select v.id, v.version_no, v.status, f.name, f.key from framework_versions v join frameworks f on f.id = v.framework_id
     where v.workspace_id = $1 ${params.frameworkVersionId ? "and v.id = $2" : "and v.status = 'active'"} order by f.name`, params.frameworkVersionId ? [ws, params.frameworkVersionId] : [ws]);
  if (params.frameworkVersionId && !versions.length) throw new HttpError(404, "Framework version not found in this workspace.");
  const sections: ReportSection[] = [];
  const metrics = { controls: 0, pass: 0, fail: 0, noEvidence: 0, undecided: 0 };
  let firstControlsId: string | null = null;
  const citeControls: string[] = [];
  for (const v of versions) {
    const assessment = await one<any>(`select id, name, created_at from assessments where workspace_id = $1 and framework_version_id = $2 order by created_at desc limit 1`, [ws, v.id]);
    const secParams: unknown[] = [ws, v.id, assessment?.id ?? null];
    let secFilter = "";
    if (params.sectionId) { secParams.push(params.sectionId); secFilter = `and c.section_id in (with recursive sub as (select id, 0 as lvl from framework_sections where id = $4 and workspace_id = $1 and framework_version_id = $2 union all select s2.id, sub.lvl + 1 from framework_sections s2 join sub on s2.parent_id = sub.id where sub.lvl < 50) select id from sub)`; }
    const controls = await q<any>(`select c.id, c.original_id, c.title, s.original_id as section_ref, s.title as section_title, s.id as section_id,
        coalesce(r.outcome, 'not_assessed') outcome, r.suggested_outcome, r.rationale, r.decided_at, u.name as decided_by,
        (select count(*)::int from control_mappings m where m.control_id = c.id and m.status = 'approved') approved,
        (select count(*)::int from control_mappings m where m.control_id = c.id and m.status = 'proposed') proposed
       from controls c left join framework_sections s on s.id = c.section_id
       left join control_results r on r.control_id = c.id and r.assessment_id = $3
       left join users u on u.id = r.decided_by
       where c.workspace_id = $1 and c.framework_version_id = $2 ${secFilter} order by c.ordinal`, secParams);
    if (params.sectionId && !controls.length) throw new HttpError(404, "Section not found in this framework version.");
    const bySection = new Map<string, any[]>();
    for (const c of controls) { const k = c.section_ref ? `${c.section_ref} ${c.section_title}` : "Unsectioned"; bySection.set(k, [...(bySection.get(k) ?? []), c]); }
    const cnt = (list: any[], o: string) => list.filter((c) => c.outcome === o).length;
    metrics.controls += controls.length; metrics.pass += cnt(controls, "pass"); metrics.fail += cnt(controls, "fail");
    metrics.noEvidence += controls.filter((c) => !c.approved && !c.proposed && c.outcome !== "not_applicable").length;
    metrics.undecided += controls.filter((c) => !c.decided_by).length;
    const tid = `controls_${v.key}_v${v.version_no}`.replace(/[^a-z0-9_]/gi, "_");
    firstControlsId ??= tid;
    citeControls.push(...controls.filter((c) => ["fail", "partial", "unable_to_verify"].includes(c.outcome)).map((c) => c.id));
    sections.push({
      id: `fw_${v.id}`, title: `${v.name} · version ${v.version_no}`, description: assessment ? `Assessment: ${assessment.name}. Outcomes are reviewer verdicts; engine suggestions are shown separately and never count as a verdict.` : "No assessment has been started for this framework; every control is Not assessed.",
      bars: { title: "Outcomes", items: (["pass", "partial", "fail", "unable_to_verify", "manual_review", "not_applicable", "not_assessed"] as ControlOutcome[]).map((o) => ({ label: OUTCOME_LABELS[o], value: cnt(controls, o), tone: o === "pass" ? "ok" : o === "fail" ? "critical" : o === "partial" || o === "manual_review" ? "medium" : o === "unable_to_verify" ? "high" : "neutral" })) },
      tables: [
        table(`sections_${tid}`, "Section results", [{ key: "section", label: "Section" }, { key: "controls", label: "Controls", type: "number" }, { key: "pass", label: "Pass", type: "number" }, { key: "fail", label: "Fail", type: "number" }, { key: "partial", label: "Partial", type: "number" }, { key: "review", label: "Manual review / unable", type: "number" }, { key: "na", label: "N/A", type: "number" }, { key: "not_assessed", label: "Not assessed", type: "number" }, { key: "no_evidence", label: "Without evidence", type: "number" }],
          [...bySection.entries()].map(([section, list]) => ({ section, controls: list.length, pass: cnt(list, "pass"), fail: cnt(list, "fail"), partial: cnt(list, "partial"), review: cnt(list, "manual_review") + cnt(list, "unable_to_verify"), na: cnt(list, "not_applicable"), not_assessed: cnt(list, "not_assessed"), no_evidence: list.filter((c) => !c.approved && !c.proposed && c.outcome !== "not_applicable").length }))),
        table(tid, "Control results", [{ key: "id", label: "Control" }, { key: "title", label: "Title" }, { key: "section", label: "Section" }, { key: "outcome", label: "Outcome", type: "status" }, { key: "suggested", label: "Engine suggestion" }, { key: "evidence", label: "Approved evidence", type: "number" }, { key: "proposed", label: "Proposed evidence", type: "number" }, { key: "decided_by", label: "Decided by" }, { key: "decided_at", label: "Decided", type: "date" }, { key: "rationale", label: "Rationale" }],
          controls.map((c) => ({ id: c.original_id, title: c.title, section: c.section_ref, outcome: c.outcome, suggested: c.suggested_outcome ? OUTCOME_LABELS[c.suggested_outcome as ControlOutcome] ?? c.suggested_outcome : null, evidence: c.approved, proposed: c.proposed, decided_by: c.decided_by, decided_at: iso(c.decided_at), rationale: c.rationale }))),
      ],
    });
  }
  return {
    subtitle: versions.length === 1 ? `${versions[0].name} v${versions[0].version_no}${params.sectionId ? " · selected section" : ""}` : `${versions.length} active frameworks`,
    metrics: [{ label: "Controls", value: metrics.controls }, { label: "Pass", value: metrics.pass, tone: "ok" }, { label: "Fail", value: metrics.fail, tone: metrics.fail ? "critical" : "ok" }, { label: "Without evidence", value: metrics.noEvidence, tone: metrics.noEvidence ? "medium" : "ok" }, { label: "Awaiting reviewer verdict", value: metrics.undecided }],
    sections: sections.length ? sections : [{ id: "none", title: "No frameworks", bullets: ["No assessment framework has been imported. Add a framework workbook to the evidence folder and rebuild."] }],
    mainTableId: firstControlsId,
    citations: await controlCitations(ws, citeControls.slice(0, 10), 1),
  };
}

async function evidenceCoverage(ws: string): Promise<Partial<ReportModel>> {
  const [gaps, docs, noEvidence, total] = await Promise.all([
    q<any>(`select g.gap_type, g.description, g.severity, g.created_at, e.name as entity, e.type from evidence_gaps g left join entities e on e.id = g.entity_id where g.workspace_id = $1 and g.status = 'open' order by array_position(array['critical','high','medium','low','info'], g.severity), g.gap_type`, [ws]),
    q<any>(`select d.file_name, d.rel_path, d.format, d.processing_status, d.processing_message, d.status, d.last_seen_at, v.modified_at, v.version_no from documents d left join document_versions v on v.id = d.current_version_id where d.workspace_id = $1 order by d.rel_path`, [ws]),
    q<any>(`select e.name, e.type, e.verification_status from entities e where e.workspace_id = $1 and not exists (select 1 from entity_evidence x where x.entity_id = e.id) order by e.type, e.name`, [ws]),
    one<{ n: number }>(`select count(*)::int n from entities where workspace_id = $1`, [ws]),
  ]);
  const staleCutoff = Date.now() - 365 * 864e5;
  const stale = docs.filter((d) => d.modified_at && new Date(d.modified_at).getTime() < staleCutoff);
  const issues = docs.filter((d) => d.processing_status !== "parsed" || d.status !== "active");
  return {
    metrics: [{ label: "Open evidence gaps", value: gaps.length, tone: gaps.length ? "medium" : "ok" }, { label: "Documents", value: docs.length }, { label: "Processing limitations", value: issues.length, tone: issues.length ? "high" : "ok" }, { label: "Outdated documents (>365 days)", value: stale.length }, { label: "Entity evidence coverage", value: `${pct(total!.n - noEvidence.length, total!.n)}%` }],
    sections: [
      { id: "gaps", title: "Missing and outdated evidence", tables: [table("gaps", "Open evidence gaps", [{ key: "gap", label: "Gap" }, { key: "entity", label: "Entity" }, { key: "severity", label: "Severity", type: "severity" }, { key: "description", label: "Description" }, { key: "detected", label: "Detected", type: "date" }], gaps.map((g) => ({ gap: g.gap_type.replace(/_/g, " "), entity: g.entity ?? "—", severity: g.severity, description: g.description, detected: iso(g.created_at) })))] },
      { id: "documents", title: "Document processing", description: "Unreadable, encrypted, unsupported or removed documents are reported explicitly — never silently ignored.", tables: [
        table("doc_issues", "Documents with processing limitations", [{ key: "file", label: "Document" }, { key: "format", label: "Format" }, { key: "status", label: "Processing", type: "status" }, { key: "message", label: "Message" }], issues.map((d) => ({ file: d.rel_path, format: d.format, status: d.status !== "active" ? d.status : d.processing_status, message: d.processing_message }))),
        table("stale_docs", "Outdated documents", [{ key: "file", label: "Document" }, { key: "modified", label: "Last modified", type: "date" }, { key: "version", label: "Version", type: "number" }], stale.map((d) => ({ file: d.rel_path, modified: iso(d.modified_at), version: d.version_no }))),
      ] },
      { id: "no_evidence", title: "Entities without source evidence", tables: [table("no_evidence", "Entities without evidence", [{ key: "name", label: "Entity" }, { key: "type", label: "Type" }, { key: "status", label: "Verification", type: "status" }], noEvidence.map((e) => ({ name: e.name, type: typeLabel(e.type), status: e.verification_status })))] },
    ],
    mainTableId: "gaps", citations: [],
  };
}

async function engineeringHealth(ws: string): Promise<Partial<ReportModel>> {
  const rows = await q<any>(`select t.*, e.name as entity from tech_debt t left join entities e on e.id = t.entity_id where t.workspace_id = $1 order by array_position(array['critical','high','medium','low'], t.priority), t.ref`, [ws]);
  const open = rows.filter((r) => !["done", "wont_fix"].includes(r.status));
  const areas = new Map<string, number>();
  for (const r of open) areas.set(r.area, (areas.get(r.area) ?? 0) + 1);
  return {
    metrics: [{ label: "Debt items", value: rows.length }, { label: "Open", value: open.length, tone: open.length ? "medium" : "ok" }, { label: "High/critical priority", value: open.filter((r) => ["high", "critical"].includes(r.priority)).length, tone: "high" }, { label: "Without owner", value: open.filter((r) => !r.owner).length }, { label: "Done", value: rows.filter((r) => r.status === "done").length, tone: "ok" }],
    sections: [
      { id: "areas", title: "By area", bars: { title: "Open debt by area", items: [...areas.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label: label.replace(/_/g, " "), value })) } },
      { id: "register", title: "Technical debt register", tables: [table("tech_debt", "Register", [{ key: "ref", label: "Ref" }, { key: "title", label: "Title" }, { key: "area", label: "Area" }, { key: "priority", label: "Priority", type: "severity" }, { key: "status", label: "Status", type: "status" }, { key: "owner", label: "Owner" }, { key: "impact", label: "Business impact" }, { key: "effort", label: "Effort" }, { key: "entity", label: "Entity" }, { key: "acceptance", label: "Acceptance criteria" }],
        rows.map((r) => ({ ref: r.ref, title: r.title, area: r.area.replace(/_/g, " "), priority: r.priority, status: r.status, owner: r.owner ?? "Unassigned", impact: r.business_impact, effort: r.effort, entity: r.entity, acceptance: r.acceptance_criteria })))] },
    ],
    mainTableId: "tech_debt", citations: [],
  };
}

async function dependencyReport(ws: string): Promise<Partial<ReportModel>> {
  const comps = await q<any>(`select e.id, e.name, e.type, e.attributes, e.verification_status,
      (select count(*)::int from relationships r where r.workspace_id = $1 and (r.source_id = e.id or r.target_id = e.id)) as relationships
     from entities e where e.workspace_id = $1 and e.type = any($2::text[]) order by e.type, e.name`, [ws, ["library", "component", "integration", "api", "external_service"]]);
  const findings = await openFindings(ws, `and (f.domain ilike any(array['%depend%','%integration%','%supply%','%librar%']) or f.cve is not null or exists (select 1 from finding_entities fe where fe.finding_id = f.id and fe.entity_id = any($2::uuid[])))`, [comps.map((c) => c.id)]);
  const fe = await q<any>(`select finding_id, entity_id from finding_entities where finding_id = any($1::uuid[])`, [findings.map((f) => f.id)]);
  const fCount = (id: string) => fe.filter((x) => x.entity_id === id).length;
  const libs = comps.filter((c) => c.type === "library" || c.type === "component");
  const ints = comps.filter((c) => !libs.includes(c));
  return {
    metrics: [{ label: "Libraries & components", value: libs.length }, { label: "Integrations & APIs", value: ints.length }, { label: "Open supply-chain findings", value: findings.length, tone: findings.length ? "high" : "ok" }, { label: "Known CVEs", value: new Set(findings.map((f) => f.cve).filter(Boolean)).size, tone: "critical" }],
    sections: [
      { id: "libraries", title: "Libraries and components", tables: [table("libraries", "Libraries and components", [{ key: "name", label: "Name" }, { key: "type", label: "Type" }, { key: "version", label: "Version" }, { key: "status", label: "Verification", type: "status" }, { key: "used_by", label: "Relationships", type: "number" }, { key: "findings", label: "Open findings", type: "number" }], libs.map((c) => ({ name: c.name, type: typeLabel(c.type), version: c.attributes?.version ?? null, status: c.verification_status, used_by: c.relationships, findings: fCount(c.id) })))] },
      { id: "integrations", title: "Integrations and external dependencies", tables: [table("integrations", "Integrations", [{ key: "name", label: "Name" }, { key: "type", label: "Type" }, { key: "auth", label: "Authentication" }, { key: "status", label: "Verification", type: "status" }, { key: "relationships", label: "Relationships", type: "number" }, { key: "findings", label: "Open findings", type: "number" }], ints.map((c) => ({ name: c.name, type: typeLabel(c.type), auth: c.attributes?.auth ?? c.attributes?.authentication ?? null, status: c.verification_status, relationships: c.relationships, findings: fCount(c.id) })))] },
      { id: "findings", title: "Supply-chain and integration findings", bars: { title: "By severity", items: severityBars(findings) }, tables: [table("dependency_findings", "Findings", findingColumns, findings.map(findingRow))] },
    ],
    mainTableId: "dependency_findings",
    findings: await sarifFindings(ws, findings),
    citations: await findingCitations(ws, findings.slice(0, 10).map((f) => f.id), 1),
  };
}

async function incidentImpact(ws: string, params: { entityId?: string }): Promise<Partial<ReportModel>> {
  const g = await loadGraph(ws);
  let targetId = params.entityId;
  if (targetId && !g.byId.has(targetId)) throw new HttpError(404, "Entity not found in this workspace.");
  if (!targetId) {
    const counts = dependentCounts(g);
    targetId = g.nodeList.filter((n) => SHARED_INFRA.includes(n.type)).sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))[0]?.id;
  }
  const investigations = await q<any>(`select i.title, i.scenario, i.status, i.created_at, e.name as target from investigations i left join entities e on e.id = i.target_entity_id where i.workspace_id = $1 order by i.created_at desc`, [ws]);
  const invTable = table("investigations", "Investigations", [{ key: "title", label: "Investigation" }, { key: "target", label: "Target" }, { key: "scenario", label: "Scenario" }, { key: "status", label: "Status", type: "status" }, { key: "created", label: "Opened", type: "date" }], investigations.map((i) => ({ title: i.title, target: i.target, scenario: i.scenario, status: i.status, created: iso(i.created_at) })));
  if (!targetId) return { metrics: [], sections: [{ id: "inv", title: "Investigations", tables: [invTable] }], mainTableId: "investigations", citations: [] };
  const impact = (await computeImpact(ws, targetId, { graph: g }))!;
  const v = impact.impacted.filter((i) => i.certainty === "verified"), p = impact.impacted.filter((i) => i.certainty === "potential");
  const n = (list: typeof v, types: string[]) => list.filter((i) => types.includes(i.entity.type)).length;
  const rows = (list: typeof v) => list.map((i) => ({ name: i.entity.name, type: typeLabel(i.entity.type), depth: i.depth, path: [impact.target.name, ...i.path.map((s) => g.byId.get(s.to)!.name)].reverse().join(" → "), relationships: i.path.map((s) => `${s.edge.type} (${s.edge.state})`).join(", "), owner: i.entity.attributes?.owner ?? null }));
  const cols: ReportTable["columns"] = [{ key: "name", label: "Entity" }, { key: "type", label: "Type" }, { key: "depth", label: "Hops", type: "number" }, { key: "path", label: "Dependency path" }, { key: "relationships", label: "Relationships" }, { key: "owner", label: "Owner" }];
  return {
    subtitle: `Scenario: ${impact.target.name} unavailable`,
    metrics: [{ label: "Verified applications", value: n(v, ["application"]), tone: "critical" }, { label: "Potential applications", value: n(p, ["application"]) }, { label: "Websites (verified + potential)", value: n(v, ["website", "domain"]) + n(p, ["website", "domain"]), hint: `${n(v, ["website", "domain"])} verified` }, { label: "Regions", value: impact.regions.length, hint: impact.regions.join(", ") }, { label: "Missing recovery procedures", value: impact.missingRecovery.length, tone: impact.missingRecovery.length ? "high" : "ok" }],
    sections: [
      { id: "verified", title: "Verified impact", description: "Every relationship on the path is confirmed.", tables: [table("verified_impact", "Verified impact", cols, rows(v))] },
      { id: "potential", title: "Potential impact", description: "Reached through inferred, stale, conflicting or unknown relationships — confirm before acting.", tables: [table("potential_impact", "Potential impact", cols, rows(p))] },
      { id: "recovery", title: "Recovery readiness", tables: [table("recovery", "Recovery procedures", [{ key: "name", label: "Procedure / gap" }, { key: "state", label: "State", type: "status" }, { key: "detail", label: "Detail" }], [
        ...impact.recovery.map((r) => ({ name: r.name, state: "confirmed", detail: typeLabel(r.type) })),
        ...impact.missingRecovery.map((m) => ({ name: m.name, state: "missing", detail: impact.recoveryGaps.find((gp) => gp.entity_id === m.id)?.description ?? "No recovery procedure documented" })),
      ])], bullets: ["Containment and recovery actions are recommendations. STRATUM makes no infrastructure changes."] },
      { id: "inv", title: "Investigations", tables: [invTable] },
    ],
    params: { entityId: targetId },
    mainTableId: "verified_impact",
    citations: mergeCitations([await entityCitations(ws, [targetId, ...impact.recovery.map((r) => r.id)], 2)]),
  };
}

async function roadmapReport(ws: string): Promise<Partial<ReportModel>> {
  const persisted = await listRoadmap(ws);
  const w = phaseWindows();
  const items = persisted.items.length ? persisted.items.map((r) => ({ phase: r.phase, theme: r.theme, title: r.title, ref: r.source_ref, type: r.source_type, severity: r.severity, owner: r.owner, target: r.target_date, score: r.priority_score, override: r.override_reason, acceptance: r.acceptance_criteria, rationale: r.rationale }))
    : (await planRoadmap(ws)).map((r) => ({ phase: r.phase, theme: r.theme, title: r.title, ref: r.sourceRef, type: r.sourceType, severity: r.severity, owner: r.owner, target: r.targetDate, score: r.priorityScore, override: r.overrideReason, acceptance: r.acceptanceCriteria, rationale: r.rationale }));
  return {
    subtitle: `${persisted.year} plan`,
    notes: persisted.items.length ? [`Roadmap generated ${iso(persisted.generatedAt)}.`] : ["The roadmap has not been persisted yet; this report was planned from current records at generation time."],
    metrics: (["immediate", "q1", "q2", "q3", "q4"] as const).map((p) => ({ label: w[p].label, value: items.filter((i) => i.phase === p).length, hint: w[p].theme, tone: p === "immediate" ? "critical" as const : undefined })),
    sections: [{ id: "items", title: "Prioritised actions", description: "Critical risks and remediation SLAs override quarterly planning. Every action keeps its source reference.", tables: [table("roadmap", "Roadmap items", [
      { key: "phase", label: "Phase" }, { key: "theme", label: "Theme" }, { key: "ref", label: "Source" }, { key: "type", label: "Source type" }, { key: "title", label: "Action" }, { key: "severity", label: "Severity", type: "severity" }, { key: "owner", label: "Owner" }, { key: "target", label: "Target date", type: "date" }, { key: "score", label: "Priority", type: "number" }, { key: "override", label: "Override" }, { key: "acceptance", label: "Acceptance criteria" }, { key: "rationale", label: "Rationale" },
    ], items.map((i) => ({ ...i, phase: w[i.phase as keyof typeof w].label, owner: i.owner ?? "Unassigned", type: i.type.replace("_", " ") })))] }],
    mainTableId: "roadmap", citations: [],
  };
}

async function auditReport(ws: string, params: { days?: number }): Promise<Partial<ReportModel>> {
  const days = Math.min(Math.max(Number(params.days ?? 90), 1), 3650);
  const [log, decisions, events] = await Promise.all([
    q<any>(`select a.created_at, a.action, a.target_type, a.target_id, a.details, u.email from audit_log a left join users u on u.id = a.user_id where a.workspace_id = $1 and a.created_at > now() - ($2 || ' days')::interval order by a.created_at desc limit 5000`, [ws, String(days)]),
    q<any>(`select h.created_at, h.outcome, h.rationale, c.original_id, c.title, u.email from control_result_history h join control_results r on r.id = h.control_result_id join controls c on c.id = r.control_id left join users u on u.id = h.decided_by where h.workspace_id = $1 and h.created_at > now() - ($2 || ' days')::interval order by h.created_at desc`, [ws, String(days)]),
    q<any>(`select e.created_at, e.event, e.from_status, e.to_status, e.note, f.ref, u.email from finding_events e join findings f on f.id = e.finding_id left join users u on u.id = e.user_id where e.workspace_id = $1 and e.created_at > now() - ($2 || ' days')::interval order by e.created_at desc`, [ws, String(days)]),
  ]);
  return {
    subtitle: `Last ${days} days`, params: { days },
    metrics: [{ label: "Audit events", value: log.length }, { label: "Control decisions", value: decisions.length }, { label: "Finding lifecycle events", value: events.length }, { label: "Distinct actors", value: new Set(log.map((l) => l.email).filter(Boolean)).size }],
    sections: [
      { id: "audit", title: "Audit log", tables: [table("audit_log", "Security-relevant operations", [{ key: "at", label: "Time" }, { key: "actor", label: "Actor" }, { key: "action", label: "Action" }, { key: "target", label: "Target" }, { key: "details", label: "Details" }], log.map((l) => ({ at: new Date(l.created_at).toISOString(), actor: l.email ?? "system", action: l.action, target: l.target_type ? `${l.target_type}:${l.target_id ?? ""}` : null, details: JSON.stringify(l.details).slice(0, 500) })))] },
      { id: "decisions", title: "Control decisions", tables: [table("control_decisions", "Control verdict history", [{ key: "at", label: "Time" }, { key: "control", label: "Control" }, { key: "outcome", label: "Outcome", type: "status" }, { key: "actor", label: "Reviewer" }, { key: "rationale", label: "Rationale" }], decisions.map((d) => ({ at: new Date(d.created_at).toISOString(), control: `${d.original_id} ${d.title}`, outcome: d.outcome, actor: d.email, rationale: d.rationale })))] },
      { id: "findings", title: "Finding lifecycle", tables: [table("finding_events", "Finding events", [{ key: "at", label: "Time" }, { key: "ref", label: "Finding" }, { key: "event", label: "Event" }, { key: "change", label: "Change" }, { key: "actor", label: "Actor" }, { key: "note", label: "Note" }], events.map((e) => ({ at: new Date(e.created_at).toISOString(), ref: e.ref, event: e.event, change: e.from_status || e.to_status ? `${e.from_status ?? "—"} → ${e.to_status ?? "—"}` : null, actor: e.email, note: e.note })))] },
    ],
    mainTableId: "audit_log", citations: [],
  };
}

export async function buildReport(workspaceId: string, kind: ReportKind, params: Record<string, any>, user: { id: string; email: string } | null): Promise<ReportModel> {
  const meta = REPORT_KINDS.find((k) => k.kind === kind);
  if (!meta) throw new HttpError(400, `Unknown report kind: ${kind}`);
  const ws = await one<{ name: string }>(`select name from workspaces where id = $1`, [workspaceId]);
  const builders: Record<ReportKind, () => Promise<Partial<ReportModel>>> = {
    executive_summary: () => executiveSummary(workspaceId), estate_inventory: () => estateInventory(workspaceId), application_security: () => applicationSecurity(workspaceId, params),
    platform_security: () => platformSecurity(workspaceId), assessment: () => assessmentReport(workspaceId, params), evidence_coverage: () => evidenceCoverage(workspaceId),
    engineering_health: () => engineeringHealth(workspaceId), dependency: () => dependencyReport(workspaceId), incident_impact: () => incidentImpact(workspaceId, params),
    remediation_roadmap: () => roadmapReport(workspaceId), audit: () => auditReport(workspaceId, params),
  };
  const part = await builders[kind]();
  return {
    kind, title: meta.title, subtitle: part.subtitle ?? meta.purpose, workspace: ws?.name ?? "Workspace", generatedAt: new Date().toISOString(), generatedBy: user?.email ?? null,
    params: { ...params, ...(part.params ?? {}) }, metrics: part.metrics ?? [], sections: part.sections ?? [], citations: (part.citations ?? []).map((c) => ({ ...c, snippet: snippet(c.snippet) })),
    mainTableId: part.mainTableId ?? part.sections?.flatMap((s) => s.tables ?? [])[0]?.id ?? null, findings: part.findings, notes: part.notes ?? [],
  };
}

