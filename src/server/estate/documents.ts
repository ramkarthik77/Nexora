import { HttpError } from "../auth";
import { one, q } from "../db";
import { CLAIM_SELECT, likePattern, mapClaim, requireUuid } from "./common";

export interface DocumentListParams { q?: string; status?: string[]; format?: string[]; page?: number; pageSize?: number; sort?: string; dir?: "asc" | "desc" }

const SORTS: Record<string, string> = { path: "lower(d.rel_path)", format: "d.format", status: "d.processing_status", last_seen: "d.last_seen_at", versions: "versions", claims: "claims" };

/** Evidence documents with processing status, versions, duplicate links and claim counts. */
export async function listDocuments(workspaceId: string, p: DocumentListParams) {
  const page = Math.max(1, p.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, p.pageSize ?? 50));
  const where = ["d.workspace_id = $1"];
  const args: unknown[] = [workspaceId];
  const add = (sql: (n: number) => string, v: unknown) => { args.push(v); where.push(sql(args.length)); };
  if (p.q?.trim()) add((n) => `(d.rel_path ilike $${n} or d.file_name ilike $${n} or coalesce(d.classification,'') ilike $${n})`, likePattern(p.q.trim()));
  const base = [...where]; const baseArgs = [...args];
  if (p.status?.length) add((n) => `d.processing_status = any($${n}::text[])`, p.status);
  if (p.format?.length) add((n) => `d.format = any($${n}::text[])`, p.format);
  const w = where.join(" and ");
  const order = SORTS[p.sort ?? "path"] ?? SORTS.path;
  const dir = p.dir === "desc" ? "desc" : "asc";
  const [rows, total, facets, summary] = await Promise.all([
    q(`select d.id, d.rel_path, d.file_name, d.format, d.status, d.processing_status, d.processing_message, d.classification,
              d.first_seen_at, d.last_seen_at, d.duplicate_of, dup.rel_path as duplicate_of_path, r.label as root_label,
              (select count(*)::int from document_versions v where v.document_id = d.id) as versions,
              cv.version_no as current_version, cv.size_bytes, cv.content_hash,
              (select count(*)::int from claims c where c.document_id = d.id and c.workspace_id = d.workspace_id) as claims
         from documents d
         join evidence_roots r on r.id = d.root_id
         left join documents dup on dup.id = d.duplicate_of
         left join document_versions cv on cv.id = d.current_version_id
        where ${w} order by ${order} ${dir}, d.id limit ${pageSize} offset ${(page - 1) * pageSize}`, args),
    one<{ n: number }>(`select count(*)::int as n from documents d where ${w}`, args),
    q(`select 'status' as facet, d.processing_status as value, count(*)::int as n from documents d where ${base.join(" and ")} group by 1, 2
       union all select 'format', d.format, count(*)::int from documents d where ${base.join(" and ")} group by 1, 2`, baseArgs),
    one<any>(`select count(*)::int as total,
                     count(*) filter (where processing_status = 'parsed')::int as parsed,
                     count(*) filter (where processing_status in ('unsupported','encrypted','unreadable','empty','failed'))::int as limited,
                     count(*) filter (where processing_status = 'duplicate')::int as duplicates,
                     count(*) filter (where status = 'missing')::int as missing,
                     (select count(*)::int from document_versions v where v.workspace_id = $1) as versions,
                     (select count(*)::int from claims c where c.workspace_id = $1) as claims
                from documents where workspace_id = $1`, [workspaceId]),
  ]);
  const facetMap: Record<string, { value: string; count: number }[]> = { status: [], format: [] };
  for (const f of facets) facetMap[f.facet].push({ value: f.value, count: f.n });
  return {
    rows: rows.map((r: any) => ({
      id: r.id, relPath: r.rel_path, fileName: r.file_name, format: r.format, status: r.status, processingStatus: r.processing_status,
      processingMessage: r.processing_message, classification: r.classification, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at,
      duplicateOf: r.duplicate_of ? { id: r.duplicate_of, relPath: r.duplicate_of_path } : null, rootLabel: r.root_label,
      versions: r.versions, currentVersion: r.current_version, sizeBytes: r.size_bytes ? Number(r.size_bytes) : null, contentHash: r.content_hash, claims: r.claims,
    })),
    total: total?.n ?? 0, page, pageSize, facets: facetMap, summary,
  };
}

/** Document detail: versions with hashes, paged segments with locators, claims and the entities they produced. */
export async function getDocumentDetail(workspaceId: string, id: string, opts: { versionId?: string | null; segmentPage?: number; segmentPageSize?: number; segmentQuery?: string | null } = {}) {
  requireUuid(id, "Document");
  const d = await one<any>(
    `select d.*, r.label as root_label, r.path as root_path, dup.rel_path as duplicate_of_path
       from documents d join evidence_roots r on r.id = d.root_id left join documents dup on dup.id = d.duplicate_of
      where d.id = $1 and d.workspace_id = $2`, [id, workspaceId]);
  if (!d) throw new HttpError(404, "Document not found.");
  const versions = await q(
    `select v.id, v.version_no, v.content_hash, v.size_bytes, v.modified_at, v.parsed, v.created_at,
            (select count(*)::int from document_segments s where s.version_id = v.id) as segments,
            (select count(*)::int from claims c where c.version_id = v.id) as claims
       from document_versions v where v.document_id = $1 and v.workspace_id = $2 order by v.version_no desc`, [id, workspaceId]);
  const versionId = opts.versionId && versions.some((v: any) => v.id === opts.versionId) ? opts.versionId : (d.current_version_id ?? versions[0]?.id ?? null);
  const segPage = Math.max(1, opts.segmentPage ?? 1);
  const segSize = Math.min(200, Math.max(5, opts.segmentPageSize ?? 25));
  let segments: any[] = []; let segTotal = 0;
  if (versionId) {
    const sArgs: unknown[] = [versionId, workspaceId];
    let sWhere = "s.version_id = $1 and s.workspace_id = $2";
    if (opts.segmentQuery?.trim()) { sArgs.push(likePattern(opts.segmentQuery.trim())); sWhere += ` and s.text ilike $${sArgs.length}`; }
    const [rows, cnt] = await Promise.all([
      q(`select s.id, s.ordinal, s.kind, s.locator, left(s.text, 2000) as text, s.data,
                (select count(*)::int from claims c where c.segment_id = s.id) as claims
           from document_segments s where ${sWhere} order by s.ordinal limit ${segSize} offset ${(segPage - 1) * segSize}`, sArgs),
      one<{ n: number }>(`select count(*)::int as n from document_segments s where ${sWhere}`, sArgs),
    ]);
    segments = rows; segTotal = cnt?.n ?? 0;
  }
  const [claims, entities, gaps, capabilities] = await Promise.all([
    q(`${CLAIM_SELECT} where c.workspace_id = $1 and c.document_id = $2 order by c.created_at desc, c.id limit 300`, [workspaceId, id]),
    q(`select e.id, e.type, e.name, e.verification_status, count(*)::int as claims
         from claims c join entity_evidence ee on ee.claim_id = c.id join entities e on e.id = ee.entity_id
        where c.workspace_id = $1 and c.document_id = $2 group by e.id order by count(*) desc, e.name limit 300`, [workspaceId, id]),
    q(`select g.id, g.gap_type, g.description, g.severity, g.status from evidence_gaps g where g.workspace_id = $1 and g.status = 'open'
        and g.entity_id in (select ee.entity_id from claims c join entity_evidence ee on ee.claim_id = c.id where c.document_id = $2) limit 50`, [workspaceId, id]),
    q(`select capability, count(*)::int as n from claims where workspace_id = $1 and document_id = $2 group by capability order by n desc`, [workspaceId, id]),
  ]);
  return {
    document: {
      id: d.id, relPath: d.rel_path, fileName: d.file_name, format: d.format, status: d.status, processingStatus: d.processing_status,
      processingMessage: d.processing_message, classification: d.classification, firstSeenAt: d.first_seen_at, lastSeenAt: d.last_seen_at,
      rootLabel: d.root_label, currentVersionId: d.current_version_id,
      duplicateOf: d.duplicate_of ? { id: d.duplicate_of, relPath: d.duplicate_of_path } : null,
    },
    versions: versions.map((v: any) => ({ id: v.id, versionNo: v.version_no, contentHash: v.content_hash, sizeBytes: Number(v.size_bytes), modifiedAt: v.modified_at, parsed: v.parsed, createdAt: v.created_at, segments: v.segments, claims: v.claims })),
    segments: { versionId, page: segPage, pageSize: segSize, total: segTotal, rows: segments.map((s: any) => ({ id: s.id, ordinal: s.ordinal, kind: s.kind, locator: s.locator, text: s.text, data: s.data, claims: s.claims })) },
    claims: claims.map(mapClaim),
    entities: entities.map((e: any) => ({ id: e.id, type: e.type, name: e.name, verificationStatus: e.verification_status, claims: e.claims })),
    gaps: gaps.map((g: any) => ({ id: g.id, gapType: g.gap_type, description: g.description, severity: g.severity, status: g.status })),
    capabilities: capabilities.map((c: any) => ({ capability: c.capability, claims: c.n })),
  };
}

/** Evidence gaps with entity context, filters and summary. */
export async function listGaps(workspaceId: string, p: { status?: string[]; severity?: string[]; gapType?: string[]; q?: string; entityId?: string | null }) {
  const where = ["g.workspace_id = $1"]; const args: unknown[] = [workspaceId];
  const add = (sql: (n: number) => string, v: unknown) => { args.push(v); where.push(sql(args.length)); };
  if (p.status?.length) add((n) => `g.status = any($${n}::text[])`, p.status);
  if (p.severity?.length) add((n) => `g.severity = any($${n}::text[])`, p.severity);
  if (p.gapType?.length) add((n) => `g.gap_type = any($${n}::text[])`, p.gapType);
  if (p.entityId) add((n) => `g.entity_id = $${n}`, requireUuid(p.entityId, "Entity"));
  if (p.q?.trim()) add((n) => `(g.description ilike $${n} or coalesce(e.name,'') ilike $${n} or g.gap_type ilike $${n})`, likePattern(p.q.trim()));
  const rows = await q(
    `select g.id, g.gap_type, g.description, g.severity, g.status, g.created_at, g.resolved_at, g.detected_run_id,
            e.id as entity_id, e.name as entity_name, e.type as entity_type, e.category as entity_category
       from evidence_gaps g left join entities e on e.id = g.entity_id
      where ${where.join(" and ")}
      order by (g.status = 'open') desc, case g.severity when 'critical' then 5 when 'high' then 4 when 'medium' then 3 when 'low' then 2 else 1 end desc, g.created_at desc
      limit 2000`, args);
  const summary = await q(`select gap_type, severity, status, count(*)::int as n from evidence_gaps where workspace_id = $1 group by 1,2,3`, [workspaceId]);
  return {
    gaps: rows.map((g: any) => ({
      id: g.id, gapType: g.gap_type, description: g.description, severity: g.severity, status: g.status, createdAt: g.created_at, resolvedAt: g.resolved_at,
      runId: g.detected_run_id, entity: g.entity_id ? { id: g.entity_id, name: g.entity_name, type: g.entity_type, category: g.entity_category } : null,
    })),
    summary: summary.map((s: any) => ({ gapType: s.gap_type, severity: s.severity, status: s.status, count: s.n })),
  };
}
