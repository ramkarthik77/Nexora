import { HttpError } from "../auth";
import { one, q } from "../db";
import { COVERED_SQL, OPEN_FINDING_SQL, PROVIDER_REL_TYPES, isOwnershipRel, isUuid, requireUuid } from "./common";

export interface GraphNode {
  id: string; type: string; name: string; category: string; verificationStatus: string;
  degree: number; hidden: number; covered: boolean; evidence: number; gaps: number; conflicts: number;
  findings: { open: number; critical: number; high: number; medium: number; low: number; maxSeverity: string | null };
  hasOwner: boolean; distance?: number;
}
export interface GraphEdge { id: string; source: string; target: string; type: string; state: string; confidence: number; evidence: number }
export interface GraphResponse { nodes: GraphNode[]; edges: GraphEdge[]; truncated: boolean; totals: { entities: number; relationships: number }; focus: string | null; limit: number }

/** Types that form the top-level overview of the estate (applications and shared infrastructure). */
const OWNER_TYPES = ["business_owner", "team", "person", "owner"];
const OVERVIEW_TYPES = ["application", "platform", "dispatcher", "cdn", "waf", "dns_zone", "hosting", "load_balancer", "repository", "integration", "api", "external_service", "baid"];

/**
 * Graph projection of validated relationships. Without `focus` returns the top-level architecture
 * (applications + shared infrastructure); with `focus` returns its neighbourhood up to `depth` hops.
 * Never returns more than `limit` nodes; each node reports how many neighbours are not yet loaded.
 */
export async function getGraph(workspaceId: string, opts: { focus?: string | null; depth?: number; limit?: number; types?: string[] }): Promise<GraphResponse> {
  const limit = Math.min(1500, Math.max(10, opts.limit ?? 400));
  const depth = Math.min(4, Math.max(1, opts.depth ?? 1));
  let ids: string[] = [];
  const distance = new Map<string, number>();
  let truncated = false;

  if (opts.focus) {
    requireUuid(opts.focus, "Entity");
    const f = await one(`select id from entities where id = $1 and workspace_id = $2`, [opts.focus, workspaceId]);
    if (!f) throw new HttpError(404, "Entity not found.");
    distance.set(opts.focus, 0);
    let frontier = [opts.focus];
    for (let d = 1; d <= depth && frontier.length; d++) {
      const next = await q(
        `select n.id, max(n.deg) as deg from (
           select case when r.source_id = any($2::uuid[]) then r.target_id else r.source_id end as id,
                  (select count(*) from relationships r2 where r2.workspace_id = $1 and (r2.source_id = e.id or r2.target_id = e.id)) as deg
             from relationships r
             join entities e on e.id = case when r.source_id = any($2::uuid[]) then r.target_id else r.source_id end
            where r.workspace_id = $1 and (r.source_id = any($2::uuid[]) or r.target_id = any($2::uuid[]))
              ${opts.types?.length ? "and e.type = any($3::text[])" : ""}
         ) n group by n.id order by deg desc`, opts.types?.length ? [workspaceId, frontier, opts.types] : [workspaceId, frontier]);
      const fresh = next.map((r: any) => r.id as string).filter((id) => !distance.has(id));
      const room = limit - distance.size;
      if (fresh.length > room) truncated = true;
      frontier = fresh.slice(0, Math.max(0, room));
      for (const id of frontier) distance.set(id, d);
    }
    ids = [...distance.keys()];
  } else {
    const types = opts.types?.length ? opts.types : OVERVIEW_TYPES;
    const rows = await q(
      `select e.id, (select count(*) from relationships r where r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id)) as deg
         from entities e where e.workspace_id = $1 and e.type = any($2::text[])
        order by (e.type = 'application') desc, deg desc, e.name limit $3`, [workspaceId, types, limit + 1]);
    truncated = rows.length > limit;
    ids = rows.slice(0, limit).map((r: any) => r.id);
    if (ids.length < 3) {
      const fallback = await q(
        `select e.id from entities e where e.workspace_id = $1
          order by (select count(*) from relationships r where r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id)) desc limit $2`, [workspaceId, Math.min(limit, 150)]);
      ids = fallback.map((r: any) => r.id);
    }
  }
  const out = await expandSet(workspaceId, ids);
  for (const n of out.nodes) if (distance.has(n.id)) n.distance = distance.get(n.id);
  const totals = await one<any>(`select (select count(*)::int from entities where workspace_id = $1) as entities, (select count(*)::int from relationships where workspace_id = $1) as relationships`, [workspaceId]);
  return { ...out, truncated, totals: { entities: totals.entities, relationships: totals.relationships }, focus: opts.focus ?? null, limit };
}

/** Nodes (with metrics) and the edges among a set of entity ids. */
export async function expandSet(workspaceId: string, rawIds: string[]): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  const ids = [...new Set(rawIds.filter(isUuid))];
  if (!ids.length) return { nodes: [], edges: [] };
  const [nodes, edges] = await Promise.all([
    q(`select e.id, e.type, e.name, e.category, e.verification_status, ${COVERED_SQL("e")} as covered,
              (select count(*)::int from relationships r where r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id)) as degree,
              (select count(*)::int from entity_evidence ee where ee.entity_id = e.id) as evidence,
              (select count(*)::int from evidence_gaps g where g.entity_id = e.id and g.status = 'open') as gaps,
              (select count(*)::int from conflicts c where c.entity_id = e.id and c.workspace_id = e.workspace_id and c.status = 'open') as conflicts,
              fs.*
         from entities e
         left join lateral (
           select count(*)::int as f_open,
                  count(*) filter (where f.severity = 'critical')::int as f_critical, count(*) filter (where f.severity = 'high')::int as f_high,
                  count(*) filter (where f.severity = 'medium')::int as f_medium, count(*) filter (where f.severity = 'low')::int as f_low
             from finding_entities fe join findings f on f.id = fe.finding_id where fe.entity_id = e.id and ${OPEN_FINDING_SQL("f")}
         ) fs on true
        where e.workspace_id = $1 and e.id = any($2::uuid[])`, [workspaceId, ids]),
    q(`select r.id, r.source_id, r.target_id, r.type, r.state, r.confidence,
              (select count(*)::int from relationship_evidence re where re.relationship_id = r.id) as evidence
         from relationships r where r.workspace_id = $1 and r.source_id = any($2::uuid[]) and r.target_id = any($2::uuid[])`, [workspaceId, ids]),
  ]);
  const visibleDeg = new Map<string, number>();
  const owned = new Set<string>();
  for (const e of edges) {
    visibleDeg.set(e.source_id, (visibleDeg.get(e.source_id) ?? 0) + 1);
    visibleDeg.set(e.target_id, (visibleDeg.get(e.target_id) ?? 0) + 1);
  }
  const ownerRels = await q(
    `select r.source_id, r.target_id, r.type, s.type as s_type, t.type as t_type
       from relationships r join entities s on s.id = r.source_id join entities t on t.id = r.target_id
      where r.workspace_id = $1 and (r.source_id = any($2::uuid[]) or r.target_id = any($2::uuid[]))
        and (s.type = any($3::text[]) or t.type = any($3::text[]) or r.type ~ '(owner|owned|responsib|accountab|managed_by|maintain)')`, [workspaceId, ids, OWNER_TYPES]);
  for (const r of ownerRels) {
    if (OWNER_TYPES.includes(r.t_type)) owned.add(r.source_id);
    else if (OWNER_TYPES.includes(r.s_type)) owned.add(r.target_id);
    else if (isOwnershipRel(r.type)) owned.add(r.source_id);
  }
  const sevOrder = ["critical", "high", "medium", "low"] as const;
  return {
    nodes: nodes.map((n: any): GraphNode => {
      const findings = { open: n.f_open ?? 0, critical: n.f_critical ?? 0, high: n.f_high ?? 0, medium: n.f_medium ?? 0, low: n.f_low ?? 0, maxSeverity: null as string | null };
      findings.maxSeverity = sevOrder.find((s) => findings[s] > 0) ?? (findings.open > 0 ? "info" : null);
      return {
        id: n.id, type: n.type, name: n.name, category: n.category, verificationStatus: n.verification_status,
        degree: n.degree, hidden: Math.max(0, n.degree - (visibleDeg.get(n.id) ?? 0)), covered: n.covered, evidence: n.evidence, gaps: n.gaps, conflicts: n.conflicts,
        findings, hasOwner: owned.has(n.id) || OWNER_TYPES.includes(n.type),
      };
    }),
    edges: edges.map((e: any): GraphEdge => ({ id: e.id, source: e.source_id, target: e.target_id, type: e.type, state: e.state, confidence: Number(e.confidence), evidence: e.evidence })),
  };
}

/**
 * Downstream dependents of an entity (incident blast radius): everything that transitively depends on it.
 * Ownership edges are not dependencies. For provider-style edges (dispatcher --serves--> website) the
 * target depends on the source; otherwise the source depends on the target (website --served_by--> dispatcher).
 */
export async function downstreamDependents(workspaceId: string, id: string, maxDepth = 6) {
  requireUuid(id, "Entity");
  const root = await one(`select id, name, type from entities where id = $1 and workspace_id = $2`, [id, workspaceId]);
  if (!root) throw new HttpError(404, "Entity not found.");
  const via = new Map<string, { from: string; edgeId: string; depth: number }>();
  via.set(id, { from: "", edgeId: "", depth: 0 });
  let frontier = [id];
  const edgeIds = new Set<string>();
  for (let d = 1; d <= maxDepth && frontier.length && via.size < 3000; d++) {
    const rows = await q(`select id, source_id, target_id, type, state from relationships where workspace_id = $1 and state <> 'stale' and (source_id = any($2::uuid[]) or target_id = any($2::uuid[]))`, [workspaceId, frontier]);
    const set = new Set(frontier);
    const next: string[] = [];
    for (const r of rows) {
      if (isOwnershipRel(r.type)) continue;
      const provider = PROVIDER_REL_TYPES.has(r.type);
      // dependent = the side that depends on the frontier node
      let dependent: string | null = null; let dependency: string | null = null;
      if (provider && set.has(r.source_id)) { dependent = r.target_id; dependency = r.source_id; }
      else if (!provider && set.has(r.target_id)) { dependent = r.source_id; dependency = r.target_id; }
      if (!dependent || !dependency) continue;
      edgeIds.add(r.id);
      if (!via.has(dependent)) { via.set(dependent, { from: dependency, edgeId: r.id, depth: d }); next.push(dependent); }
    }
    frontier = next;
  }
  via.delete(id);
  const affectedIds = [...via.keys()];
  const meta = affectedIds.length ? await q(`select id, type, name from entities where workspace_id = $1 and id = any($2::uuid[])`, [workspaceId, affectedIds]) : [];
  const byType: Record<string, number> = {};
  for (const m of meta) byType[m.type] = (byType[m.type] ?? 0) + 1;
  return {
    root: { id: root.id, name: root.name, type: root.type },
    affected: meta.map((m: any) => ({ id: m.id, type: m.type, name: m.name, depth: via.get(m.id)!.depth, via: via.get(m.id)!.from, edgeId: via.get(m.id)!.edgeId })),
    edgeIds: [...edgeIds], byType,
  };
}

/** Relationships by state with both endpoints and first source evidence (e.g. the unknown-relationship review list). */
export async function listRelationships(workspaceId: string, opts: { states?: string[]; limit?: number }) {
  const states = opts.states?.length ? opts.states : ["unknown"];
  const rows = await q(
    `select r.id, r.type, r.state, r.confidence, r.attributes, r.last_seen_at,
            s.id as s_id, s.name as s_name, s.type as s_type, t.id as t_id, t.name as t_name, t.type as t_type, t.verification_status as t_vs,
            ev.doc_id, ev.doc_name, ev.locator, ev.segment_text, ev.n as evidence
       from relationships r join entities s on s.id = r.source_id join entities t on t.id = r.target_id
       left join lateral (
         select d.id as doc_id, d.file_name as doc_name, c.locator, left(sg.text, 300) as segment_text, count(*) over () as n
           from relationship_evidence re join claims c on c.id = re.claim_id join documents d on d.id = c.document_id
           left join document_segments sg on sg.id = c.segment_id
          where re.relationship_id = r.id order by c.confidence desc limit 1
       ) ev on true
      where r.workspace_id = $1 and r.state = any($2::text[])
      order by r.last_seen_at desc, r.id limit $3`, [workspaceId, states, Math.min(1000, opts.limit ?? 300)]);
  return rows.map((r: any) => ({
    id: r.id, type: r.type, state: r.state, confidence: Number(r.confidence), attributes: r.attributes, lastSeenAt: r.last_seen_at,
    source: { id: r.s_id, name: r.s_name, type: r.s_type }, target: { id: r.t_id, name: r.t_name, type: r.t_type, verificationStatus: r.t_vs },
    evidence: r.doc_id ? { documentId: r.doc_id, documentName: r.doc_name, locator: r.locator, segmentText: r.segment_text, count: Number(r.evidence) } : null,
  }));
}
