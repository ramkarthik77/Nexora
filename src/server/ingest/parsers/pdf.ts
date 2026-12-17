// PDF parser (unpdf / pdf.js): per-page text with {page} locators, paragraphs {page, paragraph}
// and best-effort table detection from column-aligned lines {page, table, row}.
import { getDocumentProxy } from "unpdf";
import type { Parser } from "../types";
import { DocBuilder, cleanCell, cleanInline } from "./util";

const MAX_PAGES = 2000;

interface Item { str: string; x: number; y: number; w: number; size: number }
interface Line { y: number; size: number; cells: string[]; text: string }

/** Group positioned text items into lines; split a line into cells on wide horizontal gaps. */
function buildLines(items: Item[]): Line[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: Item[][] = [];
  for (const it of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g[0].y - it.y) <= Math.max(2, g[0].size * 0.35)) g.push(it);
    else groups.push([it]);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    const size = Math.max(...g.map((i) => i.size), 1);
    const cells: string[] = [];
    let cur = "";
    let end = -Infinity;
    for (const it of g) {
      const gap = it.x - end;
      if (cur && gap > size * 1.6) {
        cells.push(cur);
        cur = it.str;
      } else if (cur && gap > size * 0.12 && !cur.endsWith(" ") && !it.str.startsWith(" ")) cur += " " + it.str;
      else cur += it.str;
      end = Math.max(end, it.x + it.w);
    }
    if (cur) cells.push(cur);
    // Pipe-delimited text lines are also treated as cell boundaries.
    const finalCells = cells.length === 1 && (cells[0].match(/\|/g)?.length ?? 0) >= 2
      ? cells[0].split("|").map((c) => c.trim()).filter((c, i, arr) => c !== "" || (i > 0 && i < arr.length - 1))
      : cells.map((c) => c.trim());
    const clean = finalCells.map((c) => cleanCell(c)).filter((c, i, arr) => c !== "" || arr.length > 1);
    return { y: g[0].y, size, cells: clean, text: cells.map((c) => cleanInline(c)).filter(Boolean).join("   ") };
  }).filter((l) => l.text);
}

export const parsePdf: Parser = async (buf) => {
  const b = new DocBuilder("pdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf), { verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false } as never);
  try {
    try {
      const meta = await pdf.getMetadata();
      const info = meta.info as Record<string, unknown> | undefined;
      if (info && typeof info.Title === "string" && info.Title.trim()) b.title = info.Title;
    } catch {
      /* metadata is optional */
    }
    const pages = Math.min(pdf.numPages, MAX_PAGES);
    if (pdf.numPages > MAX_PAGES) b.warn(`Only the first ${MAX_PAGES} of ${pdf.numPages} pages were processed.`);
    let tableNo = 0;
    let detectedTables = 0;
    for (let p = 1; p <= pages && !b.full; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const raw of content.items as unknown[]) {
        const it = raw as { str?: string; transform?: number[]; width?: number; height?: number };
        if (typeof it.str !== "string" || !it.transform) continue;
        if (!it.str.trim()) continue;
        const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
        items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width ?? it.str.length * size * 0.5, size });
      }
      page.cleanup();
      const lines = buildLines(items);
      if (lines.length === 0) continue;
      const pageText = lines.map((l) => l.text).join("\n");
      b.addSegment("page", { page: p }, pageText, undefined, true);

      // Table detection: ≥3 consecutive lines with the same number (≥2) of cells.
      const inTable = new Array<boolean>(lines.length).fill(false);
      let i = 0;
      while (i < lines.length) {
        const n = lines[i].cells.length;
        let j = i;
        if (n >= 2) while (j + 1 < lines.length && lines[j + 1].cells.length === n) j++;
        if (n >= 2 && j - i + 1 >= 3) {
          tableNo++;
          detectedTables++;
          const caption = i > 0 && lines[i - 1].cells.length === 1 && lines[i - 1].text.length < 120 ? lines[i - 1].text : `Page ${p} table ${tableNo}`;
          const header = lines[i].cells;
          const t = tableNo;
          b.addTable(caption, header, lines.slice(i + 1, j + 1).map((l, k) => ({ locator: { page: p, table: t, row: k + 2 }, cells: l.cells })), "row", false);
          for (let k = i; k <= j; k++) inTable[k] = true;
          i = j + 1;
        } else i++;
      }

      // Paragraphs: consecutive non-table lines with normal leading.
      let para: Line[] = [];
      let paraNo = 0;
      const flush = () => {
        if (!para.length) return;
        paraNo++;
        b.addSegment("paragraph", { page: p, paragraph: paraNo }, para.map((l) => l.text).join(" ").replace(/-\s(?=[a-z])/g, ""), undefined, false);
        para = [];
      };
      lines.forEach((l, k) => {
        if (inTable[k]) return flush();
        const prev = para[para.length - 1];
        if (prev && (prev.y - l.y > Math.max(prev.size, l.size) * 1.75 || Math.abs(prev.size - l.size) > 1.5)) flush();
        para.push(l);
      });
      flush();
    }
    if (detectedTables) b.warn(`${detectedTables} table(s) detected heuristically from column-aligned text; verify column alignment against the source.`);
    return b.result({ pages: pdf.numPages }, "The PDF contains no extractable text (it may be a scanned image; OCR requires an approved AI provider).");
  } finally {
    const closable = pdf as unknown as { destroy?: () => Promise<void>; cleanup?: () => Promise<void> };
    try {
      if (typeof closable.destroy === "function") await closable.destroy();
      else if (typeof closable.cleanup === "function") await closable.cleanup();
    } catch {
      /* best effort */
    }
  }
};
