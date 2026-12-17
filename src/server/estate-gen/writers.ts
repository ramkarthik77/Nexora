// Deterministic document writers for the synthetic estate. Every writer produces byte-identical output for
// identical input: Office packages are re-zipped with fixed timestamps and fixed core properties, PDFs use
// fixed creation dates (pdfkit derives the file ID from them).
import zlib from "node:zlib";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import PDFDocument from "pdfkit";
import PptxGenJS from "pptxgenjs";
import {
  AlignmentType, BorderStyle, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType,
} from "docx";

/** Fixed timestamp used for all document metadata and zip entries. */
export const FIXED_DATE = new Date(Date.UTC(2026, 10, 30, 9, 0, 0)); // 2026-11-30T09:00:00Z
const FIXED_ISO = "2026-11-30T09:00:00Z";

export type Cell = string | number | Date | boolean | null | undefined;

/** Re-zip an OOXML package with fixed entry dates and fixed core.xml timestamps. */
export async function normalizeZip(buf: Buffer | Uint8Array): Promise<Buffer> {
  const src = await JSZip.loadAsync(buf);
  const out = new JSZip();
  const names = Object.keys(src.files).filter((n) => !src.files[n].dir);
  // [Content_Types].xml first (OOXML convention), then stable lexical order.
  names.sort((a, b) => (a === "[Content_Types].xml" ? -1 : b === "[Content_Types].xml" ? 1 : a < b ? -1 : a > b ? 1 : 0));
  for (const name of names) {
    let content: string | Uint8Array = await src.files[name].async("uint8array");
    if (/(^|\/)(core|app)\.xml$/.test(name) || name.endsWith(".xml") || name.endsWith(".rels")) {
      let s = Buffer.from(content).toString("utf8");
      s = s
        .replace(/(<dcterms:created[^>]*>)[^<]*(<\/dcterms:created>)/g, `$1${FIXED_ISO}$2`)
        .replace(/(<dcterms:modified[^>]*>)[^<]*(<\/dcterms:modified>)/g, `$1${FIXED_ISO}$2`)
        .replace(/(<cp:lastPrinted>)[^<]*(<\/cp:lastPrinted>)/g, `$1${FIXED_ISO}$2`);
      content = s;
    }
    out.file(name, content, { date: FIXED_DATE, createFolders: false, binary: typeof content !== "string" });
  }
  return out.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 }, platform: "UNIX" });
}

// ───────────────────────────── XLSX ─────────────────────────────

export interface SheetSpec {
  name: string;
  /** Lines written above the header (title, notes). A blank line is written after them. */
  preamble?: string[];
  headers: string[];
  rows: Cell[][];
  widths?: number[];
  state?: "visible" | "hidden";
}

/** Header row number (1-based) for a sheet spec — used to compute ground-truth row locators. */
export function headerRowOf(spec: Pick<SheetSpec, "preamble">): number {
  return spec.preamble?.length ? spec.preamble.length + 2 : 1;
}

export async function xlsx(sheets: SheetSpec[], meta: { title: string; creator: string; company?: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = meta.creator;
  wb.lastModifiedBy = meta.creator;
  wb.title = meta.title;
  wb.company = meta.company ?? "";
  wb.created = FIXED_DATE;
  wb.modified = FIXED_DATE;
  wb.lastPrinted = FIXED_DATE;
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name, { state: s.state ?? "visible" });
    let r = 1;
    if (s.preamble?.length) {
      s.preamble.forEach((line, i) => {
        const cell = ws.getCell(r, 1);
        cell.value = line;
        if (i === 0) cell.font = { bold: true, size: 14 };
        else cell.font = { italic: true, color: { argb: "FF555555" } };
        r++;
      });
      r++; // blank spacer row
    }
    const hr = ws.getRow(r);
    s.headers.forEach((h, i) => {
      const c = hr.getCell(i + 1);
      c.value = h;
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A5F" } };
      c.alignment = { vertical: "middle", wrapText: true };
    });
    ws.views = [{ state: "frozen", ySplit: r, xSplit: 0 }];
    ws.autoFilter = { from: { row: r, column: 1 }, to: { row: r, column: s.headers.length } };
    for (const row of s.rows) {
      r++;
      const xr = ws.getRow(r);
      row.forEach((v, i) => {
        if (v === null || v === undefined || v === "") return;
        const c = xr.getCell(i + 1);
        c.value = v;
        if (v instanceof Date) c.numFmt = "yyyy-mm-dd";
      });
    }
    s.headers.forEach((h, i) => {
      const width = s.widths?.[i] ?? Math.min(48, Math.max(12, h.length + 4, ...s.rows.slice(0, 50).map((row) => String(row[i] ?? "").length + 2)));
      ws.getColumn(i + 1).width = width;
    });
  }
  const raw = await wb.xlsx.writeBuffer();
  return normalizeZip(Buffer.from(raw as ArrayBuffer));
}

/** Parse a "YYYY-MM-DD" string as a UTC date (deterministic). */
export function d(iso: string): Date {
  const [y, m, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

// ───────────────────────────── CSV ─────────────────────────────

export function csv(headers: string[], rows: Cell[][], opts: { delimiter?: string; eol?: string; preamble?: string[] } = {}): Buffer {
  const del = opts.delimiter ?? ",";
  const eol = opts.eol ?? "\r\n";
  const fmt = (v: Cell): string => {
    if (v === null || v === undefined) return "";
    const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    return /["\r\n]/.test(s) || s.includes(del) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [...(opts.preamble ?? []), [headers, ...rows].map((r) => r.map(fmt).join(del))].flat();
  return Buffer.from(lines.join(eol) + eol, "utf8");
}

// ───────────────────────────── DOCX ─────────────────────────────

export type DocBlock =
  | { h: 1 | 2 | 3; text: string }
  | { p: string; bold?: boolean; italic?: boolean }
  | { bullets: string[] }
  | { table: { headers: string[]; rows: string[][] } };

export async function docx(blocks: DocBlock[], meta: { title: string; creator: string; subject?: string }): Promise<Buffer> {
  const HL = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3 } as const;
  const border = { style: BorderStyle.SINGLE, size: 4, color: "8899AA" };
  const children: (Paragraph | Table)[] = [];
  for (const b of blocks) {
    if ("h" in b) children.push(new Paragraph({ text: b.text, heading: HL[b.h] }));
    else if ("p" in b) children.push(new Paragraph({ children: [new TextRun({ text: b.p, bold: b.bold, italics: b.italic })], spacing: { after: 120 } }));
    else if ("bullets" in b) for (const t of b.bullets) children.push(new Paragraph({ text: t, bullet: { level: 0 } }));
    else {
      const { headers, rows } = b.table;
      const mkRow = (cells: string[], header: boolean) =>
        new TableRow({
          tableHeader: header,
          children: cells.map(
            (c) =>
              new TableCell({
                borders: { top: border, bottom: border, left: border, right: border },
                shading: header ? { fill: "1F3A5F", color: "auto" } : undefined,
                children: [new Paragraph({ children: [new TextRun({ text: c, bold: header, color: header ? "FFFFFF" : undefined, size: 18 })] })],
              }),
          ),
        });
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [mkRow(headers, true), ...rows.map((r) => mkRow(r, false))] }));
      children.push(new Paragraph({ text: "" }));
    }
  }
  const doc = new Document({
    creator: meta.creator,
    lastModifiedBy: meta.creator,
    title: meta.title,
    subject: meta.subject,
    revision: 3,
    sections: [{ children }],
    styles: { default: { document: { run: { font: "Calibri", size: 21 } } } },
  });
  void AlignmentType;
  return normalizeZip(await Packer.toBuffer(doc));
}

// ───────────────────────────── PDF ─────────────────────────────

export type PdfBlock =
  | { h: string; size?: number }
  | { p: string }
  | { bullets: string[] }
  | { caption: string }
  | { table: { headers: string[]; rows: string[][]; widths: number[] } };

export interface PdfSpec {
  title: string;
  author: string;
  subject?: string;
  header?: string;
  footer: (page: number, total: number) => string;
  pages: PdfBlock[][];
  /** Encrypt with this user password (used only for negative test fixtures). */
  userPassword?: string;
}

export function pdf(spec: PdfSpec): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      autoFirstPage: false,
      compress: true,
      size: "A4",
      margins: { top: 60, bottom: 60, left: 56, right: 56 },
      info: { Title: spec.title, Author: spec.author, Subject: spec.subject ?? "", Creator: "Document Services", Producer: "Document Services PDF Engine", CreationDate: FIXED_DATE, ModDate: FIXED_DATE },
      ...(spec.userPassword ? { userPassword: spec.userPassword, ownerPassword: spec.userPassword + "-owner", permissions: { printing: "lowResolution" as const } } : {}),
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const total = spec.pages.length;
    const contentWidth = 595.28 - 56 * 2;
    spec.pages.forEach((blocks, idx) => {
      doc.addPage();
      if (spec.header) doc.font("Helvetica").fontSize(8).fillColor("#666666").text(spec.header, 56, 30, { lineBreak: false });
      doc.fillColor("#000000");
      doc.x = 56;
      doc.y = 60;
      for (const b of blocks) {
        if ("h" in b) {
          doc.moveDown(0.6).font("Helvetica-Bold").fontSize(b.size ?? 14).text(b.h, 56, doc.y, { width: contentWidth });
          doc.moveDown(0.4);
        } else if ("p" in b) {
          doc.font("Helvetica").fontSize(10).text(b.p, 56, doc.y, { width: contentWidth, align: "left", lineGap: 2 });
          doc.moveDown(0.8);
        } else if ("caption" in b) {
          doc.moveDown(0.4).font("Helvetica-Bold").fontSize(9).text(b.caption, 56, doc.y, { width: contentWidth });
          doc.moveDown(0.6);
        } else if ("bullets" in b) {
          doc.font("Helvetica").fontSize(10);
          for (const t of b.bullets) {
            doc.text(`•  ${t}`, 66, doc.y, { width: contentWidth - 10, lineGap: 2 });
            doc.moveDown(0.3);
          }
          doc.moveDown(0.6);
        } else {
          const { headers, rows, widths } = b.table;
          const fit = (s: string, w: number, bold: boolean) => {
            doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8);
            let t = s || "—";
            while (t.length > 1 && doc.widthOfString(t) > w - 16) t = t.slice(0, -2) + "…";
            return t;
          };
          const drawRow = (cells: string[], bold: boolean) => {
            const y = doc.y;
            let x = 56;
            cells.forEach((c, i) => {
              doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8).text(fit(c, widths[i], bold), x, y, { lineBreak: false });
              x += widths[i];
            });
            doc.y = y + 13;
          };
          drawRow(headers, true);
          doc.moveTo(56, doc.y - 3).lineTo(56 + widths.reduce((a, c) => a + c, 0), doc.y - 3).lineWidth(0.5).strokeColor("#999999").stroke();
          for (const r of rows) drawRow(r, false);
          doc.x = 56;
          doc.moveDown(1.2);
        }
      }
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font("Helvetica").fontSize(8).fillColor("#666666").text(spec.footer(idx + 1, total), 56, 841.89 - 36, { lineBreak: false });
      doc.page.margins.bottom = bottom;
      doc.fillColor("#000000");
    });
    doc.end();
  });
}

// ───────────────────────────── PPTX ─────────────────────────────

export type SlideSpec =
  | { kind: "title"; title: string; subtitle?: string; notes?: string }
  | { kind: "bullets"; title: string; bullets: string[]; notes?: string }
  | { kind: "table"; title: string; headers: string[]; rows: string[][]; colW?: number[]; fontSize?: number; notes?: string };

export async function pptx(slides: SlideSpec[], meta: { title: string; author: string; company: string }): Promise<Buffer> {
  const pres = new PptxGenJS();
  pres.layout = "LAYOUT_WIDE";
  pres.author = meta.author;
  pres.company = meta.company;
  pres.title = meta.title;
  pres.subject = meta.title;
  pres.revision = "4";
  pres.defineSlideMaster({
    title: "CONTENT",
    background: { color: "FFFFFF" },
    objects: [
      { rect: { x: 0, y: 0, w: "100%", h: 0.12, fill: { color: "1F3A5F" } } },
      { placeholder: { options: { name: "title", type: "title", x: 0.5, y: 0.3, w: 12.3, h: 0.8, fontSize: 26, bold: true, color: "1F3A5F" }, text: "" } },
    ],
  });
  for (const s of slides) {
    const slide = pres.addSlide({ masterName: "CONTENT" });
    if (s.kind === "title") {
      slide.addText(s.title, { placeholder: "title" });
      if (s.subtitle) slide.addText(s.subtitle, { x: 0.5, y: 2.2, w: 12.3, h: 1.2, fontSize: 18, color: "333333" });
    } else if (s.kind === "bullets") {
      slide.addText(s.title, { placeholder: "title" });
      slide.addText(
        s.bullets.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })),
        { x: 0.6, y: 1.4, w: 12.1, h: 5.4, fontSize: 16, valign: "top", color: "222222" },
      );
    } else {
      slide.addText(s.title, { placeholder: "title" });
      const header = s.headers.map((h) => ({ text: h, options: { bold: true, color: "FFFFFF", fill: { color: "1F3A5F" } } }));
      const body = s.rows.map((r) => r.map((c) => ({ text: c })));
      slide.addTable([header, ...body], { x: 0.5, y: 1.3, w: 12.3, colW: s.colW, fontSize: s.fontSize ?? 11, border: { type: "solid", pt: 0.5, color: "8899AA" }, autoPage: false });
    }
    if (s.notes) slide.addNotes(s.notes);
  }
  const out = (await pres.write({ outputType: "nodebuffer" })) as Buffer;
  return normalizeZip(out);
}

// ───────────────────────────── PNG ─────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Render a simple RGB PNG; `pixel(x, y)` returns [r, g, b]. */
export function png(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw[row + 1 + x * 3] = r;
      raw[row + 2 + x * 3] = g;
      raw[row + 3 + x * 3] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Deterministic pseudo-random bytes (xorshift32) for the opaque binary fixture. */
export function pseudoRandomBytes(length: number, seed: number): Buffer {
  const out = Buffer.alloc(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

export function json(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value, null, 2) + "\n", "utf8");
}

export function text(s: string): Buffer {
  return Buffer.from(s.replace(/\r\n/g, "\n"), "utf8");
}
