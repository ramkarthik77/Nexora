import { q, type Queryable, getPool } from "../db";
import type { ControlOutcome } from "@/lib/domain";

export interface Suggestion { outcome: ControlOutcome; rationale: string }

/**
 * Deterministic engine suggestion for a control. A suggestion is advisory only: it is written to
 * control_results.suggested_outcome and never to `outcome`. Missing evidence never suggests Pass.
 */
export function suggestOutcome(input: {
  applicable: boolean; applicabilityNote?: string;
  approved: number; proposed: number; rejected: number;
  findings: { severity: string; ref: string }[];
  violations: { policy: string; entity: string }[];
}): Suggestion {
  if (!input.applicable) return { outcome: "not_applicable", rationale: input.applicabilityNote ?? "The control's applicability does not match the assessment scope." };
  if (input.approved === 0 && input.proposed === 0) {
    return { outcome: "unable_to_verify", rationale: `No evidence is mapped to this control${input.rejected ? ` (${input.rejected} proposed mapping(s) were rejected)` : ""}. Map evidence before deciding; missing evidence cannot pass.` };
  }
  if (input.approved === 0) return { outcome: "manual_review", rationale: `${input.proposed} proposed evidence mapping(s) await human review. Approve or reject them first.` };
  const serious = input.findings.filter((f) => f.severity === "critical" || f.severity === "high");
  if (serious.length) return { outcome: "fail", rationale: `Open ${serious.map((f) => `${f.severity} finding ${f.ref}`).slice(0, 3).join(", ")} affect(s) mapped evidence.` };
  if (input.violations.length) return { outcome: "fail", rationale: `Policy violation(s): ${input.violations.slice(0, 3).map((v) => `${v.policy} on ${v.entity}`).join("; ")}.` };
  if (input.findings.length) return { outcome: "partial", rationale: `Approved evidence exists, but open ${input.findings.slice(0, 3).map((f) => `${f.severity} finding ${f.ref}`).join(", ")} remain.` };
  return { outcome: "pass", rationale: `${input.approved} approved evidence mapping(s) and no open findings or policy violations on mapped entities. Confirm by reviewing the evidence.` };
}

function applicable(applicability: any, scope: { type: string; attributes: any } | null): { ok: boolean; note?: string } {
  if (!scope || !applicability) return { ok: true };
  const types: string[] = Array.isArray(applicability.entity_types) ? applicability.entity_types : [];
  if (types.length && !types.includes(scope.type)) return { ok: false, note: `Applies to ${types.join(", ")}; the assessment is scoped to a ${scope.type.replace(/_/g, " ")}.` };
  const platforms: string[] = Array.isArray(applicability.platforms) ? applicability.platforms.map((p: string) => p.toLowerCase()) : [];
  const scopePlatform = String(scope.attributes?.platform ?? "").toLowerCase();
  if (platforms.length && scopePlatform && !platforms.some((p) => scopePlatform.includes(p) || p.includes(scopePlatform))) {
    return { ok: false, note: `Applies to platform(s) ${platforms.join(", ")}; scope runs on ${scope.attributes.platform}.` };
  }
  return { ok: true };
}

/** Recompute suggestions for the given controls (or all) in an assessment. Never touches `outcome`. */
export async function refreshSuggestions(workspaceId: string, assessmentId: string, controlIds: string[] | null = null, db: Queryable = getPool()) {
  const a = (await q(`select a.id, a.scope_entity_id, e.type, e.attributes from assessments a left join entities e on e.id = a.scope_entity_id where a.id = $1 and a.workspace_id = $2`, [assessmentId, workspaceId], db))[0];
  if (!a) return 0;
  const scope = a.scope_entity_id ? { type: a.type, attributes: a.attributes ?? {} } : null;
  const controls = await q(
    `select c.id, c.applicability,
            count(m.*) filter (where m.status = 'approved')::int as approved,
            count(m.*) filter (where m.status = 'proposed')::int as proposed,
            count(m.*) filter (where m.status = 'rejected')::int as rejected,
            coalesce(array_agg(distinct m.entity_id) filter (where m.status = 'approved' and m.entity_id is not null), '{}') as entity_ids
       from control_results r join controls c on c.id = r.control_id
       left join control_mappings m on m.control_id = c.id and m.workspace_id = r.workspace_id
      where r.assessment_id = $1 and r.workspace_id = $2 ${controlIds ? "and c.id = any($3::uuid[])" : ""}
      group by c.id`, controlIds ? [assessmentId, workspaceId, controlIds] : [assessmentId, workspaceId], db);
  const allEntities = [...new Set(controls.flatMap((c) => c.entity_ids as string[]))];
  const [findings, violations] = allEntities.length ? await Promise.all([
    q(`select fe.entity_id, f.ref, f.severity from finding_entities fe join findings f on f.id = fe.finding_id
        where f.workspace_id = $1 and fe.entity_id = any($2::uuid[]) and f.status in ('discovered','reviewed','confirmed','remediated') and f.duplicate_of is null`, [workspaceId, allEntities], db),
    q(`select o.entity_id, p.name as policy, e.name as entity from policy_evaluations pe join observations o on o.id = pe.observation_id join control_policies p on p.id = pe.policy_id
         join entities e on e.id = o.entity_id where pe.workspace_id = $1 and pe.verdict = 'violation' and o.entity_id = any($2::uuid[])`, [workspaceId, allEntities], db),
  ]) : [[], []];
  for (const c of controls) {
    const ids = new Set(c.entity_ids as string[]);
    const appl = applicable(c.applicability, scope);
    const seen = new Set<string>();
    const s = suggestOutcome({
      applicable: appl.ok, applicabilityNote: appl.note, approved: c.approved, proposed: c.proposed, rejected: c.rejected,
      findings: findings.filter((f) => ids.has(f.entity_id) && !seen.has(f.ref) && seen.add(f.ref)),
      violations: violations.filter((v) => ids.has(v.entity_id)),
    });
    await q(`update control_results set suggested_outcome = $3, suggestion_rationale = $4, updated_at = now() where assessment_id = $1 and control_id = $2`, [assessmentId, c.id, s.outcome, s.rationale], db);
  }
  return controls.length;
}
