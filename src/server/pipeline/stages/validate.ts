// Stage 5 — Validate: conflicts between documents (both claims preserved), missing and outdated evidence gaps.
import { q, one, tx } from "../../db";
import { buildModel, loadActiveClaims, MULTI_VALUED, type ClaimRow, type EntityModel, type Model } from "../../intelligence/model";
import { comparable, daysBetween, parseDate, referenceDate, sha256, stableStringify } from "../../intelligence/normalize";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/domain";
import type { RunContext } from "../context";
import type { StageResult } from "../index";

/** Attributes that describe rather than assert; different wording is not a conflict. */
const NOT_CONFLICTING = new Set(["description", "notes", "title", "name", "purpose", "last_commit", "source", "url", "label", "summary", "remediation", "excerpt", "mentioned_in", "section", "page_title", "evidence_hint", "status_note", "comment", "sheet"]);

export async function validateStage(ctx: RunContext): Promise<StageResult> {
  const claims = await loadActiveClaims(ctx.workspaceId);
  const model = buildModel(claims);
  const ids = new Map((await q<{ id: string; type: string; key: string }>(`select id, type, key from entities where workspace_id = $1`, [ctx.workspaceId])).map((r) => [`${r.type}|${r.key}`, r.id]));
  const c = await detectConflicts(ctx, model, ids);
  await ctx.checkpoint();
  const g = await detectGaps(ctx, model, ids);
  await refreshVerification(ctx.workspaceId);
  return {
    stats: { conflicts_open: c.open, conflicts_new: c.created, conflicts_auto_closed: c.closed, conflicting_claims: c.claims, conflicts_by_attribute: c.byAttr, relationships_conflicting: c.rels, gaps_open: g.open, gaps_new: g.created, gaps_resolved: g.resolved, gaps_by_type: g.byType },
    message: `${c.open} open conflicts (${c.created} new) · ${g.open} evidence gaps (${g.created} new, ${g.resolved} resolved)`,
  };
}

interface ConflictDraft { entity: EntityModel; attribute: string; claims: ClaimRow[]; values: { value: unknown; claim_id: string; document_id: string }[] }

export function findConflicts(model: Model): ConflictDraft[] {
  const out: ConflictDraft[] = [];
  for (const e of model.entities.values()) {
    if (e.referencedOnly) continue;
    const by = new Map<string, ClaimRow[]>();
    for (const c of e.claims) {
      if (c.predicate === "exists" || c.predicate.startsWith("rel:") || MULTI_VALUED.has(c.predicate) || NOT_CONFLICTING.has(c.predicate) || c.predicate.startsWith("_")) continue;
      if (c.status === "rejected") continue;
      const l = by.get(c.predicate) ?? [];
      l.push(c);
      by.set(c.predicate, l);
    }
    for (const [attr, list] of by) {
      const groups = new Map<string, ClaimRow[]>();
      for (const c of list) { const k = comparable(c.value); if (!k) continue; const g = groups.get(k) ?? []; g.push(c); groups.set(k, g); }
      if (groups.size < 2) continue;
      // Only disagreements between different documents are conflicts (spec §27: both claims preserved).
      const docsPerValue = [...groups.values()].map((g) => new Set(g.map((c) => c.document_id)));
      const allDocs = new Set(list.map((c) => c.document_id));
      if (allDocs.size < 2) continue;
      if (docsPerValue.every((d) => d.size === allDocs.size)) continue;
      const involved = [...groups.values()].flat();
      out.push({ entity: e, attribute: attr, claims: involved, values: involved.map((c) => ({ value: c.value, claim_id: c.id, document_id: c.document_id })) });
    }
  }
  return out;
}

async function detectConflicts(ctx: RunContext, model: Model, ids: Map<string, string>) {
  const drafts = findConflicts(model);
  const existing = new Map((await q<{ id: string; subject_type: string; subject_key: string; attribute: string; status: string; claim_ids: string[] }>(
    `select id, subject_type, subject_key, attribute, status, claim_ids from conflicts where workspace_id = $1`, [ctx.workspaceId])).map((r) => [`${r.subject_type}|${r.subject_key}|${r.attribute}`, r]));
  let created = 0, closed = 0;
  const live = new Set<string>();
  const conflictingClaimIds: string[] = [];
  const byAttr: Record<string, number> = {};
  await tx(async (c) => {
    for (const d of drafts) {
      const k = `${d.entity.type}|${d.entity.key}|${d.attribute}`;
      live.add(k);
      const prev = existing.get(k);
      const claimIds = [...new Set(d.claims.map((x) => x.id))];
      if (prev && prev.status !== "open") {
        // A human already resolved this conflict: never overwritten by a rebuild. New, unseen claims stay proposed.
        continue;
      }
      byAttr[d.attribute] = (byAttr[d.attribute] ?? 0) + 1;
      conflictingClaimIds.push(...claimIds);
      const entityId = ids.get(`${d.entity.type}|${d.entity.key}`) ?? null;
      if (!prev) {
        created++;
        const row = await one<{ id: string }>(`insert into conflicts(workspace_id, entity_id, subject_type, subject_key, attribute, claim_ids, values) values ($1,$2,$3,$4,$5,$6,$7)
                         on conflict (workspace_id, subject_type, subject_key, attribute) do update set claim_ids = excluded.claim_ids, values = excluded.values returning id`,
          [ctx.workspaceId, entityId, d.entity.type, d.entity.key, d.attribute, claimIds, JSON.stringify(d.values)], c);
        if (entityId) await q(`insert into entity_history(workspace_id, entity_id, change, after, run_id) values ($1,$2,'conflict',$3,$4)`,
          [ctx.workspaceId, entityId, JSON.stringify({ attribute: d.attribute, conflict_id: row!.id, values: d.values.map((v) => v.value) }), ctx.runId], c);
      } else if (stableStringify([...prev.claim_ids].sort()) !== stableStringify([...claimIds].sort())) {
        await q(`update conflicts set claim_ids = $2, values = $3, entity_id = coalesce($4, entity_id) where id = $1`, [prev.id, claimIds, JSON.stringify(d.values), entityId], c);
      }
    }
    // Open conflicts whose documents no longer disagree close automatically (with the reason recorded).
    for (const [k, prev] of existing) {
      if (live.has(k) || prev.status !== "open") continue;
      await q(`update conflicts set status = 'resolved', resolved_at = now(), resolution = $2 where id = $1`, [prev.id, JSON.stringify({ reason: "Source documents no longer disagree", run_id: ctx.runId })], c);
      await q(`update claims set status = 'proposed' where id = any($1) and status = 'conflicting' and reviewed_by is null`, [prev.claim_ids], c);
      closed++;
    }
    if (conflictingClaimIds.length) await q(`update claims set status = 'conflicting' where id = any($1) and status = 'proposed' and reviewed_by is null`, [conflictingClaimIds], c);
  });
  // Relationships asserted by the same source row as a conflicting attribute are conflicting too.
  const rels = await q(
    `update relationships r set state = 'conflicting'
      where r.workspace_id = $1 and r.state in ('confirmed','inferred') and exists (
        select 1 from relationship_evidence re join claims rc on rc.id = re.claim_id
          join claims ac on ac.document_id = rc.document_id and ac.locator = rc.locator and ac.subject_key = rc.subject_key and ac.status = 'conflicting' and ac.workspace_id = $1
         where re.relationship_id = r.id and rc.predicate like 'rel:%')
      returning r.id`, [ctx.workspaceId]);
  const open = await one<{ n: number }>(`select count(*)::int as n from conflicts where workspace_id = $1 and status = 'open'`, [ctx.workspaceId]);
  return { created, closed, open: open?.n ?? 0, claims: new Set(conflictingClaimIds).size, byAttr, rels: rels.length };
}

export async function refreshVerification(workspaceId: string) {
  await q(
    `update entities e set verification_status = v.s from (
       select e2.id, case
         when exists (select 1 from conflicts cf where cf.entity_id = e2.id and cf.status = 'open') then 'conflicting'
         when e2.verification_status = 'stale' then 'stale'
         when exists (select 1 from entity_evidence ee join claims c on c.id = ee.claim_id where ee.entity_id = e2.id and c.status = 'confirmed') then 'confirmed'
         else 'proposed' end as s
       from entities e2 where e2.workspace_id = $1) v
     where e.id = v.id and e.verification_status is distinct from v.s`, [workspaceId]);
}

// ───────────────────────── Evidence gaps ─────────────────────────

interface GapDraft { type: string; entity: EntityModel | null; description: string; severity: string; key: string }

const isProd = (e: EntityModel) => {
  const env = String(e.attributes.environment ?? "").toLowerCase();
  return !env || /prod/.test(env);
};

export function findGaps(model: Model): GapDraft[] {
  const ref = referenceDate();
  const out: GapDraft[] = [];
  const ents = [...model.entities.values()].filter((e) => !e.referencedOnly);
  // Adjacency indexes built once (per-entity scans over all relationships are quadratic on large estates).
  const outIdx = new Map<EntityModel, Map<string, any[]>>();
  const inIdx = new Map<EntityModel, Map<string, any[]>>();
  const push = (idx: Map<EntityModel, Map<string, any[]>>, e: EntityModel, type: string, r: any) => {
    let m = idx.get(e); if (!m) idx.set(e, (m = new Map()));
    let l = m.get(type); if (!l) m.set(type, (l = []));
    l.push(r);
  };
  for (const r of model.rels.values()) { push(outIdx, r.src, r.type, r); push(inIdx, r.dst, r.type, r); }
  const relsFrom = (e: EntityModel, type: string): (typeof model.rels extends Map<any, infer R> ? R : never)[] => outIdx.get(e)?.get(type) ?? [];
  const relsTo = (e: EntityModel, type: string): (typeof model.rels extends Map<any, infer R> ? R : never)[] => inIdx.get(e)?.get(type) ?? [];
  const label = (e: EntityModel) => `${ENTITY_TYPE_LABELS[e.type as EntityType] ?? e.type} ${e.name}`;
  const add = (type: string, e: EntityModel | null, description: string, severity: string, key?: string) => out.push({ type, entity: e, description, severity, key: key ?? `${type}:${e ? `${e.type}:${e.key}` : ""}` });

  for (const e of ents.filter((x) => x.type === "application")) {
    const a = e.attributes;
    const owners = relsTo(e, "owns");
    if (!a.business_owner && !a.owner) add("missing_owner", e, `${label(e)} has no business owner recorded in any source document.`, "high");
    if (!a.technical_owner && !owners.length && !a.owner) add("missing_technical_owner", e, `${label(e)} has no technical owner recorded.`, "medium");
    const hasRecovery = a.rto || a.rpo || a.recovery_method || relsFrom(e, "documented_in").some((r) => r.dst.type === "recovery_plan");
    if (!hasRecovery) add("missing_recovery_plan", e, `${label(e)} has no documented backup and recovery plan (RTO/RPO, restore method).`, "high");
    else {
      const last = parseDate(a.last_recovery_test);
      const result = String(a.recovery_test_result ?? "").toLowerCase();
      if (!last) add("unverified_recovery_plan", e, `${label(e)} has a recovery plan that has never been tested.`, "high");
      else if (daysBetween(last, ref) < -365) add("unverified_recovery_plan", e, `${label(e)} recovery plan was last tested on ${last}, more than 12 months ago.`, "medium");
      else if (/fail/.test(result)) add("unverified_recovery_plan", e, `${label(e)} last restore test failed (${a.recovery_test_result}).`, "high");
    }
    if (!relsFrom(e, "uses_repository").length) add("missing_repository", e, `${label(e)} is not mapped to any source repository.`, "low");
    if (!relsFrom(e, "documented_in").some((r) => r.dst.type === "runbook") && !a.runbook) add("missing_runbook", e, `${label(e)} has no incident response runbook coverage.`, "medium");
  }
  // Shared infrastructure that production traffic depends on needs its own recovery procedure.
  for (const disp of ents.filter((x) => x.type === "dispatcher" && !x.referencedOnly)) {
    const dependants = relsTo(disp, "routes_through");
    if (!dependants.length) continue;
    const recovery = relsFrom(disp, "documented_in").some((r) => r.dst.type === "recovery_plan") || disp.attributes.recovery_method || disp.attributes.rto;
    if (!recovery) add("missing_recovery_plan", disp, `${label(disp)} serves ${dependants.length} application(s)/website(s) but no backup and recovery procedure covers it (runbook coverage alone is not a tested recovery plan).`, "high");
  }
  for (const w of ents.filter((x) => x.type === "website")) {
    if (!isProd(w)) continue;
    const a = w.attributes;
    const waf = relsFrom(w, "protected_by").length || a.waf_mode;
    if (!waf) add("missing_waf_evidence", w, `${label(w)} has no WAF policy evidence.`, "medium");
    const monitored = relsFrom(w, "monitored_by").length || relsTo(w, "monitors").length;
    if (!monitored) add("missing_monitoring", w, `${label(w)} has no synthetic or availability monitoring evidence.`, "medium");
    if (!relsTo(w, "hosts_website").length && !relsFrom(w, "serves").length) add("unmapped_website", w, `${label(w)} is not linked to an owning application.`, "low");
  }
  for (const acc of ents.filter((x) => x.type === "privileged_account" || x.type === "service_identity")) {
    const a = acc.attributes;
    if (!a.owner) add("missing_owner", acc, `${label(acc)} has no accountable owner.`, acc.type === "privileged_account" ? "high" : "medium");
    const rev = parseDate(acc.type === "privileged_account" ? a.last_review : a.last_rotated);
    if (rev && daysBetween(rev, ref) < -365) add("stale_evidence", acc, `${label(acc)} was last ${acc.type === "privileged_account" ? "reviewed" : "rotated"} on ${rev} (over 12 months ago).`, "medium");
  }
  for (const m of ents.filter((x) => x.type === "monitor")) {
    const life = String(m.attributes.alert_lifecycle ?? "");
    if (!life || life === "configured") add("missing_alert_delivery_evidence", m, `${label(m)} has no evidence that alerts were fired and delivered.`, "low");
  }
  // Evidence tracker items: outdated evidence (> 365 days) and missing evidence.
  const items = new Map<string, ClaimRow[]>();
  for (const c of model.claims) if (c.subject_type === "evidence_item") { const l = items.get(c.subject_key) ?? []; l.push(c); items.set(c.subject_key, l); }
  for (const [key, list] of items) {
    const get = (p: string) => list.find((c) => c.predicate === p)?.value;
    const name = list.find((c) => c.subject_name)?.subject_name ?? key;
    const date = parseDate(get("evidence_date"));
    const status = String(get("evidence_status") ?? "").toLowerCase();
    const control = get("control_id");
    if (date && daysBetween(date, ref) < -365) add("stale_evidence", null, `Evidence "${name}"${control ? ` for control ${control}` : ""} was collected on ${date}, more than 12 months before the assessment date.`, "medium", `stale_evidence:evidence_item:${key}`);
    else if (/missing|not (provided|available|collected)|outstanding|requested|none/.test(status) || (!date && /^$/.test(String(get("evidence") ?? "")))) add("missing_evidence", null, `Evidence${control ? ` for control ${control}` : ` "${name}"`} is ${status || "not provided"}.`, "medium", `missing_evidence:evidence_item:${key}`);
  }
  // Unresolved references.
  for (const r of model.rels.values()) {
    if (r.dst.referencedOnly && ["application", "website", "repository", "integration", "dispatcher", "certificate", "service_identity", "recovery_plan", "runbook"].includes(r.dst.type)) {
      add("unresolved_reference", r.dst, `${label(r.src)} references ${label(r.dst)} which is not recorded in any inventory.`, "low", `unresolved_reference:${r.dst.type}:${r.dst.key}`);
    }
  }
  const dedup = new Map<string, GapDraft>();
  for (const g of out) if (!dedup.has(g.key)) dedup.set(g.key, g);
  return [...dedup.values()];
}

async function detectGaps(ctx: RunContext, model: Model, ids: Map<string, string>) {
  const drafts = findGaps(model);
  let created = 0;
  const fps: string[] = [];
  const byType: Record<string, number> = {};
  const rows = drafts.map((g) => {
    byType[g.type] = (byType[g.type] ?? 0) + 1;
    const fp = sha256(g.key);
    fps.push(fp);
    return { entity_id: g.entity ? ids.get(`${g.entity.type}|${g.entity.key}`) ?? null : null, gap_type: g.type, description: g.description, severity: g.severity, fingerprint: fp };
  });
  await tx(async (c) => {
    for (let i = 0; i < rows.length; i += 1000) {
      const r = await c.query(
        `insert into evidence_gaps(workspace_id, entity_id, gap_type, description, severity, fingerprint, detected_run_id)
         select $1, x.entity_id, x.gap_type, x.description, x.severity, x.fingerprint, $3
           from jsonb_to_recordset($2::jsonb) as x(entity_id uuid, gap_type text, description text, severity text, fingerprint text)
         on conflict (workspace_id, fingerprint) do update set description = excluded.description, severity = excluded.severity, entity_id = coalesce(excluded.entity_id, evidence_gaps.entity_id),
           status = 'open', resolved_at = null
         returning (xmax = 0) as inserted`,
        [ctx.workspaceId, JSON.stringify(rows.slice(i, i + 1000)), ctx.runId]);
      created += r.rows.filter((x: any) => x.inserted).length;
    }
    await c.query(`update evidence_gaps set status = 'resolved', resolved_at = now() where workspace_id = $1 and status = 'open' and fingerprint not in (select unnest($2::text[]))`, [ctx.workspaceId, fps]);
  });
  const resolved = await one<{ n: number }>(`select count(*)::int as n from evidence_gaps where workspace_id = $1 and status = 'resolved' and resolved_at >= $2`, [ctx.workspaceId, ctx.startedAt]);
  const open = await one<{ n: number }>(`select count(*)::int as n from evidence_gaps where workspace_id = $1 and status = 'open'`, [ctx.workspaceId]);
  return { created, resolved: resolved?.n ?? 0, open: open?.n ?? 0, byType };
}
