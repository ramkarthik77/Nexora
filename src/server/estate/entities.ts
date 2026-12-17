import { HttpError } from "../auth";
import { one, q } from "../db";
import { CLAIM_SELECT, COVERED_SQL, OPEN_FINDING_SQL, isUuid, likePattern, mapClaim, claimsByIds, requireUuid, type ClaimDetail } from "./common";

export interface EntityListParams {
  type?: string[]; category?: string[]; verification?: string[]; q?: string;
  page?: number; pageSize?: number; sort?: string; dir?: "asc" | "desc"; ids?: string[];
}

const SORTS: Record<string, string> = {
  name: "lower(e.name)", type: "e.type", category: "e.category", verification: "e.verification_status",
  last_seen: "e.last_seen_at", updated: "e.updated_at", first_seen: "e.first_seen_at",
};

export interface EntityRow {
  id: string; type: string; key: string; name: string; category: string; verificationStatus: string;
  attributes: Record<string, unknown>; firstSeenAt: string; lastSeenAt: string; updatedAt: string;
  openFindings: number; maxSeverity: string | null; openGaps: number; openConflicts: number; evidenceCount: number; relationshipCount: number;
}

/** Server-side filtered, sorted and paginated entity inventory with facet counts (stays fast at 5,000+ entities). */
export async function listEntities(workspaceId: string, p: EntityListParams) {
  const page = Math.max(1, p.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, p.pageSize ?? 50));
  const where: string[] = ["e.workspace_id = $1"];
  const args: unknown[] = [workspaceId];
  const add = (sql: (n: number) => string, v: unknown) => { args.push(v); where.push(sql(args.length)); };
  const term = p.q?.trim();
  if (term) add((n) => `(e.name ilike $${n} or e.key ilike $${n} or e.attributes::text ilike $${n})`, likePattern(term));
  const baseWhere = [...where];
  const baseArgs = [...args];
  if (p.type?.length) add((n) => `e.type = any($${n}::text[])`, p.type);
  if (p.category?.length) add((n) => `e.category = any($${n}::text[])`, p.category);
  if (p.verification?.length) add((n) => `e.verification_status = any($${n}::text[])`, p.verification);
  if (p.ids?.length) add((n) => `e.id = any($${n}::uuid[])`, p.ids.filter(isUuid));
  const order = SORTS[p.sort ?? "name"] ?? SORTS.name;
  const dir = p.dir === "desc" ? "desc" : "asc";
  const w = where.join(" and ");

  const [rows, total, facets] = await Promise.all([
    q(`select e.id, e.type, e.key, e.name, e.category, e.verification_status, e.attributes, e.first_seen_at, e.last_seen_at, e.updated_at,
              coalesce(f.open, 0) as open_findings, f.max_sev,
              (select count(*) from evidence_gaps g where g.entity_id = e.id and g.workspace_id = e.workspace_id and g.status = 'open')::int as open_gaps,
              (select count(*) from conflicts c where c.entity_id = e.id and c.workspace_id = e.workspace_id and c.status = 'open')::int as open_conflicts,
              (select count(*) from entity_evidence ee where ee.entity_id = e.id)::int as evidence_count,
              (select count(*) from relationships r where r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id))::int as rel_count
         from entities e
         left join lateral (
           select count(*)::int as open,
                  (array_agg(fi.severity order by case fi.severity when 'critical' then 5 when 'high' then 4 when 'medium' then 3 when 'low' then 2 else 1 end desc))[1] as max_sev
             from finding_entities fe join findings fi on fi.id = fe.finding_id
            where fe.entity_id = e.id and fi.workspace_id = e.workspace_id and ${OPEN_FINDING_SQL("fi")}
         ) f on true
        where ${w}
        order by ${order} ${dir}, e.id
        limit ${pageSize} offset ${(page - 1) * pageSize}`, args),
    one<{ n: number }>(`select count(*)::int as n from entities e where ${w}`, args),
    // Facet counts reflect the search term but not the facet selections themselves.
    q(`select 'type' as facet, e.type as value, count(*)::int as n from entities e where ${baseWhere.join(" and ")} group by e.type
       union all select 'category', e.category, count(*)::int from entities e where ${baseWhere.join(" and ")} group by e.category
       union all select 'verification', e.verification_status, count(*)::int from entities e where ${baseWhere.join(" and ")} group by e.verification_status`, baseArgs),
  ]);
  const facetMap: Record<string, { value: string; count: number }[]> = { type: [], category: [], verification: [] };
  for (const f of facets) facetMap[f.facet].push({ value: f.value, count: f.n });
  for (const k of Object.keys(facetMap)) facetMap[k].sort((a, b) => b.count - a.count);
  return {
    rows: rows.map((r: any): EntityRow => ({
      id: r.id, type: r.type, key: r.key, name: r.name, category: r.category, verificationStatus: r.verification_status, attributes: r.attributes,
      firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at, updatedAt: r.updated_at,
      openFindings: r.open_findings, maxSeverity: r.max_sev ?? null, openGaps: r.open_gaps, openConflicts: r.open_conflicts,
      evidenceCount: r.evidence_count, relationshipCount: r.rel_count,
    })),
    total: total?.n ?? 0, page, pageSize, facets: facetMap,
  };
}

export interface RelationshipView {
  id: string; type: string; state: string; confidence: number; direction: "out" | "in";
  other: { id: string; type: string; name: string; category: string; verificationStatus: string };
  firstSeenAt: string; lastSeenAt: string; evidence: { claimId: string; documentId: string; documentName: string; locator: unknown }[]; evidenceCount: number;
}

/** Everything the entity drawer shows; 404 when the id belongs to another workspace. */
export async function getEntityDetail(workspaceId: string, id: string) {
  requireUuid(id, "Entity");
  const e = await one<any>(`select e.*, ${COVERED_SQL("e")} as covered from entities e where e.id = $1 and e.workspace_id = $2`, [id, workspaceId]);
  if (!e) throw new HttpError(404, "Entity not found.");

  const [claims, rels, conflicts, findings, gaps, history, observations] = await Promise.all([
    q(`${CLAIM_SELECT}
        where c.workspace_id = $1 and (c.id in (select claim_id from entity_evidence where entity_id = $2)
              or (c.subject_type = $3 and c.subject_key = $4))
        order by (c.status = 'conflicting') desc, c.confidence desc, c.created_at desc limit 300`, [workspaceId, id, e.type, e.key]),
    q(`select r.id, r.type, r.state, r.confidence, r.first_seen_at, r.last_seen_at,
              case when r.source_id = $2 then 'out' else 'in' end as direction,
              o.id as o_id, o.type as o_type, o.name as o_name, o.category as o_category, o.verification_status as o_vs,
              ev.items, coalesce(ev.n, 0) as ev_n
         from relationships r
         join entities o on o.id = case when r.source_id = $2 then r.target_id else r.source_id end and o.workspace_id = r.workspace_id
         left join lateral (
           select (select count(*)::int from relationship_evidence re where re.relationship_id = r.id) as n,
                  (select json_agg(x) from (select json_build_object('claimId', c2.id, 'documentId', d2.id, 'documentName', d2.file_name, 'locator', c2.locator) as x
                     from relationship_evidence re2 join claims c2 on c2.id = re2.claim_id join documents d2 on d2.id = c2.document_id
                    where re2.relationship_id = r.id order by c2.confidence desc limit 3) t) as items
         ) ev on true
        where r.workspace_id = $1 and (r.source_id = $2 or r.target_id = $2)
        order by r.type, o.name limit 500`, [workspaceId, id]),
    q(`select id, attribute, claim_ids, values, status, resolution, created_at, resolved_at from conflicts
        where workspace_id = $1 and (entity_id = $2 or (subject_type = $3 and subject_key = $4))
        order by (status = 'open') desc, created_at desc`, [workspaceId, id, e.type, e.key]),
    q(`select f.id, f.ref, f.title, f.severity, f.status, f.domain, f.source_kind, f.sla_due_at, f.owner
         from finding_entities fe join findings f on f.id = fe.finding_id
        where fe.entity_id = $2 and f.workspace_id = $1 and f.duplicate_of is null
        order by ${OPEN_FINDING_SQL("f")} desc, case f.severity when 'critical' then 5 when 'high' then 4 when 'medium' then 3 when 'low' then 2 else 1 end desc limit 100`, [workspaceId, id]),
    q(`select id, gap_type, description, severity, status, created_at, resolved_at from evidence_gaps
        where workspace_id = $1 and entity_id = $2 order by (status = 'open') desc, created_at desc`, [workspaceId, id]),
    q(`select h.id, h.change, h.before, h.after, h.run_id, h.created_at, u.name as user_name
         from entity_history h left join users u on u.id = h.user_id
        where h.workspace_id = $1 and h.entity_id = $2 order by h.created_at desc, h.id desc limit 100`, [workspaceId, id]),
    q(`select contract, observed, observed_at from observations where workspace_id = $1 and entity_id = $2 order by contract`, [workspaceId, id]),
  ]);

  const conflictClaimIds = conflicts.flatMap((c: any) => c.claim_ids ?? []);
  const conflictClaims = await claimsByIds(workspaceId, conflictClaimIds);
  const byId = new Map(conflictClaims.map((c) => [c.id, c]));

  return {
    entity: {
      id: e.id, type: e.type, key: e.key, name: e.name, category: e.category, attributes: e.attributes, verificationStatus: e.verification_status,
      firstSeenAt: e.first_seen_at, lastSeenAt: e.last_seen_at, updatedAt: e.updated_at, covered: e.covered,
    },
    provenance: claims.map(mapClaim) as ClaimDetail[],
    relationships: rels.map((r: any): RelationshipView => ({
      id: r.id, type: r.type, state: r.state, confidence: Number(r.confidence), direction: r.direction,
      other: { id: r.o_id, type: r.o_type, name: r.o_name, category: r.o_category, verificationStatus: r.o_vs },
      firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at, evidence: r.items ?? [], evidenceCount: r.ev_n,
    })),
    conflicts: conflicts.map((c: any) => ({
      id: c.id, attribute: c.attribute, values: c.values, status: c.status, resolution: c.resolution, createdAt: c.created_at, resolvedAt: c.resolved_at,
      claims: (c.claim_ids ?? []).map((cid: string) => byId.get(cid)).filter(Boolean),
    })),
    findings: findings.map((f: any) => ({ id: f.id, ref: f.ref, title: f.title, severity: f.severity, status: f.status, domain: f.domain, sourceKind: f.source_kind, slaDueAt: f.sla_due_at, owner: f.owner })),
    gaps: gaps.map((g: any) => ({ id: g.id, gapType: g.gap_type, description: g.description, severity: g.severity, status: g.status, createdAt: g.created_at, resolvedAt: g.resolved_at })),
    history: history.map((h: any) => ({ id: String(h.id), change: h.change, before: h.before, after: h.after, runId: h.run_id, userName: h.user_name, createdAt: h.created_at })),
    observations: observations.map((o: any) => ({ contract: o.contract, observed: o.observed, observedAt: o.observed_at })),
  };
}
