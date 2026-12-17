import { HttpError } from "../auth";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/domain";
import { loadGraph, isConfirmedEdge, type EstateGraph, type ImpactLink } from "./graph";

export interface TreeNode {
  id: string; name: string; type: string; relationship: string; state: string; confirmed: boolean;
  children: TreeNode[]; truncated: number; cycle?: boolean;
}

const MAX_CHILDREN = 40;

function tree(g: EstateGraph, rootId: string, adj: Map<string, ImpactLink[]>, maxDepth: number, cascade?: Map<string, ImpactLink[]>) {
  let total = 0;
  const all = new Set<string>();
  const build = (id: string, depth: number, onPath: Set<string>, down: boolean): { children: TreeNode[]; truncated: number } => {
    const own = [...(adj.get(id) ?? []), ...(down && cascade ? cascade.get(id) ?? [] : [])];
    if (depth >= maxDepth) return { children: [], truncated: own.length };
    const links = own.sort((a, b) => Number(isConfirmedEdge(b.edge)) - Number(isConfirmedEdge(a.edge)) || g.nodes.get(a.to)!.name.localeCompare(g.nodes.get(b.to)!.name));
    const children: TreeNode[] = [];
    for (const l of links.slice(0, MAX_CHILDREN)) {
      const n = g.nodes.get(l.to)!;
      all.add(l.to);
      total++;
      if (onPath.has(l.to)) { children.push({ id: n.id, name: n.name, type: n.type, relationship: l.edge.type, state: l.edge.state, confirmed: isConfirmedEdge(l.edge), children: [], truncated: 0, cycle: true }); continue; }
      const next = new Set(onPath); next.add(l.to);
      const sub = build(l.to, depth + 1, next, down && !!l.cascade);
      children.push({ id: n.id, name: n.name, type: n.type, relationship: l.edge.type, state: l.edge.state, confirmed: isConfirmedEdge(l.edge), ...sub });
    }
    return { children, truncated: Math.max(0, links.length - MAX_CHILDREN) };
  };
  const r = build(rootId, 0, new Set([rootId]), true);
  return { ...r, distinct: all.size, total };
}

export async function getImpact(workspaceId: string, entityId: string, depth = 3) {
  if (!/^[0-9a-f-]{36}$/i.test(entityId)) throw new HttpError(404, "Entity not found.");
  const g = await loadGraph(workspaceId);
  const n = g.nodes.get(entityId);
  if (!n) throw new HttpError(404, "Entity not found.");
  const d = Math.min(Math.max(depth, 1), 6);
  const dependents = tree(g, entityId, g.impact, d, g.cascade);
  const dependencies = tree(g, entityId, g.dependsOn, d);
  const context = (g.context.get(entityId) ?? []).map((e) => { const o = g.nodes.get(e.source === entityId ? e.target : e.source)!; return { id: o.id, name: o.name, type: o.type, relationship: e.type, state: e.state, kind: e.semantics }; });
  return {
    entity: { id: n.id, name: n.name, type: n.type, typeLabel: ENTITY_TYPE_LABELS[n.type as EntityType] ?? n.type, key: n.key, verification_status: n.verification_status, attributes: n.attributes },
    depth: d, dependents, dependencies, context,
  };
}
