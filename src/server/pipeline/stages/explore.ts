// Stage 9 — Explore: after a full run, entities and relationships no longer supported by any current evidence
// become 'stale' (never deleted). Final dashboard counts go to pipeline_runs.stats, and planner statistics are
// refreshed so dashboards stay fast on freshly bulk-loaded data.
import { getPool, one, q } from "../../db";
import type { RunContext } from "../context";
import type { StageResult } from "../index";

export async function exploreStage(ctx: RunContext): Promise<StageResult> {
  let staleEntities = 0, staleRels = 0;
  if (ctx.mode === "full") {
    const rels = await q(
      `update relationships r set state = 'stale'
        where r.workspace_id = $1 and r.state <> 'stale'
          and not exists (select 1 from relationship_evidence re join claims c on c.id = re.claim_id join documents d on d.id = c.document_id and d.current_version_id = c.version_id
                           where re.relationship_id = r.id and c.status in ('proposed','confirmed','conflicting') and d.status = 'active')
        returning r.id`, [ctx.workspaceId]);
    staleRels = rels.length;
    const ents = await q<{ id: string }>(
      `update entities e set verification_status = 'stale', updated_at = now()
        where e.workspace_id = $1 and e.verification_status <> 'stale'
          and not exists (select 1 from entity_evidence ee join claims c on c.id = ee.claim_id join documents d on d.id = c.document_id and d.current_version_id = c.version_id
                           where ee.entity_id = e.id and c.status in ('proposed','confirmed','conflicting') and d.status = 'active')
          and not exists (select 1 from relationships r where (r.source_id = e.id or r.target_id = e.id) and r.state <> 'stale')
        returning e.id`, [ctx.workspaceId]);
    staleEntities = ents.length;
    if (ents.length) await q(`insert into entity_history(workspace_id, entity_id, change, after, run_id) select $1, unnest($2::uuid[]), 'stale', '{"reason":"not seen in the latest full run"}'::jsonb, $3`, [ctx.workspaceId, ents.map((e) => e.id), ctx.runId]);
  }
  const counts = (await one<Record<string, number>>(
    `select (select count(*) from documents where workspace_id = $1 and status = 'active')::int as documents,
            (select count(*) from documents where workspace_id = $1 and status = 'active' and processing_status = 'parsed')::int as documents_parsed,
            (select count(*) from claims where workspace_id = $1 and status in ('proposed','confirmed','conflicting'))::int as claims_active,
            (select count(*) from claims where workspace_id = $1 and status = 'confirmed')::int as claims_confirmed,
            (select count(*) from entities where workspace_id = $1 and verification_status <> 'stale')::int as entities,
            (select count(*) from entities where workspace_id = $1 and type = 'application' and verification_status <> 'stale')::int as applications,
            (select count(*) from entities where workspace_id = $1 and type = 'website' and verification_status <> 'stale')::int as websites,
            (select count(*) from relationships where workspace_id = $1 and state <> 'stale')::int as relationships,
            (select count(*) from relationships where workspace_id = $1 and state = 'unknown')::int as relationships_unknown,
            (select count(*) from conflicts where workspace_id = $1 and status = 'open')::int as conflicts_open,
            (select count(*) from evidence_gaps where workspace_id = $1 and status = 'open')::int as gaps_open,
            (select count(*) from findings where workspace_id = $1 and duplicate_of is null and status not in ('closed','false_positive'))::int as findings_open,
            (select count(*) from findings where workspace_id = $1 and duplicate_of is null and severity = 'critical' and status not in ('closed','false_positive'))::int as findings_critical,
            (select count(*) from tech_debt where workspace_id = $1 and status not in ('done','wont_fix'))::int as debt_open,
            (select count(*) from frameworks where workspace_id = $1)::int as frameworks,
            (select count(*) from controls c join framework_versions v on v.id = c.framework_version_id where c.workspace_id = $1 and v.status = 'active')::int as controls`, [ctx.workspaceId]))!;
  const stats = { ...counts, stale_entities: staleEntities, stale_relationships: staleRels };
  await q(`update pipeline_runs set stats = stats || $2::jsonb where id = $1`, [ctx.runId, JSON.stringify({ final: stats })]);
  const pool = getPool();
  for (const t of ["entities", "relationships", "claims", "document_segments", "entity_evidence", "relationship_evidence", "observations", "findings"]) await pool.query(`analyze ${t}`);
  return { stats, message: `${counts.entities} entities, ${counts.relationships} relationships, ${counts.findings_open} open findings${ctx.mode === "full" ? `; ${staleEntities} entities and ${staleRels} relationships marked stale` : ""}` };
}
