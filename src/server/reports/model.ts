// Typed report model. Every renderer (HTML, PDF, XLSX, CSV, JSON, SARIF) consumes this one structure.
import type { Citation } from "../ai/types";

export type CellValue = string | number | null;
export interface ReportColumn { key: string; label: string; type?: "text" | "number" | "date" | "severity" | "status" | "percent" }
export interface ReportTable { id: string; title: string; columns: ReportColumn[]; rows: Record<string, CellValue>[]; note?: string; truncatedFrom?: number }
export interface ReportMetric { label: string; value: number | string; hint?: string; tone?: "critical" | "high" | "medium" | "ok" | "neutral" }
export interface ReportBar { label: string; value: number; tone?: string }
export interface ReportSection { id: string; title: string; description?: string; metrics?: ReportMetric[]; bars?: { title: string; items: ReportBar[] }; tables?: ReportTable[]; bullets?: string[] }

export interface SarifFinding {
  id: string; ref: string; title: string; description: string; severity: string; domain: string; cve: string | null; status: string; sourceKind: string;
  remediation: string | null; confidence: number; locations: { fileName: string; locator: Record<string, unknown>; locatorLabel: string; snippet: string }[];
  entities: string[];
}

export interface ReportModel {
  kind: ReportKind; title: string; subtitle: string; workspace: string; generatedAt: string; generatedBy: string | null;
  params: Record<string, unknown>; metrics: ReportMetric[]; sections: ReportSection[]; citations: Citation[];
  /** The table exported by CSV (defaults to the first table). */
  mainTableId: string | null;
  findings?: SarifFinding[];
  notes: string[];
}

export const REPORT_KINDS = [
  { kind: "executive_summary", title: "Executive security summary", purpose: "Leadership visibility", sarif: true, params: [] },
  { kind: "estate_inventory", title: "Estate inventory", purpose: "Complete technology inventory", sarif: false, params: [] },
  { kind: "application_security", title: "Application security report", purpose: "Application-specific risks", sarif: true, params: ["entityId"] },
  { kind: "platform_security", title: "Platform security report", purpose: "Shared infrastructure posture", sarif: true, params: [] },
  { kind: "assessment", title: "Assessment report", purpose: "Dynamic framework results", sarif: false, params: ["frameworkVersionId", "sectionId"] },
  { kind: "evidence_coverage", title: "Evidence coverage report", purpose: "Missing and outdated evidence", sarif: false, params: [] },
  { kind: "engineering_health", title: "Engineering health report", purpose: "Technical debt", sarif: false, params: [] },
  { kind: "dependency", title: "Dependency report", purpose: "Supply-chain and integration risks", sarif: true, params: [] },
  { kind: "incident_impact", title: "Incident impact report", purpose: "Affected systems and recovery", sarif: false, params: ["entityId"] },
  { kind: "remediation_roadmap", title: "Remediation roadmap", purpose: "Prioritized improvements", sarif: false, params: [] },
  { kind: "audit", title: "Audit report", purpose: "Historical decisions and changes", sarif: false, params: ["days"] },
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number]["kind"];
export const REPORT_KIND_IDS = REPORT_KINDS.map((k) => k.kind) as [ReportKind, ...ReportKind[]];
export const EXPORT_FORMATS = ["html", "pdf", "xlsx", "csv", "json", "sarif"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
