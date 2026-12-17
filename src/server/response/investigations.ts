import { q, one, tx } from "../db";
import { HttpError } from "../auth";
import { audit } from "../audit";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/domain";
import type { InvestigationScenario } from "@/lib/security-domains";
import { computeBlastRadius } from "./blast-radius";

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

const SEARCH_GROUPS: { group: string; types: string[] }[] = [
  { group: "Domains & websites", types: ["domain", "website", "brand"] },
  { group: "Applications", types: ["application"] },
  { group: "BAIDs", types: ["baid"] },
  { group: "Repositories", types: ["repository"] },
  { group: "Integrations", types: ["integration", "api", "external_service"] },
  { group: "Infrastructure", types: ["dispatcher", "cdn", "waf", "dns_zone", "load_balancer", "hosting", "aem_tier", "platform", "environment", "region", "certificate"] },
  { group: "Components", types: ["component", "library", "service_identity", "privileged_account"] },
];

export interface TargetHit { entityId: string; name: string; type: string; typeLabel: string; group: string; via?: string; key: string }

/** Search investigation targets by domain, application, BAID, repository, CVE, integration or infrastructure component. */
export async function searchTargets(workspaceId: string, term: string, limit = 30): Promise<TargetHit[]> {
  const t = term.trim();
  if (!t) return [];
  const like = `%${t.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
  const [entities, cves] = await Promise.all([
    q(`select id, type, name, key from entities where workspace_id = $1 and (name ilike $2 or key ilike $2 or attributes::text ilike $2)
        order by (lower(name) = lower($3)) desc, (name ilike $3 || '%') desc, length(name) limit $4`, [workspaceId, like, t, limit]),
    q(`select f.cve, f.ref, e.id, e.type, e.name, e.key from findings f join finding_entities fe on fe.finding_id = f.id join entities e on e.id = fe.entity_id
        where f.workspace_id = $1 and f.cve ilike $2 order by f.cve, e.name limit $3`, [workspaceId, like, limit]),
  ]);
  const groupOf = (type: string) => SEARCH_GROUPS.find((g) => g.types.includes(type))?.group ?? "Other";
  const hits: TargetHit[] = cves.map((c) => ({ entityId: c.id, name: c.name, type: c.type, typeLabel: ENTITY_TYPE_LABELS[c.type as EntityType] ?? c.type, group: "CVE", via: `${c.cve} (${c.ref})`, key: c.key }));
  for (const e of entities) hits.push({ entityId: e.id, name: e.name, type: e.type, typeLabel: ENTITY_TYPE_LABELS[e.type as EntityType] ?? e.type, group: groupOf(e.type), key: e.key });
  return hits;
}

export async function listInvestigations(workspaceId: string) {
  return q(
    `select i.id, i.title, i.scenario, i.status, i.created_at, i.updated_at, i.target_entity_id, e.name as target_name, e.type as target_type,
            i.result->>'headline' as headline, i.result->'counts'->'total' as totals, i.result->'counts'->'confirmed' as confirmed, u.name as created_by_name
       from investigations i left join entities e on e.id = i.target_entity_id left join users u on u.id = i.created_by
      where i.workspace_id = $1 order by i.created_at desc limit 500`, [workspaceId]);
}

export async function createInvestigation(workspaceId: string, userId: string, input: { entityId: string; scenario: InvestigationScenario; title?: string | null }) {
  const result = await computeBlastRadius(workspaceId, input.entityId, input.scenario).catch((e) => {
    if (e instanceof HttpError && e.status === 404) throw new HttpError(422, "The investigation target does not exist in this workspace.");
    throw e;
  });
  const title = input.title?.trim() || `${result.target.name} ${input.scenario}`;
  return tx(async (c) => {
    const r = await one(`insert into investigations(workspace_id, title, target_entity_id, scenario, status, result, created_by) values ($1,$2,$3,$4,'open',$5,$6) returning id`,
      [workspaceId, title, input.entityId, input.scenario, JSON.stringify(result), userId], c);
    await audit({ workspaceId, userId, action: "investigation.create", targetType: "investigation", targetId: r!.id, details: { title, target: result.target.name, scenario: input.scenario, headline: result.headline } }, c);
    return { id: r!.id };
  });
}

export async function getInvestigation(workspaceId: string, id: string) {
  if (!isUuid(id)) throw new HttpError(404, "Investigation not found.");
  const i = await one(`select i.*, u.name as created_by_name from investigations i left join users u on u.id = i.created_by where i.id = $1 and i.workspace_id = $2`, [id, workspaceId]);
  if (!i) throw new HttpError(404, "Investigation not found.");
  return i;
}

/** Recompute the analysis from the current estate records, and/or change status (open | closed). */
export async function updateInvestigation(workspaceId: string, userId: string, id: string, input: { refresh?: boolean; status?: "open" | "closed" }) {
  const i = await getInvestigation(workspaceId, id);
  let result = i.result;
  if (input.refresh) {
    if (!i.target_entity_id) throw new HttpError(422, "The investigation target no longer exists in the estate, so the analysis cannot be refreshed.");
    result = await computeBlastRadius(workspaceId, i.target_entity_id, i.scenario);
  }
  await tx(async (c) => {
    await q(`update investigations set result = $3, status = coalesce($4, status), updated_at = now() where id = $1 and workspace_id = $2`, [id, workspaceId, JSON.stringify(result), input.status ?? null], c);
    await audit({ workspaceId, userId, action: input.refresh ? "investigation.refresh" : "investigation.update", targetType: "investigation", targetId: id, details: { status: input.status ?? i.status } }, c);
  });
  return getInvestigation(workspaceId, id);
}
