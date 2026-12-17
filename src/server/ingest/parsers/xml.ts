// XML parser (fast-xml-parser): converted to a tree, then walked like JSON. Repeated elements become tables
// at `$.root.parent.element`; attributes appear as columns without the "@" prefix. No external entities,
// DTDs or processing instructions are resolved.
import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { Parser } from "../types";
import { DocBuilder, decodeText } from "./util";
import { walkTree } from "./tree";

/** Remove the "@" attribute prefix where it does not collide with an element of the same name. */
function cleanKeys(v: unknown, depth = 0): unknown {
  if (depth > 80 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => cleanKeys(x, depth + 1));
  const out: Record<string, unknown> = {};
  const src = v as Record<string, unknown>;
  // Attributes first so identifying attributes (id, name, site…) lead the column order.
  const entries = Object.entries(src).sort(([a], [b]) => Number(!a.startsWith("@")) - Number(!b.startsWith("@")));
  for (const [k, val] of entries) {
    let key = k;
    if (k.startsWith("@")) key = k.slice(1) in src ? k : k.slice(1);
    else if (k === "#text") key = Object.keys(src).length === 1 ? k : "value";
    out[key] = cleanKeys(val, depth + 1);
  }
  // Collapse { "#text": x } to x.
  const keys = Object.keys(out);
  if (keys.length === 1 && keys[0] === "#text") return out["#text"];
  return out;
}

export const parseXml: Parser = async (buf) => {
  const b = new DocBuilder("xml");
  const text = decodeText(buf).trim();
  if (!text) return { status: "empty", message: "The XML file is empty." };
  const valid = XMLValidator.validate(text, { allowBooleanAttributes: true });
  if (valid !== true) {
    return { status: "unreadable", message: `Malformed XML at line ${valid.err.line}: ${valid.err.msg}. Re-export the file from its source system.` };
  }
  if (/<!DOCTYPE[^>]*\[/i.test(text)) b.warn("Inline DTD declarations were ignored.");
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@",
    textNodeName: "#text",
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    processEntities: true,
    htmlEntities: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    commentPropName: false,
  });
  const tree = cleanKeys(parser.parse(text.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/i, "")));
  if (tree && typeof tree === "object") {
    const root = Object.values(tree as Record<string, unknown>)[0];
    if (root && typeof root === "object") {
      const r = root as Record<string, unknown>;
      const t = r.name ?? r.title;
      if (typeof t === "string") b.title = t;
    }
  }
  walkTree(tree, b);
  return b.result({}, "The XML document contains no values.");
};
