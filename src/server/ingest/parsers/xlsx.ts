// XLSX parser (exceljs): every worksheet, header-row detection, row locators {sheet,row}.
import ExcelJS from "exceljs";
import type { Parser } from "../types";
import { DocBuilder, cleanText, detectHeaderRow, isBlankRow } from "./util";

const MAX_COLUMNS = 256;

function isoDate(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const iso = d.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.replace(".000Z", "Z");
}

/** Convert an exceljs cell value into display text without evaluating anything. */
export function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return isoDate(value);
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e6) / 1e6);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "object") {
    const v = value as unknown as Record<string, unknown>;
    if (Array.isArray(v.richText)) return (v.richText as { text?: string }[]).map((r) => r.text ?? "").join("");
    if ("formula" in v || "sharedFormula" in v) {
      // Never evaluate formulas: use the cached result only.
      const r = v.result as ExcelJS.CellValue | undefined;
      if (r === undefined || r === null) return "";
      if (typeof r === "object" && r !== null && "error" in (r as object)) return String((r as { error: string }).error);
      return cellToString(r);
    }
    if ("text" in v && "hyperlink" in v) {
      const t = v.text as ExcelJS.CellValue;
      return typeof t === "string" ? t : cellToString(t);
    }
    if ("error" in v) return String(v.error);
  }
  return "";
}

export const parseXlsx: Parser = async (buf) => {
  const b = new DocBuilder("xlsx");
  const wb = new ExcelJS.Workbook();
  // exceljs typing expects ArrayBuffer-like Buffer; pass a copy to avoid aliasing.
  await wb.xlsx.load(Buffer.from(buf) as unknown as ArrayBuffer);
  if (wb.title) b.title = wb.title;
  const sheets: string[] = [];

  wb.eachSheet((ws) => {
    if (b.full) return;
    sheets.push(ws.name);
    if (ws.state && ws.state !== "visible") b.warn(`Sheet "${ws.name}" is ${ws.state}; its content was still extracted.`);
    const rows: { number: number; cells: string[] }[] = [];
    let maxCol = 0;
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      const count = Math.min(row.cellCount, MAX_COLUMNS);
      for (let c = 1; c <= count; c++) cells.push(cleanText(cellToString(row.getCell(c).value)));
      while (cells.length && !cells[cells.length - 1].trim()) cells.pop();
      if (cells.length === 0) return;
      maxCol = Math.max(maxCol, cells.length);
      rows.push({ number: row.number, cells });
    });
    if (ws.columnCount > MAX_COLUMNS) b.warn(`Sheet "${ws.name}" has more than ${MAX_COLUMNS} columns; extra columns were ignored.`);
    if (rows.length === 0) {
      b.warn(`Sheet "${ws.name}" is empty.`);
      return;
    }
    const grid = rows.map((r) => r.cells);
    const h = detectHeaderRow(grid);
    // Rows above the header (titles, notes) become paragraph segments.
    for (let i = 0; i < Math.max(h, 0); i++) {
      const t = rows[i].cells.map((c) => c.trim()).filter(Boolean).join(" ");
      b.addSegment("paragraph", { sheet: ws.name, row: rows[i].number }, t);
      if (!b.title && i === 0 && t.length < 200) b.title = t;
    }
    if (h < 0) {
      for (const r of rows) b.addSegment("paragraph", { sheet: ws.name, row: r.number }, r.cells.filter(Boolean).join(" "));
      return;
    }
    const header = rows[h].cells;
    const dataRows = rows.slice(h + 1).filter((r) => !isBlankRow(r.cells));
    b.addTable(
      ws.name,
      header,
      dataRows.map((r) => ({ locator: { sheet: ws.name, row: r.number }, cells: r.cells })),
    );
    if (dataRows.some((r) => r.cells.length > header.length)) b.warn(`Sheet "${ws.name}" has values beyond the header columns; they were labelled "Column N".`);
  });

  return b.result({ sheets }, "The workbook contains no cell values.");
};
