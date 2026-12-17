// Imports requirement catalogues into versioned frameworks (§9), creates/refreshes the default assessment for every
// active framework version, and proposes rule-based evidence mappings. Suggestions only: control_results.outcome
// stays 'not_assessed' until a human decides, and a control without mapped evidence is never suggested as pass.
import { one, q, tx } from "../db";
import type { ParsedDocument } from "../ingest/types";
import { parseFramework, type ParsedFramework } from "./frameworks";
import { refreshSuggestions } from "../assessments/suggest";
import { auxRecords, type EstateData } from "./analyzers/data";
import { clean } from "./normalize";

export async function importFrameworks(workspaceId: string): Promise<{ stats: Record<string, unknown>; versionIds: string[] }> {
  // Documents whose current version produced control_baseline claims.
  const docs = await q<{ document_id: string; version_id: string; file_name: string; content: ParsedDocument }>(
    `select d.id as document_id, d.current_version_id as version_id, d.file_name, dc.content
       from documents d join document_content dc on dc.version_id = d.current_version_id
      where d.workspace_id = $1 and d.status = 'active' and d.processing_status = 'parsed'
        and exists (select 1 from claims c where c.version_id = d.current_version_id and c.capability = 'control_baseline' and c.status <> 'rejected')
      order by d.rel_path`, [workspaceId]);
  let created = 0, unchanged = 0, sections = 0, controls = 0;
  const versionIds: string[] = [];
  const frameworks: { name: string; label: string | null; sections: number; controls: number; version_no: number; new_version: boolean }[] = [];
  for (const doc of docs) {
    const fw = parseFramework(doc.content, doc.file_name);
    if (!fw) continue;
    const r = await importOne(workspaceId, doc.document_id, doc.version_id, fw);
    versionIds.push(r.versionId);
    if (r.created) created++; else unchanged++;
    sections += fw.sections.length; controls += fw.controls.length;
    frameworks.push({ name: fw.name, label: fw.label, sections: fw.sections.length, controls: fw.controls.length, version_no: r.versionNo, new_version: r.created });
  }
  return { stats: { frameworks: frameworks.length, framework_versions_created: created, framework_versions_unchanged: unchanged, framework_sections: sections, controls_imported: controls, framework_detail: frameworks }, versionIds };
}

async function importOne(workspaceId: string, documentId: string, docVersionId: string, fw: ParsedFramework) {
  return tx(async (c) => {
    await q(`select pg_advisory_xact_lock(hashtext('nexora.framework'), hashtext($1))`, [`${workspaceId}:${fw.key}`], c);
    const f = await one<{ id: string }>(
      `insert into frameworks(workspace_id, key, name, description, source_document_id) values ($1,$2,$3,$4,$5)
       on conflict (workspace_id, key) do update set name = excluded.name, description = coalesce(excluded.description, frameworks.description), source_document_id = excluded.source_document_id
       returning id`, [workspaceId, fw.key, fw.name, fw.description, documentId], c);
    const existing = await one<{ id: string; version_no: number; status: string }>(`select id, version_no, status from framework_versions where framework_id = $1 and content_hash = $2`, [f!.id, fw.contentHash], c);
    if (existing) {
      // Same content: keep the version (and its history). Re-activate it if the content was reverted.
      if (existing.status !== "active") {
        await q(`update framework_versions set status = 'superseded' where framework_id = $1 and id <> $2 and status = 'active'`, [f!.id, existing.id], c);
        await q(`update framework_versions set status = 'active' where id = $1`, [existing.id], c);
      }
      await q(`update framework_versions set source_version_id = $2 where id = $1`, [existing.id, docVersionId], c);
      return { versionId: existing.id, versionNo: existing.version_no, created: false };
    }
    const no = (await one<{ n: number }>(`select coalesce(max(version_no), 0) + 1 as n from framework_versions where framework_id = $1`, [f!.id], c))!.n;
    await q(`update framework_versions set status = 'superseded' where framework_id = $1 and status = 'active'`, [f!.id], c);
    const v = await one<{ id: string }>(
      `insert into framework_versions(workspace_id, framework_id, version_no, source_version_id, content_hash, status, label, title, stats)
       values ($1,$2,$3,$4,$5,'active',$6,$7,$8) returning id`,
      [workspaceId, f!.id, no, docVersionId, fw.contentHash, fw.label, fw.title, JSON.stringify({ sections: fw.sections.length, controls: fw.controls.length })], c);
    const secId = new Map<string, string>();
    // Parents first (unlimited nesting).
    const pending = [...fw.sections];
    let guard = 0;
    while (pending.length && guard++ < 10000) {
      const s = pending.shift()!;
      if (s.parent && !secId.has(s.parent) && pending.some((p) => p.code === s.parent)) { pending.push(s); continue; }
      const row = await one<{ id: string }>(`insert into framework_sections(workspace_id, framework_version_id, parent_id, original_id, title, ordinal) values ($1,$2,$3,$4,$5,$6) returning id`,
        [workspaceId, v!.id, s.parent ? secId.get(s.parent) ?? null : null, s.code, s.title, s.ordinal], c);
      secId.set(s.code, row!.id);
    }
    await q(
      `insert into controls(workspace_id, framework_version_id, section_id, original_id, title, description, applicability, evidence_hints, source_locator, ordinal, metadata)
       select $1, $2, x.section_id, x.original_id, x.title, x.description, x.applicability, x.hints, x.locator, x.ordinal, x.metadata
         from jsonb_to_recordset($3::jsonb) as x(section_id uuid, original_id text, title text, description text, applicability jsonb, hints text[], locator jsonb, ordinal int, metadata jsonb)
       on conflict (framework_version_id, original_id) do nothing`,
      [workspaceId, v!.id, JSON.stringify(fw.controls.map((ct) => ({ section_id: ct.section ? secId.get(ct.section) ?? null : null, original_id: ct.id, title: ct.title, description: ct.description, applicability: ct.applicability, hints: ct.evidenceHints, locator: ct.locator, ordinal: ct.ordinal, metadata: ct.metadata })))], c);
    return { versionId: v!.id, versionNo: no, created: true };
  });
}

// ── Rule-based evidence mapping ──
const TOPIC_RULES: { re: RegExp; label: string; entityTypes: string[]; docClasses: string[] }[] = [
  { re: /\b(owner(ship)?|accountab|responsib)/i, label: "ownership", entityTypes: ["application"], docClasses: ["application_inventory", "ownership_matrix"] },
  { re: /\b(inventor|asset|websites?|site)\b/i, label: "inventory", entityTypes: ["website", "application"], docClasses: ["website_inventory", "application_inventory"] },
  { re: /\b(waf|web application firewall|blocking mode|bot|rate limit|rate control)/i, label: "WAF", entityTypes: ["waf", "website"], docClasses: ["waf_policy", "cdn_config"] },
  { re: /\b(cdn|edge|origin|caching|cache)/i, label: "CDN / edge", entityTypes: ["cdn", "website"], docClasses: ["cdn_config", "architecture"] },
  { re: /\b(dispatcher|filter|publish tier|querybuilder|invalidation|crxde|crx)/i, label: "dispatcher", entityTypes: ["dispatcher"], docClasses: ["dispatcher_config", "architecture"] },
  { re: /\b(tls|certificate|ssl|https)/i, label: "TLS / certificates", entityTypes: ["certificate"], docClasses: ["certificates", "cdn_config"] },
  { re: /\b(privileged|administrator|admin|mfa|multi.?factor|access review|group membership)/i, label: "privileged access", entityTypes: ["privileged_account"], docClasses: ["privileged_access"] },
  { re: /\b(service (account|identit)|secret|credential|rotat|vault|\bkeys?\b)/i, label: "service identities", entityTypes: ["service_identity"], docClasses: ["service_identities"] },
  { re: /\b(vulnerab|scan|patch|cve|hotfix|service pack)/i, label: "vulnerabilities", entityTypes: ["vulnerability"], docClasses: ["vulnerability_scan", "environment_inventory"] },
  { re: /\b(dependenc|librar|supply.?chain|sbom|lockfile|packages?)/i, label: "dependencies", entityTypes: ["library", "repository"], docClasses: ["dependency_manifest", "vulnerability_scan"] },
  { re: /\b(code|pipeline|quality|build|secure development|repositor)/i, label: "engineering", entityTypes: ["repository"], docClasses: ["repository_inventory", "cloud_program_export"] },
  { re: /\b(integration|api|interface)/i, label: "integrations", entityTypes: ["integration"], docClasses: ["integration"] },
  { re: /\b(monitor|logging|alert|synthetic|availability|siem|event forwarding)/i, label: "monitoring", entityTypes: ["monitor"], docClasses: ["monitoring", "alert_evidence"] },
  { re: /\b(incident|escalat|runbook|on.?call)/i, label: "incident response", entityTypes: ["runbook"], docClasses: ["runbook"] },
  { re: /\b(backup|recover|restore|rto|rpo|disaster|failover|resilien)/i, label: "recovery", entityTypes: ["recovery_plan"], docClasses: ["recovery_plan"] },
  { re: /\b(environment|segregat|author|release|preview|non.?production|isolation)/i, label: "environments", entityTypes: ["environment"], docClasses: ["environment_inventory", "cloud_program_export"] },
  { re: /\b(dns|domain management|registrar|zone)/i, label: "DNS", entityTypes: ["dns_zone"], docClasses: ["dns"] },
  { re: /\b(vendor|third.?party|supplier|contract)/i, label: "third parties", entityTypes: ["external_service"], docClasses: ["integration"] },
];
const MAX_ENTITIES_PER_CONTROL = 8;
const MAX_DOCS_PER_CONTROL = 3;
const MAX_TOPICS_PER_CONTROL = 2;
const MIN_TOPIC_SCORE = 2;
function topicScore(re: RegExp, text: string) {
  if (!text) return 0;
  return text.match(new RegExp(re.source, "gi"))?.length ?? 0;
}

export async function mapControls(d: EstateData, versionIds: string[]) {
  if (!versionIds.length) return { mappings_proposed: 0 };
  const controls = await q<{ id: string; original_id: string; title: string; description: string | null; evidence_hints: string[] }>(
    `select id, original_id, title, description, evidence_hints from controls where workspace_id = $1 and framework_version_id = any($2::uuid[])`, [d.workspaceId, versionIds]);
  const docsByClass = new Map<string, string[]>();
  const docsByName = new Map<string, string>();
  const classOf = await q<{ id: string; classification: string | null; file_name: string }>(`select id, classification, file_name from documents where workspace_id = $1 and status = 'active' and processing_status = 'parsed' order by rel_path`, [d.workspaceId]);
  for (const x of classOf) {
    if (x.classification) (docsByClass.get(x.classification) ?? docsByClass.set(x.classification, []).get(x.classification)!).push(x.id);
    docsByName.set(x.file_name.toLowerCase(), x.id);
  }
  const tracker = auxRecords(d.auxClaims("evidence_item"));
  const checks = d.auxClaims("skill_package").filter((c) => c.predicate === "check");
  const risky = new Set((await q<{ id: string }>(
    `select fe.entity_id as id from finding_entities fe join findings f on f.id = fe.finding_id
      where f.workspace_id = $1 and f.duplicate_of is null and f.status in ('discovered','reviewed','confirmed')
     union select o.entity_id from policy_evaluations pe join observations o on o.id = pe.observation_id
      where pe.workspace_id = $1 and pe.verdict = 'violation' and o.entity_id is not null`, [d.workspaceId])).map((x) => x.id));
  const rows: { control_id: string; entity_id: string | null; claim_id: string | null; document_id: string | null; rationale: string }[] = [];
  for (const ct of controls) {
    const id = ct.original_id.toLowerCase();
    const text = `${ct.title} ${ct.description ?? ""} ${(ct.evidence_hints ?? []).join(" ")}`;
    // 1. Evidence trackers that cite this control id.
    for (const t of tracker.filter((x) => String(x.attrs.control_id ?? "").toLowerCase() === id)) {
      const ev = String(t.attrs.evidence ?? "");
      rows.push({ control_id: ct.id, entity_id: null, claim_id: t.claims.find((c) => c.predicate === "control_id")?.id ?? t.claims[0].id, document_id: docsByName.get(ev.toLowerCase()) ?? null,
        rationale: `Evidence tracker lists "${ev || "no evidence"}" for ${ct.original_id} (status: ${t.attrs.evidence_status ?? "unknown"}${t.attrs.evidence_date ? `, reviewed ${t.attrs.evidence_date}` : ""}).` });
    }
    // 2. Developer skill package checks that declare this control.
    for (const c of checks) {
      const v = c.value as any;
      if ([v?.maps ?? []].flat().some((m: string) => clean(m).toLowerCase() === id)) rows.push({ control_id: ct.id, entity_id: null, claim_id: c.id, document_id: null, rationale: `Skill package check ${v.id} "${v.title}" maps to ${ct.original_id}.` });
    }
    // 3. Topic rules, scored on the control's own wording. Only the strongest topics map, and only a few
    //    documents and the most relevant estate records (those with open findings / policy violations first).
    const scored = TOPIC_RULES.map((r) => ({ r, score: topicScore(r.re, ct.title) * 2 + topicScore(r.re, ct.description ?? "") + topicScore(r.re, (ct.evidence_hints ?? []).join(" ")) * 1.5 }))
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
    // Strong topics map; with none, the single best weak match maps (still only proposed, for human review).
    const strong = scored.filter((x) => x.score >= MIN_TOPIC_SCORE).slice(0, MAX_TOPICS_PER_CONTROL);
    const chosen = strong.length ? strong : scored.slice(0, 1);
    const seenDocs = new Set<string>();
    let docs = 0, ents = 0;
    for (const { r, score } of chosen) {
      for (const cls of r.docClasses) for (const docId of docsByClass.get(cls) ?? []) {
        if (docs >= MAX_DOCS_PER_CONTROL || seenDocs.has(docId)) continue;
        seenDocs.add(docId); docs++;
        rows.push({ control_id: ct.id, entity_id: null, claim_id: null, document_id: docId, rationale: `Document classified as ${cls.replace(/_/g, " ")} matches the control topic (${r.label}; relevance ${score.toFixed(1)}).` });
      }
      const cands = r.entityTypes.flatMap((t) => d.byType(t)).sort((a, b) => (risky.has(b.id) ? 1 : 0) - (risky.has(a.id) ? 1 : 0));
      for (const e of cands) {
        if (ents >= MAX_ENTITIES_PER_CONTROL) break;
        ents++;
        rows.push({ control_id: ct.id, entity_id: e.id, claim_id: null, document_id: null,
          rationale: `${e.type.replace(/_/g, " ")} "${e.name}" is in scope of this control's topic (${r.label})${risky.has(e.id) ? " and has open findings or policy violations" : ""}.` });
      }
    }
  }
  let inserted = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const r = await q(
      `insert into control_mappings(workspace_id, control_id, entity_id, claim_id, document_id, origin, status, rationale)
       select $1, x.control_id, x.entity_id, x.claim_id, x.document_id, 'rule', 'proposed', x.rationale
         from jsonb_to_recordset($2::jsonb) as x(control_id uuid, entity_id uuid, claim_id uuid, document_id uuid, rationale text)
       on conflict do nothing returning id`, [d.workspaceId, JSON.stringify(rows.slice(i, i + 1000))]);
    inserted += r.length;
  }
  // Undecided rule mappings this run no longer proposes are withdrawn; human-decided mappings are never touched.
  const pruned = await q(
    `delete from control_mappings m where m.workspace_id = $1 and m.origin = 'rule' and m.status = 'proposed' and m.decided_by is null
        and m.control_id in (select id from controls where workspace_id = $1 and framework_version_id = any($3::uuid[]))
        and not exists (select 1 from jsonb_to_recordset($2::jsonb) as x(control_id uuid, entity_id uuid, claim_id uuid, document_id uuid)
                         where x.control_id = m.control_id and x.entity_id is not distinct from m.entity_id
                           and x.claim_id is not distinct from m.claim_id and x.document_id is not distinct from m.document_id)
      returning m.id`, [d.workspaceId, JSON.stringify(rows), versionIds]);
  const unmapped = await one<{ n: number }>(`select count(*)::int as n from controls c where c.workspace_id = $1 and c.framework_version_id = any($2::uuid[]) and not exists (select 1 from control_mappings m where m.control_id = c.id)`, [d.workspaceId, versionIds]);
  return { mappings_proposed: rows.length, mappings_new: inserted, mappings_withdrawn: pruned.length, controls_without_evidence: unmapped!.n };
}

/** Default assessment per active framework version; control_results seeded as not_assessed with engine suggestions. */
export async function ensureAssessments(workspaceId: string, versionIds: string[]) {
  const out: { assessment_id: string; framework: string; controls: number; suggested: Record<string, number> }[] = [];
  for (const vid of versionIds) {
    const v = await one<{ status: string; name: string; label: string | null; version_no: number }>(`select v.status, f.name, v.label, v.version_no from framework_versions v join frameworks f on f.id = v.framework_id where v.id = $1 and v.workspace_id = $2`, [vid, workspaceId]);
    if (!v || v.status !== "active") continue;
    const a = await tx(async (c) => {
      await q(`select pg_advisory_xact_lock(hashtext('nexora.assessment'), hashtext($1))`, [vid], c);
      let row = await one<{ id: string }>(`select id from assessments where workspace_id = $1 and framework_version_id = $2 and created_by is null and scope_entity_id is null order by created_at limit 1`, [workspaceId, vid], c);
      if (!row) row = await one<{ id: string }>(`insert into assessments(workspace_id, framework_version_id, name, status) values ($1,$2,$3,'in_progress') returning id`, [workspaceId, vid, `${v.name}${v.label ? ` ${v.label}` : ` v${v.version_no}`} — estate baseline`], c);
      await q(`insert into control_results(workspace_id, assessment_id, control_id) select $1, $2, id from controls where framework_version_id = $3 on conflict (assessment_id, control_id) do nothing`, [workspaceId, row!.id, vid], c);
      return row!.id;
    });
    const n = await refreshSuggestions(workspaceId, a);
    const sug = await q<{ s: string; n: number }>(`select coalesce(suggested_outcome, 'none') as s, count(*)::int as n from control_results where assessment_id = $1 group by 1`, [a]);
    out.push({ assessment_id: a, framework: v.name, controls: n, suggested: Object.fromEntries(sug.map((x) => [x.s, x.n])) });
  }
  return out;
}
