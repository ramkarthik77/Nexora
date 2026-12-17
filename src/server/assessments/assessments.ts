import { q, one, tx, type Queryable } from "../db";
import { HttpError } from "../auth";
import { audit } from "../audit";
import { CONTROL_OUTCOMES, type ControlOutcome } from "@/lib/domain";
import { buildTree, getVersion, type SectionNode } from "./frameworks";
import { refreshSuggestions } from "./suggest";

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
export const RATIONALE_REQUIRED: ControlOutcome[] = ["pass", "fail", "partial", "not_applicable"];

export interface Rollup { total: number; counts: Record<ControlOutcome, number>; assessed: number; pctAssessed: number; pctPass: number | null }

/** Counts per outcome, % assessed (anything other than not_assessed) and % pass among assessed (excluding N/A). */
export function rollup(outcomes: string[]): Rollup {
  const counts = Object.fromEntries(CONTROL_OUTCOMES.map((o) => [o, 0])) as Record<ControlOutcome, number>;
  for (const o of outcomes) counts[(o in counts ? o : "not_assessed") as ControlOutcome]++;
  const total = outcomes.length;
  const assessed = total - counts.not_assessed;
  const decidable = assessed - counts.not_applicable;
  return { total, counts, assessed, pctAssessed: total ? Math.round((assessed / total) * 1000) / 10 : 0, pctPass: decidable > 0 ? Math.round((counts.pass / decidable) * 1000) / 10 : null };
}

export async function listAssessments(workspaceId: string) {
  const rows = await q(
    `select a.id, a.name, a.status, a.created_at, a.framework_version_id, v.version_no, f.id as framework_id, f.name as framework_name,
            a.scope_entity_id, e.name as scope_name, e.type as scope_type, u.name as created_by_name,
            coalesce(array_agg(r.outcome) filter (where r.id is not null), '{}') as outcomes
       from assessments a join framework_versions v on v.id = a.framework_version_id join frameworks f on f.id = v.framework_id
       left join entities e on e.id = a.scope_entity_id and e.workspace_id = a.workspace_id
       left join users u on u.id = a.created_by
       left join control_results r on r.assessment_id = a.id
      where a.workspace_id = $1 group by a.id, v.version_no, f.id, e.name, e.type, u.name order by a.created_at desc limit 500`, [workspaceId]);
  return rows.map(({ outcomes, ...r }) => ({ ...r, rollup: rollup(outcomes) }));
}

export async function createAssessment(workspaceId: string, userId: string, input: { frameworkVersionId: string; name: string; scopeEntityId?: string | null }) {
  const version = await getVersion(workspaceId, input.frameworkVersionId);
  return tx(async (c) => {
    if (input.scopeEntityId) {
      if (!isUuid(input.scopeEntityId) || !(await one(`select 1 from entities where id = $1 and workspace_id = $2`, [input.scopeEntityId, workspaceId], c))) {
        throw new HttpError(422, "The scope entity does not exist in this workspace.");
      }
    }
    const a = await one(`insert into assessments(workspace_id, framework_version_id, name, scope_entity_id, created_by) values ($1,$2,$3,$4,$5) returning id`,
      [workspaceId, version.id, input.name.trim(), input.scopeEntityId ?? null, userId], c);
    const n = await q(`insert into control_results(workspace_id, assessment_id, control_id) select $1, $2, id from controls where framework_version_id = $3 and workspace_id = $1 returning id`,
      [workspaceId, a!.id, version.id], c);
    await inheritSharedDecisions(workspaceId, a!.id, c);
    await refreshSuggestions(workspaceId, a!.id, null, c);
    await audit({ workspaceId, userId, action: "assessment.create", targetType: "assessment", targetId: a!.id, details: { name: input.name, framework: version.framework_name, version: version.version_no, controls: n.length, scope: input.scopeEntityId ?? null } }, c);
    return { id: a!.id, controls: n.length };
  });
}

/** Shared controls are assessed once: a new assessment reflects the latest human decision made elsewhere. */
async function inheritSharedDecisions(workspaceId: string, assessmentId: string, db: Queryable) {
  const inherited = await q(
    `with latest as (
       select distinct on (r.control_id) r.id, r.control_id, r.outcome, r.rationale, r.decided_by, r.decided_at
         from control_results r join controls c on c.id = r.control_id
        where r.workspace_id = $1 and r.assessment_id <> $2 and r.decided_at is not null and coalesce((c.applicability->>'shared')::boolean, false)
        order by r.control_id, r.decided_at desc)
     update control_results t set outcome = l.outcome, rationale = l.rationale, decided_by = l.decided_by, decided_at = l.decided_at, reflected_from = coalesce((select reflected_from from control_results where id = l.id), l.id), updated_at = now()
       from latest l where t.assessment_id = $2 and t.control_id = l.control_id returning t.id, t.outcome, t.rationale, t.decided_by`, [workspaceId, assessmentId], db);
  for (const r of inherited) {
    await q(`insert into control_result_history(workspace_id, control_result_id, outcome, rationale, decided_by, note) values ($1,$2,$3,$4,$5,'Inherited from the shared control decision')`,
      [workspaceId, r.id, r.outcome, r.rationale, r.decided_by], db);
  }
}

export async function getAssessment(workspaceId: string, id: string) {
  if (!isUuid(id)) throw new HttpError(404, "Assessment not found.");
  const a = await one(
    `select a.*, v.version_no, f.name as framework_name, f.id as framework_id, e.name as scope_name, e.type as scope_type
       from assessments a join framework_versions v on v.id = a.framework_version_id join frameworks f on f.id = v.framework_id
       left join entities e on e.id = a.scope_entity_id where a.id = $1 and a.workspace_id = $2`, [id, workspaceId]);
  if (!a) throw new HttpError(404, "Assessment not found.");
  const [sections, controls] = await Promise.all([
    q(`select id, parent_id, original_id, title, ordinal from framework_sections where framework_version_id = $1 and workspace_id = $2`, [a.framework_version_id, workspaceId]),
    q(`select c.id, c.section_id, c.original_id, c.title, c.description, c.applicability, c.ordinal, r.outcome, r.suggested_outcome, r.decided_at, r.reflected_from is not null as reflected,
              (select count(*)::int from control_mappings m where m.control_id = c.id and m.status = 'approved') as approved_mappings,
              (select count(*)::int from control_mappings m where m.control_id = c.id and m.status = 'proposed') as proposed_mappings
         from controls c left join control_results r on r.control_id = c.id and r.assessment_id = $1
        where c.framework_version_id = $2 and c.workspace_id = $3`, [id, a.framework_version_id, workspaceId]),
  ]);
  const tree = buildTree(sections, controls);
  const byId = new Map(controls.map((c) => [c.id, c]));
  const sectionRollups: { id: string; originalId: string; title: string; depth: number; parentId: string | null; rollup: Rollup }[] = [];
  const walk = (n: SectionNode): string[] => {
    const outs = [...n.controls.map((c) => byId.get(c.id)?.outcome ?? "not_assessed"), ...n.children.flatMap(walk)];
    sectionRollups.push({ id: n.id, originalId: n.originalId, title: n.title, depth: n.depth, parentId: n.parentId, rollup: rollup(outs) });
    return outs;
  };
  tree.roots.forEach(walk);
  const order = new Map<string, number>();
  let i = 0;
  const number = (n: SectionNode) => { order.set(n.id, i++); n.children.forEach(number); };
  tree.roots.forEach(number);
  sectionRollups.sort((x, y) => (order.get(x.id)! - order.get(y.id)!));
  // Enrich tree leaves with result state for the browser.
  const enrich = (n: SectionNode): any => ({ ...n, controls: n.controls.map((c) => ({ ...c, ...pick(byId.get(c.id)) })), children: n.children.map(enrich) });
  return {
    assessment: a,
    overall: rollup(controls.map((c) => c.outcome ?? "not_assessed")),
    sections: sectionRollups,
    tree: tree.roots.map(enrich),
    unsectioned: tree.unsectioned.map((c) => ({ ...c, ...pick(byId.get(c.id)) })),
  };
}
const pick = (c: any) => c ? { outcome: c.outcome ?? "not_assessed", suggestedOutcome: c.suggested_outcome, reflected: c.reflected, approvedMappings: c.approved_mappings, proposedMappings: c.proposed_mappings } : {};

/** A human decision on a control. Enforces evidence rules; reflects shared controls across scopes. */
export async function decideControl(workspaceId: string, userId: string, assessmentId: string, controlId: string, input: { outcome: ControlOutcome; rationale?: string | null }) {
  if (!isUuid(assessmentId) || !isUuid(controlId)) throw new HttpError(404, "Control result not found.");
  return tx(async (c) => {
    const r = await one(
      `select r.*, ctl.original_id, ctl.applicability from control_results r join controls ctl on ctl.id = r.control_id
        where r.assessment_id = $1 and r.control_id = $2 and r.workspace_id = $3 for update of r`, [assessmentId, controlId, workspaceId], c);
    if (!r) throw new HttpError(404, "Control result not found.");
    const rationale = input.rationale?.trim() || null;
    if (RATIONALE_REQUIRED.includes(input.outcome) && (!rationale || rationale.length < 5)) {
      throw new HttpError(422, `A rationale is required for ${input.outcome.replace(/_/g, " ")} decisions. Explain what evidence supports the verdict.`);
    }
    if (input.outcome === "pass") {
      const ev = await one(`select count(*)::int n from control_mappings where control_id = $1 and workspace_id = $2 and status = 'approved'`, [controlId, workspaceId], c);
      if (!ev!.n) throw new HttpError(422, "Pass requires at least one approved evidence mapping. Approve a proposed mapping or add evidence manually — missing evidence never becomes Pass. Consider “Unable to verify” or “Manual review required” instead.");
    }
    const shared = !!(r.applicability && (r.applicability.shared === true || r.applicability.shared === "true"));
    await q(`update control_results set outcome = $2, rationale = $3, decided_by = $4, decided_at = now(), reflected_from = null, updated_at = now() where id = $1`, [r.id, input.outcome, rationale, userId], c);
    await q(`insert into control_result_history(workspace_id, control_result_id, outcome, rationale, decided_by) values ($1,$2,$3,$4,$5)`, [workspaceId, r.id, input.outcome, rationale, userId], c);
    let reflected = 0;
    if (shared) {
      const others = await q(
        `update control_results set outcome = $3, rationale = $4, decided_by = $5, decided_at = now(), reflected_from = $6, updated_at = now()
          where control_id = $1 and workspace_id = $2 and id <> $6 returning id`, [controlId, workspaceId, input.outcome, rationale, userId, r.id], c);
      for (const o of others) {
        await q(`insert into control_result_history(workspace_id, control_result_id, outcome, rationale, decided_by, note) values ($1,$2,$3,$4,$5,$6)`,
          [workspaceId, o.id, input.outcome, rationale, userId, "Reflected from a shared control decision"], c);
      }
      reflected = others.length;
    }
    await audit({ workspaceId, userId, action: "control.decide", targetType: "control", targetId: controlId, details: { assessmentId, control: r.original_id, from: r.outcome, to: input.outcome, shared, reflected } }, c);
    return { outcome: input.outcome, reflected };
  });
}
