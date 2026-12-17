import { q } from "../db";
import { HttpError } from "../auth";
import { loadEntityRefs, type SourceRef } from "../security/evidence";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/domain";
import type { InvestigationScenario } from "@/lib/security-domains";
import { isConfirmedEdge, loadGraph, neighbours, type EstateGraph, type GEdge, type GNode } from "./graph";

const MAX_DEPTH = 8;
const SCENARIO_VERB: Record<InvestigationScenario, string> = { unavailable: "unavailable", compromised: "compromised", degraded: "degraded" };

export interface AffectedNode {
  id: string; type: string; name: string; impact: "confirmed" | "potential"; depth: number;
  /** Node ids from the target to this node, and the relationship ids between them. */
  pathNodes: string[]; pathEdges: string[];
  /** Why impact is only potential (first non-confirmed link on the path). */
  reason?: string;
}

export interface BlastRadius {
  target: { id: string; type: string; typeLabel: string; name: string; key: string };
  scenario: InvestigationScenario;
  headline: string;
  computedAt: string;
  counts: Record<"confirmed" | "potential" | "total", { websites: number; applications: number; regions: number; environments: number; entities: number }>;
  websiteType: "website" | "domain";
  affected: AffectedNode[];
  regions: { id: string | null; name: string; impact: "confirmed" | "potential" }[];
  environments: { id: string | null; name: string; impact: "confirmed" | "potential" }[];
  paths: { to: string; toName: string; toType: string; impact: "confirmed" | "potential"; nodes: { id: string; name: string; type: string }[]; edges: { id: string; type: string; state: string }[] }[];
  graph: { nodes: { id: string; name: string; type: string; role: "target" | "confirmed" | "potential" | "exposed" }[]; edges: { id: string; source: string; target: string; type: string; state: string }[] };
  sharedDependencies: { id: string; name: string; type: string; dependents: number; state: string }[];
  targetDependents: number;
  exposedDependencies: { id: string; name: string; type: string; relationship: string; state: string }[];
  findings: { id: string; ref: string; title: string; severity: string; status: string; source_kind: string; entity: string }[];
  owners: { technical: Owner[]; business: Owner[] };
  recovery: { id: string; name: string; type: string; for: string; evidence: SourceRef[] }[];
  evidenceGaps: { kind: string; description: string; entityId: string | null; entityName: string | null; severity: string }[];
  containment: { title: string; detail: string; basis: string }[];
  notice: string;
}
interface Owner { name: string; for: string; source: "relationship" | "attribute"; entityId: string | null }

/** Breadth-first impact traversal from `start`. When `confirmedOnly`, only confirmed links of known semantics are followed. */
function traverse(g: EstateGraph, start: string, confirmedOnly: boolean) {
  // `down` = reached only through whole → part cascades from the start, so further cascades are allowed.
  const seen = new Map<string, { depth: number; prev: string | null; edge: GEdge | null; down: boolean }>([[start, { depth: 0, prev: null, edge: null, down: true }]]);
  let frontier = [start];
  for (let d = 1; d <= MAX_DEPTH && frontier.length; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      const cur = seen.get(id)!;
      const links = cur.down ? [...(g.impact.get(id) ?? []), ...(g.cascade.get(id) ?? [])] : g.impact.get(id) ?? [];
      for (const link of links) {
        if (confirmedOnly && !isConfirmedEdge(link.edge)) continue;
        if (!confirmedOnly && link.edge.state === "rejected") continue;
        if (seen.has(link.to)) continue;
        seen.set(link.to, { depth: d, prev: id, edge: link.edge, down: !!link.cascade });
        next.push(link.to);
      }
    }
    frontier = next;
  }
  return seen;
}

function pathTo(seen: Map<string, { prev: string | null; edge: GEdge | null }>, id: string) {
  const nodes: string[] = [], edges: GEdge[] = [];
  let cur: string | null = id;
  while (cur) { nodes.unshift(cur); const s: { prev: string | null; edge: GEdge | null } = seen.get(cur)!; if (s.edge) edges.unshift(s.edge); cur = s.prev; }
  return { nodes, edges };
}

const attr = (n: GNode, re: RegExp): string | null => {
  for (const [k, v] of Object.entries(n.attributes ?? {})) if (re.test(k) && v != null && v !== "" && typeof v !== "object") return String(v);
  return null;
};

export async function computeBlastRadius(workspaceId: string, entityId: string, scenario: InvestigationScenario = "unavailable", graph?: EstateGraph): Promise<BlastRadius> {
  if (!/^[0-9a-f-]{36}$/i.test(entityId)) throw new HttpError(404, "Entity not found.");
  const g = graph ?? await loadGraph(workspaceId);
  const target = g.nodes.get(entityId);
  if (!target) throw new HttpError(404, "Entity not found.");

  const confirmed = traverse(g, entityId, true);
  const all = traverse(g, entityId, false);
  const affected: AffectedNode[] = [];
  for (const [id, s] of all) {
    if (id === entityId) continue;
    const n = g.nodes.get(id)!;
    const isConf = confirmed.has(id);
    const p = isConf ? pathTo(confirmed, id) : pathTo(all, id);
    const weak = p.edges.find((e) => !isConfirmedEdge(e));
    affected.push({ id, type: n.type, name: n.name, impact: isConf ? "confirmed" : "potential", depth: isConf ? confirmed.get(id)!.depth : s.depth,
      pathNodes: p.nodes, pathEdges: p.edges.map((e) => e.id),
      reason: weak ? (weak.known ? `Depends on a ${weak.state} relationship (${weak.type})` : `Relationship type “${weak.type}” has unknown direction semantics`) : undefined });
  }
  affected.sort((a, b) => (a.impact === b.impact ? 0 : a.impact === "confirmed" ? -1 : 1) || a.depth - b.depth || a.name.localeCompare(b.name));
  const impactOf = new Map(affected.map((a) => [a.id, a.impact]));
  impactOf.set(entityId, "confirmed");

  // Websites: count website entities if the estate models them, otherwise domains.
  const hasWebsites = [...g.nodes.values()].some((n) => n.type === "website");
  const websiteType = hasWebsites ? "website" : "domain";

  // Regions and environments: affected region/environment entities, entities linked to affected sites/apps, and attributes.
  const placeSets = { region: new Map<string, { id: string | null; name: string; impact: "confirmed" | "potential" }>(), environment: new Map<string, { id: string | null; name: string; impact: "confirmed" | "potential" }>() };
  const addPlace = (kind: "region" | "environment", id: string | null, name: string, impact: "confirmed" | "potential") => {
    const k = name.trim().toLowerCase();
    if (!k) return;
    const cur = placeSets[kind].get(k);
    if (!cur || (cur.impact === "potential" && impact === "confirmed")) placeSets[kind].set(k, { id: id ?? cur?.id ?? null, name: cur?.name ?? name.trim(), impact });
    else if (id && !cur.id) cur.id = id;
  };
  const scopeIds = [entityId, ...affected.map((a) => a.id)];
  for (const id of scopeIds) {
    const n = g.nodes.get(id)!;
    const imp = impactOf.get(id)!;
    if (id !== entityId && (n.type === "region" || n.type === "environment")) addPlace(n.type, n.id, n.name, imp);
    const r = attr(n, /^region$/i); if (r) addPlace("region", null, r, imp);
    const env = attr(n, /^(environment|env)$/i); if (env) addPlace("environment", null, env, imp);
    if (["website", "domain", "application", "aem_tier", "dispatcher", "cdn", "hosting"].includes(n.type)) {
      for (const nb of neighbours(g, id)) if (nb.node.type === "region" || nb.node.type === "environment") addPlace(nb.node.type as any, nb.node.id, nb.node.name, imp === "confirmed" && isConfirmedEdge(nb.edge) ? "confirmed" : "potential");
    }
  }
  const regions = [...placeSets.region.values()].sort((a, b) => a.name.localeCompare(b.name));
  const environments = [...placeSets.environment.values()].sort((a, b) => a.name.localeCompare(b.name));

  const countFor = (imp: "confirmed" | "potential" | "total") => {
    const list = imp === "total" ? affected : affected.filter((a) => a.impact === imp);
    const places = (arr: { impact: string }[]) => (imp === "total" ? arr.length : arr.filter((p) => p.impact === imp).length);
    return {
      websites: list.filter((a) => a.type === websiteType).length,
      applications: list.filter((a) => a.type === "application").length,
      regions: places(regions), environments: places(environments), entities: list.length,
    };
  };
  const counts = { confirmed: countFor("confirmed"), potential: countFor("potential"), total: countFor("total") };

  // Dependency paths to impacted websites and applications (the business-facing consequences).
  const keyTypes = new Set([websiteType, "application"]);
  const pathItems = affected.filter((a) => keyTypes.has(a.type)).slice(0, 60).map((a) => {
    const edgeById = new Map(g.edges.map((e) => [e.id, e]));
    return {
      to: a.id, toName: a.name, toType: a.type, impact: a.impact,
      nodes: a.pathNodes.map((id) => { const n = g.nodes.get(id)!; return { id, name: n.name, type: n.type }; }),
      edges: a.pathEdges.map((id) => { const e = edgeById.get(id)!; return { id, type: e.type, state: e.state }; }),
    };
  });

  // Shared dependencies: other providers that several impacted sites/applications rely on directly.
  const keyAffected = affected.filter((a) => keyTypes.has(a.type));
  const providerCount = new Map<string, { n: number; state: string }>();
  for (const a of keyAffected) {
    for (const l of g.dependsOn.get(a.id) ?? []) {
      if (l.to === entityId || keyTypes.has(g.nodes.get(l.to)!.type)) continue;
      const cur = providerCount.get(l.to) ?? { n: 0, state: l.edge.state };
      cur.n++;
      providerCount.set(l.to, cur);
    }
  }
  const sharedDependencies = [...providerCount.entries()].filter(([, v]) => v.n >= 2).sort((a, b) => b[1].n - a[1].n).slice(0, 15)
    .map(([id, v]) => { const n = g.nodes.get(id)!; return { id, name: n.name, type: n.type, dependents: v.n, state: v.state }; });
  const targetDependents = (g.impact.get(entityId) ?? []).length;

  // Compromise exposes what the component can reach (its direct dependencies) — always potential.
  const exposedDependencies = scenario === "compromised"
    ? (g.dependsOn.get(entityId) ?? []).map((l) => { const n = g.nodes.get(l.to)!; return { id: n.id, name: n.name, type: n.type, relationship: l.edge.type, state: l.edge.state }; })
    : [];

  // Owners: ownership relationships and owner attributes on the target and impacted applications.
  const ownerScope = [entityId, ...affected.filter((a) => a.type === "application").map((a) => a.id)];
  const technical: Owner[] = [], business: Owner[] = [];
  const seenOwner = new Set<string>();
  const addOwner = (list: Owner[], o: Owner) => { const k = `${list === business ? "b" : "t"}:${o.name.toLowerCase()}:${o.for}`; if (!seenOwner.has(k)) { seenOwner.add(k); list.push(o); } };
  for (const id of ownerScope) {
    const n = g.nodes.get(id)!;
    for (const e of g.context.get(id) ?? []) {
      if (e.semantics !== "owner") continue;
      const other = g.nodes.get(e.source === id ? e.target : e.source)!;
      if (!["person", "team", "owner", "business_owner"].includes(other.type)) continue;
      const isBusiness = other.type === "business_owner" || /business/.test(e.type);
      addOwner(isBusiness ? business : technical, { name: other.name, for: n.name, source: "relationship", entityId: other.id });
    }
    for (const [k, v] of Object.entries(n.attributes ?? {})) {
      if (typeof v !== "string" || !v.trim() || !/owner|team/i.test(k)) continue;
      addOwner(/business/i.test(k) ? business : technical, { name: v, for: n.name, source: "attribute", entityId: null });
    }
  }

  // Recovery procedures and runbooks linked to the target or impacted applications/websites.
  const recoveryScope = [entityId, ...affected.filter((a) => a.type === "application" || a.type === websiteType).map((a) => a.id)];
  const recoveryMap = new Map<string, { id: string; name: string; type: string; for: Set<string> }>();
  for (const id of recoveryScope) {
    for (const nb of neighbours(g, id)) {
      if (!["runbook", "recovery_plan", "backup"].includes(nb.node.type)) continue;
      const cur = recoveryMap.get(nb.node.id) ?? { id: nb.node.id, name: nb.node.name, type: nb.node.type, for: new Set<string>() };
      cur.for.add(g.nodes.get(id)!.name);
      recoveryMap.set(nb.node.id, cur);
    }
  }
  const recRefs = await loadEntityRefs(workspaceId, [...recoveryMap.keys()], 2);
  const recovery = [...recoveryMap.values()].map((r) => ({ id: r.id, name: r.name, type: r.type, for: [...r.for].slice(0, 6).join(", "), evidence: recRefs.get(r.id) ?? [] }));

  // Findings on the target or anything impacted.
  const findings = await q(
    `select distinct on (f.id) f.id, f.ref, f.title, f.severity, f.status, f.source_kind, e.name as entity
       from findings f join finding_entities fe on fe.finding_id = f.id join entities e on e.id = fe.entity_id
      where f.workspace_id = $1 and fe.entity_id = any($2::uuid[]) and f.duplicate_of is null and f.status in ('discovered','reviewed','confirmed','remediated')
      order by f.id`, [workspaceId, scopeIds]);
  const rank: Record<string, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };
  findings.sort((a, b) => rank[b.severity] - rank[a.severity] || a.ref.localeCompare(b.ref));

  // Evidence gaps.
  const evidenceGaps: BlastRadius["evidenceGaps"] = [];
  const appsAffected = affected.filter((a) => a.type === "application");
  for (const a of [{ id: entityId, name: target.name, type: target.type }, ...appsAffected]) {
    const nbTypes = new Set(neighbours(g, a.id).map((nb) => nb.node.type));
    if (a.type === "application" && !nbTypes.has("recovery_plan")) evidenceGaps.push({ kind: "missing_recovery_plan", description: `No documented recovery plan for ${a.name}.`, entityId: a.id, entityName: a.name, severity: "high" });
    if (a.id === entityId && !nbTypes.has("runbook") && !nbTypes.has("recovery_plan")) evidenceGaps.push({ kind: "missing_runbook", description: `No runbook or recovery procedure is linked to ${a.name}.`, entityId: a.id, entityName: a.name, severity: "high" });
  }
  if (!technical.length) evidenceGaps.push({ kind: "missing_owner", description: `No technical owner is recorded for ${target.name} or the impacted applications.`, entityId, entityName: target.name, severity: "medium" });
  const unconfirmedLinks = new Set(affected.filter((a) => a.impact === "potential").flatMap((a) => a.pathEdges)).size;
  if (unconfirmedLinks) evidenceGaps.push({ kind: "unconfirmed_dependencies", description: `${counts.potential.entities} potentially impacted entities depend on inferred, stale, conflicting or unknown relationships. Confirm them to firm up the blast radius.`, entityId: null, entityName: null, severity: "medium" });
  const storedGaps = await q(`select g.gap_type, g.description, g.severity, g.entity_id, e.name from evidence_gaps g left join entities e on e.id = g.entity_id
                                where g.workspace_id = $1 and g.status = 'open' and g.entity_id = any($2::uuid[]) order by g.severity`, [workspaceId, scopeIds]);
  for (const s of storedGaps) {
    if (evidenceGaps.some((x) => x.kind === s.gap_type && x.entityId === s.entity_id)) continue;
    evidenceGaps.push({ kind: s.gap_type, description: s.description, entityId: s.entity_id, entityName: s.name, severity: s.severity });
  }

  // Containment and recovery options — recommendations only, derived from the estate records.
  const containment: BlastRadius["containment"] = [];
  const typeLabel = ENTITY_TYPE_LABELS[target.type as EntityType] ?? target.type;
  const alt = [...g.nodes.values()].filter((n) => n.type === target.type && n.id !== entityId && (g.impact.get(n.id)?.length ?? 0) > 0).slice(0, 3);
  if (scenario === "compromised") {
    containment.push({ title: `Isolate ${target.name}`, detail: `Restrict network access to the ${typeLabel.toLowerCase()} and rotate credentials it holds${exposedDependencies.length ? ` for ${exposedDependencies.slice(0, 4).map((d) => d.name).join(", ")}` : ""}.`, basis: `${exposedDependencies.length} direct dependencies reachable from the compromised component.` });
    if (findings.length) containment.push({ title: "Prioritise exploitable findings", detail: `Review ${findings.slice(0, 3).map((f) => f.ref).join(", ")} as possible entry points.`, basis: `${findings.length} open finding(s) on impacted entities.` });
  } else {
    if (alt.length) containment.push({ title: `Fail over to an alternate ${typeLabel.toLowerCase()}`, detail: `Candidates in the estate: ${alt.map((a) => a.name).join(", ")}. Validate capacity and configuration parity before rerouting.`, basis: `Other ${typeLabel.toLowerCase()} entities serving traffic exist in the inventory.` });
    if (counts.total.websites) containment.push({ title: "Serve maintenance or cached content", detail: `Use the CDN to serve stale/cached content for the ${counts.total.websites} impacted ${websiteType === "website" ? "websites" : "domains"} while the component recovers.`, basis: "Impacted websites are behind the edge delivery path." });
  }
  for (const r of recovery.filter((r) => r.type !== "backup").slice(0, 3)) containment.push({ title: `Follow ${r.name}`, detail: `Documented ${r.type === "runbook" ? "runbook" : "recovery plan"} covering ${r.for}.`, basis: r.evidence[0] ? `Source: ${r.evidence[0].fileName}${r.evidence[0].locatorText ? `, ${r.evidence[0].locatorText}` : ""}` : "Linked in the estate graph." });
  if (technical.length || business.length) containment.push({ title: "Notify responsible owners", detail: [...technical.slice(0, 3).map((o) => `${o.name} (technical, ${o.for})`), ...business.slice(0, 3).map((o) => `${o.name} (business, ${o.for})`)].join("; ") + ".", basis: "Owners recorded on the impacted entities." });
  if (!containment.length) containment.push({ title: "Establish the dependency picture", detail: "No alternate components, runbooks or owners are recorded. Confirm relationships and owners before acting.", basis: "Insufficient evidence in the estate records." });

  const verb = SCENARIO_VERB[scenario];
  const wsLabel = websiteType === "website" ? "website" : "domain";
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const headline = `${target.name} ${verb} — ${plural(counts.total.websites, wsLabel)} · ${plural(counts.total.applications, "application")} · ${plural(counts.total.regions, "region")}`;

  // Compact graph for the path view: target, impacted key entities and every node on their paths.
  const gNodeIds = new Set<string>([entityId]);
  const gEdgeIds = new Set<string>();
  for (const p of pathItems) { p.nodes.forEach((n) => gNodeIds.add(n.id)); p.edges.forEach((e) => gEdgeIds.add(e.id)); }
  if (gNodeIds.size === 1) for (const a of affected.slice(0, 40)) { a.pathNodes.forEach((n) => gNodeIds.add(n)); a.pathEdges.forEach((e) => gEdgeIds.add(e)); }
  for (const d of exposedDependencies) gNodeIds.add(d.id);
  if (scenario === "compromised") for (const l of g.dependsOn.get(entityId) ?? []) gEdgeIds.add(l.edge.id);
  const keptNodes = new Set([...gNodeIds].slice(0, 200));
  const graphEdges = g.edges.filter((e) => gEdgeIds.has(e.id) && keptNodes.has(e.source) && keptNodes.has(e.target));

  return {
    target: { id: target.id, type: target.type, typeLabel, name: target.name, key: target.key },
    scenario, headline, computedAt: new Date().toISOString(), counts, websiteType, affected, regions, environments,
    paths: pathItems,
    graph: {
      nodes: [...keptNodes].map((id) => { const n = g.nodes.get(id)!; return { id, name: n.name, type: n.type, role: id === entityId ? "target" : impactOf.get(id) ?? "exposed" }; }),
      edges: graphEdges.map((e) => ({ id: e.id, source: e.source, target: e.target, type: e.type, state: e.state })),
    },
    sharedDependencies, targetDependents, exposedDependencies, findings, owners: { technical, business }, recovery, evidenceGaps, containment,
    notice: "Containment and recovery options are recommendations for human decision. STRATUM makes no autonomous infrastructure changes.",
  };
}
