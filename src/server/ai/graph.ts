// Graph helpers for the assistant and reports. Dependency semantics and blast radius come from the shared response
// engine (src/server/response) so Ask STRATUM, reports and Investigations always agree on impact.
import { HttpError } from "../auth";
import { loadGraph as loadEstateGraph, type EstateGraph, type GEdge, type GNode } from "../response/graph";
import { computeBlastRadius } from "../response/blast-radius";

export type Edge = GEdge;
export type Node = GNode;

export interface Graph extends EstateGraph {
  byId: Map<string, Node>;
  /** Undirected adjacency over every relationship (for path finding and neighbour listings). */
  adj: Map<string, Edge[]>;
  nodeList: Node[];
}

export async function loadGraph(workspaceId: string): Promise<Graph> {
  const g = await loadEstateGraph(workspaceId);
  const adj = new Map<string, Edge[]>();
  for (const e of g.edges) for (const k of [e.source, e.target]) { const l = adj.get(k); if (l) l.push(e); else adj.set(k, [e]); }
  return Object.assign(g, { byId: g.nodes, adj, nodeList: [...g.nodes.values()] });
}

export interface ImpactedEntity { entity: Node; certainty: "verified" | "potential"; depth: number; path: { edge: Edge; from: string; to: string }[]; reason?: string }
export interface ImpactResult {
  target: Node;
  impacted: ImpactedEntity[];
  recovery: Node[];
  /** Target / confirmed-impact applications without a documented recovery procedure. */
  missingRecovery: Node[];
  recoveryGaps: { entity_id: string; gap_type: string; description: string }[];
  regions: string[];
  owners: string[];
}

const RECOVERY_GAP = /recover|runbook|backup|continuity/i;

/** Blast radius of `targetId` becoming unavailable, mapped to verified (confirmed paths) vs potential impact. */
export async function computeImpact(workspaceId: string, targetId: string, opts: { graph?: Graph } = {}): Promise<ImpactResult | null> {
  const g = opts.graph ?? (await loadGraph(workspaceId));
  if (!g.byId.has(targetId)) return null;
  let br;
  try { br = await computeBlastRadius(workspaceId, targetId, "unavailable", g); }
  catch (e) { if (e instanceof HttpError && e.status === 404) return null; throw e; }
  const edgeById = new Map(g.edges.map((e) => [e.id, e]));
  const impacted: ImpactedEntity[] = br.affected.map((a) => ({
    entity: g.byId.get(a.id)!, certainty: a.impact === "confirmed" ? "verified" : "potential", depth: a.depth, reason: a.reason,
    path: a.pathEdges.map((eid, i) => ({ edge: edgeById.get(eid)!, from: a.pathNodes[i], to: a.pathNodes[i + 1] })),
  }));
  const scope = new Set([targetId, ...impacted.filter((i) => i.certainty === "verified" && i.entity.type === "application").map((i) => i.entity.id)]);
  const recoveryGaps = br.evidenceGaps.filter((gp) => gp.entityId && scope.has(gp.entityId) && RECOVERY_GAP.test(gp.kind)).map((gp) => ({ entity_id: gp.entityId!, gap_type: gp.kind, description: gp.description }));
  const missing = new Map<string, Node>();
  for (const gp of recoveryGaps) missing.set(gp.entity_id, g.byId.get(gp.entity_id)!);
  return {
    target: g.byId.get(targetId)!, impacted,
    recovery: br.recovery.map((r) => g.byId.get(r.id)!).filter(Boolean),
    missingRecovery: [...missing.values()], recoveryGaps,
    regions: br.regions.map((r) => r.name),
    owners: [...br.owners.technical, ...br.owners.business].map((o) => `${o.name} (${o.for})`),
  };
}

/** Shortest undirected path between two entities (relationship states preserved for certainty). */
export function shortestPath(g: Graph, from: string, to: string, maxDepth = 6): { nodes: Node[]; edges: Edge[] } | null {
  if (from === to) return null;
  const prev = new Map<string, { node: string; edge: Edge }>();
  const seen = new Set([from]);
  let frontier = [from];
  for (let d = 0; d < maxDepth && frontier.length; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const e of g.adj.get(id) ?? []) {
        const other = e.source === id ? e.target : e.source;
        if (seen.has(other)) continue;
        seen.add(other); prev.set(other, { node: id, edge: e }); next.push(other);
        if (other === to) {
          const nodes: Node[] = []; const edges: Edge[] = [];
          let cur = to;
          while (cur !== from) { const p = prev.get(cur)!; nodes.unshift(g.byId.get(cur)!); edges.unshift(p.edge); cur = p.node; }
          nodes.unshift(g.byId.get(from)!);
          return { nodes, edges };
        }
      }
    }
    frontier = next;
  }
  return null;
}

/** Number of entities directly impacted by each entity failing — identifies shared infrastructure. */
export function dependentCounts(g: Graph): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [id, links] of g.impact) counts.set(id, links.length);
  return counts;
}
