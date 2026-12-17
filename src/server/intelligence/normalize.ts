// Key normalisation and alias helpers shared by capabilities and correlation. Keys must be stable across
// rebuilds and documents: case, spacing, punctuation and common prefixes never create a second entity.
import crypto from "node:crypto";

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Deterministic JSON stringify (sorted keys) so fingerprints are stable. */
export function stableStringify(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

export function clean(s: unknown): string {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

/** Lowercase slug: words joined by '-'. */
export function slug(raw: string): string {
  return clean(raw).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Punctuation/spacing-insensitive form used for alias comparison. */
export function compact(raw: string): string {
  return slug(raw).replace(/-/g, "");
}

/** Normalise a hostname / URL / domain to a bare lowercase hostname. */
export function hostKey(raw: string): string {
  let s = clean(raw).toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^\*\./, "");
  s = s.split(/[/?#\s]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  return s;
}

const HOST_RE = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
export function isHostname(raw: string): boolean {
  const h = hostKey(raw);
  return HOST_RE.test(h) && !/^\d+(\.\d+)+$/.test(h) && !/\.(xml|json|txt|md|csv|xlsx|docx|pdf|pptx|html|jar|js|java|zip|png|jpg|any|conf|properties)$/.test(h);
}

/** BAIDs: "BAID-01042", "BA1042", "1042" and "baid 1042" are the same business application id. */
export function baidKey(raw: string): string {
  const s = clean(raw).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = s.match(/^(?:BAID|BA|BID|APPID|APP)?0*([A-Z]*\d[A-Z0-9]*)$/);
  return `baid-${(m ? m[1] : s).toLowerCase()}`;
}
export function looksLikeBaid(raw: string): boolean {
  return /^\s*(baid|ba|bid)[\s_-]*\d{2,}\s*$/i.test(raw);
}
export function baidDisplay(raw: string): string {
  const k = baidKey(raw).slice(5).toUpperCase();
  return `BAID-${k}`;
}

/** Strip generic suffixes so "Checkout App" and "Checkout" resolve to one application. */
export function appKey(raw: string): string {
  const s = slug(raw.replace(/\([^)]*\)/g, " ")).replace(/-(application|app|service|system)$/, "");
  return s || slug(raw);
}

/** Platform vocabulary: map many spellings to a small canonical set. */
export function platformKey(raw: string): { key: string; name: string } {
  const s = clean(raw).toLowerCase();
  if (/(edge delivery|\beds\b|franklin|helix)/.test(s)) return { key: "eds", name: "Edge Delivery Services" };
  if (/(cloud service|aemaacs|aem cs|aem-cs|cloud manager|\bcs\b|aem as a cloud)/.test(s)) return { key: "aemaacs", name: "AEM as a Cloud Service" };
  if (/(managed services|\bams\b)/.test(s)) return { key: "aem-ams", name: "AEM Managed Services (AMS)" };
  if (/(6\.5|aem 6|on-?prem|aem65)/.test(s)) return { key: "aem-6-5", name: "AEM 6.5" };
  return { key: slug(raw), name: clean(raw) };
}

export function environmentKey(raw: string): { key: string; name: string } {
  const s = clean(raw).toLowerCase();
  if (/^(prod|production|prd|live|p)$/.test(s) || /\bprod(uction)?\b/.test(s)) return { key: "production", name: "Production" };
  if (/^(stage|staging|stg|uat|preprod|pre-prod)$/.test(s) || /\b(stag(e|ing)|uat|pre-?prod)\b/.test(s)) return { key: "stage", name: "Stage" };
  if (/^(dev|development|d|rde|sandbox|test|qa)$/.test(s) || /\b(dev(elopment)?|rde|sandbox|qa)\b/.test(s)) return { key: "development", name: "Development" };
  return { key: slug(raw), name: clean(raw) };
}

export function tierKey(raw: string): { key: string; name: string } | null {
  const s = clean(raw).toLowerCase();
  if (/author/.test(s)) return { key: "author", name: "Author" };
  if (/preview/.test(s)) return { key: "preview", name: "Preview" };
  if (/publish|delivery/.test(s)) return { key: "publish", name: "Publish" };
  return null;
}

export function personKey(raw: string): string {
  let s = clean(raw).replace(/<[^>]*>/g, "").replace(/\([^)]*\)/g, " ").trim();
  // "Smith, Jane" → "Jane Smith"
  const m = s.match(/^([A-Za-z'’-]+),\s*([A-Za-z'’ .-]+)$/);
  if (m) s = `${m[2]} ${m[1]}`;
  if (/@/.test(s)) s = s.split("@")[0].replace(/[._]/g, " ");
  return slug(s);
}

/** Split a multi-valued cell ("a, b; c / d") into trimmed values. */
export function splitList(raw: string): string[] {
  return clean(raw).split(/\s*(?:[,;|\n]|\s\/\s|\band\b)\s*/i).map((s) => s.trim()).filter((s) => s && !/^(n\/?a|none|-|—|tbd|unknown)$/i.test(s));
}

export function isBlankish(raw: unknown): boolean {
  const s = clean(raw);
  return !s || /^(n\/?a|none|null|-|—|–|tbd|tbc|unknown|not known|\?|missing|not set|unassigned|vacant|no owner|not documented|not defined|undocumented|never|never tested|no recovery plan|to be confirmed|\(blank\)|blank|nil)$/i.test(s);
}

/** Parse many date spellings to YYYY-MM-DD (UTC). Returns null when not a date. */
export function parseDate(raw: unknown): string | null {
  const s = clean(raw);
  if (!s) return null;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) {
    const a = +m[1], b = +m[2];
    // Prefer day-first when unambiguous; otherwise month/day (US exports).
    return a > 12 ? iso(+m[3], b, a) : iso(+m[3], a, b);
  }
  if (/^\d{5}$/.test(s)) { // Excel serial date
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/);
  if (m) { const mo = months.indexOf(m[2].slice(0, 3).toLowerCase()); if (mo >= 0) return iso(+m[3], mo + 1, +m[1]); }
  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m) { const mo = months.indexOf(m[1].slice(0, 3).toLowerCase()); if (mo >= 0) return iso(+m[3], mo + 1, +m[2]); }
  // "Not After : Jan  5 12:00:00 2026 GMT" (openssl)
  m = s.match(/^([A-Za-z]{3})\s+(\d{1,2})\s+[\d:]+\s+(\d{4})/);
  if (m) { const mo = months.indexOf(m[1].toLowerCase()); if (mo >= 0) return iso(+m[3], mo + 1, +m[2]); }
  const t = Date.parse(s);
  if (!Number.isNaN(t) && /\d{4}/.test(s)) return new Date(t).toISOString().slice(0, 10);
  return null;
}
function iso(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1970 || y > 2200) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function referenceDate(): Date {
  const env = process.env.NEXORA_REFERENCE_DATE;
  if (env) { const d = parseDate(env); if (d) return new Date(`${d}T00:00:00Z`); }
  return new Date();
}

export function daysBetween(fromIso: string, to: Date): number {
  return Math.floor((Date.parse(`${fromIso}T00:00:00Z`) - to.getTime()) / 86400000);
}

export function yesNo(raw: unknown): boolean | null {
  const s = clean(raw).toLowerCase();
  if (!s) return null;
  if (/^(y|yes|true|enabled|enforced|on|1|✓|✔|required|active|configured|present|pass(ed)?|ok|implemented)$/.test(s)) return true;
  if (/^(n|no|false|disabled|off|0|✗|✘|none|not configured|not enforced|not enabled|not required|absent|missing|fail(ed)?|not implemented)$/.test(s)) return false;
  return null;
}

/** Comparable form of an attribute value, used for conflict detection. */
export function comparable(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return stableStringify(v);
  const s = clean(v);
  const d = /\d{4}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/.test(s) ? parseDate(s) : null;
  if (d) return d;
  return s.toLowerCase().replace(/[^a-z0-9@.:]+/g, " ").trim();
}
