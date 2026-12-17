// Shared walker for tree-shaped documents (JSON, XML): arrays of objects become tables named by their JSON
// path (rows located at `$.path[i]`), scalar leaves outside tables become records located at their path.
import { DocBuilder, LIMITS, cleanCell } from "./util";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const SAFE_KEY = /^[A-Za-z_$][\w$-]*$/;
export function childPath(parent: string, key: string): string {
  return SAFE_KEY.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;
}

function isScalar(v: unknown): v is string | number | boolean | null {
  return v === null || typeof v !== "object";
}

function scalarText(v: string | number | boolean | null): string {
  return v === null ? "" : cleanCell(String(v));
}

function isPlainObject(v: unknown): v is Record<string, Json> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Flatten an object row: nested objects become dotted columns, scalar arrays are joined with ", ".
 * Arrays of objects are returned separately so they can become their own tables.
 */
function flattenRow(obj: Record<string, Json>, prefix: string, out: Record<string, string>, nested: { key: string; value: Json[] }[], depth: number): void {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (isScalar(v)) out[key] = scalarText(v);
    else if (Array.isArray(v)) {
      if (v.every(isScalar)) out[key] = v.map((x) => scalarText(x as string)).filter(Boolean).join(", ");
      else nested.push({ key, value: v });
    } else if (depth < 4) flattenRow(v, key, out, nested, depth + 1);
    else nested.push({ key, value: [v] });
  }
}

export function walkTree(root: unknown, b: DocBuilder, rootPath = "$"): void {
  let budgetExceeded = false;
  const visit = (v: Json, path: string, depth: number, keyName: string, parentKey = ""): void => {
    if (b.full) return;
    if (depth > LIMITS.maxDepth) {
      if (!budgetExceeded) b.warn(`Nesting deeper than ${LIMITS.maxDepth} levels was not processed.`);
      budgetExceeded = true;
      return;
    }
    if (isScalar(v)) {
      const t = scalarText(v);
      const label = keyName ? (parentKey ? `${parentKey}.${keyName}` : keyName) : path;
      if (t) b.addSegment("record", { path }, `${label}: ${t}`, { [keyName || "value"]: t });
      return;
    }
    if (Array.isArray(v)) {
      const objects = v.filter(isPlainObject);
      if (objects.length > 0 && objects.length >= v.length * 0.5) {
        // Table of objects.
        const rows: { path: string; values: Record<string, string>; nested: { key: string; value: Json[] }[] }[] = [];
        v.forEach((item, i) => {
          const p = `${path}[${i}]`;
          if (isPlainObject(item)) {
            const values: Record<string, string> = {};
            const nested: { key: string; value: Json[] }[] = [];
            flattenRow(item, "", values, nested, 0);
            rows.push({ path: p, values, nested });
          } else visit(item, p, depth + 1, keyName);
        });
        const headers: string[] = [];
        for (const r of rows) for (const k of Object.keys(r.values)) if (!headers.includes(k)) headers.push(k);
        if (headers.length) {
          b.addTable(path, headers, rows.map((r) => ({ locator: { path: r.path }, cells: headers.map((h) => r.values[h] ?? "") })), "record");
        }
        for (const r of rows) for (const n of r.nested) visit(n.value, nestedPath(r.path, n.key), depth + 1, n.key.split(".").pop() ?? n.key);
        return;
      }
      if (v.every(isScalar)) {
        const t = v.map((x) => scalarText(x as string)).filter(Boolean).join(", ");
        if (t) b.addSegment("record", { path }, `${keyName || path}: ${t}`, { [keyName || "value"]: t });
        return;
      }
      v.forEach((item, i) => visit(item, `${path}[${i}]`, depth + 1, keyName));
      return;
    }
    for (const [k, child] of Object.entries(v)) visit(child, childPath(path, k), depth + 1, k, keyName);
  };
  visit(root as Json, rootPath, 0, "");
}

function nestedPath(base: string, dotted: string): string {
  return dotted.split(".").reduce((p, k) => childPath(p, k), base);
}
