// Contract between format-specific parsers and the intelligence engine.

export type Locator =
  | { sheet: string; row: number; table?: string }      // spreadsheet / csv (row is 1-based, header row included)
  | { page: number; paragraph?: number; table?: number; row?: number }
  | { slide: number; shape?: number; row?: number }      // row: 1-based table row (header = 1) within a slide table
  | { heading?: string; paragraph?: number; table?: number; row?: number }  // docx / md / html / txt
  | { path: string };                                    // json / xml path, e.g. $.rules[3]

export interface ParsedSegment {
  kind: "row" | "paragraph" | "heading" | "slide" | "page" | "record";
  locator: Locator;
  text: string;
  /** For table rows/records: normalized header → cell value. */
  data?: Record<string, string>;
}

export interface ParsedTable {
  name: string;                 // sheet name, table caption, nearest heading or json path
  headers: string[];
  /** Original header text as found in the document, when it differs from the normalized `headers`. */
  originalHeaders?: string[];
  rows: { locator: Locator; values: Record<string, string> }[];
}

export interface ParsedDocument {
  format: string;
  title?: string;
  segments: ParsedSegment[];
  tables: ParsedTable[];
  /** Plain text of the whole document (bounded). */
  text: string;
  summary: { pages?: number; sheets?: string[]; slides?: number; tables: number; segments: number; warnings: string[] };
}

export type ParseResult =
  | { status: "parsed"; doc: ParsedDocument }
  | { status: "unsupported" | "encrypted" | "unreadable" | "empty"; message: string };

export type Parser = (buf: Buffer, fileName: string) => Promise<ParseResult>;
