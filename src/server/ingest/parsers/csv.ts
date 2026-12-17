// CSV / TSV parser (papaparse). Locator {sheet:<file name>, row} — row is 1-based record number, header included.
import Papa from "papaparse";
import type { Parser } from "../types";
import { DocBuilder, baseName, cleanText, decodeText, detectHeaderRow, extOf, isBlankRow } from "./util";

export const parseCsv: Parser = async (buf, fileName) => {
  const b = new DocBuilder("csv");
  const sheet = baseName(fileName);
  const text = decodeText(buf);
  if (!text.trim()) return { status: "empty", message: "The CSV file is empty." };
  const parsed = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: false,
    delimiter: extOf(fileName) === "tsv" ? "\t" : "",
    delimitersToGuess: [",", ";", "\t", "|"],
  });
  const errs = parsed.errors.filter((e) => e.code !== "UndetectableDelimiter");
  if (errs.length) {
    b.warn(`${errs.length} CSV syntax issue(s), e.g. row ${(errs[0].row ?? 0) + 1}: ${errs[0].message}`);
  }
  const all = parsed.data.map((r) => (Array.isArray(r) ? r.map((c) => cleanText(c)) : []));
  const rows = all.map((cells, i) => ({ number: i + 1, cells })).filter((r) => !isBlankRow(r.cells));
  if (rows.length === 0) return { status: "empty", message: "The CSV file contains no values." };
  const h = detectHeaderRow(rows.map((r) => r.cells));
  if (h < 0) {
    for (const r of rows) b.addSegment("paragraph", { sheet, row: r.number }, r.cells.filter(Boolean).join(" "));
    return b.result({ sheets: [sheet] });
  }
  for (let i = 0; i < h; i++) b.addSegment("paragraph", { sheet, row: rows[i].number }, rows[i].cells.filter(Boolean).join(" "));
  const header = rows[h].cells;
  b.title = sheet;
  b.addTable(
    sheet,
    header,
    rows.slice(h + 1).map((r) => ({ locator: { sheet, row: r.number }, cells: r.cells })),
  );
  return b.result({ sheets: [sheet] });
};
