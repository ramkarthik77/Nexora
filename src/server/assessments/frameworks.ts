import { q, one } from "../db";
import { HttpError } from "../auth";

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

/** Framework registry: every framework with its versions, source document and structure counts. */
export async function listFrameworks(workspaceId: string) {
  const [frameworks, versions] = await Promise.all([
    q(`select id, key, name, description, created_at from frameworks where workspace_id = $1 order by name`, [workspaceId]),
    q(`select v.id, v.framework_id, v.version_no, v.status, v.imported_at, v.content_hash,
              d.id as document_id, d.file_name as document_name, d.rel_path as document_path, dv.version_no as document_version,
              (select count(*)::int from framework_sections s where s.framework_version_id = v.id) as section_count,
              (select count(*)::int from controls c where c.framework_version_id = v.id) as control_count,
              (select count(*)::int from assessments a where a.framework_version_id = v.id and a.workspace_id = v.workspace_id) as assessment_count
         from framework_versions v
         left join document_versions dv on dv.id = v.source_version_id and dv.workspace_id = v.workspace_id
         left join documents d on d.id = dv.document_id
        where v.workspace_id = $1 order by v.version_no desc`, [workspaceId]),
  ]);
  return frameworks.map((f) => {
    const vs = versions.filter((v) => v.framework_id === f.id);
    return { ...f, versions: vs, current: vs.find((v) => v.status === "active") ?? vs[0] ?? null };
  });
}

export async function getVersion(workspaceId: string, versionId: string) {
  if (!isUuid(versionId)) throw new HttpError(404, "Framework version not found.");
  const v = await one(
    `select v.*, f.name as framework_name, f.key as framework_key, f.id as framework_id from framework_versions v join frameworks f on f.id = v.framework_id
      where v.id = $1 and v.workspace_id = $2`, [versionId, workspaceId]);
  if (!v) throw new HttpError(404, "Framework version not found.");
  return v;
}

export interface SectionNode {
  id: string; originalId: string; title: string; ordinal: number; depth: number; parentId: string | null;
  children: SectionNode[]; controls: ControlLeaf[]; controlCount: number;
}
export interface ControlLeaf { id: string; originalId: string; title: string; description: string | null; applicability: any; ordinal: number; sectionId: string | null }

/** Build the unlimited-depth section tree for a framework version from flat rows. */
export function buildTree(sections: any[], controls: any[]): { roots: SectionNode[]; unsectioned: ControlLeaf[] } {
  const nodes = new Map<string, SectionNode>();
  for (const s of sections) nodes.set(s.id, { id: s.id, originalId: s.original_id, title: s.title, ordinal: s.ordinal, depth: 0, parentId: s.parent_id, children: [], controls: [], controlCount: 0 });
  const roots: SectionNode[] = [];
  for (const n of nodes.values()) {
    const p = n.parentId ? nodes.get(n.parentId) : undefined;
    if (p) p.children.push(n); else roots.push(n);
  }
  const unsectioned: ControlLeaf[] = [];
  for (const c of controls) {
    const leaf: ControlLeaf = { id: c.id, originalId: c.original_id, title: c.title, description: c.description, applicability: c.applicability, ordinal: c.ordinal, sectionId: c.section_id };
    const n = c.section_id ? nodes.get(c.section_id) : undefined;
    if (n) n.controls.push(leaf); else unsectioned.push(leaf);
  }
  const visit = (n: SectionNode, depth: number, seen: Set<string>): number => {
    if (seen.has(n.id)) return 0; // defensive: malformed parent cycles never loop forever
    seen.add(n.id);
    n.depth = depth;
    n.children.sort((a, b) => a.ordinal - b.ordinal || a.originalId.localeCompare(b.originalId, undefined, { numeric: true }));
    n.controls.sort((a, b) => a.ordinal - b.ordinal || a.originalId.localeCompare(b.originalId, undefined, { numeric: true }));
    n.controlCount = n.controls.length + n.children.reduce((s, ch) => s + visit(ch, depth + 1, seen), 0);
    return n.controlCount;
  };
  roots.sort((a, b) => a.ordinal - b.ordinal || a.originalId.localeCompare(b.originalId, undefined, { numeric: true }));
  const seen = new Set<string>();
  for (const r of roots) visit(r, 0, seen);
  return { roots, unsectioned };
}

export async function getVersionStructure(workspaceId: string, versionId: string) {
  const version = await getVersion(workspaceId, versionId);
  const [sections, controls, source] = await Promise.all([
    q(`select id, parent_id, original_id, title, ordinal from framework_sections where framework_version_id = $1 and workspace_id = $2`, [versionId, workspaceId]),
    q(`select id, section_id, original_id, title, description, applicability, ordinal from controls where framework_version_id = $1 and workspace_id = $2`, [versionId, workspaceId]),
    version.source_version_id ? one(`select d.id, d.file_name, d.rel_path, dv.version_no from document_versions dv join documents d on d.id = dv.document_id where dv.id = $1 and dv.workspace_id = $2`, [version.source_version_id, workspaceId]) : null,
  ]);
  const tree = buildTree(sections, controls);
  const maxDepth = (ns: SectionNode[]): number => ns.reduce((m, n) => Math.max(m, 1 + maxDepth(n.children)), 0);
  return { version, source, sectionCount: sections.length, controlCount: controls.length, depth: maxDepth(tree.roots), ...tree };
}

/** Section/control differences between two versions of the same framework, keyed by original identifiers. */
export async function diffVersions(workspaceId: string, fromId: string, toId: string) {
  const [a, b] = await Promise.all([getVersion(workspaceId, fromId), getVersion(workspaceId, toId)]);
  if (a.framework_id !== b.framework_id) throw new HttpError(422, "Both versions must belong to the same framework.");
  const load = async (vid: string) => {
    const [s, c] = await Promise.all([
      q(`select s.original_id, s.title, p.original_id as parent from framework_sections s left join framework_sections p on p.id = s.parent_id where s.framework_version_id = $1`, [vid]),
      q(`select c.original_id, c.title, c.description, c.applicability, s.original_id as section from controls c left join framework_sections s on s.id = c.section_id where c.framework_version_id = $1`, [vid]),
    ]);
    return { sections: new Map(s.map((r) => [r.original_id, r])), controls: new Map(c.map((r) => [r.original_id, r])) };
  };
  const [x, y] = await Promise.all([load(fromId), load(toId)]);
  const diff = <T extends Record<string, any>>(m1: Map<string, T>, m2: Map<string, T>, fields: string[]) => {
    const added: T[] = [], removed: T[] = [], changed: { originalId: string; before: T; after: T; fields: string[] }[] = [];
    for (const [k, v] of m2) if (!m1.has(k)) added.push(v);
    for (const [k, v] of m1) {
      const w = m2.get(k);
      if (!w) { removed.push(v); continue; }
      const f = fields.filter((fl) => JSON.stringify(v[fl] ?? null) !== JSON.stringify(w[fl] ?? null));
      if (f.length) changed.push({ originalId: k, before: v, after: w, fields: f });
    }
    const byId = (p: any, q2: any) => String(p.original_id ?? p.originalId).localeCompare(String(q2.original_id ?? q2.originalId), undefined, { numeric: true });
    return { added: added.sort(byId), removed: removed.sort(byId), changed: changed.sort(byId), unchanged: [...m1.keys()].filter((k) => m2.has(k)).length - changed.length };
  };
  return {
    from: { id: a.id, versionNo: a.version_no }, to: { id: b.id, versionNo: b.version_no },
    sections: diff(x.sections, y.sections, ["title", "parent"]),
    controls: diff(x.controls, y.controls, ["title", "description", "section", "applicability"]),
  };
}
