import { q } from "./db";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/domain";

export interface SearchHit { kind: "entity" | "finding" | "control" | "document"; id: string; title: string; subtitle: string; href: string }

/** Global estate search across entities, findings, controls and documents (workspace-scoped). */
export async function globalSearch(workspaceId: string, term: string, limit = 8): Promise<SearchHit[]> {
  const t = term.trim();
  if (!t) return [];
  const like = `%${t.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
  const [entities, findings, controls, docs] = await Promise.all([
    q(`select id, type, name, key from entities where workspace_id = $1 and (name ilike $2 or key ilike $2)
       order by (lower(name) = lower($3)) desc, (name ilike $3 || '%') desc, length(name) limit $4`, [workspaceId, like, t, limit]),
    q(`select id, ref, title, severity, cve from findings where workspace_id = $1 and duplicate_of is null and (title ilike $2 or ref ilike $2 or coalesce(cve,'') ilike $2) order by last_seen_at desc limit $3`, [workspaceId, like, limit]),
    q(`select c.id, c.original_id, c.title, f.name as framework from controls c join framework_versions v on v.id = c.framework_version_id and v.status = 'active'
       join frameworks f on f.id = v.framework_id where c.workspace_id = $1 and (c.title ilike $2 or c.original_id ilike $2 or coalesce(c.description,'') ilike $2) limit $3`, [workspaceId, like, limit]),
    q(`select id, file_name, rel_path from documents where workspace_id = $1 and (file_name ilike $2 or rel_path ilike $2) limit $3`, [workspaceId, like, limit]),
  ]);
  return [
    ...entities.map((e: any) => ({ kind: "entity" as const, id: e.id, title: e.name, subtitle: ENTITY_TYPE_LABELS[e.type as EntityType] ?? e.type, href: `/estate/inventory?entity=${e.id}` })),
    ...findings.map((f: any) => ({ kind: "finding" as const, id: f.id, title: f.title, subtitle: `${f.ref} · ${f.severity}${f.cve ? ` · ${f.cve}` : ""}`, href: `/security/findings?finding=${f.id}` })),
    ...controls.map((c: any) => ({ kind: "control" as const, id: c.id, title: `${c.original_id} ${c.title}`, subtitle: c.framework, href: `/security/assessments?control=${c.id}` })),
    ...docs.map((d: any) => ({ kind: "document" as const, id: d.id, title: d.file_name, subtitle: d.rel_path, href: `/estate/evidence?document=${d.id}` })),
  ];
}
