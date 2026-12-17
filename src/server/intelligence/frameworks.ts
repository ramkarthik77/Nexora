// Dynamic frameworks (§9). Any requirements catalogue — a table of control ids + requirement text (optionally with
// section / applicability / evidence columns), one table per section, or a headed document with numbered or lettered
// sections and control ids — becomes a framework version with nested sections and controls. Nothing here knows
// about a specific framework: adding a section or a whole framework needs no code change.
import type { Locator, ParsedDocument, ParsedTable } from "../ingest/types";
import { headerIs, normHeader } from "./fields";
import { looksLikeControlId, tableRole } from "./roles";
import { clean, isBlankish, sha256, slug, stableStringify } from "./normalize";

export interface ParsedSection { code: string; title: string; parent: string | null; ordinal: number }
export interface ParsedControl {
  id: string; title: string; description: string; section: string | null;
  applicability: { platforms?: string[]; environments?: string[]; scope?: string[] };
  evidenceHints: string[]; metadata: Record<string, string>; locator: Locator; ordinal: number;
}
export interface ParsedFramework {
  key: string; name: string; label: string | null; title: string; description: string | null;
  sections: ParsedSection[]; controls: ParsedControl[]; contentHash: string;
}

const SECTION_NAME_RE = /^(?:section|chapter|part|domain|family|area)?\s*([A-Z]|\d{1,3}(?:\.\d{1,3})*)\s*[-–—:.)]\s+(.{2,120})$/i;
const VERSION_RE = /\s*[-–(]?\s*\bv(?:ersion)?\s*\.?\s*(\d+(?:\.\d+){0,2})\)?\s*$/i;

/** "Aurelian Enterprise … Framework v3.2" → { name, label: "v3.2" }. */
export function splitVersion(title: string): { name: string; label: string | null } {
  const t = clean(title).replace(/\.(xlsx|csv|docx|pdf|md|txt|json|xml|html|pptx)$/i, "").replace(/[_]+/g, " ");
  const m = t.match(VERSION_RE);
  return m ? { name: t.slice(0, m.index).trim(), label: `v${m[1]}` } : { name: t, label: null };
}

function sectionFromName(s: string): { code: string; title: string } | null {
  const m = clean(s).match(SECTION_NAME_RE);
  return m ? { code: m[1].toUpperCase() === m[1] || /\d/.test(m[1]) ? m[1] : m[1].toUpperCase(), title: clean(m[2]) } : null;
}

/** Splits a section cell like "1. Governance and Ownership" / "A - Platform" / "Network and Edge". */
function sectionCell(v: string): { code: string; title: string } {
  const p = sectionFromName(v);
  if (p) return p;
  if (/^([A-Z]|\d{1,3}(\.\d{1,3})*)$/.test(v.trim())) return { code: v.trim(), title: "" };
  return { code: slug(v), title: clean(v) };
}

/** Parent section code implied by a control id: "3.4.1" → "3.4"; "AEM-A.1" → "A"; "KCC-NET-01" → null. */
function impliedParent(id: string): string | null {
  const num = id.match(/^(\d{1,3}(?:\.\d{1,3})+)$/);
  if (num) return num[1].split(".").slice(0, -1).join(".");
  const lettered = id.match(/(?:^|[-_ ])([A-Z])\.\d{1,3}$/);
  if (lettered) return lettered[1];
  return null;
}

function colsMatching(t: ParsedTable, re: RegExp) { return t.headers.filter((h) => re.test(normHeader(h))); }

function controlTables(doc: ParsedDocument): ParsedTable[] { return doc.tables.filter((t) => tableRole(t) === "framework"); }

export function looksLikeFramework(doc: ParsedDocument): boolean {
  return controlTables(doc).some((t) => t.rows.length >= 2) || headedControls(doc).controls.length >= 3;
}

function splitApplic(v: string): string[] { return clean(v).split(/\s*[;,/\n]\s*|\s+and\s+/).map((x) => x.trim()).filter((x) => x && !isBlankish(x)); }

/** Headed documents: "3.4 Title" headings and "CTRL-1: text" / "3.4.1 text" requirement lines. */
function headedControls(doc: ParsedDocument): { sections: Map<string, ParsedSection>; controls: ParsedControl[] } {
  const sections = new Map<string, ParsedSection>();
  const controls: ParsedControl[] = [];
  let current: string | null = null;
  for (const s of doc.segments) {
    const text = clean(s.text);
    if (s.kind === "heading") {
      const p = sectionFromName(text);
      if (p) { current = p.code; if (!sections.has(p.code)) sections.set(p.code, { code: p.code, title: p.title, parent: impliedParent(p.code) ?? null, ordinal: sections.size }); }
      continue;
    }
    if (s.kind !== "paragraph") continue;
    const m = text.match(/^(?:[-*•]\s*)?\[?([A-Z]{1,8}(?:-[A-Z]{1,8})?[-.]?\d{1,3}(?:\.\d{1,3}){0,3}|\d{1,3}(?:\.\d{1,3}){1,3})\]?\s*[:.)–-]\s+(.{20,})$/);
    if (!m || !looksLikeControlId(m[1])) continue;
    controls.push({ id: m[1], title: m[2].split(/(?<=[.!?])\s/)[0].slice(0, 160), description: m[2], section: impliedParent(m[1]) ?? current, applicability: {}, evidenceHints: [], metadata: {}, locator: s.locator, ordinal: controls.length });
  }
  return { sections, controls };
}

export function parseFramework(doc: ParsedDocument, fileName: string): ParsedFramework | null {
  const tables = controlTables(doc);
  const sections = new Map<string, ParsedSection>();
  let controls: ParsedControl[] = [];
  const addSection = (code: string, title: string, parent: string | null = null) => {
    const ex = sections.get(code);
    if (ex) { if (!ex.title && title) ex.title = title; return; }
    sections.set(code, { code, title, parent, ordinal: sections.size });
  };
  // Section catalogues (e.g. a "Sections" sheet: section code + title, no control ids).
  for (const t of doc.tables) {
    if (tableRole(t) === "framework") continue;
    const code = t.headers.find((h) => headerIs(h, "section")), title = t.headers.find((h) => headerIs(h, "section_title"));
    if (code && title && tables.length) for (const r of t.rows) { const c = clean(r.values[code]); if (c) addSection(sectionCell(c).code, clean(r.values[title])); }
  }
  for (const t of tables) {
    const H = t.headers;
    const idCol = H.find((h) => headerIs(h, "control_id"))!;
    const reqCol = H.find((h) => headerIs(h, "requirement"));
    const titleCol = H.find((h) => h !== reqCol && h !== idCol && headerIs(h, "control_title"));
    const secCol = H.find((h) => h !== idCol && headerIs(h, "section"));
    const secTitleCol = H.find((h) => headerIs(h, "section_title"));
    const platCols = colsMatching(t, /platform|applies|applicab|technology/);
    const envCols = colsMatching(t, /environment/);
    const scopeCols = colsMatching(t, /scope|in scope/).filter((h) => !platCols.includes(h) && !envCols.includes(h));
    const hintCols = H.filter((h) => headerIs(h, "evidence_hint"));
    const used = new Set([idCol, reqCol, titleCol, secCol, secTitleCol, ...platCols, ...envCols, ...scopeCols, ...hintCols].filter(Boolean) as string[]);
    const tableSection = sectionFromName(t.name);
    if (tableSection && !secCol) addSection(tableSection.code, tableSection.title);
    for (const r of t.rows) {
      const id = clean(r.values[idCol]);
      if (!id || !looksLikeControlId(id)) continue;
      const desc = clean(reqCol ? r.values[reqCol] : "");
      const title = clean(titleCol ? r.values[titleCol] : "") || desc.split(/(?<=[.!?])\s/)[0].slice(0, 160) || id;
      let section: string | null = null;
      if (secCol && clean(r.values[secCol])) { const sc = sectionCell(clean(r.values[secCol])); addSection(sc.code, sc.title || clean(secTitleCol ? r.values[secTitleCol] : "")); section = sc.code; }
      else if (tableSection) section = tableSection.code;
      const implied = impliedParent(id);
      if (implied) {
        if (!section) { section = implied; addSection(implied, ""); }
        else if (implied !== section && implied.startsWith(`${section}.`)) { addSection(implied, "", section); section = implied; }
      }
      const metadata: Record<string, string> = {};
      for (const h of H) if (!used.has(h) && clean(r.values[h])) metadata[h] = clean(r.values[h]);
      const applicability: ParsedControl["applicability"] = {};
      const pl = platCols.flatMap((h) => splitApplic(r.values[h] ?? "")); if (pl.length) applicability.platforms = pl;
      const ev = envCols.flatMap((h) => splitApplic(r.values[h] ?? "")); if (ev.length) applicability.environments = ev;
      const sc = scopeCols.flatMap((h) => splitApplic(r.values[h] ?? "")); if (sc.length) applicability.scope = sc;
      controls.push({ id, title, description: desc || title, section, applicability, evidenceHints: hintCols.flatMap((h) => splitApplic(r.values[h] ?? "")), metadata, locator: r.locator, ordinal: controls.length });
    }
  }
  if (!controls.length) {
    const h = headedControls(doc);
    controls = h.controls;
    for (const s of h.sections.values()) addSection(s.code, s.title, s.parent);
    for (const c of controls) if (c.section && !sections.has(c.section)) addSection(c.section, "");
  }
  if (controls.length < 2) return null;
  // Nest numeric/lettered sections under their parents ("3.4" under "3").
  for (const s of sections.values()) {
    if (s.parent) continue;
    const p = impliedParent(s.code);
    if (p && p !== s.code) { if (!sections.has(p)) addSection(p, ""); s.parent = p; }
  }
  for (const s of sections.values()) if (!s.title) s.title = /^\d|^[A-Z]$/.test(s.code) ? `Section ${s.code}` : s.code;
  const rawTitle = clean(doc.title) || doc.segments.find((s) => s.kind === "heading")?.text || fileName;
  const headTitle = /\.(csv|json|xml)$/i.test(rawTitle) ? fileName : rawTitle;
  const { name, label } = splitVersion(headTitle);
  const fileVer = splitVersion(fileName).label;
  const description = doc.segments.find((s) => s.kind === "paragraph" && s.text.length > 40 && !/^\s*\d/.test(s.text))?.text.slice(0, 500) ?? null;
  const ordered = [...sections.values()].sort((a, b) => a.ordinal - b.ordinal);
  const content = { sections: ordered.map((s) => [s.code, s.title, s.parent]), controls: controls.map((c) => [c.id, c.title, c.description, c.section, c.applicability, c.evidenceHints]) };
  return {
    key: slug(name), name, label: label ?? fileVer, title: headTitle, description, sections: ordered, controls,
    contentHash: sha256(stableStringify(content)),
  };
}
