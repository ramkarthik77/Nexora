// Capability 14 — Export collection: normalises platform and security exports (cloud program / environment
// exports, DNS zone exports, vulnerability scanner exports) into claims.
import type { Capability, ExtractInput } from "../types";
import { clean, environmentKey, hostKey, isBlankish, isHostname, parseDate, platformKey } from "../normalize";
import { CONF, ClaimSink, hasRole, roleRows, splitAlias } from "./helpers";
import { appRefOf } from "./component_inventory";
import { splitPackage } from "./dependency_review";
import { sha256 } from "../normalize";

export const CVE_RE = /\bCVE-\d{4}-\d{4,7}\b/gi;

function normSeverity(raw: string, cvss?: number): string | null {
  const s = clean(raw).toLowerCase();
  if (/crit|^p1$|sev ?1|very high/.test(s)) return "critical";
  if (/high|^p2$|sev ?2|important/.test(s)) return "high";
  if (/med|moderate|^p3$|sev ?3/.test(s)) return "medium";
  if (/low|minor|^p4$|sev ?4/.test(s)) return "low";
  if (/info|none|^p5$/.test(s)) return "info";
  if (cvss !== undefined && !Number.isNaN(cvss)) return cvss >= 9 ? "critical" : cvss >= 7 ? "high" : cvss >= 4 ? "medium" : cvss > 0 ? "low" : "info";
  return null;
}
export { normSeverity };

function vulnerabilityRows(sink: ClaimSink, doc: ExtractInput) {
  for (const t of roleRows(doc, ["vulnerability"], ["cve", "severity", "cvss", "component", "library", "version", "fixed_in", "remediation", "repository", "application", "status", "finding", "title", "description", "id", "debt_id"])) {
    const idCol = t.rows[0]?.table.headers.find((h) => /^(finding|issue|vuln(erability)?)?\s*(id|ref|#)$|^ref$/i.test(h.trim()));
    const firstSeenCol = t.rows[0]?.table.headers.find((h) => /first seen|opened|reported|detected|discovered/i.test(h));
    for (const r of t.rows) {
      const cves = [...new Set((r.get("cve").match(CVE_RE) ?? []).map((c) => c.toUpperCase()))];
      const compRaw = r.get("component") || r.get("library");
      const sp = splitPackage(compRaw);
      const version = r.get("version") || sp.version || "";
      const ref = (idCol && r.values[idCol]) || "";
      const title = r.get("finding") || r.get("title") || (cves[0] ? `${cves[0]} in ${sp.name}${version ? ` ${version}` : ""}` : compRaw);
      if (!title && !cves.length) continue;
      const key = ref ? `${doc.relPath}#${ref}`.toLowerCase() : `${doc.relPath}#${sha256(title + cves.join() + compRaw).slice(0, 12)}`.toLowerCase();
      const cvss = Number.parseFloat(r.get("cvss"));
      const attrs: Record<string, unknown> = {
        reported_id: ref || null, title, cve: cves[0] ?? null, cves: cves.length > 1 ? cves : null,
        severity: normSeverity(r.get("severity"), cvss), cvss: Number.isNaN(cvss) ? null : cvss,
        component: sp.name || null, version: version || null, fixed_in: r.get("fixed_in") || null,
        remediation: r.get("remediation") || (r.get("fixed_in") && !/^\d/.test(r.get("fixed_in")) ? r.get("fixed_in") : null),
        repository: r.get("repository") || null, application: appRefOf(r) ? splitAlias(appRefOf(r)).name : null,
        status: r.get("status") || null, first_seen: firstSeenCol ? parseDate(r.values[firstSeenCol]) : null, description: r.get("description") || null,
      };
      sink.claims.push({ capability: "export_collection", subjectType: "finding_report", subjectKey: key, subjectName: title, predicate: "exists", value: null, locator: r.locator, confidence: CONF.table });
      for (const [p, v] of Object.entries(attrs)) if (v !== null && v !== "") sink.claims.push({ capability: "export_collection", subjectType: "finding_report", subjectKey: key, subjectName: title, predicate: p, value: v, locator: r.locator, confidence: CONF.table });
      for (const c of cves) {
        sink.entity("vulnerability", c, r.locator, CONF.table, { severity: attrs.severity, cvss: attrs.cvss });
        if (attrs.application) sink.rel("application", attrs.application as string, "vulnerable_to", "vulnerability", c, r.locator, CONF.table);
      }
    }
  }
}

function dnsRows(sink: ClaimSink, doc: ExtractInput) {
  for (const t of roleRows(doc, ["dns"], ["dns_type", "dns_value", "ttl"])) {
    const h = t.rows[0]?.table.headers ?? [];
    const zoneCol = h.find((x) => /^zone|domain$/i.test(x.trim()));
    const nameCol = h.find((x) => /record name|^name$|^host(name)?$/i.test(x.trim()));
    const valueCol = t.map.dns_value ?? h.find((x) => /^value$/i.test(x.trim()));
    for (const r of t.rows) {
      const type = r.get("dns_type").toUpperCase();
      if (!["A", "AAAA", "CNAME", "ALIAS", "ANAME"].includes(type)) continue;
      const zone = zoneCol ? r.values[zoneCol] : "";
      const name = nameCol ? r.values[nameCol] : "";
      const fqdn = hostKey(!name || name === "@" ? zone : name.includes(".") && (!zone || name.endsWith(zone)) ? name : `${name}.${zone}`);
      if (!isHostname(fqdn)) continue;
      const value = valueCol ? r.values[valueCol] : "";
      const key = sink.entity("domain", fqdn, r.locator, CONF.table, { dns_type: type, dns_target: value.replace(/\.$/, ""), ...(zone ? { zone } : {}) });
      if (key && zone) sink.rel("domain", fqdn, "part_of", "dns_zone", zone, r.locator, CONF.table);
    }
  }
}

function programExports(sink: ClaimSink, doc: ExtractInput) {
  const programs = new Map<string, Record<string, string>>();
  for (const t of doc.parsed.tables) if (t.name && /program/i.test(t.name) && !/environment|pipeline/i.test(t.name)) for (const r of t.rows) programs.set((r.locator as any).path, r.values);
  for (const t of doc.parsed.tables) {
    if (!/environments?$/i.test(t.name) || !t.headers.some((h) => /author ?url|publish ?url/i.test(h))) continue;
    const parentPath = t.name.replace(/\.environments?$/i, "");
    const program = programs.get(parentPath);
    const cloud = program && /cloud|aemaacs|cs$/i.test(`${program.type ?? ""}`);
    for (const r of t.rows) {
      const app = r.values.application ?? r.values.app ?? "";
      if (isBlankish(app)) continue;
      const { name } = splitAlias(app);
      const env = r.values.type ?? r.values.environment ?? r.values.name ?? "";
      if (env) sink.rel("application", name, "deployed_to", "environment", environmentKey(env).name, r.locator, CONF.record);
      for (const tier of ["author", "publish", "preview"]) {
        const url = r.values[`${tier}Url`] ?? r.values[`${tier} url`] ?? "";
        if (url && !isBlankish(url)) sink.rel("application", name, "has_tier", "aem_tier", tier, r.locator, CONF.record);
      }
      if (cloud) sink.rel("application", name, "runs_on", "platform", platformKey("AEM as a Cloud Service").name, r.locator, CONF.record);
      if (program?.name) {
        sink.rel("application", name, "runs_on", "hosting", `Cloud Manager program ${program.name}`, r.locator, CONF.record);
        sink.attr("application", sink.entity("application", name, r.locator, CONF.record - 0.05) ?? "", name, "cloud_program", program.name, r.locator, CONF.record);
      }
      const isProd = environmentKey(env).key === "production";
      if (isProd && r.values.previewUrl) sink.attr("application", splitAliasKey(name), name, "preview_ip_allowlist", !isBlankish(r.values.previewIpAllowlist ?? ""), r.locator, CONF.record);
      if (isProd && r.values.authorUrl) sink.attr("application", splitAliasKey(name), name, "author_ip_allowlist", !isBlankish(r.values.authorIpAllowlist ?? ""), r.locator, CONF.record);
      const release = r.values.aemRelease ?? r.values.release;
      if (isProd && release) sink.attr("application", splitAliasKey(name), name, "aem_release", release, r.locator, CONF.record);
      for (const d of (r.values.customDomains ?? "").split(/[,\s]+/)) if (isHostname(d)) sink.rel("website", hostKey(d), "serves", "application", name, r.locator, CONF.record);
    }
  }
  for (const [path, p] of programs) if (p.name) sink.entity("hosting", `Cloud Manager program ${p.name}`, { path }, CONF.record, { program_id: p.id, program_type: p.type, status: p.status });
}

import { keyFor } from "./helpers";
const splitAliasKey = (n: string) => keyFor("application", n).key;

export const exportCollection: Capability = {
  id: "export_collection",
  applies: (doc) => hasRole(doc, "vulnerability", "dns", "program") || doc.parsed.tables.some((t) => /environments?$/i.test(t.name) && t.headers.some((h) => /author ?url/i.test(h))),
  extract(doc) {
    const sink = new ClaimSink("export_collection");
    vulnerabilityRows(sink, doc);
    dnsRows(sink, doc);
    programExports(sink, doc);
    return sink.claims.filter((c) => c.subjectKey);
  },
};
