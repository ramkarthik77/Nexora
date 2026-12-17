// Evidence roots, run listing and the human review queue (claims, conflicts, unknown relationships).
// Human decisions are final: claims get reviewed_by/reviewed_at, which every pipeline stage respects on reruns.
import { likePattern } from "../estate/common";
import { one, q, tx, type Queryable } from "../db";
import { HttpError } from "../auth";
import { audit } from "../audit";
import { authorizeFolder } from "../paths";
import { computeAttributes, type ClaimRow } from "../intelligence/model";
import { refreshVerification } from "./stages/validate";
import { stableStringify } from "../intelligence/normalize";

// ───────────── Evidence roots ─────────────

export async function listEvidenceRoots(workspaceId: string) {
  const rows = await q(
    `select e.id, e.label, e.path, e.created_at,
            r.id as last_run_id, r.status as last_run_status, r.finished_at as last_run_finished_at, r.created_at as last_run_created_at,
            (select count(*)::int from documents d where d.root_id = e.id and d.status = 'active') as documents
       from evidence_roots e
       left join lateral (select id, status, finished_at, created_at from pipeline_runs where root_id = e.id order by created_at desc limit 1) r on true
      where e.workspace_id = $1 order by e.created_at`, [workspaceId]);
  return {
    roots: rows.map((r) => {
      let authorized = true, error: string | null = null;
      try { authorizeFolder(r.path); } catch (e) { authorized = false; error = (e as Error).message; }
      return { ...r, authorized, error, lastRun: r.last_run_id ? { id: r.last_run_id, status: r.last_run_status, finishedAt: r.last_run_finished_at, createdAt: r.last_run_created_at } : null };
    }),
  };
}

export async function addEvidenceRoot(workspaceId: string, userId: string, input: { path: string; label?: string | null }) {
  let real: string;
  try { real = authorizeFolder(input.path); } catch (e) {
    await audit({ workspaceId, userId, action: "evidence_root.rejected", targetType: "evidence_root", details: { path: input.path, reason: (e as Error).message } });
    throw e;
  }
  const label = (input.label ?? "").trim() || real.split(/[\\/]/).filter(Boolean).pop() || real;
  const existing = await one(`select id, label, path from evidence_roots where workspace_id = $1 and path = $2`, [workspaceId, real]);
  if (existing) throw new HttpError(409, `This folder is already registered as "${existing.label}".`, { rootId: existing.id });
  return tx(async (c) => {
    const row = await one(`insert into evidence_roots(workspace_id, path, label, created_by) values ($1,$2,$3,$4) returning id, label, path, created_at`, [workspaceId, real, label, userId], c);
    await audit({ workspaceId, userId, action: "evidence_root.added", targetType: "evidence_root", targetId: row!.id, details: { path: real, label } }, c);
    return row;
  });
}

export async function deleteEvidenceRoot(workspaceId: string, userId: string, id: string) {
  const root = await one(`select id, label, path from evidence_roots where id = $1 and workspace_id = $2`, [id, workspaceId]);
  if (!root) throw new HttpError(404, "Evidence folder not found.");
  const active = await one(`select id from pipeline_runs where root_id = $1 and status in ('queued','running','cancelling')`, [id]);
  if (active) throw new HttpError(409, `A build is running for "${root.label}". Cancel it before removing the folder.`, { runId: active.id });
  return tx(async (c) => {
    // Removing a folder removes the documents, versions and claims read from it (cascade); estate records keep
    // their other evidence and become stale on the next full build if nothing else supports them.
    const docs = await one<{ n: number }>(`select count(*)::int as n from documents where root_id = $1`, [id], c);
    await q(`delete from evidence_roots where id = $1 and workspace_id = $2`, [id, workspaceId], c);
    await audit({ workspaceId, userId, action: "evidence_root.removed", targetType: "evidence_root", targetId: id, details: { path: root.path, label: root.label, documents_removed: docs?.n ?? 0 } }, c);
    return { ok: true, documents_removed: docs?.n ?? 0 };
  });
}

export async function listRuns(workspaceId: string, limit = 50) {
  const runs = await q(
    `select r.id, r.status, r.mode, r.current_stage, r.stats, r.error, r.cancel_requested, r.created_at, r.started_at, r.finished_at,
            e.label as root_label, e.id as root_id, u.email as created_by_email
       from pipeline_runs r join evidence_roots e on e.id = r.root_id left join users u on u.id = r.created_by
      where r.workspace_id = $1 order by r.created_at desc limit $2`, [workspaceId, limit]);
  return { runs };
}

// ───────────── Review queue ─────────────

const CLAIM_COLS = `c.id, c.capability, c.subject_type, c.subject_key, c.subject_name, c.predicate, c.object_type, c.object_key, c.object_name, c.value,
  c.confidence, c.status, c.locator, c.reviewed_by, c.reviewed_at, c.created_at, c.document_id, d.file_name as document_name, d.rel_path, dv.version_no,
  s.text as segment_text, (select ee.entity_id from entity_evidence ee where ee.claim_id = c.id limit 1) as entity_id`;
const CLAIM_JOIN = `from claims c join documents d on d.id = c.document_id join document_versions dv on dv.id = c.version_id left join document_segments s on s.id = c.segment_id`;

export async function listConflicts(workspaceId: string, opts: { status?: string; limit?: number; offset?: number } = {}) {
  const status = opts.status ?? "open";
  const rows = await q(
    `select cf.id, cf.subject_type, cf.subject_key, cf.attribute, cf.values, cf.claim_ids, cf.status, cf.resolution, cf.resolved_at, cf.created_at,
            e.id as entity_id, e.name as entity_name, e.type as entity_type, count(*) over() as total
       from conflicts cf left join entities e on e.id = cf.entity_id
      where cf.workspace_id = $1 and ($2 = 'all' or cf.status = $2)
      order by cf.created_at, cf.subject_key limit $3 offset $4`, [workspaceId, status, Math.min(opts.limit ?? 100, 500), opts.offset ?? 0]);
  const ids = rows.flatMap((r) => r.claim_ids as string[]);
  const claims = ids.length ? await q(`select ${CLAIM_COLS} ${CLAIM_JOIN} where c.workspace_id = $1 and c.id = any($2::uuid[])`, [workspaceId, ids]) : [];
  const byId = new Map(claims.map((c) => [c.id, c]));
  return {
    total: Number(rows[0]?.total ?? 0),
    conflicts: rows.map(({ total, claim_ids, ...r }) => ({ ...r, entity: r.entity_id ? { id: r.entity_id, name: r.entity_name, type: r.entity_type } : null, claims: (claim_ids as string[]).map((id) => byId.get(id)).filter(Boolean) })),
  };
}

export async function listClaims(workspaceId: string, opts: { status?: string; limit?: number; offset?: number; q?: string; maxConfidence?: number } = {}) {
  const status = opts.status ?? "proposed";
  const params: unknown[] = [workspaceId, status, Math.min(opts.limit ?? 100, 500), opts.offset ?? 0];
  let where = `c.workspace_id = $1 and c.status = $2 and d.current_version_id = c.version_id and d.status = 'active'`;
  if (opts.q) { params.push(likePattern(opts.q.slice(0, 200))); where += ` and (c.subject_key ilike $${params.length} or c.subject_name ilike $${params.length} or c.predicate ilike $${params.length} or c.value::text ilike $${params.length})`; }
  if (opts.maxConfidence !== undefined) { params.push(opts.maxConfidence); where += ` and c.confidence <= $${params.length}`; }
  const rows = await q(`select ${CLAIM_COLS}, count(*) over() as total ${CLAIM_JOIN} where ${where} order by c.confidence, c.subject_type, c.subject_key, c.predicate limit $3 offset $4`, params);
  return { total: Number(rows[0]?.total ?? 0), claims: rows.map(({ total, ...r }) => r) };
}

export async function listUnknownRelationships(workspaceId: string, opts: { limit?: number; offset?: number } = {}) {
  const rows = await q(
    `select r.id, r.type, r.state, r.confidence, json_build_object('id', s.id, 'name', s.name, 'type', s.type) as source,
            json_build_object('id', t.id, 'name', t.name, 'type', t.type) as target, count(*) over() as total
       from relationships r join entities s on s.id = r.source_id join entities t on t.id = r.target_id
      where r.workspace_id = $1 and r.state = 'unknown' order by s.name, r.type limit $2 offset $3`, [workspaceId, Math.min(opts.limit ?? 100, 500), opts.offset ?? 0]);
  return { total: Number(rows[0]?.total ?? 0), relationships: rows.map(({ total, ...r }) => r) };
}

export async function reviewQueue(workspaceId: string, opts: { limit?: number; offset?: number } = {}) {
  const [conflicts, claims, relationships] = await Promise.all([
    listConflicts(workspaceId, { status: "open", ...opts }),
    listClaims(workspaceId, { status: "proposed", ...opts }),
    listUnknownRelationships(workspaceId, opts),
  ]);
  return {
    counts: { conflicts: conflicts.total, proposed_claims: claims.total, unknown_relationships: relationships.total },
    conflicts: conflicts.conflicts, claims: claims.claims, unknown_relationships: relationships.relationships,
    page: { limit: Math.min(opts.limit ?? 100, 500), offset: opts.offset ?? 0 },
  };
}

// ───────────── Decisions ─────────────

/** Recompute an entity's attributes from its active claims after a human decision (history + verification). */
async function recomputeEntities(workspaceId: string, entityIds: string[], userId: string, reason: Record<string, unknown>, c: Queryable) {
  for (const id of [...new Set(entityIds)]) {
    const e = await one<{ attributes: any }>(`select attributes from entities where id = $1 and workspace_id = $2`, [id, workspaceId], c);
    if (!e) continue;
    const claims = await q<ClaimRow>(
      `select cl.* from entity_evidence ee join claims cl on cl.id = ee.claim_id join documents d on d.id = cl.document_id and d.current_version_id = cl.version_id
        where ee.entity_id = $1 and cl.status in ('proposed','confirmed','conflicting') and not cl.predicate like 'rel:%' order by cl.created_at, cl.id`, [id], c);
    const overrides = Object.fromEntries((await q<{ attribute: string; value: unknown }>(
      `select cf.attribute, cf.resolution->'value' as value from conflicts cf where cf.entity_id = $1 and cf.status = 'resolved' and cf.resolution ? 'value' and not (cf.resolution ? 'chosen_claim_id')`, [id], c)).map((r) => [r.attribute, r.value]));
    const next = { ...computeAttributes(claims), ...overrides, ...(e.attributes?._referenced_only ? { _referenced_only: true } : {}) };
    const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(e.attributes ?? {}), ...Object.keys(next)])) {
      if (stableStringify(e.attributes?.[k]) !== stableStringify((next as any)[k])) { before[k] = e.attributes?.[k] ?? null; after[k] = (next as any)[k] ?? null; }
    }
    if (Object.keys(after).length || Object.keys(before).length) await q(`update entities set attributes = $2, updated_at = now() where id = $1`, [id, JSON.stringify(next)], c);
    await q(`insert into entity_history(workspace_id, entity_id, change, before, after, user_id) values ($1,$2,'verified',$3,$4,$5)`,
      [workspaceId, id, JSON.stringify(before), JSON.stringify({ ...after, _decision: reason }), userId], c);
  }
}

export async function decideClaims(workspaceId: string, userId: string, ids: string[], decision: "confirm" | "reject", note?: string | null) {
  if (!ids.length) throw new HttpError(400, "No claims selected.");
  const status = decision === "confirm" ? "confirmed" : "rejected";
  const res = await tx(async (c) => {
    const rows = await q<{ id: string; status: string }>(`select id, status from claims where workspace_id = $1 and id = any($2::uuid[]) for update`, [workspaceId, ids], c);
    if (rows.length !== new Set(ids).size) throw new HttpError(404, "One or more claims were not found in this workspace.");
    const superseded = rows.filter((r) => r.status === "superseded");
    if (superseded.length) throw new HttpError(409, "Some claims belong to an older document version and can no longer be decided.", { ids: superseded.map((r) => r.id) });
    await q(`update claims set status = $3, reviewed_by = $4, reviewed_at = now() where workspace_id = $1 and id = any($2::uuid[])`, [workspaceId, ids, status, userId], c);
    // Relationships backed only by rejected claims lose their support; confirmed ones become confirmed.
    if (status === "confirmed") await q(`update relationships r set state = 'confirmed' where r.workspace_id = $1 and r.state in ('inferred','unknown') and exists (select 1 from relationship_evidence re where re.relationship_id = r.id and re.claim_id = any($2::uuid[])) and not exists (select 1 from entities t where t.id = r.target_id and t.attributes ? '_referenced_only')`, [workspaceId, ids], c);
    else await q(`update relationships r set state = 'stale' where r.workspace_id = $1 and exists (select 1 from relationship_evidence re where re.relationship_id = r.id and re.claim_id = any($2::uuid[]))
                   and not exists (select 1 from relationship_evidence re join claims cl on cl.id = re.claim_id where re.relationship_id = r.id and cl.status in ('proposed','confirmed','conflicting'))`, [workspaceId, ids], c);
    const ents = (await q<{ entity_id: string }>(`select distinct entity_id from entity_evidence where claim_id = any($1::uuid[])`, [ids], c)).map((r) => r.entity_id);
    await recomputeEntities(workspaceId, ents, userId, { claims: ids, decision, note: note ?? null }, c);
    await audit({ workspaceId, userId, action: `claims.${decision === "confirm" ? "confirmed" : "rejected"}`, targetType: "claim", targetId: ids.length === 1 ? ids[0] : undefined, details: { count: ids.length, ids: ids.slice(0, 200), note: note ?? null } }, c);
    return { updated: ids.length, entities: ents.length };
  });
  await refreshVerification(workspaceId);
  return res;
}

export async function resolveConflict(workspaceId: string, userId: string, id: string, input: { chosenClaimId?: string | null; value?: unknown; note?: string | null }) {
  const res = await tx(async (c) => {
    const cf = await one<{ id: string; status: string; claim_ids: string[]; attribute: string; entity_id: string | null; subject_key: string; values: any }>(
      `select id, status, claim_ids, attribute, entity_id, subject_key, values from conflicts where id = $1 and workspace_id = $2 for update`, [id, workspaceId], c);
    if (!cf) throw new HttpError(404, "Conflict not found.");
    if (cf.status !== "open") throw new HttpError(409, "This conflict has already been resolved.");
    const chosen = input.chosenClaimId ?? null;
    if (chosen && !cf.claim_ids.includes(chosen)) throw new HttpError(400, "The chosen claim is not part of this conflict.");
    if (!chosen && (input.value === undefined || input.value === null || input.value === "")) throw new HttpError(400, "Choose one of the conflicting claims or provide the correct value.");
    const chosenRow = chosen ? await one<{ value: unknown }>(`select value from claims where id = $1`, [chosen], c) : null;
    const others = cf.claim_ids.filter((x) => x !== chosen);
    // Both (all) claims are preserved: the chosen one is confirmed, the others rejected — never deleted.
    if (chosen) await q(`update claims set status = 'confirmed', reviewed_by = $2, reviewed_at = now() where id = $1`, [chosen, userId], c);
    // Claims with the same value as the chosen one (same document, several rows) are confirmed too.
    const chosenValue = chosenRow ? stableStringify(chosenRow.value) : stableStringify(input.value);
    const sameValue = (await q<{ id: string }>(`select id from claims where id = any($1::uuid[]) and value::text = $2::jsonb::text`, [others, chosenValue], c)).map((r) => r.id);
    if (sameValue.length) await q(`update claims set status = 'confirmed', reviewed_by = $2, reviewed_at = now() where id = any($1::uuid[])`, [sameValue, userId], c);
    const rejected = others.filter((x) => !sameValue.includes(x));
    if (rejected.length) await q(`update claims set status = 'rejected', reviewed_by = $2, reviewed_at = now() where id = any($1::uuid[])`, [rejected, userId], c);
    const resolution = chosen ? { chosen_claim_id: chosen, value: chosenRow?.value ?? null, note: input.note ?? null } : { value: input.value, note: input.note ?? null };
    await q(`update conflicts set status = 'resolved', resolution = $2, resolved_by = $3, resolved_at = now() where id = $1`, [id, JSON.stringify(resolution), userId], c);
    if (cf.entity_id) await recomputeEntities(workspaceId, [cf.entity_id], userId, { conflict: id, attribute: cf.attribute, ...resolution }, c);
    await audit({ workspaceId, userId, action: "conflict.resolved", targetType: "conflict", targetId: id, details: { attribute: cf.attribute, subject: cf.subject_key, ...resolution, rejected_claims: rejected } }, c);
    return { ok: true, resolution, confirmed: [chosen, ...sameValue].filter(Boolean), rejected };
  });
  await refreshVerification(workspaceId);
  return res;
}
