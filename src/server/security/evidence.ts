import { q, type Queryable, getPool } from "../db";
import { describeLocator } from "@/lib/utils";

/** A citable source reference for a claim: document + locator + snippet of the cited segment. */
export interface SourceRef {
  claimId: string;
  documentId: string;
  fileName: string;
  relPath: string;
  locator: unknown;
  locatorText: string;
  snippet: string | null;
  predicate: string;
  value: unknown;
  status: string;
  confidence: number;
  capability: string;
}

const SNIPPET_MAX = 280;

export async function loadClaimRefs(workspaceId: string, claimIds: string[], db: Queryable = getPool()): Promise<SourceRef[]> {
  if (!claimIds.length) return [];
  const rows = await q(
    `select c.id, c.document_id, d.file_name, d.rel_path, c.locator, c.predicate, c.value, c.status, c.confidence, c.capability, s.text as segment_text
       from claims c
       join documents d on d.id = c.document_id and d.workspace_id = c.workspace_id
       left join document_segments s on s.id = c.segment_id
      where c.workspace_id = $1 and c.id = any($2::uuid[])
      order by d.file_name, c.created_at`,
    [workspaceId, claimIds], db);
  return rows.map(toRef);
}

/** Source references backing an entity (entity_evidence), most recent first. */
export async function loadEntityRefs(workspaceId: string, entityIds: string[], limitPerEntity = 3, db: Queryable = getPool()): Promise<Map<string, SourceRef[]>> {
  const out = new Map<string, SourceRef[]>();
  if (!entityIds.length) return out;
  const rows = await q(
    `select * from (
       select ee.entity_id, c.id, c.document_id, d.file_name, d.rel_path, c.locator, c.predicate, c.value, c.status, c.confidence, c.capability, s.text as segment_text,
              row_number() over (partition by ee.entity_id order by c.created_at desc) as rn
         from entity_evidence ee
         join claims c on c.id = ee.claim_id and c.workspace_id = $1
         join documents d on d.id = c.document_id
         left join document_segments s on s.id = c.segment_id
        where ee.entity_id = any($2::uuid[])) x
      where rn <= $3`,
    [workspaceId, entityIds, limitPerEntity], db);
  for (const r of rows) {
    const list = out.get(r.entity_id) ?? [];
    list.push(toRef(r));
    out.set(r.entity_id, list);
  }
  return out;
}

function toRef(r: any): SourceRef {
  const text: string | null = r.segment_text ?? null;
  return {
    claimId: r.id, documentId: r.document_id, fileName: r.file_name, relPath: r.rel_path, locator: r.locator,
    locatorText: describeLocator(r.locator), snippet: text ? (text.length > SNIPPET_MAX ? text.slice(0, SNIPPET_MAX - 1) + "…" : text) : null,
    predicate: r.predicate, value: r.value, status: r.status, confidence: Number(r.confidence), capability: r.capability,
  };
}
