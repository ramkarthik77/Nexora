import { q } from "../db";

/**
 * Direction semantics for relationship types. Every relationship (source)-[type]->(target) is classified as:
 *  - "dep":  source depends on target (target failing impacts source)          e.g. website served_by dispatcher
 *  - "prov": target depends on source (source failing impacts target)          e.g. dispatcher serves website
 *  - "owner": ownership / responsibility; never propagates impact
 *  - "doc":  documentation, monitoring or recovery coverage; never propagates impact
 *  - "part": containment (website part_of application, BAID has_application). A failing part impacts its whole
 *            (roll-up); a failing whole impacts its parts only when the traversal started at, or cascaded down from, it.
 * Unknown relationship types propagate source→target as "dep" but impact through them is never confirmed.
 */
export type Semantics = "dep" | "prov" | "owner" | "doc" | "part";

const OWNER = /(^|_)(owned_by|owns|owner|managed_by|manages|maintained_by|maintains|responsible|accountable|supported_by|supports_team|steward|custodian|assigned_to|has_owner|business_owner|technical_owner)($|_)/;
const DOC = /(documented|documents|runbook|recovery|recovered|monitored|monitors|alerts?_to|alerting|covered_by|covers|evidenced|evidence|describes|described|backed_up|has_backup|backup|tested_by|assessed_by|mapped_to|references|mentions|identified_by|affects|vulnerable|has_finding|has_vulnerability|raised_by|alerted_by)/;
const PROV = /^(serves|hosts|hosts_website|routes_to|fronts|protects|provides|supplies|caches|terminates_tls_for|resolves|resolves_to_service|issues|exposes|powers|feeds|publishes_to|delivers|backs|load_balances|proxies)$/;
/** Containment: whole → part ("down") or part → whole ("up"). */
const PART_DOWN = /^(contains|includes|has|has_[a-z_]+|parent_of|groups)$/;
const PART_UP = /^(part_of|belongs_to|member_of|child_of|component_of|tier_of|grouped_in)$/;
const DEP = /^(depends_on|uses|uses_[a-z_]+|calls|consumes|hosted_on|hosted_by|runs_on|deployed_on|deployed_to|deployed_in|served_by|routes_through|routed_through|fronted_by|behind|protected_by|cached_by|uses_certificate|secured_by|resolves_via|resolved_by|stored_in|backed_by|integrates_with|authenticates_via|authenticates_with|connects_to|in_environment|in_region|located_in|built_from|sourced_from|implements|instance_of|runs|on_platform|uses_platform|requires|relies_on|terminates_at|pulls_from|reads_from|writes_to|sends_to|delegates_to|library_of|has_certificate)$/;

/** Identity links: (application)-[has_baid]->(baid) — the BAID groups the application (BAID is the whole). */
const GROUPED_BY = /^(has_baid|in_baid|identified_as_baid)$/;
const DELIVERY = new Set(["website", "domain"]);

/** Classify a relationship type; endpoint entity types refine ambiguous verbs. */
export function relationshipSemantics(type: string, sourceType?: string, targetType?: string): { semantics: Semantics; known: boolean; partDirection?: "up" | "down" } {
  const t = type.toLowerCase().replace(/^rel:/, "").replace(/[\s-]+/g, "_");
  // A website/domain that "serves" an application is its delivery surface: part of the application's service.
  if (t === "serves" && sourceType && DELIVERY.has(sourceType) && targetType === "application") return { semantics: "part", known: true, partDirection: "up" };
  if (GROUPED_BY.test(t)) return { semantics: "part", known: true, partDirection: "up" };
  if (OWNER.test(t)) return { semantics: "owner", known: true };
  if (DEP.test(t)) return { semantics: "dep", known: true };
  if (DOC.test(t)) return { semantics: "doc", known: true };
  if (PROV.test(t)) return { semantics: "prov", known: true };
  if (PART_UP.test(t)) return { semantics: "part", known: true, partDirection: "up" };
  if (PART_DOWN.test(t)) return { semantics: "part", known: true, partDirection: "down" };
  return { semantics: "dep", known: false };
}

export interface GNode { id: string; type: string; name: string; key: string; attributes: Record<string, any>; verification_status: string }
export interface GEdge { id: string; source: string; target: string; type: string; state: string; confidence: number; semantics: Semantics; known: boolean }
/** An impact edge: if `from` fails, `to` is impacted (via relationship `edge`). `cascade` marks whole → part links. */
export interface ImpactLink { to: string; edge: GEdge; cascade?: boolean }

export interface EstateGraph {
  nodes: Map<string, GNode>;
  edges: GEdge[];
  /** provider → dependents (and part → whole roll-ups) */
  impact: Map<string, ImpactLink[]>;
  /** whole → parts; only followed from the start node or after another cascade */
  cascade: Map<string, ImpactLink[]>;
  /** dependent → providers */
  dependsOn: Map<string, ImpactLink[]>;
  /** non-propagating links (owner/doc), both directions */
  context: Map<string, GEdge[]>;
  /** every relationship, indexed by both endpoints */
  incident: Map<string, GEdge[]>;
}

export async function loadGraph(workspaceId: string): Promise<EstateGraph> {
  const [nodes, rels] = await Promise.all([
    q<GNode>(`select id, type, name, key, attributes, verification_status from entities where workspace_id = $1`, [workspaceId]),
    q(`select id, source_id, target_id, type, state, confidence from relationships where workspace_id = $1`, [workspaceId]),
  ]);
  return buildGraph(nodes, rels.map((r) => ({ id: r.id, source: r.source_id, target: r.target_id, type: r.type, state: r.state, confidence: Number(r.confidence) })));
}

/** A failing part only rolls up into business/service wholes (not infrastructure containers such as DNS zones). */
const ROLLUP_WHOLE_TYPES = new Set(["application", "baid", "website", "domain"]);
/** A whole's failure cascades into structural parts only (not certificates, accounts or brands). */
const CASCADE_PART_TYPES = new Set(["application", "website", "domain", "aem_tier", "component", "environment"]);

export function buildGraph(nodes: GNode[], rels: { id: string; source: string; target: string; type: string; state: string; confidence: number }[]): EstateGraph {
  const g: EstateGraph = { nodes: new Map(nodes.map((n) => [n.id, { ...n, attributes: n.attributes ?? {} }])), edges: [], impact: new Map(), cascade: new Map(), dependsOn: new Map(), context: new Map(), incident: new Map() };
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  for (const r of rels) {
    if (!g.nodes.has(r.source) || !g.nodes.has(r.target)) continue;
    const s = relationshipSemantics(r.type, g.nodes.get(r.source)!.type, g.nodes.get(r.target)!.type);
    const e: GEdge = { ...r, semantics: s.semantics, known: s.known };
    g.edges.push(e);
    push(g.incident, r.source, e);
    if (r.target !== r.source) push(g.incident, r.target, e);
    if (s.semantics === "owner" || s.semantics === "doc") { push(g.context, r.source, e); push(g.context, r.target, e); continue; }
    if (s.semantics === "part") {
      const part = s.partDirection === "up" ? r.source : r.target;
      const whole = s.partDirection === "up" ? r.target : r.source;
      if (ROLLUP_WHOLE_TYPES.has(g.nodes.get(whole)!.type)) {
        push(g.impact, part, { to: whole, edge: e });
        push(g.dependsOn, whole, { to: part, edge: e });
      }
      if (CASCADE_PART_TYPES.has(g.nodes.get(part)!.type)) push(g.cascade, whole, { to: part, edge: e, cascade: true });
      if (!ROLLUP_WHOLE_TYPES.has(g.nodes.get(whole)!.type) && !CASCADE_PART_TYPES.has(g.nodes.get(part)!.type)) { push(g.context, r.source, e); push(g.context, r.target, e); }
      continue;
    }
    const dependent = s.semantics === "dep" ? r.source : r.target;
    const provider = s.semantics === "dep" ? r.target : r.source;
    push(g.impact, provider, { to: dependent, edge: e });
    push(g.dependsOn, dependent, { to: provider, edge: e });
  }
  return g;
}

/** Only confirmed relationships of known semantics can carry confirmed impact. */
export const isConfirmedEdge = (e: GEdge) => e.state === "confirmed" && e.known;

/** All neighbours via any relationship (for regions/environments/recovery context). */
export function neighbours(g: EstateGraph, id: string): { node: GNode; edge: GEdge }[] {
  return (g.incident.get(id) ?? []).map((e) => ({ node: g.nodes.get(e.source === id ? e.target : e.source)!, edge: e }));
}
