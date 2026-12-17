// Stage 4 — Correlate: project the active claims into entities (stable ids via unique(workspace,type,key)),
// entity evidence and history, and relationships with evidence and an honest state.
import { q, tx } from "../../db";
import { ENTITY_TYPES } from "@/lib/domain";
import { buildModel, isStructured, loadActiveClaims, RESOLVABLE, type EntityModel, type Model, type RelModel } from "../../intelligence/model";
import { stableStringify } from "../../intelligence/normalize";
import type { RunContext } from "../context";
import type { StageResult } from "../index";

export async function correlateStage(ctx: RunContext): Promise<StageResult> {
  const claims = await loadActiveClaims(ctx.workspaceId);
  const model = buildModel(claims);
  await ctx.checkpoint({ entities: model.entities.size, relationships: model.rels.size });
  const e = await persistEntities(ctx, model);
  await ctx.checkpoint();
  const r = await persistRelationships(ctx, model, e.ids);
  if (e.created + r.created > 1000) await q(`analyze entities, entity_evidence, relationships, relationship_evidence`);
  const aliasMerges = claims.filter((c) => c.subject_type === "application" && model.resolve("application", c.subject_key) !== c.subject_key).length;
  const byType: Record<string, number> = {};
  for (const en of model.entities.values()) byType[en.type] = (byType[en.type] ?? 0) + 1;
  return {
    stats: { claims_correlated: claims.length, entities: model.entities.size, entities_created: e.created, entities_updated: e.updated, entities_unchanged: e.unchanged,
      relationships: model.rels.size, relationships_created: r.created, relationship_states: r.states, alias_resolutions: aliasMerges, entities_by_type: byType, relationships_marked_stale: r.stale },
    message: `${model.entities.size} entities (${e.created} new, ${e.updated} updated) · ${model.rels.size} relationships · ${aliasMerges} alias resolutions`,
  };
}

async function persistEntities(ctx: RunContext, model: Model) {
  const existing = new Map((await q<{ id: string; type: string; key: string; name: string; attributes: any; verification_status: string }>(
    `select id, type, key, name, attributes, verification_status from entities where workspace_id = $1`, [ctx.workspaceId])).map((r) => [`${r.type}|${r.key}`, r]));
  // Human conflict resolutions with a free-text value override the attribute computed from claims.
  const overrides = new Map<string, Record<string, unknown>>();
  for (const o of await q<{ subject_type: string; subject_key: string; attribute: string; value: unknown }>(
    `select subject_type, subject_key, attribute, resolution->'value' as value from conflicts
      where workspace_id = $1 and status = 'resolved' and resolved_by is not null and resolution ? 'value' and not (resolution ? 'chosen_claim_id')`, [ctx.workspaceId])) {
    const k = `${o.subject_type}|${o.subject_key}`;
    overrides.set(k, { ...(overrides.get(k) ?? {}), [o.attribute]: o.value });
  }
  const ids = new Map<string, string>();
  let created = 0, updated = 0, unchanged = 0;
  const list = [...model.entities.entries()];
  const B = 300;
  for (let s = 0; s < list.length; s += B) {
    await tx(async (c) => {
      for (const [id, en] of list.slice(s, s + B)) {
        const attrs = { ...en.attributes, ...(overrides.get(id) ?? {}), ...(en.referencedOnly ? { _referenced_only: true } : {}) };
        const prev = existing.get(id);
        if (!prev) {
          const row = await c.query(
            `insert into entities(workspace_id, type, key, name, category, attributes) values ($1,$2,$3,$4,$5,$6)
             on conflict (workspace_id, type, key) do update set last_seen_at = now() returning id, (xmax = 0) as inserted`,
            [ctx.workspaceId, en.type, en.key, en.name, ENTITY_TYPES[en.type], JSON.stringify(attrs)]);
          ids.set(id, row.rows[0].id);
          if (row.rows[0].inserted) {
            created++;
            await c.query(`insert into entity_history(workspace_id, entity_id, change, after, run_id) values ($1,$2,'created',$3,$4)`, [ctx.workspaceId, row.rows[0].id, JSON.stringify({ name: en.name, attributes: attrs }), ctx.runId]);
          }
        } else {
          ids.set(id, prev.id);
          const changed = prev.name !== en.name || stableStringify(prev.attributes) !== stableStringify(attrs);
          if (changed) {
            updated++;
            await c.query(`update entities set name = $2, attributes = $3, last_seen_at = now(), updated_at = now(),
                             verification_status = case when verification_status = 'stale' then 'proposed' else verification_status end where id = $1`, [prev.id, en.name, JSON.stringify(attrs)]);
            const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
            for (const k of new Set([...Object.keys(prev.attributes ?? {}), ...Object.keys(attrs)])) {
              if (stableStringify(prev.attributes?.[k]) !== stableStringify((attrs as any)[k])) { before[k] = prev.attributes?.[k] ?? null; after[k] = (attrs as any)[k] ?? null; }
            }
            if (prev.name !== en.name) { before.name = prev.name; after.name = en.name; }
            await c.query(`insert into entity_history(workspace_id, entity_id, change, before, after, run_id) values ($1,$2,'updated',$3,$4,$5)`, [ctx.workspaceId, prev.id, JSON.stringify(before), JSON.stringify(after), ctx.runId]);
          } else {
            unchanged++;
            await c.query(`update entities set last_seen_at = now(), verification_status = case when verification_status = 'stale' then 'proposed' else verification_status end where id = $1`, [prev.id]);
          }
        }
      }
      // Evidence links (idempotent).
      const pairs: [string, string][] = [];
      for (const [id, en] of list.slice(s, s + B)) for (const cl of en.claims) pairs.push([ids.get(id)!, cl.id]);
      if (pairs.length) await c.query(`insert into entity_evidence(entity_id, claim_id) select * from unnest($1::uuid[], $2::uuid[]) on conflict do nothing`, [pairs.map((p) => p[0]), pairs.map((p) => p[1])]);
    });
  }
  return { ids, created, updated, unchanged };
}

export function relState(r: RelModel): { state: string; confidence: number; documents: number } {
  const docs = new Set(r.claims.map((c) => c.document_id)).size;
  if (r.dst.referencedOnly && RESOLVABLE.has(r.dst.type)) return { state: "unknown", confidence: 0.3, documents: docs };
  if (r.derived) return { state: "inferred", confidence: 0.5, documents: docs };
  const human = r.claims.some((c) => c.status === "confirmed");
  const structured = r.claims.some(isStructured);
  const max = Math.max(...r.claims.map((c) => c.confidence));
  if (human || structured || docs >= 2) return { state: "confirmed", confidence: Math.min(0.99, max + (docs >= 2 ? 0.05 : 0)), documents: docs };
  return { state: "inferred", confidence: max, documents: docs };
}

async function persistRelationships(ctx: RunContext, model: Model, ids: Map<string, string>) {
  const key = (e: EntityModel) => ids.get(`${e.type}|${e.key}`)!;
  const states: Record<string, number> = {};
  let created = 0;
  const kept: string[] = [];
  const list = [...model.rels.values()];
  const B = 1000;
  for (let s = 0; s < list.length; s += B) {
    // Batched upsert (one statement per chunk); evidence links mapped back by (source, target, type).
    const chunk = new Map<string, { r: RelModel; row: Record<string, unknown> }>();
    for (const r of list.slice(s, s + B)) {
      const st = relState(r);
      const k = `${key(r.src)}|${key(r.dst)}|${r.type}`;
      if (chunk.has(k)) continue;
      states[st.state] = (states[st.state] ?? 0) + 1;
      chunk.set(k, { r, row: { source_id: key(r.src), target_id: key(r.dst), type: r.type, state: st.state, confidence: st.confidence, attributes: { documents: st.documents, ...(r.derived ? { derived: r.derived } : {}) } } });
    }
    await tx(async (c) => {
      const res = await c.query(
        `insert into relationships(workspace_id, source_id, target_id, type, state, confidence, attributes)
         select $1, x.source_id, x.target_id, x.type, x.state, x.confidence, x.attributes
           from jsonb_to_recordset($2::jsonb) as x(source_id uuid, target_id uuid, type text, state text, confidence real, attributes jsonb)
         on conflict (workspace_id, source_id, target_id, type) do update set
           state = excluded.state, confidence = excluded.confidence, attributes = excluded.attributes, last_seen_at = now()
         returning id, source_id, target_id, type, (xmax = 0) as inserted`,
        [ctx.workspaceId, JSON.stringify([...chunk.values()].map((x) => x.row))]);
      const relIds: string[] = []; const claimIds: string[] = [];
      for (const row of res.rows) {
        if (row.inserted) created++;
        kept.push(row.id);
        const m = chunk.get(`${row.source_id}|${row.target_id}|${row.type}`);
        if (!m) continue;
        for (const x of [...m.r.claims, ...(m.r.supporting ?? [])]) { relIds.push(row.id); claimIds.push(x.id); }
      }
      if (relIds.length) await c.query(`insert into relationship_evidence(relationship_id, claim_id) select * from unnest($1::uuid[], $2::uuid[]) on conflict do nothing`, [relIds, claimIds]);
    });
  }
  // Relationships no longer supported by any active claim are stale (kept for history, never shown as confirmed).
  const stale = await q(`update relationships set state = 'stale' where workspace_id = $1 and id not in (select unnest($2::uuid[])) and state <> 'stale' returning id`, [ctx.workspaceId, kept]);
  return { states, created, stale: stale.length };
}
