import { q, one, tx, type Queryable } from "../db";
import { HttpError } from "../auth";
import { audit } from "../audit";
import { loadClaimRefs } from "../security/evidence";
import { refreshSuggestions } from "./suggest";

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function controlRow(workspaceId: string, controlId: string, db?: Queryable) {
  if (!isUuid(controlId)) throw new HttpError(404, "Control not found.");
  const c = await one(
    `select c.*, v.version_no, v.status as version_status, f.id as framework_id, f.name as framework_name
       from controls c join framework_versions v on v.id = c.framework_version_id join frameworks f on f.id = v.framework_id
      where c.id = $1 and c.workspace_id = $2`, [controlId, workspaceId], db);
  if (!c) throw new HttpError(404, "Control not found.");
  return c;
}

export async function getControl(workspaceId: string, controlId: string, assessmentId?: string | null) {
  const c = await controlRow(workspaceId, controlId);
  const [path, mappings, results] = await Promise.all([
    q(`with recursive p as (select id, parent_id, original_id, title, 0 as lvl from framework_sections where id = $1
        union all select s.id, s.parent_id, s.original_id, s.title, p.lvl + 1 from framework_sections s join p on s.id = p.parent_id where p.lvl < 50)
       select original_id, title from p order by lvl desc`, [c.section_id]),
    q(`select m.id, m.origin, m.status, m.rationale, m.created_at, m.decided_at, u.name as decided_by_name,
              m.entity_id, e.name as entity_name, e.type as entity_type, m.claim_id, m.document_id, d.file_name as document_name
         from control_mappings m left join entities e on e.id = m.entity_id left join documents d on d.id = m.document_id left join users u on u.id = m.decided_by
        where m.control_id = $1 and m.workspace_id = $2
        order by case m.status when 'approved' then 0 when 'proposed' then 1 else 2 end, m.created_at`, [controlId, workspaceId]),
    q(`select r.id, r.assessment_id, a.name as assessment_name, r.outcome, r.suggested_outcome, r.suggestion_rationale, r.rationale, r.decided_at, u.name as decided_by_name, r.reflected_from,
              ra.name as reflected_from_assessment
         from control_results r join assessments a on a.id = r.assessment_id left join users u on u.id = r.decided_by
         left join control_results rf on rf.id = r.reflected_from left join assessments ra on ra.id = rf.assessment_id
        where r.control_id = $1 and r.workspace_id = $2 order by a.created_at desc`, [controlId, workspaceId]),
  ]);
  const refs = await loadClaimRefs(workspaceId, mappings.map((m) => m.claim_id).filter(Boolean));
  const refById = new Map(refs.map((r) => [r.claimId, r]));
  const current = assessmentId ? results.find((r) => r.assessment_id === assessmentId) ?? null : results[0] ?? null;
  const history = current ? await q(
    `select h.id, h.outcome, h.rationale, h.note, h.created_at, u.name as decided_by_name, u.email as decided_by_email
       from control_result_history h left join users u on u.id = h.decided_by where h.control_result_id = $1 and h.workspace_id = $2 order by h.created_at desc, h.id desc`, [current.id, workspaceId]) : [];
  return {
    control: c, path,
    shared: !!(c.applicability?.shared === true || c.applicability?.shared === "true"),
    mappings: mappings.map((m) => ({ ...m, source: m.claim_id ? refById.get(m.claim_id) ?? null : null })),
    result: current, results, history,
  };
}

async function refreshForControl(workspaceId: string, controlId: string, db: Queryable) {
  const as = await q(`select distinct assessment_id from control_results where control_id = $1 and workspace_id = $2`, [controlId, workspaceId], db);
  for (const a of as) await refreshSuggestions(workspaceId, a.assessment_id, [controlId], db);
}

export async function decideMapping(workspaceId: string, userId: string, controlId: string, mappingId: string, input: { status: "approved" | "rejected"; rationale?: string | null }) {
  if (!isUuid(mappingId)) throw new HttpError(404, "Evidence mapping not found.");
  return tx(async (c) => {
    const ctl = await controlRow(workspaceId, controlId, c);
    const m = await one(`select * from control_mappings where id = $1 and control_id = $2 and workspace_id = $3 for update`, [mappingId, controlId, workspaceId], c);
    if (!m) throw new HttpError(404, "Evidence mapping not found.");
    await q(`update control_mappings set status = $2, rationale = coalesce($3, rationale), decided_by = $4, decided_at = now() where id = $1`, [mappingId, input.status, input.rationale?.trim() || null, userId], c);
    await refreshForControl(workspaceId, controlId, c);
    await audit({ workspaceId, userId, action: `mapping.${input.status === "approved" ? "approve" : "reject"}`, targetType: "control_mapping", targetId: mappingId, details: { control: ctl.original_id, origin: m.origin, from: m.status, to: input.status } }, c);
    return { id: mappingId, status: input.status };
  });
}

export async function addManualMapping(workspaceId: string, userId: string, controlId: string, input: { entityId?: string | null; documentId?: string | null; rationale: string }) {
  if (!input.entityId === !input.documentId) throw new HttpError(422, "Choose exactly one entity or one document as evidence.");
  if (!input.rationale?.trim() || input.rationale.trim().length < 5) throw new HttpError(422, "Explain why this evidence supports the control (at least 5 characters).");
  return tx(async (c) => {
    const ctl = await controlRow(workspaceId, controlId, c);
    if (input.entityId && (!isUuid(input.entityId) || !(await one(`select 1 from entities where id = $1 and workspace_id = $2`, [input.entityId, workspaceId], c)))) throw new HttpError(422, "That entity does not exist in this workspace.");
    if (input.documentId && (!isUuid(input.documentId) || !(await one(`select 1 from documents where id = $1 and workspace_id = $2`, [input.documentId, workspaceId], c)))) throw new HttpError(422, "That document does not exist in this workspace.");
    const existing = await one(`select id, status from control_mappings where control_id = $1 and entity_id is not distinct from $2 and document_id is not distinct from $3 and claim_id is null`,
      [controlId, input.entityId ?? null, input.documentId ?? null], c);
    let id: string;
    if (existing) {
      await q(`update control_mappings set status = 'approved', origin = 'human', rationale = $2, decided_by = $3, decided_at = now() where id = $1`, [existing.id, input.rationale.trim(), userId], c);
      id = existing.id;
    } else {
      const r = await one(`insert into control_mappings(workspace_id, control_id, entity_id, document_id, origin, status, rationale, decided_by, decided_at) values ($1,$2,$3,$4,'human','approved',$5,$6,now()) returning id`,
        [workspaceId, controlId, input.entityId ?? null, input.documentId ?? null, input.rationale.trim(), userId], c);
      id = r!.id;
    }
    await refreshForControl(workspaceId, controlId, c);
    await audit({ workspaceId, userId, action: "mapping.add", targetType: "control_mapping", targetId: id, details: { control: ctl.original_id, entityId: input.entityId ?? null, documentId: input.documentId ?? null } }, c);
    return { id };
  });
}
