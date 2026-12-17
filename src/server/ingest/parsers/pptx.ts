// PPTX parser (jszip): slides in numeric order, text per shape {slide, shape}, tables (a:tbl) → ParsedTable
// with {slide, shape, row}, speaker notes as paragraphs. XML is scanned as text — nothing is executed.
import JSZip from "jszip";
import type { Parser } from "../types";
import { DocBuilder, cleanCell, cleanInline, decodeXmlEntities, detectHeaderRow } from "./util";

const MAX_SLIDES = 2000;
const MAX_XML_BYTES = 20 * 1024 * 1024;

function paragraphs(xml: string): string[] {
  const out: string[] = [];
  const re = /<a:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/a:p>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const body = m[1] ?? "";
    const text = body
      .replace(/<a:br\b[^>]*\/>/g, "\n")
      .replace(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<[^>]+>/g, (_all, t?: string) => (t !== undefined ? decodeXmlEntities(t) : ""));
    const clean = text.replace(/[ \t]+/g, " ").trim();
    if (clean) out.push(clean);
  }
  return out;
}

function tables(xml: string): string[][][] {
  const result: string[][][] = [];
  for (const tbl of xml.match(/<a:tbl\b[\s\S]*?<\/a:tbl>/g) ?? []) {
    const rows: string[][] = [];
    for (const tr of tbl.match(/<a:tr\b[\s\S]*?<\/a:tr>/g) ?? []) {
      const cells: string[] = [];
      for (const tc of tr.match(/<a:tc\b[\s\S]*?<\/a:tc>|<a:tc\b[^>]*\/>/g) ?? []) cells.push(cleanCell(paragraphs(tc).join("\n")));
      rows.push(cells);
    }
    if (rows.length) result.push(rows);
  }
  return result;
}

export const parsePptx: Parser = async (buf) => {
  const b = new DocBuilder("pptx");
  const zip = await JSZip.loadAsync(buf);
  if (!zip.file("ppt/presentation.xml")) throw new Error("ppt/presentation.xml is missing — not a PowerPoint package");
  const slideFiles = Object.keys(zip.files)
    .map((name) => ({ name, m: /^ppt\/slides\/slide(\d+)\.xml$/.exec(name) }))
    .filter((f): f is { name: string; m: RegExpExecArray } => !!f.m)
    .map((f) => ({ name: f.name, no: parseInt(f.m[1], 10) }))
    .sort((a, b) => a.no - b.no);
  if (slideFiles.length > MAX_SLIDES) b.warn(`Only the first ${MAX_SLIDES} slides were processed.`);

  const core = await zip.file("docProps/core.xml")?.async("string");
  const coreTitle = core && /<dc:title>([\s\S]*?)<\/dc:title>/.exec(core)?.[1];
  if (coreTitle) b.title = decodeXmlEntities(coreTitle);

  let tableCount = 0;
  let slideNo = 0;
  for (const sf of slideFiles.slice(0, MAX_SLIDES)) {
    if (b.full) break;
    slideNo++; // 1-based presentation order
    const file = zip.file(sf.name)!;
    const xml = await file.async("string");
    if (xml.length > MAX_XML_BYTES) {
      b.warn(`Slide ${slideNo} XML exceeds ${MAX_XML_BYTES} bytes and was skipped.`);
      continue;
    }
    if (/<p:sld\b[^>]*\bshow="0"/.test(xml)) b.warn(`Slide ${slideNo} is hidden; its content was still extracted.`);
    const shapes = xml.match(/<p:sp\b[\s\S]*?<\/p:sp>|<p:graphicFrame\b[\s\S]*?<\/p:graphicFrame>/g) ?? [];
    const slideText: string[] = [];
    let slideTitle: string | undefined;
    const pending: { shape: number; rows: string[][] }[] = [];
    shapes.forEach((shapeXml, idx) => {
      const shape = idx + 1;
      if (shapeXml.startsWith("<p:graphicFrame")) {
        for (const rows of tables(shapeXml)) {
          pending.push({ shape, rows });
          slideText.push(rows.map((r) => r.join(" | ")).join("\n"));
        }
        return;
      }
      const paras = paragraphs(shapeXml);
      if (!paras.length) return;
      const isTitle = /<p:ph\b[^>]*type="(?:title|ctrTitle)"/.test(shapeXml);
      if (isTitle && !slideTitle) slideTitle = cleanInline(paras.join(" "));
      slideText.push(paras.join("\n"));
      for (const p of paras) b.addSegment(isTitle ? "heading" : "paragraph", { slide: slideNo, shape }, p, undefined, false);
    });
    if (!b.title && slideNo === 1 && slideTitle) b.title = slideTitle;
    b.addSegment("slide", { slide: slideNo }, slideText.join("\n"));
    for (const t of pending) {
      tableCount++;
      const h = Math.max(detectHeaderRow(t.rows), 0);
      const name = slideTitle ? `${slideTitle}` : `Slide ${slideNo} table`;
      b.addTable(name, t.rows[h], t.rows.slice(h + 1).map((cells, k) => ({ locator: { slide: slideNo, shape: t.shape, row: h + k + 2 }, cells })), "row", false);
    }

    // Speaker notes (via the slide's relationships).
    const rels = await zip.file(`ppt/slides/_rels/slide${sf.no}.xml.rels`)?.async("string");
    const notesTarget = rels && /Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/.exec(rels)?.[1];
    const notesXml = notesTarget ? await zip.file(`ppt/notesSlides/${notesTarget}`)?.async("string") : undefined;
    if (notesXml) {
      const body = (notesXml.match(/<p:sp\b[\s\S]*?<\/p:sp>/g) ?? []).filter((s) => /<p:ph\b[^>]*type="body"/.test(s));
      const notes = body.flatMap(paragraphs).join("\n");
      if (notes) b.addSegment("paragraph", { slide: slideNo }, `Speaker notes: ${notes}`);
    }
  }
  if (tableCount === 0 && slideFiles.length === 0) b.warn("The presentation has no slides.");
  return b.result({ slides: slideFiles.length }, "The presentation contains no text.");
};
