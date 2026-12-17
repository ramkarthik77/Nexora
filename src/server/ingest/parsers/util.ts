// Shared helpers for format-specific parsers: sanitisation, header normalisation,
// header-row detection and a bounded document builder.
import type { Locator, ParseResult, ParsedDocument, ParsedSegment, ParsedTable } from "../types";

export const LIMITS = {
  /** Hard cap on input size; larger files are rejected as unreadable. */
  maxInputBytes: 150 * 1024 * 1024,
  /** Cap on the plain-text representation of a document (characters). */
  maxTextChars: 2_000_000,
  /** Cap on segments per document. */
  maxSegments: 50_000,
  /** Cap on rows per table. */
  maxTableRows: 50_000,
  /** Cap on a single cell / paragraph (characters). */
  maxCellChars: 20_000,
  /** Cap on recursion depth for json / xml walks. */
  maxDepth: 64,
  /** Cap on warnings recorded per document. */
  maxWarnings: 50,
  /** Parser wall-clock timeout (ms). */
  timeoutMs: 90_000,
} as const;

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\uFEFF]/g;

/** Strip NUL / control characters (keeping tab and newline) and normalise line endings. */
export function cleanText(input: unknown): string {
  if (input === null || input === undefined) return "";
  const s = typeof input === "string" ? input : String(input);
  return s.replace(/\r\n?/g, "\n").replace(CONTROL_RE, "").replace(/\u00A0/g, " ");
}

/** Clean, trim and collapse internal whitespace to single spaces. */
export function cleanInline(input: unknown): string {
  return cleanText(input).replace(/\s+/g, " ").trim();
}

/** Clean a cell value: keep it single-line, bounded. */
export function cleanCell(input: unknown): string {
  const s = cleanText(input).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return s.length > LIMITS.maxCellChars ? s.slice(0, LIMITS.maxCellChars) + "…" : s;
}

/** Normalise a header: trim, collapse whitespace, remove trailing colons. */
export function normalizeHeader(h: unknown): string {
  return cleanInline(h).replace(/\s*:\s*$/, "");
}

/** Normalise a full header row, filling blanks and de-duplicating repeated names. */
export function normalizeHeaders(original: string[]): string[] {
  const seen = new Map<string, number>();
  return original.map((h, i) => {
    let name = normalizeHeader(h) || `Column ${i + 1}`;
    const key = name.toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n > 1) name = `${name} (${n})`;
    return name;
  });
}

const NUMERICISH = /^[\s$€£¥%+\-.,:/()\d]+$/;
const DATEISH = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?(?:Z)?$/;

/** True when a cell looks like a label (text) rather than a number / date. */
export function isTextual(cell: string): boolean {
  const c = cell.trim();
  if (!c) return false;
  if (NUMERICISH.test(c) || DATEISH.test(c)) return false;
  if (/^(true|false|yes|no)$/i.test(c)) return false;
  return /[A-Za-z\u00C0-\uFFFF]/.test(c);
}

/**
 * Find the header row: the first row (within the first `scan` rows) that has at
 * least two non-empty cells, most of which are textual. Returns -1 when none.
 */
export function detectHeaderRow(rows: string[][], scan = 40): number {
  const limit = Math.min(rows.length, scan);
  for (let i = 0; i < limit; i++) {
    const cells = rows[i].map((c) => (c ?? "").trim()).filter(Boolean);
    if (cells.length < 2) continue;
    const textual = cells.filter(isTextual).length;
    if (textual / cells.length >= 0.6 && new Set(cells.map((c) => c.toLowerCase())).size === cells.length) return i;
  }
  for (let i = 0; i < limit; i++) if (rows[i].filter((c) => (c ?? "").trim()).length >= 2) return i;
  return -1;
}

export function isBlankRow(row: string[]): boolean {
  return row.every((c) => !(c ?? "").trim());
}

/** Render a record as "Header: value; Header2: value2" (skipping blanks). */
export function rowText(values: Record<string, string>): string {
  return Object.entries(values)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
}

export function baseName(fileName: string): string {
  const parts = fileName.split(/[\\/]/);
  return parts[parts.length - 1] || fileName;
}

export function extOf(fileName: string): string {
  const b = baseName(fileName).toLowerCase();
  const i = b.lastIndexOf(".");
  return i > 0 ? b.slice(i + 1) : "";
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Decode the XML predefined entities and numeric character references. */
export function decodeXmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, ent: string) => {
    if (ent[0] === "#") {
      const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "";
      try {
        return String.fromCodePoint(code);
      } catch {
        return "";
      }
    }
    return NAMED_ENTITIES[ent] ?? m;
  });
}

/** Bounded accumulator used by every parser to build a ParsedDocument. */
export class DocBuilder {
  readonly segments: ParsedSegment[] = [];
  readonly tables: ParsedTable[] = [];
  readonly warnings: string[] = [];
  private textParts: string[] = [];
  private textLen = 0;
  private textTruncated = false;
  private segmentsTruncated = false;
  title?: string;

  constructor(readonly format: string) {}

  warn(message: string): void {
    if (this.warnings.includes(message)) return;
    if (this.warnings.length < LIMITS.maxWarnings) this.warnings.push(message);
    else if (this.warnings.length === LIMITS.maxWarnings) this.warnings.push("Further warnings suppressed.");
  }

  get full(): boolean {
    return this.segments.length >= LIMITS.maxSegments;
  }

  appendText(text: string): void {
    if (!text || this.textTruncated) return;
    const remaining = LIMITS.maxTextChars - this.textLen;
    if (text.length + 1 > remaining) {
      this.textParts.push(text.slice(0, Math.max(0, remaining - 1)));
      this.textLen = LIMITS.maxTextChars;
      this.textTruncated = true;
      this.warn(`Document text truncated at ${LIMITS.maxTextChars.toLocaleString("en-US")} characters.`);
      return;
    }
    this.textParts.push(text);
    this.textLen += text.length + 1;
  }

  addSegment(kind: ParsedSegment["kind"], locator: Locator, text: string, data?: Record<string, string>, appendToText = true): boolean {
    const t = cleanText(text).trim();
    if (!t && !data) return false;
    if (appendToText) this.appendText(t);
    if (this.segments.length >= LIMITS.maxSegments) {
      if (!this.segmentsTruncated) {
        this.segmentsTruncated = true;
        this.warn(`Segment limit of ${LIMITS.maxSegments.toLocaleString("en-US")} reached; remaining content was not segmented.`);
      }
      return false;
    }
    const bounded = t.length > LIMITS.maxCellChars * 2 ? t.slice(0, LIMITS.maxCellChars * 2) + "…" : t;
    this.segments.push(data ? { kind, locator, text: bounded, data } : { kind, locator, text: bounded });
    return true;
  }

  /**
   * Add a table. `rows` cells are positionally aligned with `originalHeaders`.
   * Each non-blank row also becomes a "row" segment carrying its data.
   */
  addTable(name: string, originalHeaders: string[], rows: { locator: Locator; cells: string[] }[], kind: ParsedSegment["kind"] = "row", appendToText = true): ParsedTable | null {
    const width = Math.max(originalHeaders.length, ...rows.map((r) => r.cells.length), 0);
    if (width === 0) return null;
    const originals = Array.from({ length: width }, (_, i) => cleanText(originalHeaders[i] ?? "").replace(/\n/g, " "));
    const headers = normalizeHeaders(originals);
    const table: ParsedTable = { name: cleanInline(name) || `Table ${this.tables.length + 1}`, headers, rows: [] };
    if (originals.some((o, i) => o !== headers[i])) table.originalHeaders = originals;
    // Header line contributes to text so the table is searchable.
    if (appendToText) this.appendText(headers.join(" | "));
    let truncated = false;
    for (const r of rows) {
      if (isBlankRow(r.cells)) continue;
      if (table.rows.length >= LIMITS.maxTableRows) {
        truncated = true;
        break;
      }
      const values: Record<string, string> = {};
      headers.forEach((h, i) => (values[h] = cleanCell(r.cells[i] ?? "")));
      table.rows.push({ locator: r.locator, values });
      this.addSegment(kind, r.locator, rowText(values), values, appendToText);
    }
    if (truncated) this.warn(`Table "${table.name}" truncated at ${LIMITS.maxTableRows.toLocaleString("en-US")} rows.`);
    this.tables.push(table);
    return table;
  }

  get textLength(): number {
    return this.textLen;
  }

  build(extra: Partial<Omit<ParsedDocument["summary"], "tables" | "segments" | "warnings">> = {}): ParsedDocument {
    return {
      format: this.format,
      ...(this.title ? { title: cleanInline(this.title).slice(0, 300) } : {}),
      segments: this.segments,
      tables: this.tables,
      text: this.textParts.join("\n"),
      summary: { ...extra, tables: this.tables.length, segments: this.segments.length, warnings: this.warnings },
    };
  }

  /** Build and wrap in a ParseResult, returning "empty" when nothing was extracted. */
  result(extra: Partial<Omit<ParsedDocument["summary"], "tables" | "segments" | "warnings">> = {}, emptyMessage?: string): ParseResult {
    const doc = this.build(extra);
    if (doc.segments.length === 0 && !doc.text.trim()) {
      return { status: "empty", message: emptyMessage ?? "The document contains no extractable text." };
    }
    return { status: "parsed", doc };
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return cleanInline(err.message).slice(0, 300) || err.name;
  return cleanInline(String(err)).slice(0, 300);
}

/** Decode bytes as UTF-8 (or UTF-16 with BOM), stripping a BOM. */
export function decodeText(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf.subarray(2));
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf.subarray(2));
  const start = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0;
  return new TextDecoder("utf-8").decode(buf.subarray(start));
}
