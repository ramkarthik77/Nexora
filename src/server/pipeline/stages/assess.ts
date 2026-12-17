// Stage 8 — Assess: frameworks import, shared-contract observations + policy evaluations, findings (document-reported,
// scanner, verified), technical debt, rule-based control mappings and default assessments (suggestions only, via
// assessments/suggest.ts), and the cross-cutting capabilities remediation_planning and assessment_reporting.
import { q } from "../../db";
import { log } from "../../log";
import type { RunContext } from "../context";
import type { StageResult } from "../index";
import { loadEstate } from "../../intelligence/analyzers/data";
import { computeObservations, persistObservations } from "../../intelligence/analyzers/observations";
import { analyze, correlate, persistFindings } from "../../intelligence/analyzers";
import { debtDrafts, persistDebt } from "../../intelligence/analyzers/debt";
import { ensureAssessments, importFrameworks, mapControls } from "../../intelligence/framework-import";
import { upsertCapabilityRun } from "./extract";
import { planRoadmap, regenerateRoadmap } from "../../roadmap";

export async function assessStage(ctx: RunContext): Promise<StageResult> {
  const stats: Record<string, unknown> = {};
  await ctx.checkpoint();
  const fw = await importFrameworks(ctx.workspaceId);
  Object.assign(stats, fw.stats);
  await ctx.checkpoint({ step: "frameworks" });

  let d = await loadEstate(ctx.workspaceId);
  const obs = await persistObservations(ctx.workspaceId, computeObservations(d));
  stats.observations = obs.observations; stats.observations_by_contract = obs.by_contract; stats.policy_evaluations = obs.policy_evaluations; stats.policy_verdicts = obs.verdicts;
  await ctx.checkpoint({ step: "observations" });

  const findings = await persistFindings(ctx.workspaceId, ctx.runId, correlate(analyze(d)));
  Object.assign(stats, findings);
  await ctx.checkpoint({ step: "findings" });

  const debt = await persistDebt(ctx.workspaceId, debtDrafts(d));
  Object.assign(stats, debt);
  await ctx.checkpoint({ step: "debt" });

  // Every active framework version (including ones imported by earlier runs) gets mappings and a default assessment.
  const active = (await q<{ id: string }>(`select id from framework_versions where workspace_id = $1 and status = 'active'`, [ctx.workspaceId])).map((r) => r.id);
  d = await loadEstate(ctx.workspaceId);
  Object.assign(stats, await mapControls(d, active));
  const assessments = await ensureAssessments(ctx.workspaceId, active);
  stats.assessments = assessments.length;
  const suggested: Record<string, number> = {};
  for (const a of assessments) for (const [k, v] of Object.entries(a.suggested)) suggested[k] = (suggested[k] ?? 0) + v;
  stats.control_suggestions = suggested;
  await ctx.checkpoint({ step: "assessments" });

  // remediation_planning: rank open findings and debt into roadmap priorities.
  try {
    const plan = await planRoadmap(ctx.workspaceId);
    const roadmap = await regenerateRoadmap(ctx.workspaceId, null);
    const byPhase: Record<string, number> = {};
    for (const p of plan) byPhase[p.phase] = (byPhase[p.phase] ?? 0) + 1;
    const top = [...plan].sort((a, b) => Number(b.priorityScore) - Number(a.priorityScore)).slice(0, 10).map((p) => ({ ref: p.sourceRef, title: p.title, phase: p.phase, score: p.priorityScore }));
    stats.roadmap_items = roadmap.items;
    await upsertCapabilityRun(ctx, "remediation_planning", "applied", Number(findings.findings_detected) + Number(debt.debt_detected), { stage: "assess", items: roadmap.items, by_phase: byPhase, top }, `Ranked ${plan.length} improvement action(s) from findings and technical debt`);
  } catch (e) {
    log.warn("remediation_planning failed", { runId: ctx.runId, error: String(e) });
    await upsertCapabilityRun(ctx, "remediation_planning", "failed", 0, { stage: "assess" }, `Remediation planning failed: ${(e as Error).message}`);
  }

  // assessment_reporting: report-ready rollups per assessment and section.
  const rollups = await q<{ assessment_id: string; name: string; section: string; suggested: string | null; n: number }>(
    `select a.id as assessment_id, a.name, coalesce(s.original_id || ' ' || s.title, 'Unsectioned') as section, r.suggested_outcome as suggested, count(*)::int as n
       from assessments a join control_results r on r.assessment_id = a.id join controls c on c.id = r.control_id left join framework_sections s on s.id = c.section_id
      where a.workspace_id = $1 and a.id = any($2::uuid[]) group by 1, 2, 3, 4`, [ctx.workspaceId, assessments.map((a) => a.assessment_id)]);
  const report: Record<string, { name: string; sections: Record<string, Record<string, number>> }> = {};
  for (const r of rollups) {
    const a = (report[r.assessment_id] ??= { name: r.name, sections: {} });
    const s = (a.sections[r.section] ??= {});
    s[r.suggested ?? "none"] = (s[r.suggested ?? "none"] ?? 0) + r.n;
  }
  for (const a of assessments) await q(`update framework_versions v set stats = v.stats || $2::jsonb from assessments a where a.id = $1 and v.id = a.framework_version_id`, [a.assessment_id, JSON.stringify({ suggested: a.suggested })]);
  await upsertCapabilityRun(ctx, "assessment_reporting", assessments.length ? "applied" : "not_applicable", assessments.length, { stage: "assess", assessments: report }, assessments.length ? `Prepared rollups for ${assessments.length} assessment(s)` : "No framework assessments to roll up");

  return {
    stats,
    message: `${fw.stats.frameworks} framework(s), ${obs.observations} observations, ${findings.findings_detected} finding(s) (${findings.findings_created} new), ${debt.debt_total} debt item(s), ${assessments.length} assessment(s) refreshed`,
  };
}
