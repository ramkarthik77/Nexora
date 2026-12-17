// HTML parser (node-html-parser): headings, paragraphs and <table>s with heading context.
// Also used by the DOCX parser (mammoth → HTML). Scripts, styles and embedded objects are stripped, never executed.
import { parse as parseHtmlDom, HTMLElement, Node, NodeType } from "node-html-parser";
import type { Parser } from "../types";
import { DocBuilder, cleanCell, cleanInline, decodeText, detectHeaderRow, isBlankRow } from "./util";

const STRIP = ["script", "style", "noscript", "template", "iframe", "object", "embed", "svg", "canvas", "head > meta", "link"];
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const LEAF_BLOCKS = new Set(["p", "li", "pre", "blockquote", "dt", "dd", "figcaption", "address", "summary", "label", "caption", "legend"]);
const CONTAINERS = new Set(["html", "body", "div", "section", "article", "main", "header", "footer", "nav", "aside", "ul", "ol", "dl", "figure", "form", "fieldset", "details", "center", "span", "font", "tbody"]);

interface WalkState {
  heading?: string;
  paragraph: number;
  table: number;
}

/** Text of an element with block-ish line breaks preserved. */
function elementText(el: HTMLElement): string {
  const parts: string[] = [];
  const visit = (n: Node) => {
    if (n.nodeType === NodeType.TEXT_NODE) parts.push(n.text);
    else if (n instanceof HTMLElement) {
      const tag = n.tagName?.toLowerCase();
      if (tag === "br") parts.push("\n");
      n.childNodes.forEach(visit);
      if (tag && (LEAF_BLOCKS.has(tag) || tag === "div" || tag === "tr")) parts.push("\n");
    }
  };
  visit(el);
  return parts.join("").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

/** Collect <tr> rows of this table only (not nested tables). */
function tableRows(table: HTMLElement): HTMLElement[] {
  const rows: HTMLElement[] = [];
  const visit = (el: HTMLElement) => {
    for (const c of el.childNodes) {
      if (!(c instanceof HTMLElement)) continue;
      const tag = c.tagName?.toLowerCase();
      if (tag === "tr") rows.push(c);
      else if (tag === "thead" || tag === "tbody" || tag === "tfoot") visit(c);
    }
  };
  visit(table);
  return rows;
}

function rowCells(tr: HTMLElement): { cells: string[]; th: boolean } {
  const cells: string[] = [];
  let thCount = 0;
  let count = 0;
  for (const c of tr.childNodes) {
    if (!(c instanceof HTMLElement)) continue;
    const tag = c.tagName?.toLowerCase();
    if (tag !== "td" && tag !== "th") continue;
    count++;
    if (tag === "th") thCount++;
    const text = cleanCell(elementText(c));
    const span = Math.min(Math.max(parseInt(c.getAttribute("colspan") ?? "1", 10) || 1, 1), 50);
    cells.push(text);
    for (let i = 1; i < span; i++) cells.push(text);
  }
  return { cells, th: count > 0 && thCount === count };
}

function walkTable(el: HTMLElement, b: DocBuilder, st: WalkState): void {
  st.table++;
  const tableNo = st.table;
  const caption = el.childNodes.find((c) => c instanceof HTMLElement && c.tagName?.toLowerCase() === "caption") as HTMLElement | undefined;
  const rows = tableRows(el).map(rowCells);
  if (rows.length === 0) return;
  let h = rows.findIndex((r) => r.th);
  if (h < 0 || h > 5) h = detectHeaderRow(rows.map((r) => r.cells));
  const mk = (i: number) => ({ heading: st.heading, table: tableNo, row: i + 1 });
  if (h < 0 || rows.length < 2) {
    // Layout table or single row: treat as paragraphs.
    rows.forEach((r, i) => b.addSegment("paragraph", mk(i), r.cells.filter(Boolean).join(" | ")));
    return;
  }
  for (let i = 0; i < h; i++) b.addSegment("paragraph", mk(i), rows[i].cells.filter(Boolean).join(" "));
  const name = (caption && cleanInline(elementText(caption))) || st.heading || `Table ${tableNo}`;
  b.addTable(
    name,
    rows[h].cells,
    rows.slice(h + 1).map((r, j) => ({ locator: mk(h + 1 + j), cells: r.cells })).filter((r) => !isBlankRow(r.cells)),
  );
}

function walk(node: Node, b: DocBuilder, st: WalkState, depth: number): void {
  if (b.full || depth > 200) return;
  if (node.nodeType === NodeType.TEXT_NODE) {
    const t = cleanInline(node.text);
    if (t) {
      st.paragraph++;
      b.addSegment("paragraph", { heading: st.heading, paragraph: st.paragraph }, t);
    }
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  const tag = node.tagName?.toLowerCase() ?? "";
  if (HEADINGS.has(tag)) {
    const t = cleanInline(elementText(node));
    if (!t) return;
    st.heading = t.slice(0, 300);
    b.addSegment("heading", { heading: st.heading }, t);
    if (!b.title && (tag === "h1" || tag === "h2")) b.title = t;
    return;
  }
  if (tag === "table") return walkTable(node, b, st);
  if (tag === "caption") return;
  if (LEAF_BLOCKS.has(tag) && !node.querySelector("table")) {
    const t = elementText(node);
    if (t) {
      st.paragraph++;
      b.addSegment("paragraph", { heading: st.heading, paragraph: st.paragraph }, tag === "li" ? `• ${t}` : t);
    }
    return;
  }
  if (tag === "img") {
    const alt = cleanInline(node.getAttribute("alt") ?? "");
    if (alt) {
      st.paragraph++;
      b.addSegment("paragraph", { heading: st.heading, paragraph: st.paragraph }, `[Image: ${alt}]`);
    }
    b.warn("Embedded images were not analysed (image understanding requires an approved AI provider).");
    return;
  }
  // Containers (and unknown inline elements at block level): descend, grouping inline runs.
  const inlineRun: string[] = [];
  const flush = () => {
    const t = cleanInline(inlineRun.join(" "));
    inlineRun.length = 0;
    if (t) {
      st.paragraph++;
      b.addSegment("paragraph", { heading: st.heading, paragraph: st.paragraph }, t);
    }
  };
  for (const c of node.childNodes) {
    if (c.nodeType === NodeType.TEXT_NODE) {
      inlineRun.push(c.text);
      continue;
    }
    if (!(c instanceof HTMLElement)) continue;
    const ct = c.tagName?.toLowerCase() ?? "";
    const isBlock = HEADINGS.has(ct) || LEAF_BLOCKS.has(ct) || ct === "table" || (CONTAINERS.has(ct) && ct !== "span" && ct !== "font") || ct === "img" || ct === "hr";
    if (!isBlock) {
      inlineRun.push(ct === "br" ? "\n" : c.text);
      continue;
    }
    flush();
    walk(c, b, st, depth + 1);
  }
  flush();
}

/** Parse an HTML string into the builder. */
export function walkHtml(html: string, b: DocBuilder): void {
  const root = parseHtmlDom(html, { comment: false, lowerCaseTagName: true, blockTextElements: { pre: true } });
  for (const sel of STRIP) root.querySelectorAll(sel).forEach((n) => n.remove());
  const title = root.querySelector("title");
  if (title) {
    const t = cleanInline(title.text);
    if (t) b.title = t;
    title.remove();
  }
  const body = root.querySelector("body") ?? root;
  walk(body, b, { paragraph: 0, table: 0 }, 0);
}

export const parseHtml: Parser = async (buf) => {
  const b = new DocBuilder("html");
  const html = decodeText(buf);
  if (/<(script|iframe|object|embed)\b/i.test(html)) b.warn("Active content (scripts / embedded objects) was removed and not executed.");
  walkHtml(html, b);
  return b.result({}, "The HTML document contains no visible text.");
};
