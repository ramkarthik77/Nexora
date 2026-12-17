import { q, one, tx, type Queryable, getPool } from "../db";
import { HttpError } from "../auth";
import { audit } from "../audit";
import { FINDING_TRANSITIONS, SEVERITY_SLA_DAYS, type FindingStatus, type Severity } from "@/lib/domain";
import { ACTIVE_FINDING_STATUSES, domainLabel } from "@/lib/security-domains";
import { loadClaimRefs } from "./evidence";

export type SlaState = "overdue" | "at_risk" | "on_track" | "no_sla" | "not_applicable";

/** SLA state for a finding under the shared remediation contract (spec §16). */
export function slaState(f: { status: string; severity: string; sla_due_at: Date | string | null }, now = new Date()): SlaState {
  if (!(ACTIVE_FINDING_STATUSES as readonly string[]).includes(f.status)) return "not_applicable";
  if (!f.sla_due_at) return "no_sla";
  const due = new Date(f.sla_due_at).getTime();
  const remaining = due - now.getTime();
  if (remaining < 0) return "overdue";
  const windowMs = (SEVERITY_SLA_DAYS[f.severity as Severity] ?? 90) * 86400_000;
  if (remaining <= Math.max(2 * 86400_000, windowMs * 0.2)) return "at_risk";
  return "on_track";
}

/** Severities that need regression/remediation evidence before validation or closure (spec §13). */
export const EVIDENCE_REQUIRED_SEVERITIES = ["critical", "high"];
const EVIDENCE_GATED_TARGETS: FindingStatus[] = ["validated", "closed"];
const REOPEN_FROM: FindingStatus[] = ["closed", "false_positive", "accepted_risk"];

export async function listFindings(workspaceId: string) {
  const rows = await q(
    `select f.id, f.ref, f.title, f.domain, f.severity, f.confidence, f.source_kind, f.status, f.owner, f.cve, f.sla_due_at,
            f.duplicate_of, dup.ref as duplicate_of_ref, f.first_seen_at, f.last_seen_at, f.updated_at, f.accepted_until,
            (select count(*)::int from finding_entities fe where fe.finding_id = f.id) as entity_count,
            (select count(*)::int from finding_evidence fv where fv.finding_id = f.id) as evidence_count,
            (select count(*)::int from findings d where d.duplicate_of = f.id and d.workspace_id = f.workspace_id) as duplicate_count,
            (select string_agg(e.name, ', ' order by e.name) from finding_entities fe join entities e on e.id = fe.entity_id where fe.finding_id = f.id) as entity_names
       from findings f
       left join findings dup on dup.id = f.duplicate_of and dup.workspace_id = f.workspace_id
      where f.workspace_id = $1
      order by case f.severity when 'critical' then 5 when 'high' then 4 when 'medium' then 3 when 'low' then 2 else 1 end desc, f.ref
      limit 5000`,
    [workspaceId]);
  const now = new Date();
  return rows.map((r) => ({ ...r, domain_label: domainLabel(r.domain), sla_state: slaState(r, now) }));
}

async function getRow(workspaceId: string, id: string, db: Queryable = getPool(), lock = false) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "Finding not found.");
  const row = await one(`select * from findings where id = $1 and workspace_id = $2 ${lock ? "for update" : ""}`, [id, workspaceId], db);
  if (!row) throw new HttpError(404, "Finding not found.");
  return row;
}

/** Regression/remediation evidence recorded since the finding was last (re)opened. */
async function currentRegressionEvidence(findingId: string, db: Queryable) {
  return q(
    `select id, note, evidence, created_at from finding_events
      where finding_id = $1 and event = 'regression_evidence'
        and created_at >= coalesce((select max(created_at) from finding_events where finding_id = $1 and event = 'reopened'), '-infinity')
      order by created_at`, [findingId], db);
}

export async function getFinding(workspaceId: string, id: string) {
  const f = await getRow(workspaceId, id);
  const [entities, claimRows, events, duplicates, duplicateOf, regression] = await Promise.all([
    q(`select e.id, e.type, e.name, e.key, e.verification_status from finding_entities fe join entities e on e.id = fe.entity_id and e.workspace_id = $2
        where fe.finding_id = $1 order by e.type, e.name`, [id, workspaceId]),
    q(`select claim_id from finding_evidence where finding_id = $1`, [id]),
    q(`select ev.id, ev.event, ev.from_status, ev.to_status, ev.note, ev.evidence, ev.created_at, u.name as user_name, u.email as user_email
         from finding_events ev left join users u on u.id = ev.user_id where ev.finding_id = $1 and ev.workspace_id = $2 order by ev.created_at desc, ev.id desc`, [id, workspaceId]),
    q(`select id, ref, title, severity, status from findings where duplicate_of = $1 and workspace_id = $2 order by ref`, [id, workspaceId]),
    f.duplicate_of ? one(`select id, ref, title, severity, status from findings where id = $1 and workspace_id = $2`, [f.duplicate_of, workspaceId]) : Promise.resolve(null),
    currentRegressionEvidence(id, getPool()),
  ]);
  const evidence = await loadClaimRefs(workspaceId, claimRows.map((r) => r.claim_id));
  // Referenced documents in regression evidence resolve to their file names (workspace-scoped).
  const docIds = events.map((e) => e.evidence?.documentId).filter((x): x is string => typeof x === "string");
  const docs = docIds.length ? await q(`select id, file_name from documents where workspace_id = $1 and id = any($2::uuid[])`, [workspaceId, docIds]) : [];
  const docName = new Map(docs.map((d) => [d.id, d.file_name]));
  const status = f.status as FindingStatus;
  const gated = EVIDENCE_REQUIRED_SEVERITIES.includes(f.severity);
  return {
    finding: { ...f, domain_label: domainLabel(f.domain), sla_state: slaState(f) },
    entities, evidence,
    events: events.map((e) => ({ ...e, evidence: e.evidence ? { ...e.evidence, documentName: e.evidence.documentId ? docName.get(e.evidence.documentId) ?? null : undefined } : null })),
    duplicates, duplicateOf,
    lifecycle: {
      allowed: FINDING_TRANSITIONS[status] ?? [],
      evidenceRequired: gated,
      hasRegressionEvidence: regression.length > 0,
      blocked: gated && regression.length === 0 ? EVIDENCE_GATED_TARGETS.filter((t) => (FINDING_TRANSITIONS[status] ?? []).includes(t)) : [],
    },
  };
}

export interface TransitionInput { to: FindingStatus; note?: string | null; acceptedUntil?: string | null }

export async function transitionFinding(workspaceId: string, userId: string, id: string, input: TransitionInput) {
  return tx(async (c) => {
    const f = await getRow(workspaceId, id, c, true);
    const from = f.status as FindingStatus;
    const to = input.to;
    const allowed = FINDING_TRANSITIONS[from] ?? [];
    if (!allowed.includes(to)) {
      throw new HttpError(422, `A finding cannot move from ${label(from)} to ${label(to)}. Allowed next states: ${allowed.map(label).join(", ") || "none"}.`);
    }
    const note = input.note?.trim() || null;
    if ((to === "false_positive" || to === "accepted_risk") && (!note || note.length < 10)) {
      throw new HttpError(422, `${label(to)} needs a justification note (at least 10 characters) explaining why.`);
    }
    let acceptedUntil: string | null = null;
    if (to === "accepted_risk") {
      if (!input.acceptedUntil) throw new HttpError(422, "Accepted risk needs a review/expiry date.");
      const d = new Date(input.acceptedUntil);
      if (Number.isNaN(d.getTime())) throw new HttpError(422, "The review/expiry date is not a valid date.");
      if (d.getTime() <= Date.now()) throw new HttpError(422, "The review/expiry date must be in the future.");
      acceptedUntil = d.toISOString().slice(0, 10);
    }
    if (EVIDENCE_GATED_TARGETS.includes(to) && EVIDENCE_REQUIRED_SEVERITIES.includes(f.severity)) {
      const ev = await currentRegressionEvidence(id, c);
      if (!ev.length) {
        throw new HttpError(422, `${f.severity === "critical" ? "Critical" : "High"}-severity findings need regression or remediation evidence before they can be ${to === "closed" ? "closed" : "validated"}. Attach evidence (a description and a document or URL reference) first.`);
      }
    }
    const reopen = REOPEN_FROM.includes(from);
    await q(
      `update findings set status = $3, updated_at = now(),
              accepted_until = case when $3 = 'accepted_risk' then $4::date else null end,
              resolution_note = case when $3 in ('false_positive','accepted_risk') then $5 when $6 then null else resolution_note end
        where id = $1 and workspace_id = $2`,
      [id, workspaceId, to, acceptedUntil, note, reopen], c);
    await q(`insert into finding_events(workspace_id, finding_id, event, from_status, to_status, note, evidence, user_id) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [workspaceId, id, reopen ? "reopened" : "status_change", from, to, note, acceptedUntil ? JSON.stringify({ acceptedUntil }) : null, userId], c);
    await audit({ workspaceId, userId, action: reopen ? "finding.reopen" : "finding.transition", targetType: "finding", targetId: id, details: { ref: f.ref, from, to, note, acceptedUntil } }, c);
    return { id, from, to };
  });
}

export interface EvidenceInput { kind: "regression_evidence" | "comment"; description: string; reference?: string | null }

export async function addFindingEvent(workspaceId: string, userId: string, id: string, input: EvidenceInput) {
  return tx(async (c) => {
    const f = await getRow(workspaceId, id, c, true);
    const description = input.description.trim();
    if (description.length < 5) throw new HttpError(422, "Describe the evidence or comment (at least 5 characters).");
    let evidence: Record<string, unknown> | null = null;
    if (input.kind === "regression_evidence") {
      const ref = input.reference?.trim();
      if (!ref) throw new HttpError(422, "Regression evidence needs a reference: an evidence document or a URL to the test run / change record.");
      if (/^[0-9a-f-]{36}$/i.test(ref)) {
        const doc = await one(`select id, file_name from documents where id = $1 and workspace_id = $2`, [ref, workspaceId], c);
        if (!doc) throw new HttpError(422, "The referenced evidence document does not exist in this workspace.");
        evidence = { reference: ref, documentId: doc.id };
      } else if (/^https?:\/\/\S+$/i.test(ref)) {
        evidence = { reference: ref, url: ref };
      } else if (ref.length >= 3) {
        evidence = { reference: ref };
      } else {
        throw new HttpError(422, "The reference must be a document, a URL or a change/test identifier.");
      }
    }
    const ev = await one(`insert into finding_events(workspace_id, finding_id, event, note, evidence, user_id) values ($1,$2,$3,$4,$5,$6) returning id`,
      [workspaceId, id, input.kind, description, evidence ? JSON.stringify(evidence) : null, userId], c);
    await q(`update findings set updated_at = now() where id = $1`, [id], c);
    await audit({ workspaceId, userId, action: input.kind === "comment" ? "finding.comment" : "finding.regression_evidence", targetType: "finding", targetId: id, details: { ref: f.ref, evidence } }, c);
    return { eventId: ev!.id };
  });
}

export async function linkDuplicate(workspaceId: string, userId: string, id: string, duplicateOf: string | null, note?: string | null) {
  return tx(async (c) => {
    const f = await getRow(workspaceId, id, c, true);
    if (duplicateOf === null) {
      if (!f.duplicate_of) throw new HttpError(422, "This finding is not linked as a duplicate.");
      await q(`update findings set duplicate_of = null, updated_at = now() where id = $1`, [id], c);
      await q(`insert into finding_events(workspace_id, finding_id, event, note, evidence, user_id) values ($1,$2,'duplicate_unlinked',$3,$4,$5),($1,$6,'duplicate_unlinked',$3,$7,$5)`,
        [workspaceId, id, note ?? null, JSON.stringify({ primaryId: f.duplicate_of }), userId, f.duplicate_of, JSON.stringify({ duplicateId: id, duplicateRef: f.ref })], c);
      await audit({ workspaceId, userId, action: "finding.duplicate_unlink", targetType: "finding", targetId: id, details: { ref: f.ref, primaryId: f.duplicate_of } }, c);
      return { id, duplicateOf: null };
    }
    if (duplicateOf === id) throw new HttpError(422, "A finding cannot be a duplicate of itself.");
    const primary = await getRow(workspaceId, duplicateOf, c, true).catch(() => { throw new HttpError(404, "The primary finding was not found."); });
    if (primary.duplicate_of) throw new HttpError(422, `${primary.ref} is itself a duplicate of another finding. Link to the primary finding instead.`);
    const children = await one(`select count(*)::int n from findings where duplicate_of = $1`, [id], c);
    if (children!.n > 0) throw new HttpError(422, `${f.ref} has its own duplicates. Unlink them first or mark the other finding as the duplicate.`);
    await q(`update findings set duplicate_of = $2, updated_at = now() where id = $1`, [id, duplicateOf], c);
    await q(`insert into finding_events(workspace_id, finding_id, event, note, evidence, user_id) values ($1,$2,'duplicate_linked',$3,$4,$5),($1,$6,'duplicate_linked',$3,$7,$5)`,
      [workspaceId, id, note ?? null, JSON.stringify({ primaryId: duplicateOf, primaryRef: primary.ref }), userId, duplicateOf, JSON.stringify({ duplicateId: id, duplicateRef: f.ref })], c);
    await audit({ workspaceId, userId, action: "finding.duplicate_link", targetType: "finding", targetId: id, details: { ref: f.ref, primary: primary.ref } }, c);
    return { id, duplicateOf };
  });
}

export async function updateFinding(workspaceId: string, userId: string, id: string, input: { owner?: string | null; remediation?: string | null }) {
  return tx(async (c) => {
    const f = await getRow(workspaceId, id, c, true);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (input.owner !== undefined) changes.owner = { from: f.owner, to: input.owner?.trim() || null };
    if (input.remediation !== undefined) changes.remediation = { from: f.remediation, to: input.remediation?.trim() || null };
    if (!Object.keys(changes).length) return { id };
    await q(`update findings set owner = case when $3 then $4 else owner end, remediation = case when $5 then $6 else remediation end, updated_at = now() where id = $1 and workspace_id = $2`,
      [id, workspaceId, "owner" in changes, changes.owner?.to ?? null, "remediation" in changes, changes.remediation?.to ?? null], c);
    await q(`insert into finding_events(workspace_id, finding_id, event, note, evidence, user_id) values ($1,$2,'updated',$3,$4,$5)`,
      [workspaceId, id, Object.keys(changes).map((k) => `${k} changed`).join("; "), JSON.stringify(changes), userId], c);
    await audit({ workspaceId, userId, action: "finding.update", targetType: "finding", targetId: id, details: { ref: f.ref, changes } }, c);
    return { id };
  });
}

const label = (s: string) => s.replace(/_/g, " ");
