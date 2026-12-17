// Cross-document correlation model: resolves aliases (case/spacing/punctuation variants, BAID ↔ application,
// short codes, repository naming, domain ↔ website) and groups active claims into entities and relationships.
// Pure function of the active claim set, so every stage that needs it can rebuild it after a restart.
import { q } from "../db";
import { ENTITY_TYPES, type EntityType } from "@/lib/domain";
import { baidKey, compact, slug } from "./normalize";

export interface ClaimRow {
  id: string; document_id: string; version_id: string; segment_id: string | null; locator: any; capability: string;
  subject_type: string; subject_key: string; subject_name: string | null; predicate: string;
  object_type: string | null; object_key: string | null; object_name: string | null;
  value: any; confidence: number; status: string; reviewed_by: string | null; created_at: Date;
}

export interface EntityModel {
  type: EntityType; key: string; name: string; claims: ClaimRow[]; attributes: Record<string, unknown>;
  referencedOnly: boolean; derivedFrom?: string;
}
export interface RelModel {
  type: string; src: EntityModel; dst: EntityModel; claims: ClaimRow[]; derived?: string; supporting?: ClaimRow[];
}
export interface Model { entities: Map<string, EntityModel>; rels: Map<string, RelModel>; claims: ClaimRow[]; resolve(type: string, key: string): string }

/** Attributes that legitimately hold several values (never a conflict). */
export const MULTI_VALUED = new Set(["alias", "sans", "environments", "tiers", "regions", "locales", "brands", "roles", "tags", "notes", "topics", "evidence", "hosts", "paths", "cves", "rules", "farms", "allowed_paths", "denied_paths", "exposed_paths", "mentions", "systems", "channels", "purposes", "description", "source", "url", "evidence_hints"]);

/** References to these types must resolve to an inventoried record; otherwise the relationship is 'unknown'. */
export const RESOLVABLE: Set<string> = new Set(["application", "website", "repository", "integration", "dispatcher", "certificate", "service_identity", "recovery_plan", "runbook"]);

export const isEntityType = (t: string | null): t is EntityType => !!t && Object.prototype.hasOwnProperty.call(ENTITY_TYPES, t);
const ek = (type: string, key: string) => `${type}|${key}`;
const STRUCTURED = (c: ClaimRow) => c.locator && (c.locator.row !== undefined || c.locator.path !== undefined);

export async function loadActiveClaims(workspaceId: string): Promise<ClaimRow[]> {
  return q<ClaimRow>(
    `select c.id, c.document_id, c.version_id, c.segment_id, c.locator, c.capability, c.subject_type, c.subject_key, c.subject_name, c.predicate,
            c.object_type, c.object_key, c.object_name, c.value, c.confidence, c.status, c.reviewed_by, c.created_at
       from claims c join documents d on d.id = c.document_id and d.current_version_id = c.version_id
      where c.workspace_id = $1 and c.status in ('proposed','confirmed','conflicting')
        and d.status = 'active' and d.processing_status = 'parsed'
      order by c.created_at, c.id`, [workspaceId]);
}

export function buildModel(claims: ClaimRow[]): Model {
  // ── Alias tables ──
  const appCompact = new Map<string, Map<string, number>>(); // compact → key → count
  const baidToApp = new Map<string, string>();
  const aliasToApp = new Map<string, string>();
  const repoBase = new Map<string, Set<string>>();
  for (const c of claims) {
    if (c.subject_type === "application" && !c.subject_key.startsWith("baid:") && !c.predicate.startsWith("rel:")) {
      const m = appCompact.get(compact(c.subject_key)) ?? new Map();
      m.set(c.subject_key, (m.get(c.subject_key) ?? 0) + 1);
      appCompact.set(compact(c.subject_key), m);
    }
    if (c.subject_type === "repository") {
      const base = c.subject_key.split("/").pop()!;
      if (!repoBase.has(base)) repoBase.set(base, new Set());
      repoBase.get(base)!.add(c.subject_key);
    }
  }
  const canonApp = (k: string) => {
    const m = appCompact.get(compact(k));
    if (!m) return k;
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0];
  };
  for (const c of claims) {
    if (c.subject_type !== "application" || c.subject_key.startsWith("baid:")) continue;
    if (c.predicate === "baid" && c.value) baidToApp.set(baidKey(String(c.value)), canonApp(c.subject_key));
    if (c.predicate === "rel:has_baid" && c.object_key) baidToApp.set(c.object_key, canonApp(c.subject_key));
    if (c.predicate === "alias" && c.value) for (const a of [c.value].flat()) aliasToApp.set(compact(String(a)), canonApp(c.subject_key));
  }
  // Repository keys: "org/name" and "name" are the same repository when unambiguous.
  const repoCanon = (k: string) => {
    if (k.includes("/")) return k;
    const s = repoBase.get(k);
    if (s) { const full = [...s].filter((x) => x.includes("/")); if (full.length === 1) return full[0]; }
    return k;
  };

  const resolve = (type: string, key: string): string => {
    if (type === "application") {
      if (key.startsWith("baid:")) return baidToApp.get(key.slice(5)) ?? key;
      const comp = compact(key);
      if (aliasToApp.has(comp)) return aliasToApp.get(comp)!;
      if (appCompact.has(comp)) return canonApp(key);
      // Unique prefix ("Loyalty" → "loyalty-rewards"; "Partner Extranet Author" handled upstream).
      if (comp.length >= 4) {
        const cands = [...appCompact.keys()].filter((c) => c.startsWith(comp) || (comp.startsWith(c) && c.length >= 6));
        if (cands.length === 1) return canonApp(cands[0]);
      }
      return key;
    }
    if (type === "repository") return repoCanon(key);
    return key;
  };

  // ── Entities ──
  const entities = new Map<string, EntityModel>();
  const names = new Map<string, Map<string, number>>();
  const get = (type: EntityType, key: string, name: string | null, referenced: boolean): EntityModel => {
    const id = ek(type, key);
    let e = entities.get(id);
    if (!e) { e = { type, key, name: name ?? key, claims: [], attributes: {}, referencedOnly: referenced }; entities.set(id, e); }
    if (!referenced) e.referencedOnly = false;
    if (name) { const m = names.get(id) ?? new Map(); m.set(name, (m.get(name) ?? 0) + (referenced ? 0.5 : 1)); names.set(id, m); }
    return e;
  };
  const relClaims: ClaimRow[] = [];
  for (const c of claims) {
    if (!isEntityType(c.subject_type)) continue;
    const key = resolve(c.subject_type, c.subject_key);
    // An entity "exists" only through non-relationship claims; relationship-only subjects stay referenced.
    const e = get(c.subject_type, key, key.startsWith("baid:") ? null : c.subject_name, c.predicate.startsWith("rel:"));
    e.claims.push(c);
    if (c.predicate.startsWith("rel:")) relClaims.push(c);
  }
  // Unresolved BAID-only application references keep a readable name.
  for (const e of entities.values()) if (e.type === "application" && e.key.startsWith("baid:")) e.name = e.key.slice(5).toUpperCase().replace(/^BAID-/, "BAID-");

  const rels = new Map<string, RelModel>();
  for (const c of relClaims) {
    if (!isEntityType(c.object_type) || !c.object_key) continue;
    const src = entities.get(ek(c.subject_type, resolve(c.subject_type, c.subject_key)))!;
    const dkey = resolve(c.object_type, c.object_key);
    const dst = get(c.object_type, dkey, dkey.startsWith("baid:") ? null : c.object_name, true);
    if (src === dst) continue;
    const type = c.predicate.slice(4);
    const id = `${ek(src.type, src.key)}>${type}>${ek(dst.type, dst.key)}`;
    const r = rels.get(id) ?? { type, src, dst, claims: [] };
    r.claims.push(c);
    rels.set(id, r);
  }

  // Display names: most frequent spelling.
  for (const [id, m] of names) {
    const e = entities.get(id)!;
    if (e.type === "application" && e.key.startsWith("baid:")) continue;
    e.name = [...m.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0];
  }

  // ── Attributes ──
  for (const e of entities.values()) e.attributes = computeAttributes(e.claims);

  // ── Derived relationships (heuristics → 'inferred') ──
  const apps = [...entities.values()].filter((e) => e.type === "application" && !e.referencedOnly);
  const addDerived = (src: EntityModel, type: string, dst: EntityModel, why: string, supporting: ClaimRow[]) => {
    const id = `${ek(src.type, src.key)}>${type}>${ek(dst.type, dst.key)}`;
    if (rels.has(id)) return;
    rels.set(id, { type, src, dst, claims: [], derived: why, supporting });
  };
  // Repository naming ↔ application (key, slug or short-code alias as a token of the repo name).
  for (const repo of [...entities.values()].filter((e) => e.type === "repository" && !e.referencedOnly)) {
    const hasExplicit = [...rels.values()].some((r) => r.type === "uses_repository" && r.dst === repo);
    if (hasExplicit) continue;
    const base = repo.key.split("/").pop()!;
    const tokens = new Set(base.split(/[-_.]/));
    const baseCompact = compact(base);
    for (const app of apps) {
      const aliases = [app.key, ...[(app.attributes.alias as string[] | undefined) ?? []].flat().map((a) => slug(String(a)))];
      const hit = aliases.find((a) => a && (tokens.has(a) || (a.length >= 6 && baseCompact.includes(compact(a)))));
      if (hit) addDerived(app, "uses_repository", repo, `Repository name "${base}" matches application ${hit === app.key ? "name" : `alias "${hit}"`}`, [repo.claims[0], app.claims[0]].filter(Boolean));
    }
  }
  // Domain ↔ website: a DNS/certificate domain with the same hostname as an inventoried website.
  const websites = new Map([...entities.values()].filter((e) => e.type === "website").map((w) => [w.key, w]));
  for (const d of [...entities.values()].filter((e) => e.type === "domain")) {
    const w = websites.get(d.key) ?? websites.get(d.key.replace(/^www\./, "")) ?? websites.get(`www.${d.key}`);
    if (w) addDerived(d, "hosts_website", w, `Domain ${d.key} resolves to website ${w.key}`, [d.claims[0], w.claims[0]].filter(Boolean));
  }
  return { entities, rels, claims, resolve };
}

/** Pick attribute values: human decisions first, then structured high-confidence sources, then earliest. */
export function computeAttributes(claims: ClaimRow[]): Record<string, unknown> {
  const by = new Map<string, ClaimRow[]>();
  for (const c of claims) {
    if (c.predicate === "exists" || c.predicate.startsWith("rel:") || c.status === "rejected") continue;
    const l = by.get(c.predicate) ?? [];
    l.push(c);
    by.set(c.predicate, l);
  }
  const out: Record<string, unknown> = {};
  for (const [p, list] of by) {
    if (MULTI_VALUED.has(p)) {
      const vals: unknown[] = [];
      const seen = new Set<string>();
      for (const c of list) for (const v of [c.value].flat()) { const s = JSON.stringify(v); if (v !== null && !seen.has(s)) { seen.add(s); vals.push(v); } }
      out[p] = vals.length === 1 && p === "description" ? vals[0] : vals.slice(0, 50);
      continue;
    }
    out[p] = rankClaims(list)[0].value;
  }
  return out;
}

export function rankClaims(list: ClaimRow[]): ClaimRow[] {
  return [...list].sort((a, b) =>
    Number(b.status === "confirmed" && !!b.reviewed_by) - Number(a.status === "confirmed" && !!a.reviewed_by)
    || Number(b.status === "confirmed") - Number(a.status === "confirmed")
    || Number(STRUCTURED(b)) - Number(STRUCTURED(a))
    || b.confidence - a.confidence
    || +new Date(a.created_at) - +new Date(b.created_at) || a.id.localeCompare(b.id));
}

export function isStructured(c: ClaimRow) { return !!STRUCTURED(c) && c.confidence >= 0.85; }
export { ek as entityKey };
