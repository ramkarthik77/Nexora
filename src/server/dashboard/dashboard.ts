import { one, q } from "../db";
import { COVERAGE_FORMULA, COVERED_SQL, OPEN_FINDING_SQL } from "../estate/common";
import { expandSet } from "../estate/graph";
import { getPriorityActions } from "./priority";

const SHARED_INFRA = ["dispatcher", "cdn", "waf", "dns_zone", "hosting", "load_balancer", "platform"];

/** Security Command Center data — every number computed from the database. */
export async function getDashboard(workspaceId: string) {
  const counts = await one<any>(
    `select (select count(*)::int from entities where workspace_id = $1 and verification_status <> 'stale') as entities,
            (select count(*)::int from entities where workspace_id = $1 and type = 'website' and verification_status <> 'stale') as websites,
            (select count(*)::int from entities where workspace_id = $1 and type = 'domain' and verification_status <> 'stale') as domains,
            (select count(*)::int from entities where workspace_id = $1 and type = 'application' and verification_status <> 'stale') as applications,
            (select count(*)::int from relationships where workspace_id = $1 and state <> 'stale') as relationships,
            (select count(*)::int from documents where workspace_id = $1) as documents,
            (select count(*)::int from pipeline_runs where workspace_id = $1) as runs,
            (select count(*)::int from findings f where f.workspace_id = $1 and ${OPEN_FINDING_SQL("f")}) as open_risks,
            (select count(*)::int from findings f where f.workspace_id = $1 and ${OPEN_FINDING_SQL("f")} and f.severity in ('critical','high')) as open_critical_high,
            (select count(*)::int from conflicts where workspace_id = $1 and status = 'open') as open_conflicts,
            (select count(*)::int from claims where workspace_id = $1 and status = 'proposed') as proposed_claims,
            (select count(*)::int from evidence_gaps where workspace_id = $1 and status = 'open') as open_gaps,
            (select count(*)::int from evidence_roots where workspace_id = $1) as roots`, [workspaceId]);
  const hasData = counts.entities > 0 || counts.runs > 0;
  if (!hasData) return { hasData: false as const, counts, latestRun: null };

  const [coverageRows, severity, latestRun, recent, miniIds] = await Promise.all([
    q(`select e.category, count(*)::int as total, count(*) filter (where ${COVERED_SQL("e")})::int as covered
         from entities e where e.workspace_id = $1 and e.category <> 'Governance' group by e.category order by total desc`, [workspaceId]),
    q(`select severity, count(*)::int as n from findings f where f.workspace_id = $1 and ${OPEN_FINDING_SQL("f")} group by severity`, [workspaceId]),
    latestRunSummary(workspaceId),
    q(`select h.id, h.change, h.before, h.after, h.created_at, e.id as entity_id, e.name, e.type, u.name as user_name
         from entity_history h join entities e on e.id = h.entity_id left join users u on u.id = h.user_id
        where h.workspace_id = $1 order by h.created_at desc, h.id desc limit 12`, [workspaceId]),
    q(`with shared as (
         select e.id, count(distinct case when r.source_id = e.id then r.target_id else r.source_id end) as deps
           from entities e join relationships r on r.workspace_id = e.workspace_id and (r.source_id = e.id or r.target_id = e.id)
           join entities o on o.id = case when r.source_id = e.id then r.target_id else r.source_id end and o.type = 'application'
          where e.workspace_id = $1 and e.type = any($2::text[]) group by e.id having count(distinct o.id) >= 1 order by deps desc limit 24)
       select id from shared
       union all (select id from entities where workspace_id = $1 and type = 'application' order by name limit 36)`, [workspaceId, SHARED_INFRA]),
  ]);
  const total = coverageRows.reduce((s: number, r: any) => s + r.total, 0);
  const covered = coverageRows.reduce((s: number, r: any) => s + r.covered, 0);
  const sev: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const s of severity) sev[s.severity] = s.n;
  const mini = await expandSet(workspaceId, miniIds.map((r: any) => r.id));
  const priority = await getPriorityActions(workspaceId, 6);

  return {
    hasData: true as const,
    counts,
    kpis: {
      websites: { value: counts.websites, formula: "Count of current website entities in the estate inventory (distinct normalized URLs/hostnames; stale records no longer seen in the latest full build are excluded).", secondary: `${counts.domains} domains` },
      applications: { value: counts.applications, formula: "Count of application entities discovered across evidence documents.", secondary: `${counts.relationships} relationships` },
      openRisks: { value: counts.open_risks, formula: "Findings in status Discovered, Reviewed, Confirmed or Remediated (awaiting validation), excluding duplicates, false positives and accepted risks.", secondary: `${counts.open_critical_high} critical or high` },
      coverage: { value: total ? Math.round((covered / total) * 1000) / 10 : 0, covered, total, formula: `${COVERAGE_FORMULA} Governance records are excluded. ${covered} of ${total} entities covered.`, secondary: `${counts.open_gaps} open evidence gaps` },
    },
    severity: sev,
    coverageByCategory: coverageRows.map((r: any) => ({ category: r.category, total: r.total, covered: r.covered, pct: r.total ? Math.round((r.covered / r.total) * 100) : 0 })),
    latestRun,
    recentChanges: recent.map((h: any) => ({ id: String(h.id), change: h.change, before: h.before, after: h.after, createdAt: h.created_at, userName: h.user_name, entity: { id: h.entity_id, name: h.name, type: h.type } })),
    miniGraph: mini,
    priority: priority.items,
  };
}

export async function latestRunSummary(workspaceId: string) {
  const run = await one<any>(
    `select r.id, r.status, r.mode, r.current_stage, r.stats, r.error, r.created_at, r.started_at, r.finished_at, er.label as root_label, er.path as root_path
       from pipeline_runs r join evidence_roots er on er.id = r.root_id where r.workspace_id = $1 order by r.created_at desc limit 1`, [workspaceId]);
  if (!run) return null;
  const stages = await q(`select stage, ordinal, status, stats, message, started_at, finished_at from pipeline_stages where run_id = $1 order by ordinal`, [run.id]);
  return {
    id: run.id, status: run.status, mode: run.mode, currentStage: run.current_stage, stats: run.stats, error: run.error,
    createdAt: run.created_at, startedAt: run.started_at, finishedAt: run.finished_at, rootLabel: run.root_label,
    stages: stages.map((s: any) => ({ stage: s.stage, status: s.status, stats: s.stats, message: s.message, startedAt: s.started_at, finishedAt: s.finished_at })),
  };
}
