import { HttpError } from "../auth";
import { q, type Queryable, getPool } from "../db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID_RE.test(s);

/** 404 for malformed ids too, so callers cannot probe for existence across workspaces. */
export function requireUuid(id: string, what = "Record"): string {
  if (!isUuid(id)) throw new HttpError(404, `${what} not found.`);
  return id;
}

export function intParam(v: string | null, def: number, min: number, max: number): number {
  const n = Number.parseInt(v ?? "", 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

export function listParam(v: string | null, max = 50): string[] {
  return (v ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, max);
}

export const likePattern = (t: string) => `%${t.replace(/[\\%_]/g, (m) => "\\" + m)}%`;

/** Infrastructure entity types; "shared" when two or more entities depend on one of them. */
export const INFRA_TYPES = ["hosting", "dispatcher", "cdn", "waf", "dns_zone", "load_balancer", "environment", "aem_tier", "platform"] as const;

/** Relationship types that express ownership/responsibility rather than a technical dependency. */
export const OWNERSHIP_REL_TYPES = new Set([
  "owned_by", "owns", "has_owner", "business_owner", "technical_owner", "managed_by", "manages", "maintained_by",
  "responsible_for", "accountable_for", "member_of", "operated_by", "supported_by", "assigned_to",
]);
export const isOwnershipRel = (t: string) => OWNERSHIP_REL_TYPES.has(t) || /owner|owned|responsib|accountab|managed_by|maintain/.test(t);

/**
 * Relationship types where the *target* depends on the *source* (containment/serving), e.g.
 * dispatcher --serves--> website. For every other dependency type the source depends on the target
 * (website --served_by--> dispatcher, application --uses--> integration, application --has_website--> website:
 * an application is impacted when one of its websites is).
 */
export const PROVIDER_REL_TYPES = new Set(["serves", "hosts", "fronts", "protects", "routes_to", "provides", "resolves", "backs", "load_balances", "proxies"]);

export interface ClaimDetail {
  id: string; capability: string; predicate: string; value: unknown; confidence: number; status: string;
  subjectType: string; subjectKey: string; objectType: string | null; objectKey: string | null;
  documentId: string; documentName: string; relPath: string; versionNo: number | null; locator: unknown;
  segmentText: string | null; createdAt: string;
}

const CLAIM_SELECT = `
  select c.id, c.capability, c.predicate, c.value, c.confidence, c.status, c.subject_type, c.subject_key, c.object_type, c.object_key,
         c.document_id, d.file_name, d.rel_path, v.version_no, c.locator, left(s.text, 600) as segment_text, c.created_at
    from claims c
    join documents d on d.id = c.document_id and d.workspace_id = c.workspace_id
    left join document_versions v on v.id = c.version_id
    left join document_segments s on s.id = c.segment_id`;

export function mapClaim(r: any): ClaimDetail {
  return {
    id: r.id, capability: r.capability, predicate: r.predicate, value: r.value, confidence: Number(r.confidence), status: r.status,
    subjectType: r.subject_type, subjectKey: r.subject_key, objectType: r.object_type, objectKey: r.object_key,
    documentId: r.document_id, documentName: r.file_name, relPath: r.rel_path, versionNo: r.version_no, locator: r.locator,
    segmentText: r.segment_text, createdAt: r.created_at,
  };
}

/** Claims by id with their source document, version, locator and segment text (workspace-scoped). */
export async function claimsByIds(workspaceId: string, ids: string[], db: Queryable = getPool()): Promise<ClaimDetail[]> {
  const clean = ids.filter(isUuid);
  if (!clean.length) return [];
  const rows = await q(`${CLAIM_SELECT} where c.workspace_id = $1 and c.id = any($2::uuid[]) order by c.created_at`, [workspaceId, clean], db);
  return rows.map(mapClaim);
}

export { CLAIM_SELECT };

/**
 * Evidence coverage formula, shared by the dashboard, inventory and reports:
 * an entity is "covered" when it is backed by at least one non-rejected source claim, has no open
 * evidence gap and is not stale. Coverage % = covered entities / all entities (governance records excluded).
 */
export const COVERAGE_FORMULA =
  "Share of estate entities backed by at least one non-rejected source claim, with no open evidence gap and not stale.";

export const COVERED_SQL = (alias = "e") => `(
  ${alias}.verification_status <> 'stale'
  and exists (select 1 from entity_evidence ee join claims c on c.id = ee.claim_id where ee.entity_id = ${alias}.id and c.status <> 'rejected')
  and not exists (select 1 from evidence_gaps g where g.entity_id = ${alias}.id and g.workspace_id = ${alias}.workspace_id and g.status = 'open')
)`;

export const OPEN_FINDING_STATUSES = ["discovered", "reviewed", "confirmed", "remediated"] as const;
export const OPEN_FINDING_SQL = (alias = "f") => `(${alias}.status in ('discovered','reviewed','confirmed','remediated') and ${alias}.duplicate_of is null)`;
