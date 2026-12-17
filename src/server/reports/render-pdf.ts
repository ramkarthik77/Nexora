// PDF renderer (pdfkit): cover header, metric tiles, severity bars, paginated tables with repeated headers.
import PDFDocument from "pdfkit";
import type { ReportModel, ReportTable, CellValue } from "./model";

// Standard fonts are WinAnsi-encoded; map common Unicode punctuation and drop anything else unsupported.
function t(v: unknown): string {
  return String(v ?? "")
    .replace(/[→⇒]/g, "->").replace(/[←]/g, "<-").replace(/[≥]/g, ">=").replace(/[≤]/g, "<=").replace(/[·•]/g, "·").replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2026\u20AC]/g, "?");
}
const fmt = (v: CellValue, type?: string) => (v == null || v === "" ? "-" : type === "percent" ? `${v}%` : typeof v === "number" ? v.toLocaleString("en-GB") : String(v));
const C = { fg: "#141a26", muted: "#5d6472", subtle: "#8a909b", border: "#e3e6ea", head: "#f3f4f6", accent: "#4f46e5", critical: "#dc2645", high: "#ef5a17", medium: "#b77a09", low: "#1683b3", ok: "#178a59", info: "#7d8390", neutral: "#7d8390" } as const;
const tone = (k?: string) => (C as Record<string, string>)[k ?? ""] ?? C.accent;

export function renderPdf(m: ReportModel): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margins: { top: 48, bottom: 48, left: 44, right: 44 }, bufferPages: true, info: { Title: t(`${m.title} - ${m.workspace}`), Author: "STRATUM", Subject: t(m.subtitle) } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const L = doc.page.margins.left;
    const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const bottom = () => doc.page.height - doc.page.margins.bottom;
    const ensure = (h: number) => { if (doc.y + h > bottom()) doc.addPage(); };

    // Header
    doc.font("Helvetica-Bold").fontSize(8).fillColor(C.subtle).text(t(`STRATUM · ${m.workspace}`.toUpperCase()), L, doc.y, { characterSpacing: 1 });
    doc.moveDown(0.3).font("Helvetica-Bold").fontSize(22).fillColor(C.fg).text(t(m.title));
    doc.moveDown(0.2).font("Helvetica").fontSize(9.5).fillColor(C.muted).text(t(`${m.subtitle} · Generated ${new Date(m.generatedAt).toISOString().replace("T", " ").slice(0, 16)} UTC${m.generatedBy ? ` by ${m.generatedBy}` : ""} · computed from the STRATUM database`));
    for (const n of m.notes) doc.text(t(n));
    doc.moveDown(0.8);

    // Metrics grid
    if (m.metrics.length) {
      const cols = Math.min(4, m.metrics.length);
      const gap = 8, w = (W - gap * (cols - 1)) / cols, h = 52;
      m.metrics.forEach((x, i) => {
        if (i % cols === 0) { ensure(h + gap); if (i) doc.y += gap; }
        const col = i % cols, y = doc.y, xPos = L + col * (w + gap);
        doc.roundedRect(xPos, y, w, h, 6).lineWidth(0.6).strokeColor(C.border).stroke();
        doc.font("Helvetica").fontSize(8.5).fillColor(C.muted).text(t(x.label), xPos + 10, y + 8, { width: w - 20, lineBreak: false, ellipsis: true });
        doc.font("Helvetica-Bold").fontSize(16).fillColor(x.tone && x.tone !== "neutral" ? tone(x.tone) : C.fg).text(t(typeof x.value === "number" ? x.value.toLocaleString("en-GB") : x.value), xPos + 10, y + 21, { width: w - 20, lineBreak: false });
        if (x.hint) doc.font("Helvetica").fontSize(7).fillColor(C.subtle).text(t(x.hint), xPos + 10, y + 40, { width: w - 20, lineBreak: false, ellipsis: true });
        doc.y = y;
        if (col === cols - 1 || i === m.metrics.length - 1) doc.y = y + h;
      });
      doc.x = L; doc.moveDown(1.2);
    }

    const drawTable = (tb: ReportTable) => {
      ensure(60);
      doc.x = L;
      doc.font("Helvetica-Bold").fontSize(10).fillColor(C.fg).text(t(tb.title), L, doc.y, { continued: false });
      doc.font("Helvetica").fontSize(8).fillColor(C.subtle).text(t(`${tb.rows.length} row${tb.rows.length === 1 ? "" : "s"}${tb.truncatedFrom ? ` of ${tb.truncatedFrom}` : ""}`));
      doc.moveDown(0.3);
      if (!tb.rows.length) { doc.font("Helvetica").fontSize(9).fillColor(C.subtle).text("No records."); doc.moveDown(0.8); return; }
      // Column widths proportional to content length (bounded).
      const weights = tb.columns.map((c) => Math.min(40, Math.max(c.label.length, ...tb.rows.slice(0, 200).map((r) => fmt(r[c.key] ?? null, c.type).length)) ) + 4);
      const sum = weights.reduce((a, b) => a + b, 0);
      const widths = weights.map((w) => (w / sum) * W);
      const pad = 4, fs = tb.columns.length > 9 ? 7 : 8;
      const header = () => {
        const hh = Math.max(...tb.columns.map((c, i) => doc.font("Helvetica-Bold").fontSize(fs).heightOfString(t(c.label), { width: widths[i] - pad * 2 }))) + pad * 2;
        const y = doc.y;
        doc.rect(L, y, W, hh).fill(C.head);
        let x = L;
        tb.columns.forEach((c, i) => { doc.font("Helvetica-Bold").fontSize(fs).fillColor(C.muted).text(t(c.label), x + pad, y + pad, { width: widths[i] - pad * 2, align: c.type === "number" || c.type === "percent" ? "right" : "left" }); x += widths[i]; });
        doc.y = y + hh;
      };
      header();
      for (const r of tb.rows) {
        const texts = tb.columns.map((c) => t(fmt(r[c.key] ?? null, c.type)).slice(0, 600));
        const rh = Math.max(...texts.map((s, i) => doc.font("Helvetica").fontSize(fs).heightOfString(s, { width: widths[i] - pad * 2 }))) + pad * 2;
        if (doc.y + rh > bottom()) { doc.addPage(); header(); }
        const y = doc.y;
        let x = L;
        tb.columns.forEach((c, i) => {
          const v = String(r[c.key] ?? "");
          const color = (c.type === "severity" || c.type === "status") && (C as Record<string, string>)[v] ? tone(v) : C.fg;
          doc.font(c.type === "severity" ? "Helvetica-Bold" : "Helvetica").fontSize(fs).fillColor(color).text(texts[i], x + pad, y + pad, { width: widths[i] - pad * 2, align: c.type === "number" || c.type === "percent" ? "right" : "left" });
          x += widths[i];
        });
        doc.moveTo(L, y + rh).lineTo(L + W, y + rh).lineWidth(0.4).strokeColor(C.border).stroke();
        doc.y = y + rh;
      }
      doc.x = L; doc.moveDown(1);
    };

    for (const s of m.sections) {
      ensure(80);
      doc.x = L;
      doc.font("Helvetica-Bold").fontSize(13).fillColor(C.fg).text(t(s.title), L, doc.y);
      if (s.description) doc.font("Helvetica").fontSize(9).fillColor(C.muted).text(t(s.description), { width: W });
      doc.moveDown(0.5);
      if (s.bars) {
        const max = Math.max(1, ...s.bars.items.map((b) => b.value));
        doc.font("Helvetica-Bold").fontSize(9).fillColor(C.muted).text(t(s.bars.title));
        doc.moveDown(0.2);
        for (const b of s.bars.items) {
          ensure(16);
          const y = doc.y;
          doc.font("Helvetica").fontSize(8.5).fillColor(C.fg).text(t(b.label), L, y, { width: 150, lineBreak: false, ellipsis: true });
          doc.roundedRect(L + 156, y + 2, W * 0.5, 7, 3).fill("#eceef1");
          if (b.value) doc.roundedRect(L + 156, y + 2, Math.max(3, (b.value / max) * W * 0.5), 7, 3).fill(tone(b.tone));
          doc.font("Helvetica").fontSize(8.5).fillColor(C.muted).text(String(b.value), L + 162 + W * 0.5, y, { lineBreak: false });
          doc.y = y + 14;
        }
        doc.x = L; doc.moveDown(0.6);
      }
      for (const tb of s.tables ?? []) drawTable(tb);
      for (const b of s.bullets ?? []) doc.font("Helvetica").fontSize(9).fillColor(C.muted).text(t(`• ${b}`), L, doc.y, { width: W });
      doc.moveDown(0.6);
    }
    if (m.citations.length) {
      ensure(80);
      doc.font("Helvetica-Bold").fontSize(13).fillColor(C.fg).text("Source references", L, doc.y);
      doc.moveDown(0.4);
      m.citations.forEach((c, i) => {
        ensure(30);
        doc.font("Helvetica-Bold").fontSize(8.5).fillColor(C.fg).text(t(`${i + 1}. ${c.fileName} - ${c.locatorLabel}`), L, doc.y, { width: W });
        doc.font("Helvetica-Oblique").fontSize(8).fillColor(C.muted).text(t(`"${c.snippet}"`), { width: W });
        doc.moveDown(0.3);
      });
    }
    // Footers with page numbers.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const prevBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const y = doc.page.height - 32;
      doc.font("Helvetica").fontSize(7.5).fillColor(C.subtle);
      doc.text(t(`STRATUM · ${m.title} · ${m.workspace}`), L, y, { width: W / 2, lineBreak: false, height: 10 });
      doc.text(`Page ${i - range.start + 1} of ${range.count}`, L + W / 2, y, { width: W / 2, align: "right", lineBreak: false, height: 10 });
      doc.page.margins.bottom = prevBottom;
    }
    doc.end();
  });
}
