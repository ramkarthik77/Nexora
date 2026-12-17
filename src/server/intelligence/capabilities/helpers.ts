// Claim construction helpers shared by the capabilities. Keys are normalised per entity type so that the same
// real-world thing extracted from different documents always lands on the same key.
import type { CapabilityId, EntityType } from "@/lib/domain";
import type { Locator } from "../../ingest/types";
import type { ClaimDraft, SubjectType } from "../types";
import { appKey, baidKey, baidDisplay, clean, environmentKey, hostKey, isBlankish, looksLikeBaid, personKey, platformKey, slug, tierKey } from "../normalize";

const TEAM_RE = /\b(team|engineering|operations|ops|sre|group|department|dept|office|enablement|services|support|platform|security|network|desk|centre|center|committee|board|l[123])\b/i;

export function isTeamName(raw: string): boolean { return TEAM_RE.test(raw); }

/** Normalised key + display name for a raw value of a given type. */
export function keyFor(type: SubjectType, raw: string): { key: string; name: string } {
  const v = clean(raw);
  switch (type) {
    case "application":
      if (looksLikeBaid(v)) return { key: `baid:${baidKey(v)}`, name: baidDisplay(v) };
      return { key: appKey(v), name: v.replace(/\s*\([^)]*\)\s*$/, "").trim() || v };
    case "baid": return { key: baidKey(v), name: baidDisplay(v) };
    case "website": case "domain": { const h = hostKey(v); return { key: h, name: h }; }
    case "certificate": { const h = clean(v).toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/\.$/, ""); return { key: h, name: h }; }
    case "person": case "business_owner": case "owner": return { key: personKey(v), name: v.replace(/\s*<[^>]*>/, "").trim() };
    case "platform": { const p = platformKey(v); return p; }
    case "environment": return environmentKey(v);
    case "aem_tier": return tierKey(v) ?? { key: slug(v), name: v };
    case "library": { const s = v.toLowerCase(); return { key: s, name: s }; }
    case "repository": { const s = v.toLowerCase().replace(/^https?:\/\/[^/]+\//, "").replace(/\.git$/, "").replace(/\/+$/, ""); return { key: s, name: s }; }
    case "region": { const r = v.toUpperCase(); const map: Record<string, string> = { "NORTH AMERICA": "NA", AMER: "NA", AMERICAS: "NA", US: "NA", EUROPE: "EMEA", EU: "EMEA", ASIA: "APAC", "ASIA PACIFIC": "APAC", "LATIN AMERICA": "LATAM", LATAM: "LATAM" }; const n = map[r] ?? v; return { key: slug(n), name: n }; }
    default: return { key: slug(v) || v.toLowerCase(), name: v };
  }
}

/** Person or team, by name shape. */
export function ownerType(raw: string): EntityType { return isTeamName(raw) ? "team" : "person"; }

export class ClaimSink {
  readonly claims: ClaimDraft[] = [];
  constructor(readonly capability: CapabilityId) {}

  /** Assert an entity exists (with optional attributes). Returns its key or null when the value is blank. */
  entity(type: SubjectType, raw: string, locator: Locator, confidence: number, attrs: Record<string, unknown> = {}): string | null {
    if (isBlankish(raw)) return null;
    const { key, name } = keyFor(type, raw);
    if (!key) return null;
    this.claims.push({ capability: this.capability, subjectType: type, subjectKey: key, subjectName: name, predicate: "exists", value: null, locator, confidence });
    for (const [k, v] of Object.entries(attrs)) this.attr(type, key, name, k, v, locator, confidence);
    return key;
  }

  /** Entity with an explicit key (e.g. a stable identifier) and a separate display name. */
  entityKeyed(type: SubjectType, key: string, name: string, locator: Locator, confidence: number): string {
    this.claims.push({ capability: this.capability, subjectType: type, subjectKey: key, subjectName: name, predicate: "exists", value: null, locator, confidence });
    return key;
  }

  attr(type: SubjectType, key: string, name: string | undefined, predicate: string, value: unknown, locator: Locator, confidence: number) {
    if (value === undefined || value === null || (typeof value === "string" && isBlankish(value))) return;
    this.claims.push({ capability: this.capability, subjectType: type, subjectKey: key, subjectName: name, predicate, value: typeof value === "string" ? clean(value) : value, locator, confidence });
  }

  /** Relationship claim source -[rel]-> target. Raw values are normalised by type. */
  rel(srcType: SubjectType, srcRaw: string, rel: string, dstType: SubjectType, dstRaw: string, locator: Locator, confidence: number, value?: unknown) {
    if (isBlankish(srcRaw) || isBlankish(dstRaw)) return;
    const s = keyFor(srcType, srcRaw), d = keyFor(dstType, dstRaw);
    if (!s.key || !d.key || (s.key === d.key && srcType === dstType)) return;
    this.claims.push({ capability: this.capability, subjectType: srcType, subjectKey: s.key, subjectName: s.name, predicate: `rel:${rel}`, objectType: dstType, objectKey: d.key, objectName: d.name, value: value ?? null, locator, confidence });
  }

  relKeys(srcType: SubjectType, srcKey: string, srcName: string, rel: string, dstType: SubjectType, dstKey: string, dstName: string, locator: Locator, confidence: number) {
    this.claims.push({ capability: this.capability, subjectType: srcType, subjectKey: srcKey, subjectName: srcName, predicate: `rel:${rel}`, objectType: dstType, objectKey: dstKey, objectName: dstName, value: null, locator, confidence });
  }
}

/** Confidence for structured (table) vs prose sources. */
export const CONF = { table: 0.9, record: 0.88, prose: 0.6, heuristic: 0.5 } as const;

import type { ExtractInput } from "../types";
import { mapTable, type Field, type Row } from "../fields";
import { tableRole, type TableRole } from "../roles";
import type { ParsedSegment } from "../../ingest/types";

/** Mapped rows of every table in the document with one of the given roles. */
export function roleRows(doc: ExtractInput, roles: TableRole[], fields: Field[]): { role: TableRole; rows: Row[]; map: Partial<Record<Field, string>> }[] {
  return doc.parsed.tables.filter((t) => roles.includes(tableRole(t))).map((t) => {
    const m = mapTable(t, fields);
    return { role: tableRole(t), rows: m.rows, map: m.map };
  });
}
export function hasRole(doc: ExtractInput, ...roles: TableRole[]) { return doc.parsed.tables.some((t) => roles.includes(tableRole(t))); }

/** Prose segments (not table rows / structured records). */
const proseCache = new WeakMap<object, ParsedSegment[]>();
export function prose(doc: ExtractInput): ParsedSegment[] {
  const c = proseCache.get(doc.parsed);
  if (c) return c;
  const pagesWithParas = new Set<number>(), slidesWithParts = new Set<number>();
  for (const p of doc.parsed.segments) {
    const l = p.locator as any;
    if (p.kind === "paragraph" && l.page !== undefined) pagesWithParas.add(l.page);
    if (p.kind !== "slide" && l.slide !== undefined) slidesWithParts.add(l.slide);
  }
  const out = doc.parsed.segments.filter((s) => {
    const l = s.locator as any;
    if (s.kind === "row" || s.kind === "record") return false;
    if (s.kind === "page" && pagesWithParas.has(l.page)) return false;
    if (s.kind === "slide" && slidesWithParts.has(l.slide)) return false;
    return true;
  });
  proseCache.set(doc.parsed, out);
  return out;
}

/** "Global Commerce Portal (GCP)" → { name, alias }. */
export function splitAlias(raw: string): { name: string; alias?: string } {
  const m = clean(raw).match(/^(.*?)\s*\(([A-Z][A-Z0-9]{1,7})\)\s*$/);
  return m ? { name: m[1], alias: m[2] } : { name: clean(raw) };
}

export function multi(raw: string): string[] {
  // Split on separators that are not inside parentheses ("PCS (legacy, decommissioning)" stays one value).
  const out: string[] = [];
  let depth = 0, cur = "";
  const v = clean(raw);
  for (let i = 0; i < v.length; i++) {
    const ch = v[i];
    if (ch === "(" || ch === "[") depth++;
    if ((ch === ")" || ch === "]") && depth > 0) depth--;
    if (depth === 0 && (ch === "," || ch === ";" || ch === "\n" || (ch === "/" && v[i - 1] === " " && v[i + 1] === " "))) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter((s) => s && !isBlankish(s));
}

export const DISPATCHER_ID_RE = /\b((?:disp|dsp|dispatcher)[-_][a-z0-9][a-z0-9-]*[a-z0-9])\b/gi;
/** Non-global variant for .test() (no lastIndex state). */
export const HAS_DISPATCHER_ID = /\b(?:disp|dsp|dispatcher)[-_][a-z0-9][a-z0-9-]*[a-z0-9]\b/i;
/** Dispatcher id from a value like "disp-shared-01", "disp-shared-01.aurelian.example.net" or "dsp-pool-a". */
export function dispatcherId(raw: string): string | null {
  const v = clean(raw).toLowerCase();
  if (isBlankish(v)) return null;
  const first = v.replace(/^[a-z]+:\/\//, "").split(/[.:/\s]/)[0];
  if (/^(disp|dsp|dispatcher)[-_]/.test(first)) return first;
  const m = v.match(/\b((?:disp|dsp)[-_][a-z0-9-]+)/);
  return m ? m[1] : null;
}
