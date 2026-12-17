import type { Severity } from "@/lib/domain";

/** A finding produced by an analyzer, before persistence. Entities/claims are database ids. */
export interface Draft {
  domain: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: number;
  sourceKind: "document_reported" | "scanner" | "verified" | "ai_suggested";
  remediation: string;
  owner: string | null;
  cve: string | null;
  /** Stable identity across reruns (never includes volatile ids or dates). */
  fingerprint: string;
  /** Correlation key for duplicate detection across sources (e.g. "CVE-2021-44228|org.apache.logging.log4j:log4j-core"). */
  correlation?: string;
  entityIds: string[];
  claimIds: string[];
  sources: string[]; // document ids
}

export const SEV_ORDER: Severity[] = ["critical", "high", "medium", "low", "info"];
export const sevMax = (a: Severity, b: Severity): Severity => (SEV_ORDER.indexOf(a) <= SEV_ORDER.indexOf(b) ? a : b);
export function asSeverity(v: unknown, fallback: Severity = "medium"): Severity {
  const s = String(v ?? "").toLowerCase();
  return (SEV_ORDER as string[]).includes(s) ? (s as Severity) : fallback;
}
