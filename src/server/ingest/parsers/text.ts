// Markdown / plain-text parser: headings (#, setext, numbered/ALL-CAPS for txt), paragraphs and
// markdown pipe tables. Locators {heading, paragraph} and {heading, table, row}.
import type { Parser } from "../types";
import { DocBuilder, cleanInline, cleanText, decodeText, detectHeaderRow } from "./util";

const PIPE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitPipeRow(line: string): string[] {
  let l = line.trim();
  if (l.startsWith("|")) l = l.slice(1);
  if (l.endsWith("|") && !l.endsWith("\\|")) l = l.slice(0, -1);
  return l.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}

function stripInlineMd(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1");
}

function makeParser(format: "md" | "txt"): Parser {
  return async (buf) => {
    const b = new DocBuilder(format);
    const text = cleanText(decodeText(buf));
    if (!text.trim()) return { status: "empty", message: "The file is empty." };
    const lines = text.split("\n");
    let heading: string | undefined;
    let paragraph = 0;
    let table = 0;
    let para: string[] = [];
    let inFence = false;
    const flush = () => {
      const block = para;
      const t = block.join("\n").trim();
      para = [];
      if (!t) return;
      // Configuration-style blocks (dispatcher farms, ini/yaml-ish files): one paragraph per line so that a single
      // rule can be cited precisely.
      if (format === "txt" && isConfigBlock(block)) {
        for (const line of block) {
          if (!line.trim()) continue;
          paragraph++;
          b.addSegment("paragraph", { heading, paragraph }, line.trim());
        }
        return;
      }
      paragraph++;
      b.addSegment("paragraph", { heading, paragraph }, format === "md" ? stripInlineMd(t) : t);
    };
    const setHeading = (h: string) => {
      flush();
      heading = cleanInline(format === "md" ? stripInlineMd(h) : h).slice(0, 300);
      if (!heading) return;
      b.addSegment("heading", { heading }, heading);
      if (!b.title) b.title = heading;
    };

    for (let i = 0; i < lines.length && !b.full; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (format === "md" && /^(```|~~~)/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) {
        para.push(line);
        continue;
      }
      const atx = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
      // In plain text, "#" lines are often comments: only isolated ones with words count as headings.
      const atxOk = atx && (format === "md" || ((i === 0 || !lines[i - 1].trim()) && (i + 1 >= lines.length || !lines[i + 1].trim()) && /[A-Za-z]{2,}/.test(atx[2])));
      if (atx && atxOk) {
        setHeading(atx[2]);
        continue;
      }
      // Setext headings (=== / ---) under a single text line.
      if (para.length === 1 && /^(=+|-+)\s*$/.test(trimmed) && trimmed.length >= 3) {
        const h = para[0];
        para = [];
        setHeading(h);
        continue;
      }
      if (format === "txt" && !para.length && trimmed && isTxtHeading(trimmed, lines[i + 1])) {
        setHeading(trimmed.replace(/^[=#\-\s]+|[=#\-\s:]+$/g, ""));
        continue;
      }
      // Pipe table: header line + separator line.
      if (trimmed.includes("|") && i + 1 < lines.length && PIPE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
        flush();
        table++;
        const header = splitPipeRow(trimmed);
        const rows: { locator: { heading?: string; table: number; row: number }; cells: string[] }[] = [];
        let j = i + 2;
        let r = 2;
        while (j < lines.length && lines[j].trim().includes("|") && lines[j].trim() !== "") {
          rows.push({ locator: { heading, table, row: r }, cells: splitPipeRow(lines[j]).map((c) => (format === "md" ? stripInlineMd(c) : c)) });
          j++;
          r++;
        }
        b.addTable(heading ?? `Table ${table}`, header.map((h) => (format === "md" ? stripInlineMd(h) : h)), rows);
        i = j - 1;
        continue;
      }
      // Plain-text pipe/aligned tables without a markdown separator (≥3 consecutive pipe rows).
      if (format === "txt" && (trimmed.match(/\|/g)?.length ?? 0) >= 2 && !para.length) {
        let j = i;
        const block: string[][] = [];
        while (j < lines.length && (lines[j].trim().match(/\|/g)?.length ?? 0) >= 2) {
          if (!PIPE_SEP.test(lines[j]) && !/^[\s|+=-]+$/.test(lines[j])) block.push(splitPipeRow(lines[j]));
          j++;
        }
        if (block.length >= 3) {
          table++;
          const h = Math.max(detectHeaderRow(block), 0);
          b.addTable(heading ?? `Table ${table}`, block[h], block.slice(h + 1).map((cells, k) => ({ locator: { heading, table, row: k + 2 }, cells })));
          i = j - 1;
          continue;
        }
      }
      if (!trimmed) {
        flush();
        continue;
      }
      // List items are separate paragraphs.
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line) && para.length) flush();
      para.push(line.replace(/\s+$/, ""));
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line) && format === "md") flush();
    }
    flush();
    return b.result({}, "The file contains no text.");
  };
}

function isConfigBlock(lines: string[]): boolean {
  const nonBlank = lines.filter((l) => l.trim());
  if (nonBlank.length < 4) return false;
  const configish = nonBlank.filter((l) => /[{}]\s*$|^\s*[/#;]|^\s*[\w.$/-]+\s*[:=]\s*\S|^\s*"[^"]*"\s*$/.test(l)).length;
  return configish / nonBlank.length >= 0.6;
}

function isTxtHeading(line: string, next: string | undefined): boolean {
  if (line.length > 100) return false;
  if (/^(={2,}|#{2,}|-{2,})\s*\S.*\S\s*(={2,}|#{2,}|-{2,})?$/.test(line) && /[A-Za-z]/.test(line)) return true;
  const nextBlank = next === undefined || !next.trim();
  if (!nextBlank) return false;
  if (/^\d+(\.\d+)*\.?\s+[A-Z][^.!?]*$/.test(line) && line.split(/\s+/).length <= 12) return true;
  return /^[A-Z0-9][A-Z0-9 &/()\-:,]{3,}$/.test(line) && /[A-Z]{3,}/.test(line);
}

export const parseMarkdown = makeParser("md");
export const parseText = makeParser("txt");
