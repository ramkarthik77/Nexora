// Fixture for security / assessment / response integration tests: dedicated workspaces with hand-built rows.
import crypto from "node:crypto";
import { one, q } from "@/server/db";

export interface Fixture {
  ws: string; other: string; user: string; docId: string; versionId: string; segId: string;
  claim: (subjectType: string, key: string, predicate: string, value?: unknown) => Promise<string>;
  entity: (type: string, key: string, name: string, attrs?: Record<string, unknown>, workspace?: string) => Promise<string>;
  rel: (source: string, target: string, type: string, state?: string) => Promise<string>;
  finding: (o: { ref: string; severity: string; status?: string; domain?: string; sourceKind?: string; entityIds?: string[]; claimIds?: string[]; slaDays?: number; workspace?: string; cve?: string }) => Promise<string>;
}

export async function makeFixture(label: string): Promise<Fixture> {
  const suffix = crypto.randomBytes(4).toString("hex");
  const ws = (await one<{ id: string }>(`insert into workspaces(slug, name) values ($1, $2) returning id`, [`${label}-${suffix}`, `${label} test`]))!.id;
  const other = (await one<{ id: string }>(`insert into workspaces(slug, name) values ($1, 'Other tenant') returning id`, [`${label}-other-${suffix}`]))!.id;
  const user = (await one<{ id: string }>(`insert into users(email, name, password_hash) values ($1,'Test Analyst','x') returning id`, [`${label}-${suffix}@test.local`]))!.id;
  await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,'analyst')`, [ws, user]);
  const root = (await one<{ id: string }>(`insert into evidence_roots(workspace_id, label, path) values ($1,'Fixture',$2) returning id`, [ws, `/tmp/${label}-${suffix}`]))!.id;
  const docId = (await one<{ id: string }>(`insert into documents(workspace_id, root_id, rel_path, file_name, format, processing_status) values ($1,$2,'ops/Backup and Recovery Plan.docx','Backup and Recovery Plan.docx','docx','parsed') returning id`, [ws, root]))!.id;
  const versionId = (await one<{ id: string }>(`insert into document_versions(workspace_id, document_id, version_no, content_hash, size_bytes) values ($1,$2,1,$3,100) returning id`, [ws, docId, `h-${suffix}`]))!.id;
  await q(`update documents set current_version_id = $1 where id = $2`, [versionId, docId]);
  const segId = (await one<{ id: string }>(`insert into document_segments(workspace_id, version_id, ordinal, kind, locator, text) values ($1,$2,3,'paragraph',$3,'Restore the shared dispatcher from the golden image; RTO 4h.') returning id`,
    [ws, versionId, JSON.stringify({ heading: "Dispatcher recovery", paragraph: 3 })]))!.id;

  const claim: Fixture["claim"] = async (subjectType, key, predicate, value = true) =>
    (await one<{ id: string }>(`insert into claims(workspace_id, document_id, version_id, segment_id, locator, capability, subject_type, subject_key, predicate, value, confidence, status, fingerprint)
       values ($1,$2,$3,$4,$5,'response_readiness',$6,$7,$8,$9,0.9,'confirmed',$10) returning id`,
      [ws, docId, versionId, segId, JSON.stringify({ heading: "Dispatcher recovery", paragraph: 3 }), subjectType, key, predicate, JSON.stringify(value), crypto.randomUUID()]))!.id;
  const entity: Fixture["entity"] = async (type, key, name, attrs = {}, workspace = ws) =>
    (await one<{ id: string }>(`insert into entities(workspace_id, type, key, name, category, attributes, verification_status) values ($1,$2,$3,$4,'Test',$5,'confirmed') returning id`,
      [workspace, type, key, name, JSON.stringify(attrs)]))!.id;
  const rel: Fixture["rel"] = async (source, target, type, state = "confirmed") =>
    (await one<{ id: string }>(`insert into relationships(workspace_id, source_id, target_id, type, state, confidence) values ($1,$2,$3,$4,$5,0.9) returning id`, [ws, source, target, type, state]))!.id;
  const finding: Fixture["finding"] = async (o) => {
    const w = o.workspace ?? ws;
    const id = (await one<{ id: string }>(
      `insert into findings(workspace_id, ref, title, description, domain, severity, source_kind, status, fingerprint, sla_due_at, cve)
       values ($1,$2,$3,'Fixture finding',$4,$5,$6,$7,$8, now() + ($9 || ' days')::interval, $10) returning id`,
      [w, o.ref, `Finding ${o.ref}`, o.domain ?? "certificates", o.severity, o.sourceKind ?? "document_reported", o.status ?? "discovered", crypto.randomUUID(), String(o.slaDays ?? 30), o.cve ?? null]))!.id;
    for (const e of o.entityIds ?? []) await q(`insert into finding_entities(finding_id, entity_id) values ($1,$2)`, [id, e]);
    for (const c of o.claimIds ?? []) await q(`insert into finding_evidence(finding_id, claim_id) values ($1,$2)`, [id, c]);
    return id;
  };
  return { ws, other, user, docId, versionId, segId, claim, entity, rel, finding };
}
