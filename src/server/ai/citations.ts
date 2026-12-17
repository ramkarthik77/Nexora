// Resolve source records (claims → document + locator + segment) into citations. Workspace-scoped throughout.
import { q } from "../db";
import { describeLocator } from "@/lib/utils";
import { snippet } from "./safety";
import type { Citation } from "./types";

interface Row { claim_id: string; owner_id: string; document_id: string; file_name: string; locator: any; segment_id: string | null; seg_text: string | null; value: any; predicate: string }

function toCitation(r: Row, link: Partial<Pick<Citation, "entityId" | "findingId" | "controlId">>): Citation {
  const text = r.seg_text ?? (r.value != null ? `${r.predicate}: ${typeof r.value === "string" ? r.value : JSON.stringify(r.value)}` : r.predicate);
  const loc = r.locator && typeof r.locator === "object" ? r.locator : {};
  return {
    documentId: r.document_id, fileName: r.file_name, locator: loc, locatorLabel: describeLocator(loc).slice(0, 200) || "document",
    snippet: snippet(text), ...(r.segment_id ? { segmentId: r.segment_id } : {}), ...link,
  };
}

function capPerOwner(rows: Row[], perOwner: number): Row[] {
  const n = new Map<string, number>();
  const seen = new Set<string>();
  return rows.filter((r) => {
    const key = `${r.owner_id}:${r.document_id}:${JSON.stringify(r.locator)}`;
    if (seen.has(key)) return false;
    const c = n.get(r.owner_id) ?? 0;
    if (c >= perOwner) return false;
    seen.add(key); n.set(r.owner_id, c + 1); return true;
  });
}

const SELECT = `c.id as claim_id, c.document_id, d.file_name, c.locator, s.id as segment_id, s.text as seg_text, c.value, c.predicate`;
const JOINS = `join claims c on c.id = x.claim_id and c.workspace_id = $1 and c.status <> 'rejected'
  join documents d on d.id = c.document_id and d.workspace_id = $1
  left join document_segments s on s.id = c.segment_id and s.workspace_id = $1`;
// Prefer claims that resolve to a citable segment, then higher confidence.
const ORDER = `order by owner_id, (s.id is null), c.confidence desc, c.created_at`;

export async function entityCitations(workspaceId: string, entityIds: string[], perEntity = 2): Promise<Citation[]> {
  if (!entityIds.length) return [];
  const rows = await q<Row>(`select x.entity_id as owner_id, ${SELECT} from entity_evidence x
    join entities e on e.id = x.entity_id and e.workspace_id = $1 ${JOINS}
    where x.entity_id = any($2::uuid[]) ${ORDER}`, [workspaceId, entityIds]);
  return capPerOwner(rows, perEntity).map((r) => toCitation(r, { entityId: r.owner_id }));
}

export async function findingCitations(workspaceId: string, findingIds: string[], perFinding = 2): Promise<Citation[]> {
  if (!findingIds.length) return [];
  const rows = await q<Row>(`select x.finding_id as owner_id, ${SELECT} from finding_evidence x
    join findings f on f.id = x.finding_id and f.workspace_id = $1 ${JOINS}
    where x.finding_id = any($2::uuid[]) ${ORDER}`, [workspaceId, findingIds]);
  return capPerOwner(rows, perFinding).map((r) => toCitation(r, { findingId: r.owner_id }));
}

export async function relationshipCitations(workspaceId: string, relationshipIds: string[], perRel = 1): Promise<Citation[]> {
  if (!relationshipIds.length) return [];
  const rows = await q<Row & { source_id: string }>(`select x.relationship_id as owner_id, r.source_id, ${SELECT} from relationship_evidence x
    join relationships r on r.id = x.relationship_id and r.workspace_id = $1 ${JOINS}
    where x.relationship_id = any($2::uuid[]) ${ORDER}`, [workspaceId, relationshipIds]);
  return capPerOwner(rows, perRel).map((r) => toCitation(r, { entityId: (r as any).source_id }));
}

export async function controlCitations(workspaceId: string, controlIds: string[], perControl = 1): Promise<Citation[]> {
  if (!controlIds.length) return [];
  const rows = await q<Row>(`select x.control_id as owner_id, ${SELECT} from control_mappings x
    join controls ct on ct.id = x.control_id and ct.workspace_id = $1 ${JOINS}
    where x.workspace_id = $1 and x.control_id = any($2::uuid[]) and x.status <> 'rejected' and x.claim_id is not null ${ORDER}`, [workspaceId, controlIds]);
  const out = capPerOwner(rows, perControl).map((r) => toCitation(r, { controlId: r.owner_id }));
  // Controls also cite their own source requirement (framework document locator).
  const src = await q<any>(`select ct.id, ct.source_locator, d.id as document_id, d.file_name, ct.original_id, ct.title
    from controls ct join framework_versions v on v.id = ct.framework_version_id and v.workspace_id = $1
    join document_versions dv on dv.id = v.source_version_id and dv.workspace_id = $1
    join documents d on d.id = dv.document_id and d.workspace_id = $1
    where ct.workspace_id = $1 and ct.id = any($2::uuid[]) and ct.source_locator is not null`, [workspaceId, controlIds]);
  for (const s of src) {
    if (out.some((c) => c.controlId === s.id)) continue;
    const seg = await q<any>(`select id, text from document_segments where workspace_id = $1 and version_id = (select current_version_id from documents where id = $2 and workspace_id = $1) and locator @> $3::jsonb limit 1`,
      [workspaceId, s.document_id, JSON.stringify(s.source_locator)]);
    out.push({ documentId: s.document_id, fileName: s.file_name, locator: s.source_locator, locatorLabel: describeLocator(s.source_locator).slice(0, 200) || "document",
      snippet: snippet(seg[0]?.text ?? `${s.original_id} ${s.title}`), ...(seg[0] ? { segmentId: seg[0].id } : {}), controlId: s.id });
  }
  return out;
}

/** De-duplicate and bound a citation list. */
export function mergeCitations(lists: Citation[][], max = 20): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const list of lists) for (const c of list) {
    const k = `${c.documentId}|${JSON.stringify(c.locator)}|${c.entityId ?? ""}|${c.findingId ?? ""}|${c.controlId ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(c);
    if (out.length >= max) return out;
  }
  return out;
}
