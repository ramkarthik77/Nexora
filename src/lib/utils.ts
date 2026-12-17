import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }

export function fmtDate(d: string | Date | null | undefined, withTime = false) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleString("en-GB", withTime
    ? { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }
    : { day: "2-digit", month: "short", year: "numeric" });
}

export function fmtRelative(d: string | Date | null | undefined) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  const s = Math.round((Date.now() - date.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function titleCase(s: string) { return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()); }

/** Describe a citation locator in human terms, e.g. "Sheet Apps, row 14" or "page 7". */
export function describeLocator(loc: any): string {
  if (!loc || typeof loc !== "object") return "";
  if ("sheet" in loc) return `${loc.sheet}, row ${loc.row}`;
  if ("page" in loc) return `page ${loc.page}${loc.row ? `, table row ${loc.row}` : ""}`;
  if ("slide" in loc) return `slide ${loc.slide}`;
  if ("path" in loc) return loc.path;
  if ("heading" in loc || "paragraph" in loc || "table" in loc) {
    const parts = [];
    if (loc.heading) parts.push(`§ ${loc.heading}`);
    if (loc.table != null) parts.push(`table ${loc.table}${loc.row ? ` row ${loc.row}` : ""}`);
    else if (loc.paragraph != null) parts.push(`paragraph ${loc.paragraph}`);
    return parts.join(", ");
  }
  return JSON.stringify(loc);
}
