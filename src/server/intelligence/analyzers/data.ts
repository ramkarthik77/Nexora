// Snapshot of the correlated estate used by the Assess-stage analyzers (observations, findings, debt, mappings).
import { q } from "../../db";
import { loadActiveClaims, type ClaimRow } from "../model";

export interface EntityRow { id: string; type: string; key: string; name: string; attributes: Record<string, any>; verification_status: string }
export interface RelRow { id: string; source_id: string; target_id: string; type: string; state: string }

export interface EstateData {
  workspaceId: string;
  entities: Map<string, EntityRow>;              // by id
  byKey: Map<string, EntityRow>;                 // `${type}|${key}`
  byType(type: string): EntityRow[];
  rels: RelRow[];
  out(id: string, type?: string): { rel: RelRow; target: EntityRow }[];
  inn(id: string, type?: string): { rel: RelRow; source: EntityRow }[];
  claims: ClaimRow[];
  claimsOf(entityId: string, predicate?: string): ClaimRow[];
  auxClaims(subjectType: string): ClaimRow[];
  docs: Map<string, { id: string; rel_path: string; file_name: string; classification: string | null }>;
}

export async function loadEstate(workspaceId: string): Promise<EstateData> {
  const [ents, rels, claims, ev, docs] = await Promise.all([
    q<EntityRow>(`select id, type, key, name, attributes, verification_status from entities where workspace_id = $1 and verification_status <> 'stale'`, [workspaceId]),
    q<RelRow>(`select id, source_id, target_id, type, state from relationships where workspace_id = $1 and state <> 'stale'`, [workspaceId]),
    loadActiveClaims(workspaceId),
    q<{ entity_id: string; claim_id: string }>(`select ee.entity_id, ee.claim_id from entity_evidence ee join entities e on e.id = ee.entity_id where e.workspace_id = $1`, [workspaceId]),
    q<{ id: string; rel_path: string; file_name: string; classification: string | null }>(`select id, rel_path, file_name, classification from documents where workspace_id = $1 and status = 'active'`, [workspaceId]),
  ]);
  const entities = new Map(ents.map((e) => [e.id, e]));
  const byKey = new Map(ents.map((e) => [`${e.type}|${e.key}`, e]));
  const typeIdx = new Map<string, EntityRow[]>();
  for (const e of ents) { const l = typeIdx.get(e.type) ?? []; l.push(e); typeIdx.set(e.type, l); }
  const outIdx = new Map<string, RelRow[]>(), inIdx = new Map<string, RelRow[]>();
  for (const r of rels) {
    if (!entities.has(r.source_id) || !entities.has(r.target_id)) continue;
    (outIdx.get(r.source_id) ?? outIdx.set(r.source_id, []).get(r.source_id)!).push(r);
    (inIdx.get(r.target_id) ?? inIdx.set(r.target_id, []).get(r.target_id)!).push(r);
  }
  const claimById = new Map(claims.map((c) => [c.id, c]));
  const evIdx = new Map<string, ClaimRow[]>();
  for (const x of ev) { const c = claimById.get(x.claim_id); if (!c) continue; (evIdx.get(x.entity_id) ?? evIdx.set(x.entity_id, []).get(x.entity_id)!).push(c); }
  const auxIdx = new Map<string, ClaimRow[]>();
  for (const c of claims) { const l = auxIdx.get(c.subject_type) ?? []; l.push(c); auxIdx.set(c.subject_type, l); }
  return {
    workspaceId, entities, byKey, rels, claims,
    byType: (t) => typeIdx.get(t) ?? [],
    out: (id, type) => (outIdx.get(id) ?? []).filter((r) => !type || r.type === type).map((rel) => ({ rel, target: entities.get(rel.target_id)! })),
    inn: (id, type) => (inIdx.get(id) ?? []).filter((r) => !type || r.type === type).map((rel) => ({ rel, source: entities.get(rel.source_id)! })),
    claimsOf: (id, p) => (evIdx.get(id) ?? []).filter((c) => !p || c.predicate === p),
    auxClaims: (t) => auxIdx.get(t) ?? [],
    docs: new Map(docs.map((d) => [d.id, d])),
  };
}

/** Group aux-subject claims (tech_debt, finding_report, evidence_item, document, …) into records. */
export function auxRecords(claims: ClaimRow[]): { key: string; name: string; attrs: Record<string, any>; claims: ClaimRow[]; documentId: string }[] {
  const m = new Map<string, { key: string; name: string; attrs: Record<string, any>; claims: ClaimRow[]; documentId: string }>();
  for (const c of claims) {
    const id = `${c.document_id}|${c.subject_key}`;
    const r = m.get(id) ?? { key: c.subject_key, name: c.subject_name ?? c.subject_key, attrs: {}, claims: [], documentId: c.document_id };
    r.claims.push(c);
    if (c.predicate !== "exists" && !c.predicate.startsWith("rel:")) {
      if (r.attrs[c.predicate] === undefined) r.attrs[c.predicate] = c.value;
      else r.attrs[c.predicate] = [r.attrs[c.predicate]].flat().concat([c.value]);
    }
    m.set(id, r);
  }
  return [...m.values()];
}

/** Owner of an entity: its own owner attributes, else the owning application's. */
export function ownerOf(d: EstateData, e: EntityRow): string | null {
  const a = e.attributes ?? {};
  const own = a.technical_owner ?? a.owner ?? a.business_owner;
  if (own) return String(own);
  const owners = d.inn(e.id, "owns").map((x) => x.source.name);
  if (owners.length) return owners[0];
  for (const x of [...d.inn(e.id), ...d.out(e.id)]) {
    const o = "source" in x ? x.source : x.target;
    if (o.type === "application") return String(o.attributes?.technical_owner ?? o.attributes?.business_owner ?? "") || null;
  }
  return null;
}
