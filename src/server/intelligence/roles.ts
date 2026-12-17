// Table role detection: decides what a table is *about* from the meaning of its columns (and, for identifiers,
// the shape of its values). Each capability handles the roles it understands. No file names involved.
import type { ParsedTable } from "../ingest/types";
import { headerIs, normHeader, type Field } from "./fields";
import { isHostname } from "./normalize";

export type TableRole =
  | "framework" | "evidence_tracker" | "skill_checks" | "certificate" | "vulnerability" | "dependency" | "service_identity"
  | "privileged_access" | "integration" | "alert_evidence" | "alert_channels" | "monitor" | "recovery" | "tech_debt" | "repository" | "dns"
  | "edge" | "environment" | "pipeline" | "program" | "raci" | "website" | "application" | "none";

const CONTROL_ID_RE = /^[A-Z]{0,6}[-_ ]?[A-Z]{0,6}[-_ ]?\d{1,3}([.\-_][A-Z0-9]{1,3}){0,4}$|^\d{1,3}(\.\d{1,3}){1,4}$|^[A-Z]{1,5}-[A-Z]{1,5}\.\d{1,3}$|^[A-Z]{2,6}(-[A-Z]{2,6})?-\d{1,4}$/i;
export const looksLikeControlId = (s: string) => CONTROL_ID_RE.test(s.trim()) && s.trim().length <= 24;

function has(t: ParsedTable, f: Field) { return t.headers.some((h) => headerIs(h, f)); }
function col(t: ParsedTable, f: Field) { return t.headers.find((h) => headerIs(h, f)); }
function ratio(t: ParsedTable, header: string | undefined, pred: (v: string) => boolean) {
  if (!header) return 0;
  const vals = t.rows.map((r) => (r.values[header] ?? "").trim()).filter(Boolean);
  return vals.length ? vals.filter(pred).length / vals.length : 0;
}

const roleCache = new WeakMap<ParsedTable, TableRole>();
export function tableRole(t: ParsedTable): TableRole {
  const c = roleCache.get(t);
  if (c) return c;
  const r = detectRole(t);
  roleCache.set(t, r);
  return r;
}

function detectRole(t: ParsedTable): TableRole {
  if (!t.rows.length || t.headers.length < 2) return "none";
  const H = t.headers.map(normHeader);
  // Requirements catalogue: control identifiers + requirement text.
  if (has(t, "control_id") && (has(t, "requirement") || has(t, "control_title"))) {
    const idCol = t.headers.find((h) => headerIs(h, "control_id"));
    const reqCol = t.headers.find((h) => headerIs(h, "requirement")) ?? t.headers.find((h) => headerIs(h, "control_title"));
    const avgLen = t.rows.reduce((a, r) => a + (r.values[reqCol!] ?? "").length, 0) / t.rows.length;
    const isEvidence = has(t, "evidence_status") || (has(t, "evidence") && !has(t, "requirement"));
    // A bare "id"/"name" pair is not enough: inventories (monitors, WAF policies) have those too.
    const genericId = /^(id|ref|reference|item id|#|no)$/.test(normHeader(idCol!));
    const realRequirement = has(t, "requirement");
    const inventoryShaped = (["target", "website", "url", "monitor", "waf_mode", "account", "repository", "dns_type"] as Field[]).some((f) => has(t, f));
    if (!isEvidence && ratio(t, idCol, looksLikeControlId) >= 0.6 && avgLen >= 25 && (!genericId || (realRequirement && !inventoryShaped))) return "framework";
  }
  if (has(t, "control_id") && H.some((h) => /evidence|verif/.test(h)) && (has(t, "evidence") || has(t, "evidence_status")) && (has(t, "evidence_date") || has(t, "evidence_status"))
    && ratio(t, col(t, "control_id"), looksLikeControlId) >= 0.6) return "evidence_tracker";
  if (H.some((h) => /quality gate/.test(h)) && H.some((h) => /trigger|target/.test(h))) return "pipeline";
  if (H.includes("maps") || H.includes("maps to") || H.includes("mapped controls")) { if (has(t, "severity") && (has(t, "title") || has(t, "id"))) return "skill_checks"; }
  if ((has(t, "common_name") || has(t, "certificate")) && has(t, "expiry")) return "certificate";
  if (has(t, "cve") && (has(t, "severity") || has(t, "component") || has(t, "library") || has(t, "cvss"))) return "vulnerability";
  if ((has(t, "library") || H.includes("artifactid") || H.includes("artifact id")) && has(t, "version")) return "dependency";
  if (has(t, "account") && (has(t, "credential_type") || has(t, "last_rotated") || has(t, "rotation_policy"))) return "service_identity";
  if (has(t, "account") && (has(t, "role") || has(t, "mfa") || has(t, "last_review"))) return "privileged_access";
  if (has(t, "integration") && (has(t, "protocol") || has(t, "auth") || has(t, "direction") || has(t, "external"))) return "integration";
  if (["fired", "delivered", "acknowledged", "resolved"].filter((f) => has(t, f as Field)).length >= 2) return "alert_evidence";
  if ((has(t, "monitor") || (has(t, "target") && (H.includes("name") || H.includes("id")) && (has(t, "channel") || has(t, "frequency")))) && (has(t, "target") || has(t, "channel") || has(t, "frequency") || has(t, "last_test"))) return "monitor";
  if (has(t, "application") && (has(t, "rto") || has(t, "rpo"))) return "recovery";
  if ((has(t, "debt_id") || has(t, "title")) && (has(t, "acceptance") || has(t, "effort")) && (has(t, "priority") || has(t, "impact"))) return "tech_debt";
  if (has(t, "repository") && (has(t, "branch") || has(t, "ci") || has(t, "repo_type") || has(t, "language") || has(t, "visibility"))) return "repository";
  if (has(t, "dns_type") && (has(t, "dns_value") || H.includes("value")) && (H.some((h) => /record name|^name$|^host$|^zone$/.test(h)))
    && ratio(t, col(t, "dns_type"), (v) => /^(A|AAAA|CNAME|MX|TXT|NS|SOA|SRV|CAA|ALIAS|PTR)$/i.test(v.trim())) >= 0.6) return "dns";
  const siteCol = col(t, "website") ?? col(t, "url");
  const siteRatio = ratio(t, siteCol, (v) => isHostname(v));
  if (siteCol && siteRatio >= 0.5 && (has(t, "waf_mode") || has(t, "origin_protection") || has(t, "tls"))) return "edge";
  if ((has(t, "environment") && has(t, "tier")) || H.some((h) => /^(author|publish|preview) url$/.test(h))) return "environment";
  if (H.some((h) => /quality gate/.test(h)) && H.some((h) => /trigger|target/.test(h))) return "pipeline";
  if (/program/i.test(t.name) && H.includes("name") && H.includes("id")) return "program";
  if (/channel/i.test(t.name) && H.includes("id") && H.includes("status")) return "alert_channels";
  const raciCols = t.headers.filter((h) => ratio(t, h, (v) => /^(R|A|C|I|R\/A|A\/R|R, ?A)$/i.test(v.trim())) >= 0.8);
  if (raciCols.length >= 2) return "raci";
  if (siteCol && siteRatio >= 0.5) return "website";
  if (has(t, "application")) {
    const n = (["baid", "business_owner", "technical_owner", "owner", "platform", "criticality", "hosting", "lifecycle", "support_group", "dispatcher"] as Field[]).filter((f) => has(t, f)).length;
    if (n >= 1) return "application";
  }
  return "none";
}

export function tablesByRole(tables: ParsedTable[], ...roles: TableRole[]): { table: ParsedTable; role: TableRole }[] {
  return tables.map((table) => ({ table, role: tableRole(table) })).filter((x) => roles.includes(x.role));
}
