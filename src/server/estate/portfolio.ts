import { q } from "../db";
import { COVERED_SQL, INFRA_TYPES, OPEN_FINDING_SQL, isOwnershipRel } from "./common";

const OWNER_TYPES = new Set(["business_owner", "team", "person", "owner"]);
/** Neighbour types whose findings roll up to the owning application. */
const ROLLUP_TYPES = ["website", "domain", "repository", "component", "library", "integration", "api", "external_service", "certificate", "service_identity", "privileged_account"];

interface Neighbor { appId: string; id: string; type: string; name: string; relType: string; state: string; covered: boolean }

/** Application-centric portfolio: BAID, owners, platform, environments, websites, repositories, findings and coverage. */
export async function listApplications(workspaceId: string) {
  const apps = await q(`select e.id, e.key, e.name, e.attributes, e.verification_status, ${COVERED_SQL("e")} as covered
                          from entities e where e.workspace_id = $1 and e.type = 'application' and e.verification_status <> 'stale' order by lower(e.name)`, [workspaceId]);
  if (!apps.length) return { applications: [] };
  const ids = apps.map((a: any) => a.id);
  const neighbors: Neighbor[] = (await q(
    `select a.id as app_id, o.id, o.type, o.name, r.type as rel_type, r.state, ${COVERED_SQL("o")} as covered
       from unnest($2::uuid[]) as a(id)
       join relationships r on r.workspace_id = $1 and (r.source_id = a.id or r.target_id = a.id)
       join entities o on o.id = case when r.source_id = a.id then r.target_id else r.source_id end`, [workspaceId, ids],
  )).map((r: any) => ({ appId: r.app_id, id: r.id, type: r.type, name: r.name, relType: r.rel_type, state: r.state, covered: r.covered }));

  const rollupIds = [...new Set([...ids, ...neighbors.filter((n) => ROLLUP_TYPES.includes(n.type)).map((n) => n.id)])];
  const findingRows = await q(
    `select fe.entity_id, f.id, f.severity from finding_entities fe join findings f on f.id = fe.finding_id
      where f.workspace_id = $1 and fe.entity_id = any($2::uuid[]) and ${OPEN_FINDING_SQL("f")}`, [workspaceId, rollupIds]);
  const findingsByEntity = new Map<string, { id: string; severity: string }[]>();
  for (const r of findingRows) { const l = findingsByEntity.get(r.entity_id) ?? []; l.push({ id: r.id, severity: r.severity }); findingsByEntity.set(r.entity_id, l); }

  const gapRows = await q(`select entity_id, count(*)::int as n from evidence_gaps where workspace_id = $1 and status = 'open' and entity_id = any($2::uuid[]) group by entity_id`, [workspaceId, ids]);
  const gapsByApp = new Map(gapRows.map((r: any) => [r.entity_id, r.n]));

  return {
    applications: apps.map((a: any) => {
      const ns = neighbors.filter((n) => n.appId === a.id);
      const pick = (pred: (n: Neighbor) => boolean) => uniq(ns.filter(pred));
      const findingIds = new Map<string, string>();
      for (const eid of [a.id, ...ns.filter((n) => ROLLUP_TYPES.includes(n.type)).map((n) => n.id)]) for (const f of findingsByEntity.get(eid) ?? []) findingIds.set(f.id, f.severity);
      const sev = { critical: 0, high: 0, medium: 0, low: 0, info: 0 } as Record<string, number>;
      for (const s of findingIds.values()) sev[s] = (sev[s] ?? 0) + 1;
      const scope = [{ covered: a.covered }, ...uniq(ns)];
      const attrs = a.attributes ?? {};
      const baids = pick((n) => n.type === "baid");
      return {
        id: a.id, key: a.key, name: a.name, verificationStatus: a.verification_status, attributes: attrs,
        baid: baids[0]?.name ?? (attrs.baid as string | undefined) ?? null,
        owners: pick((n) => OWNER_TYPES.has(n.type) || isOwnershipRel(n.relType)).filter((n) => OWNER_TYPES.has(n.type)).map(ref),
        platforms: pick((n) => n.type === "platform").map(ref),
        environments: pick((n) => n.type === "environment").map(ref),
        websites: pick((n) => n.type === "website").length,
        domains: pick((n) => n.type === "domain").length,
        repositories: pick((n) => n.type === "repository").map(ref),
        integrations: pick((n) => ["integration", "api", "external_service"].includes(n.type)).length,
        infrastructure: pick((n) => (INFRA_TYPES as readonly string[]).includes(n.type) && n.type !== "platform" && n.type !== "environment").map(ref),
        findings: sev, openFindings: findingIds.size,
        openGaps: gapsByApp.get(a.id) ?? 0,
        conflictingRelationships: ns.filter((n) => n.state === "conflicting").length,
        coverage: { covered: scope.filter((s) => s.covered).length, total: scope.length },
      };
    }),
  };
}

function uniq(ns: Neighbor[]) { const seen = new Set<string>(); return ns.filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true))); }
const ref = (n: Neighbor) => ({ id: n.id, name: n.name, type: n.type });

/** Shared infrastructure: dispatchers, CDN, WAF, DNS, hosting, environments, tiers with dependents and posture. */
export async function listInfrastructure(workspaceId: string) {
  const rows = await q(
    `select e.id, e.type, e.key, e.name, e.category, e.attributes, e.verification_status, ${COVERED_SQL("e")} as covered,
            (select count(distinct case when r.source_id = e.id then r.target_id else r.source_id end)::int from relationships r
              where r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id)) as degree,
            (select count(distinct case when r.source_id = e.id then r.target_id else r.source_id end)::int from relationships r
               join entities o on o.id = case when r.source_id = e.id then r.target_id else r.source_id end
              where r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id) and o.type in ('application','website','domain')) as dependents,
            (select count(distinct case when r.source_id = e.id then r.target_id else r.source_id end)::int from relationships r
               join entities o on o.id = case when r.source_id = e.id then r.target_id else r.source_id end
              where r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id) and o.type = 'application') as app_dependents,
            (select count(*)::int from relationships r where r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id) and r.state = 'conflicting') as conflicting,
            (select count(*)::int from evidence_gaps g where g.entity_id = e.id and g.status = 'open') as open_gaps,
            (select json_object_agg(o.contract, o.observed) from observations o where o.entity_id = e.id and o.workspace_id = e.workspace_id) as observations,
            (select json_build_object('open', count(*), 'critical', count(*) filter (where f.severity = 'critical'), 'high', count(*) filter (where f.severity = 'high'))
               from finding_entities fe join findings f on f.id = fe.finding_id where fe.entity_id = e.id and ${OPEN_FINDING_SQL("f")}) as findings
       from entities e
      where e.workspace_id = $1 and e.type = any($2::text[])
      order by dependents desc, lower(e.name)`, [workspaceId, [...INFRA_TYPES]]);
  return {
    items: rows.map((r: any) => ({
      id: r.id, type: r.type, key: r.key, name: r.name, category: r.category, attributes: r.attributes, verificationStatus: r.verification_status,
      covered: r.covered, degree: r.degree, dependents: r.dependents, appDependents: r.app_dependents, shared: r.app_dependents >= 2 || r.dependents >= 3,
      conflicting: r.conflicting, openGaps: r.open_gaps, observations: r.observations ?? {}, findings: r.findings,
    })),
  };
}
