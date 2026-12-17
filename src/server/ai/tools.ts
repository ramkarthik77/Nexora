// Deterministic tools for Ask STRATUM. Every tool queries ACTUAL workspace records and returns facts separated into
// verified / potential / missing, plus citations that resolve to document segments.
import { q, one } from "../db";
import { ENTITY_TYPE_LABELS, ENTITY_TYPES, OUTCOME_LABELS, type EntityType, type ControlOutcome } from "@/lib/domain";
import { computeImpact, loadGraph, shortestPath, dependentCounts, type Node } from "./graph";
import { controlCitations, entityCitations, findingCitations, mergeCitations, relationshipCitations } from "./citations";
import { planRoadmap, listRoadmap, phaseWindows } from "../roadmap";
import type { ToolResult, AnswerMetric } from "./types";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const typeLabel = (t: string, n = 1) => {
  const l = ENTITY_TYPE_LABELS[t as EntityType] ?? t.replace(/_/g, " ");
  return n === 1 ? l : l.endsWith("y") ? `${l.slice(0, -1)}ies` : l.endsWith("s") ? l : `${l}s`;
};
export const entityHref = (id: string) => `/estate/inventory?entity=${id}`;

/** Words in a question that name an entity type. */
const TYPE_WORDS: [RegExp, EntityType][] = [
  [/\bapplications?\b|\bapps?\b/i, "application"], [/\bwebsites?\b|\bsites?\b/i, "website"], [/\bdomains?\b/i, "domain"], [/\bbaids?\b/i, "baid"],
  [/\bdispatchers?\b/i, "dispatcher"], [/\bcdns?\b/i, "cdn"], [/\bwafs?\b/i, "waf"], [/\bdns zones?\b/i, "dns_zone"], [/\bhosting\b/i, "hosting"], [/\bload balancers?\b/i, "load_balancer"],
  [/\bcertificates?\b|\bcerts?\b/i, "certificate"], [/\brepositor(y|ies)\b|\brepos?\b/i, "repository"], [/\bintegrations?\b/i, "integration"], [/\bapis?\b/i, "api"],
  [/\bexternal services?\b/i, "external_service"], [/\blibrar(y|ies)\b|\bdependenc(y|ies)\b/i, "library"], [/\bcomponents?\b/i, "component"], [/\benvironments?\b/i, "environment"],
  [/\bplatforms?\b/i, "platform"], [/\bprivileged accounts?\b|\badmin accounts?\b/i, "privileged_account"], [/\bservice identit(y|ies)\b|\bservice accounts?\b/i, "service_identity"],
  [/\bmonitors?\b|\bmonitoring\b/i, "monitor"], [/\brunbooks?\b/i, "runbook"], [/\brecovery plans?\b/i, "recovery_plan"], [/\bregions?\b/i, "region"], [/\bbrands?\b/i, "brand"], [/\bteams?\b/i, "team"],
];
export function typesInQuestion(question: string): EntityType[] {
  const out: EntityType[] = [];
  for (const [re, t] of TYPE_WORDS) if (re.test(question) && !out.includes(t)) out.push(t);
  return out;
}

/** Find entities named in the question (longest names first), plus the UI-selected context entity. */
export async function resolveEntities(workspaceId: string, question: string, contextEntityId?: string): Promise<Node[]> {
  const found: Node[] = [];
  if (contextEntityId) {
    const ctx = await one<Node>(`select id, type, name, key, attributes, verification_status from entities where id = $1 and workspace_id = $2`, [contextEntityId, workspaceId]);
    if (ctx) found.push(ctx);
  }
  const named = await q<Node>(
    `select id, type, name, key, attributes, verification_status from entities
      where workspace_id = $1 and length(name) >= 3 and (strpos(lower($2), lower(name)) > 0 or (length(key) >= 4 and strpos(lower($2), lower(key)) > 0))
      order by length(name) desc limit 12`, [workspaceId, question]);
  for (const n of named) {
    // Skip names fully contained in a longer matched name ("Portal" inside "Customer Portal").
    if (found.some((f) => f.id === n.id || (f.name.length > n.name.length && f.name.toLowerCase().includes(n.name.toLowerCase())))) continue;
    found.push(n);
  }
  return found;
}

/** The most shared entity of a type (most dependents), e.g. "our shared Dispatcher". */
async function mostSharedOfType(workspaceId: string, type: EntityType): Promise<Node | null> {
  const g = await loadGraph(workspaceId);
  const counts = dependentCounts(g);
  const ofType = g.nodeList.filter((n) => n.type === type).sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
  return ofType[0] ?? null;
}

export function empty(tool: string, input: Record<string, unknown>, headline: string, unknown: string[] = []): ToolResult {
  return { tool, input, data: {}, metrics: [], sections: [], known: [], unknown, citations: [], headline };
}

// ───────────────────────────── Estate ─────────────────────────────
export async function estateTool(workspaceId: string, question: string, entities: Node[]): Promise<ToolResult> {
  const types = typesInQuestion(question);
  const counts = await q<{ type: string; total: number; confirmed: number; proposed: number; conflicting: number; stale: number }>(
    `select type, count(*)::int total, count(*) filter (where verification_status = 'confirmed')::int confirmed,
            count(*) filter (where verification_status = 'proposed')::int proposed, count(*) filter (where verification_status = 'conflicting')::int conflicting,
            count(*) filter (where verification_status = 'stale')::int stale
       from entities where workspace_id = $1 group by type order by count(*) desc`, [workspaceId]);
  const total = counts.reduce((s, c) => s + c.total, 0);
  if (!total) return empty("estate.inventory", { types }, "The estate inventory is empty for this workspace.", ["No entities have been extracted yet — run Build Estate Intelligence on an authorized evidence folder."]);

  const listing = /\b(how many|list|which|all|count|number of|what (applications|websites|domains))\b/i.test(question);
  if (entities.length && (!types.length || !listing)) {
    // Details about specific named entities.
    const ids = entities.slice(0, 5).map((e) => e.id);
    const rels = await q<any>(`select r.id, r.type, r.state, r.source_id, r.target_id, s.name as source_name, s.type as source_type, t.name as target_name, t.type as target_type
      from relationships r join entities s on s.id = r.source_id join entities t on t.id = r.target_id
      where r.workspace_id = $1 and (r.source_id = any($2::uuid[]) or r.target_id = any($2::uuid[])) order by r.state = 'confirmed' desc, r.type limit 40`, [workspaceId, ids]);
    const gaps = await q<any>(`select entity_id, gap_type, description from evidence_gaps where workspace_id = $1 and status = 'open' and entity_id = any($2::uuid[])`, [workspaceId, ids]);
    const citations = mergeCitations([await entityCitations(workspaceId, ids, 3), await relationshipCitations(workspaceId, rels.slice(0, 6).map((r) => r.id))]);
    const confirmedRels = rels.filter((r) => r.state === "confirmed");
    const metrics: AnswerMetric[] = [
      { label: "Confirmed relationships", value: confirmedRels.length, status: "verified" },
      { label: "Unconfirmed relationships", value: rels.length - confirmedRels.length, status: "potential", detail: "Inferred, stale, conflicting or unknown" },
      { label: "Open evidence gaps", value: gaps.length, status: "missing" },
    ];
    return {
      tool: "estate.entity_details", input: { entityIds: ids }, data: { entities: entities.slice(0, 5).map(({ id, name, type, verification_status }) => ({ id, name, type, verification_status })), relationships: rels.length, gaps: gaps.length },
      metrics,
      sections: entities.slice(0, 5).map((e) => ({
        title: `${e.name} · ${typeLabel(e.type)}`,
        body: `Verification status: ${e.verification_status}.${Object.keys(e.attributes ?? {}).length ? ` Attributes: ${Object.entries(e.attributes).slice(0, 8).map(([k, v]) => `${k.replace(/_/g, " ")} = ${typeof v === "object" ? JSON.stringify(v) : v}`).join("; ")}.` : ""}`,
        items: rels.filter((r) => r.source_id === e.id || r.target_id === e.id).slice(0, 12).map((r) => {
          const outgoing = r.source_id === e.id;
          return { label: `${r.type.replace(/_/g, " ")} → ${outgoing ? r.target_name : r.source_name}`, detail: `${typeLabel(outgoing ? r.target_type : r.source_type)} · ${r.state}`, status: r.state === "confirmed" ? "verified" as const : "potential" as const, entityId: outgoing ? r.target_id : r.source_id, href: entityHref(outgoing ? r.target_id : r.source_id) };
        }),
      })),
      known: entities.slice(0, 5).map((e) => `${e.name} is a ${typeLabel(e.type).toLowerCase()} (${e.verification_status}).`),
      unknown: gaps.map((g) => g.description).slice(0, 6),
      citations,
      headline: `${entities.slice(0, 3).map((e) => e.name).join(", ")}: ${plural(confirmedRels.length, "confirmed relationship")}, ${plural(rels.length - confirmedRels.length, "unconfirmed relationship")} and ${plural(gaps.length, "open evidence gap")}.`,
    };
  }

  const focus = types.length ? types : (counts.slice(0, 6).map((c) => c.type) as EntityType[]);
  const focusCounts = counts.filter((c) => focus.includes(c.type as EntityType));
  const list = types.length ? await q<any>(`select e.id, e.name, e.type, e.verification_status, e.attributes,
      (select count(*)::int from evidence_gaps g where g.entity_id = e.id and g.workspace_id = $1 and g.status = 'open') as gaps
      from entities e where e.workspace_id = $1 and e.type = any($2::text[]) order by e.verification_status = 'confirmed' desc, e.name limit 25`, [workspaceId, types]) : [];
  const withGaps = types.length ? (await one<{ n: number }>(`select count(distinct g.entity_id)::int n from evidence_gaps g join entities e on e.id = g.entity_id where g.workspace_id = $1 and g.status = 'open' and e.type = any($2::text[])`, [workspaceId, types]))!.n : 0;
  const confirmed = focusCounts.reduce((s, c) => s + c.confirmed, 0);
  const unconfirmed = focusCounts.reduce((s, c) => s + c.total - c.confirmed, 0);
  const focusTotal = focusCounts.reduce((s, c) => s + c.total, 0);
  const citations = await entityCitations(workspaceId, list.slice(0, 8).map((e) => e.id), 1);
  const metrics: AnswerMetric[] = types.length ? [
    { label: `Confirmed ${focus.map((t) => typeLabel(t, 2).toLowerCase()).join(" / ")}`, value: confirmed, status: "verified" },
    { label: "Awaiting confirmation", value: unconfirmed, status: "potential", detail: "Proposed, conflicting or stale records" },
    { label: "With open evidence gaps", value: withGaps, status: "missing" },
  ] : [
    { label: "Entities in inventory", value: total, status: "verified", detail: `${counts.reduce((s, c) => s + c.confirmed, 0)} confirmed` },
    { label: "Awaiting confirmation", value: counts.reduce((s, c) => s + c.total - c.confirmed, 0), status: "potential" },
  ];
  return {
    tool: "estate.inventory", input: { types: focus }, data: { counts: focusCounts, listed: list.length },
    metrics,
    sections: [
      { title: types.length ? "Counts" : "Inventory by type", items: (types.length ? focusCounts : counts.slice(0, 12)).map((c) => ({ label: `${typeLabel(c.type, c.total)}: ${c.total}`, detail: `${c.confirmed} confirmed · ${c.proposed} proposed${c.conflicting ? ` · ${c.conflicting} conflicting` : ""}${c.stale ? ` · ${c.stale} stale` : ""}` })) },
      ...(list.length ? [{ title: focusTotal > list.length ? `First ${list.length} of ${focusTotal}` : "Records", items: list.map((e) => ({ label: e.name, detail: `${typeLabel(e.type)} · ${e.verification_status}${e.gaps ? ` · ${plural(e.gaps, "evidence gap")}` : ""}`, status: e.verification_status === "confirmed" ? "verified" as const : "potential" as const, entityId: e.id, href: entityHref(e.id) })) }] : []),
    ],
    known: focusCounts.map((c) => `${c.total} ${typeLabel(c.type, c.total).toLowerCase()} recorded, ${c.confirmed} confirmed.`).slice(0, 8),
    unknown: [
      ...(types.filter((t) => !counts.some((c) => c.type === t)).map((t) => `No ${typeLabel(t, 2).toLowerCase()} were found in the processed documents.`)),
      ...(unconfirmed ? [`${unconfirmed} record${unconfirmed === 1 ? " has" : "s have"} not been confirmed by a reviewer.`] : []),
    ],
    citations,
    headline: types.length
      ? `The estate contains ${focusCounts.map((c) => `${c.total} ${typeLabel(c.type, c.total).toLowerCase()}`).join(", ") || `no ${focus.map((t) => typeLabel(t, 2).toLowerCase()).join(" or ")}`}; ${confirmed} confirmed and ${unconfirmed} awaiting confirmation.`
      : `The inventory holds ${total} entities across ${counts.length} types; the largest groups are ${counts.slice(0, 3).map((c) => `${typeLabel(c.type, c.total).toLowerCase()} (${c.total})`).join(", ")}.`,
  };
}

// ───────────────────────────── Security ─────────────────────────────
export async function securityTool(workspaceId: string, question: string, entities: Node[]): Promise<ToolResult> {
  const cves = [...new Set((question.match(/CVE-\d{4}-\d{4,7}/gi) ?? []).map((c) => c.toUpperCase()))];
  const sevs = ["critical", "high", "medium", "low"].filter((s) => new RegExp(`\\b${s}\\b`, "i").test(question));
  const domainHints: [RegExp, string][] = [[/certificat|\bcerts?\b|\btls\b/i, "certif"], [/\bwaf\b/i, "waf"], [/dependenc|librar|supply/i, "depend"], [/secret|credential/i, "secret"], [/access|privileg|identit/i, "access"], [/dispatcher/i, "dispatcher"], [/\bcdn\b/i, "cdn"], [/monitor/i, "monitor"], [/crypt|pqc/i, "crypt"]];
  const domains = domainHints.filter(([re]) => re.test(question)).map(([, d]) => d);
  const ids = entities.map((e) => e.id);
  const params: unknown[] = [workspaceId];
  const where: string[] = ["f.workspace_id = $1", "f.duplicate_of is null"];
  if (!/closed|resolved|remediated|all findings/i.test(question)) where.push(`f.status not in ('closed','false_positive','validated')`);
  if (cves.length) { params.push(cves); where.push(`upper(coalesce(f.cve,'')) = any($${params.length}::text[])`); }
  if (sevs.length) { params.push(sevs); where.push(`f.severity = any($${params.length}::text[])`); }
  if (domains.length && !cves.length) { params.push(domains.map((d) => `%${d}%`)); where.push(`(f.domain ilike any($${params.length}::text[]) or f.title ilike any($${params.length}::text[]))`); }
  if (ids.length) {
    params.push(ids);
    // Directly affected, or affecting something the named entity depends on / that depends on it (1 hop).
    where.push(`exists (select 1 from finding_entities fe where fe.finding_id = f.id and (fe.entity_id = any($${params.length}::uuid[])
       or fe.entity_id in (select case when r.source_id = any($${params.length}::uuid[]) then r.target_id else r.source_id end from relationships r
                            where r.workspace_id = $1 and (r.source_id = any($${params.length}::uuid[]) or r.target_id = any($${params.length}::uuid[])))))`);
  }
  const rows = await q<any>(`select f.id, f.ref, f.title, f.severity, f.status, f.source_kind, f.domain, f.cve, f.owner, f.confidence, f.remediation, f.sla_due_at,
      (select count(*)::int from finding_evidence x where x.finding_id = f.id) as evidence,
      coalesce((select json_agg(json_build_object('id', e.id, 'name', e.name, 'type', e.type)) from finding_entities fe join entities e on e.id = fe.entity_id and e.workspace_id = $1 where fe.finding_id = f.id), '[]') as affected
     from findings f where ${where.join(" and ")}
     order by array_position(array['critical','high','medium','low','info'], f.severity), f.status = 'confirmed' desc, f.last_seen_at desc limit 40`, params);
  const input = { cves, severities: sevs, domains, entityIds: ids };
  if (!rows.length) {
    const any = await one<{ n: number }>(`select count(*)::int n from findings where workspace_id = $1`, [workspaceId]);
    return empty("security.findings", input, any!.n ? `No open findings match ${[...cves, ...sevs, ...domains.map((d) => d + "*"), ...entities.map((e) => e.name)].join(", ") || "the question"}.` : "No security findings have been recorded for this workspace yet.",
      [any!.n ? "Absence of a finding is not evidence of security: only processed documents and scanner exports were analysed." : "Run Build Estate Intelligence to analyse documents and scanner exports."]);
  }
  const verified = rows.filter((f) => f.status === "confirmed" || f.source_kind === "verified" || f.source_kind === "scanner");
  const potential = rows.filter((f) => !verified.includes(f));
  const noEvidence = rows.filter((f) => !f.evidence);
  const noOwner = rows.filter((f) => !f.owner);
  const affected = new Map<string, any>();
  for (const f of rows) for (const e of f.affected) affected.set(e.id, e);
  const citations = mergeCitations([await findingCitations(workspaceId, rows.slice(0, 10).map((f) => f.id), 1)]);
  const bySev = ["critical", "high", "medium", "low", "info"].map((s) => [s, rows.filter((f) => f.severity === s).length] as const).filter(([, n]) => n);
  return {
    tool: "security.findings", input, data: { findings: rows.length, affectedEntities: affected.size },
    metrics: [
      { label: "Confirmed / scanner findings", value: verified.length, status: "verified" },
      { label: "Proposed or AI-suggested risks", value: potential.length, status: "potential", detail: "Discovered or reviewed; not yet confirmed" },
      { label: "Missing evidence or owner", value: new Set([...noEvidence, ...noOwner].map((f) => f.id)).size, status: "missing" },
      { label: "Affected entities", value: affected.size, status: "verified" },
    ],
    sections: [
      { title: "Findings", items: rows.slice(0, 15).map((f) => ({ label: `${f.ref} · ${f.title}`, detail: `${f.severity} · ${f.status.replace(/_/g, " ")} · ${f.source_kind.replace(/_/g, " ")}${f.cve ? ` · ${f.cve}` : ""}${f.affected.length ? ` · affects ${f.affected.slice(0, 3).map((e: any) => e.name).join(", ")}${f.affected.length > 3 ? ` +${f.affected.length - 3}` : ""}` : ""}`, status: verified.includes(f) ? "verified" as const : "potential" as const, findingId: f.id, href: `/security/findings?finding=${f.id}` })) },
      ...(affected.size ? [{ title: "Affected entities", items: [...affected.values()].slice(0, 15).map((e) => ({ label: e.name, detail: typeLabel(e.type), entityId: e.id, href: entityHref(e.id) })) }] : []),
      ...(rows[0]?.remediation ? [{ title: "Recommended remediation (highest priority)", body: `${rows[0].ref}: ${rows[0].remediation}` }] : []),
    ],
    known: [`${rows.length} open finding${rows.length === 1 ? "" : "s"}: ${bySev.map(([s, n]) => `${n} ${s}`).join(", ")}.`, ...verified.slice(0, 3).map((f) => `${f.ref} (${f.severity}) is ${f.status === "confirmed" ? "confirmed" : `reported by ${f.source_kind.replace(/_/g, " ")}`}.`)],
    unknown: [
      ...(potential.length ? [`${plural(potential.length, "finding")} still need review before they can be treated as confirmed.`] : []),
      ...(noEvidence.length ? [`${plural(noEvidence.length, "finding")} have no linked source evidence.`] : []),
      ...(noOwner.length ? [`${plural(noOwner.length, "finding")} have no responsible owner.`] : []),
    ],
    citations,
    headline: `${plural(rows.length, "open finding")} match (${bySev.map(([s, n]) => `${n} ${s}`).join(", ")}), affecting ${plural(affected.size, "entity", "entities")}. ${verified.length} are confirmed or scanner-reported; ${potential.length} are proposed risks awaiting review.`,
  };
}

// ───────────────────────────── Assessment ─────────────────────────────
export async function assessmentTool(workspaceId: string, question: string): Promise<ToolResult> {
  const versions = await q<any>(`select v.id, v.version_no, f.name, f.key from framework_versions v join frameworks f on f.id = v.framework_id and f.workspace_id = $1
     where v.workspace_id = $1 and v.status = 'active' order by f.name`, [workspaceId]);
  if (!versions.length) return empty("assessment.controls", {}, "No assessment frameworks have been imported yet.", ["Add a framework workbook or developer skill package to the evidence folder and rebuild."]);
  const lc = question.toLowerCase();
  const fw = versions.find((v) => lc.includes(v.name.toLowerCase()) || lc.includes(v.key.toLowerCase())) ?? versions[0];
  const secMatch = question.match(/\bsection\s+([A-Za-z0-9.]+)/i);
  const sections = await q<any>(`select id, original_id, title from framework_sections where workspace_id = $1 and framework_version_id = $2 order by ordinal`, [workspaceId, fw.id]);
  const section = secMatch ? sections.find((s) => s.original_id.toLowerCase() === secMatch[1].toLowerCase() || s.original_id.toLowerCase().startsWith(secMatch[1].toLowerCase() + ".")) ?? null
    : sections.find((s) => s.title.length > 3 && lc.includes(s.title.toLowerCase())) ?? null;
  const assessment = await one<any>(`select id, name from assessments where workspace_id = $1 and framework_version_id = $2 order by created_at desc limit 1`, [workspaceId, fw.id]);
  const params: unknown[] = [workspaceId, fw.id, assessment?.id ?? null];
  let secFilter = "";
  if (section) { params.push(section.id); secFilter = `and (c.section_id = $4 or c.section_id in (select id from framework_sections where parent_id = $4 and workspace_id = $1))`; }
  const controls = await q<any>(`select c.id, c.original_id, c.title, s.original_id as section_ref, s.title as section_title,
      coalesce(r.outcome, 'not_assessed') as outcome, r.suggested_outcome, r.decided_by is not null as decided,
      (select count(*)::int from control_mappings m where m.control_id = c.id and m.workspace_id = $1 and m.status = 'approved') as approved_evidence,
      (select count(*)::int from control_mappings m where m.control_id = c.id and m.workspace_id = $1 and m.status = 'proposed') as proposed_evidence
     from controls c left join framework_sections s on s.id = c.section_id
     left join control_results r on r.control_id = c.id and r.assessment_id = $3 and r.workspace_id = $1
     where c.workspace_id = $1 and c.framework_version_id = $2 ${secFilter} order by c.ordinal`, params);
  const decided = controls.filter((c) => c.decided && c.outcome !== "not_assessed");
  const suggestedOnly = controls.filter((c) => !c.decided && c.suggested_outcome);
  const noEvidence = controls.filter((c) => !c.approved_evidence && !c.proposed_evidence && c.outcome !== "not_applicable");
  const outcomeCounts = new Map<string, number>();
  for (const c of controls) outcomeCounts.set(c.outcome, (outcomeCounts.get(c.outcome) ?? 0) + 1);
  const attention = controls.filter((c) => ["fail", "partial", "unable_to_verify", "manual_review"].includes(c.outcome) || (!c.decided && ["fail", "partial"].includes(c.suggested_outcome)));
  const proposedOnly = controls.filter((c) => !c.approved_evidence && c.proposed_evidence);
  const withApproved = controls.filter((c) => c.approved_evidence);
  // Always cite: controls needing attention / without evidence first, then the rest of the scope in order.
  const citeIds = [...new Set([...attention, ...noEvidence, ...controls].map((c) => c.id))].slice(0, 6);
  const citations = await controlCitations(workspaceId, citeIds, 1);
  const scope = section ? `${fw.name} section ${section.original_id} (${section.title})` : fw.name;
  return {
    tool: "assessment.controls", input: { frameworkVersionId: fw.id, sectionId: section?.id ?? null, assessmentId: assessment?.id ?? null },
    data: { framework: fw.name, version: fw.version_no, controls: controls.length },
    metrics: [
      { label: "Controls with a reviewer verdict", value: decided.length, status: "verified" },
      { label: "Engine-suggested outcomes only", value: suggestedOnly.length, status: "potential", detail: "Suggestions never become final verdicts on their own" },
      { label: "Controls without evidence", value: noEvidence.length, status: "missing" },
      { label: "Evidence proposed, not reviewed", value: proposedOnly.length, status: "potential", detail: "Engine-proposed evidence mappings awaiting analyst approval" },
    ],
    sections: [
      { title: `Outcomes · ${scope}`, items: [...outcomeCounts.entries()].map(([o, n]) => ({ label: `${OUTCOME_LABELS[o as ControlOutcome] ?? o}: ${n}` })) },
      ...(attention.length ? [{ title: "Controls needing attention", items: attention.slice(0, 12).map((c) => ({ label: `${c.original_id} ${c.title}`, detail: `${OUTCOME_LABELS[c.outcome as ControlOutcome]}${c.suggested_outcome && !c.decided ? ` · suggested ${OUTCOME_LABELS[c.suggested_outcome as ControlOutcome] ?? c.suggested_outcome}` : ""}`, status: c.decided ? "verified" as const : "potential" as const, controlId: c.id, href: `/security/assessments?control=${c.id}` })) }] : []),
      { title: "Controls and evidence", items: controls.slice(0, 12).map((c) => ({ label: `${c.original_id} ${c.title}`, detail: `${OUTCOME_LABELS[c.outcome as ControlOutcome] ?? c.outcome} · ${c.approved_evidence} approved / ${c.proposed_evidence} proposed evidence mapping${c.approved_evidence + c.proposed_evidence === 1 ? "" : "s"}`, status: c.approved_evidence ? "verified" as const : c.proposed_evidence ? "potential" as const : "missing" as const, controlId: c.id, href: `/security/assessments?control=${c.id}` })) },
      ...(noEvidence.length ? [{ title: "Evidence gaps", items: noEvidence.slice(0, 12).map((c) => ({ label: `${c.original_id} ${c.title}`, detail: c.section_ref ? `Section ${c.section_ref}` : undefined, status: "missing" as const, controlId: c.id, href: `/security/assessments?control=${c.id}` })) }] : []),
    ],
    known: [`${scope}: ${controls.length} controls (version ${fw.version_no}).`, ...(assessment ? [`Latest assessment: ${assessment.name}.`] : [])],
    unknown: [
      ...(noEvidence.length ? [`${plural(noEvidence.length, "control")} have no mapped evidence and cannot pass.`] : []),
      ...(proposedOnly.length ? [`${plural(proposedOnly.length, "control")} rely only on engine-proposed evidence mappings that no analyst has approved yet.`] : []),
      ...(controls.length - decided.length ? [`${plural(controls.length - decided.length, "control")} have no reviewer verdict yet.`] : []),
      ...(!assessment ? ["No assessment has been started for this framework."] : []),
    ],
    citations,
    headline: `${scope} has ${controls.length} controls: ${decided.length} with a reviewer verdict, ${suggestedOnly.length} with engine suggestions only. Evidence: ${withApproved.length} with reviewer-approved evidence, ${proposedOnly.length} with engine-proposed evidence awaiting review, ${noEvidence.length} with none${attention.length ? `; ${attention.length} need attention` : ""}.`,
  };
}

// ───────────────────────────── Graph ─────────────────────────────
export async function graphTool(workspaceId: string, entities: Node[]): Promise<ToolResult> {
  if (!entities.length) return empty("graph.paths", {}, "Name one or two estate entities (or select one) to explain their dependency paths.", ["No entity in the question matched the inventory."]);
  const g = await loadGraph(workspaceId);
  if (entities.length >= 2) {
    const [a, b] = entities;
    const p = shortestPath(g, a.id, b.id);
    if (!p) return { ...empty("graph.paths", { from: a.id, to: b.id }, `No relationship path within 6 hops connects ${a.name} and ${b.name} in the recorded estate.`, ["The documents processed so far do not describe a connection; it may exist but be undocumented."]), data: { from: a.name, to: b.name } };
    const allConfirmed = p.edges.every((e) => e.state === "confirmed");
    const citations = await relationshipCitations(workspaceId, p.edges.map((e) => e.id), 1);
    return {
      tool: "graph.paths", input: { from: a.id, to: b.id }, data: { hops: p.edges.length },
      metrics: [
        { label: "Confirmed hops", value: p.edges.filter((e) => e.state === "confirmed").length, status: "verified" },
        { label: "Unconfirmed hops", value: p.edges.filter((e) => e.state !== "confirmed").length, status: "potential" },
        { label: "Hops without evidence", value: p.edges.filter((e) => !citations.some((c) => c.entityId === e.source)).length, status: "missing" },
      ],
      sections: [{ title: `Path: ${a.name} → ${b.name}`, items: p.edges.map((e, i) => {
        const from = p.nodes[i], to = p.nodes[i + 1];
        return { label: `${from.name} — ${e.type.replace(/_/g, " ")} — ${to.name}`, detail: `${e.state} · confidence ${Math.round(e.confidence * 100)}%`, status: e.state === "confirmed" ? "verified" as const : "potential" as const, entityId: to.id, href: entityHref(to.id) };
      }) }],
      known: [`${a.name} and ${b.name} are connected in ${plural(p.edges.length, "hop")}.`],
      unknown: allConfirmed ? [] : [`${plural(p.edges.filter((e) => e.state !== "confirmed").length, "relationship")} on this path ${p.edges.filter((e) => e.state !== "confirmed").length === 1 ? "is" : "are"} not confirmed (inferred, stale, conflicting or unknown).`],
      citations,
      headline: `${a.name} connects to ${b.name} through ${p.nodes.slice(1, -1).map((n) => n.name).join(" → ") || "a direct relationship"} (${plural(p.edges.length, "hop")}; ${allConfirmed ? "every hop confirmed" : "includes unconfirmed relationships"}).`,
    };
  }
  const e = entities[0];
  const edges = g.adj.get(e.id) ?? [];
  const citations = await relationshipCitations(workspaceId, edges.slice(0, 8).map((x) => x.id), 1);
  const confirmed = edges.filter((x) => x.state === "confirmed");
  return {
    tool: "graph.neighbours", input: { entityId: e.id }, data: { relationships: edges.length },
    metrics: [
      { label: "Confirmed relationships", value: confirmed.length, status: "verified" },
      { label: "Inferred / unconfirmed", value: edges.length - confirmed.length, status: "potential" },
    ],
    sections: [{ title: `Relationships of ${e.name}`, items: edges.slice(0, 20).map((x) => {
      const other = g.byId.get(x.source === e.id ? x.target : x.source)!;
      return { label: `${x.source === e.id ? "→" : "←"} ${x.type.replace(/_/g, " ")} ${other.name}`, detail: `${typeLabel(other.type)} · ${x.state}`, status: x.state === "confirmed" ? "verified" as const : "potential" as const, entityId: other.id, href: entityHref(other.id) };
    }) }],
    known: [`${e.name} has ${plural(edges.length, "recorded relationship")}.`],
    unknown: edges.length ? [] : ["No relationships are recorded for this entity."],
    citations,
    headline: `${e.name} (${typeLabel(e.type).toLowerCase()}) has ${plural(confirmed.length, "confirmed relationship")} and ${plural(edges.length - confirmed.length, "unconfirmed relationship")}.`,
  };
}

// ───────────────────────────── Incident / blast radius ─────────────────────────────
export async function incidentTool(workspaceId: string, question: string, entities: Node[]): Promise<ToolResult> {
  let target: Node | null = entities[0] ?? null;
  if (!target) {
    const t = typesInQuestion(question).find((x) => ENTITY_TYPES[x] === "Infrastructure" || x === "platform" || x === "repository" || x === "integration" || x === "external_service" || x === "certificate");
    if (t) target = await mostSharedOfType(workspaceId, t);
  }
  if (!target) return empty("incident.blast_radius", {}, "Name the failing component (e.g. a Dispatcher, CDN or integration) or select it in the estate to analyse its blast radius.", ["No failing component could be identified from the question."]);
  const impact = await computeImpact(workspaceId, target.id);
  if (!impact) return empty("incident.blast_radius", { entityId: target.id }, "The selected component is not in this workspace.");
  const verified = impact.impacted.filter((i) => i.certainty === "verified");
  const potential = impact.impacted.filter((i) => i.certainty === "potential");
  const count = (list: typeof verified, types: string[]) => list.filter((i) => types.includes(i.entity.type)).length;
  const vApps = count(verified, ["application"]), pApps = count(potential, ["application"]);
  const vSites = count(verified, ["website", "domain"]), pSites = count(potential, ["website", "domain"]);
  const relIds = impact.impacted.slice(0, 10).map((i) => i.path[i.path.length - 1].edge.id);
  const findings = await q<any>(`select distinct f.id, f.ref, f.title, f.severity from findings f join finding_entities fe on fe.finding_id = f.id
     where f.workspace_id = $1 and f.status not in ('closed','false_positive','validated') and fe.entity_id = any($2::uuid[]) order by f.severity limit 8`, [workspaceId, [target.id, ...impact.impacted.map((i) => i.entity.id)]]);
  const citations = mergeCitations([await entityCitations(workspaceId, [target.id], 2), await relationshipCitations(workspaceId, relIds, 1), await entityCitations(workspaceId, impact.recovery.map((r) => r.id), 1)]);
  const metrics: AnswerMetric[] = [
    { label: vApps === 1 ? "application" : "applications", value: vApps, status: "verified", detail: "Documented, confirmed dependency paths" },
    { label: (vSites + pSites) === 1 ? "website" : "websites", value: pSites + vSites, status: vSites && !pSites ? "verified" : "potential", detail: `${vSites} confirmed, ${pSites} via inferred or unconfirmed paths` },
    ...(pApps ? [{ label: "applications (potential)", value: pApps, status: "potential" as const }] : []),
    { label: impact.missingRecovery.length === 1 ? "recovery procedure" : "recovery procedures", value: impact.missingRecovery.length, status: "missing", detail: impact.missingRecovery.map((m) => m.name).join(", ").slice(0, 240) || undefined },
    ...(impact.regions.length ? [{ label: impact.regions.length === 1 ? "region" : "regions", value: impact.regions.length, status: "potential" as const, detail: impact.regions.join(", ").slice(0, 240) }] : []),
  ];
  const describe = (i: (typeof verified)[number]) => `${typeLabel(i.entity.type)} · ${i.depth === 1 ? "direct" : `${i.depth} hops`} via ${i.path.map((p) => p.edge.type.replace(/_/g, " ")).join(" → ")}`;
  return {
    tool: "incident.blast_radius", input: { entityId: target.id, scenario: "unavailable" },
    data: { target: target.name, verified: verified.length, potential: potential.length, missingRecovery: impact.missingRecovery.length, regions: impact.regions },
    metrics,
    sections: [
      { title: "Verified impact", body: verified.length ? undefined : "No dependency on this component is confirmed by reviewed evidence.", items: verified.slice(0, 15).map((i) => ({ label: i.entity.name, detail: describe(i), status: "verified" as const, entityId: i.entity.id, href: entityHref(i.entity.id) })) },
      { title: "Potential impact", body: potential.length ? undefined : "No additional potential impact was inferred.", items: potential.slice(0, 15).map((i) => ({ label: i.entity.name, detail: describe(i), status: "potential" as const, entityId: i.entity.id, href: entityHref(i.entity.id) })) },
      { title: "Recovery", items: [
        ...impact.recovery.map((r) => ({ label: r.name, detail: `${typeLabel(r.type)} on record`, status: "verified" as const, entityId: r.id, href: entityHref(r.id) })),
        ...impact.missingRecovery.map((m) => ({ label: `No documented recovery procedure for ${m.name}`, detail: impact.recoveryGaps.find((g) => g.entity_id === m.id)?.description ?? "Missing evidence", status: "missing" as const, entityId: m.id, href: entityHref(m.id) })),
      ] },
      ...(findings.length ? [{ title: "Relevant open findings", items: findings.map((f) => ({ label: `${f.ref} · ${f.title}`, detail: f.severity, findingId: f.id, href: `/security/findings?finding=${f.id}` })) }] : []),
      { title: "Containment (recommendations only)", body: "STRATUM never changes infrastructure. Review the verified paths first, fail over affected applications per their recovery procedures, and confirm potential impact with the listed owners before acting." },
    ],
    known: [`${plural(vApps, "application")} and ${plural(vSites, "website")} have confirmed dependency paths to ${target.name}.`, ...(impact.recovery.length ? [`${plural(impact.recovery.length, "recovery procedure")} documented.`] : [])],
    unknown: [
      ...(potential.length ? [`${plural(potential.length, "entity", "entities")} may be affected through inferred or unconfirmed relationships.`] : []),
      ...(impact.missingRecovery.length ? [`No recovery procedure is documented for ${impact.missingRecovery.map((m) => m.name).join(", ")}.`] : []),
    ],
    citations,
    headline: `If ${target.name} fails, ${plural(vApps, "application")}${vSites ? ` and ${plural(vSites, "website")}` : ""} ${vApps + vSites === 1 ? "is" : "are"} verified as affected through documented dependencies${impact.regions.length ? ` (regions ${impact.regions.join(", ")})` : ""}; ${pSites + pApps ? `${plural(pSites + pApps, "further system")} (${pSites} website${pSites === 1 ? "" : "s"}${pApps ? `, ${pApps} application${pApps === 1 ? "" : "s"}` : ""}) could be affected through unconfirmed paths` : "no further impact is inferred through unconfirmed paths"}, and ${plural(impact.missingRecovery.length, "recovery procedure")} ${impact.missingRecovery.length === 1 ? "is" : "are"} missing.`,
  };
}

// ───────────────────────────── Roadmap ─────────────────────────────
export async function roadmapTool(workspaceId: string): Promise<ToolResult> {
  const persisted = await listRoadmap(workspaceId);
  const w = phaseWindows();
  const items = persisted.items.length
    ? persisted.items.map((r) => ({ id: r.source_id, sourceType: r.source_type, ref: r.source_ref, title: r.title, phase: r.phase, score: r.priority_score, owner: r.owner, target: r.target_date, rationale: r.rationale, override: r.override_reason }))
    : (await planRoadmap(workspaceId)).map((r) => ({ id: r.sourceId, sourceType: r.sourceType, ref: r.sourceRef, title: r.title, phase: r.phase, score: r.priorityScore, owner: r.owner, target: r.targetDate, rationale: r.rationale, override: r.overrideReason }));
  if (!items.length) return empty("roadmap.priorities", {}, "There is nothing to prioritise: no open findings, technical debt or evidence gaps are recorded.");
  const top = [...items].sort((a, b) => b.score - a.score).slice(0, 8);
  const immediate = items.filter((i) => i.phase === "immediate");
  const unowned = items.filter((i) => !i.owner);
  const findingIds = top.filter((t) => t.sourceType === "finding").map((t) => t.id);
  const citations = mergeCitations([await findingCitations(workspaceId, findingIds, 1)]);
  const hrefFor = (t: (typeof top)[number]) => t.sourceType === "finding" ? `/security/findings?finding=${t.id}` : t.sourceType === "tech_debt" ? `/security/debt?debt=${t.id}` : `/reports/roadmap?item=${t.id}`;
  return {
    tool: "roadmap.priorities", input: { persisted: persisted.items.length > 0 }, data: { items: items.length, immediate: immediate.length },
    metrics: [
      { label: "Immediate actions", value: immediate.length, status: "verified", detail: "Critical risks and SLA-driven items" },
      { label: "Planned for 2027 quarters", value: items.length - immediate.length, status: "potential" },
      { label: "Without an owner", value: unowned.length, status: "missing" },
    ],
    sections: [
      { title: "Top priorities", items: top.map((t) => ({ label: `${t.title}`, detail: `${w[t.phase as keyof typeof w].label} · score ${t.score} · target ${t.target}${t.owner ? ` · ${t.owner}` : " · no owner"}`, status: t.phase === "immediate" ? "verified" as const : "potential" as const, ...(t.sourceType === "finding" ? { findingId: t.id } : {}), href: hrefFor(t) })) },
      { title: "Why these first", body: top.slice(0, 3).map((t) => `${t.ref}: ${t.rationale}${t.override ? ` (${t.override})` : ""}`).join("\n") },
    ],
    known: [`${items.length} roadmap items derived from open findings, technical debt and evidence gaps.`],
    unknown: [...(unowned.length ? [`${plural(unowned.length, "item")} have no responsible owner.`] : []), ...(!persisted.items.length ? ["The roadmap has not been generated yet; priorities were computed on the fly."] : [])],
    citations,
    headline: `Start with ${top.slice(0, 3).map((t) => t.ref).join(", ")}. ${plural(immediate.length, "item")} must be handled immediately (critical risks or remediation SLAs that fall before Q1 ${persisted.year}); ${items.length - immediate.length} are scheduled across the 2027 quarters.`,
  };
}
