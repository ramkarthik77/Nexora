// JSON parser: arrays of objects → tables named by JSON path; scalar leaves → records with {path}.
// Supports newline-delimited JSON as a fallback. Content is parsed as data only (JSON.parse).
import type { Parser } from "../types";
import { DocBuilder, decodeText, errorMessage } from "./util";
import { walkTree } from "./tree";

export const parseJson: Parser = async (buf) => {
  const b = new DocBuilder("json");
  const text = decodeText(buf).trim();
  if (!text) return { status: "empty", message: "The JSON file is empty." };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const parsed: unknown[] = [];
    let ok = lines.length > 1;
    for (const l of lines) {
      if (!ok) break;
      try {
        parsed.push(JSON.parse(l));
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      return { status: "unreadable", message: `Invalid JSON: ${errorMessage(err)}. Re-export the file from its source system or validate it with a JSON linter.` };
    }
    b.warn("Parsed as newline-delimited JSON (one document per line).");
    data = parsed;
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const o = data as Record<string, unknown>;
    const t = o.title ?? o.name ?? o.reportName;
    if (typeof t === "string") b.title = t;
  }
  walkTree(data, b);
  return b.result({}, "The JSON document contains no values.");
};
