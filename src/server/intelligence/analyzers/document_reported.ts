// Findings stated in ingested documents (vulnerability scan reports, findings registers). Not independently verified.
import { auxRecords, ownerOf, type EstateData } from "./data";
import { asSeverity, type Draft } from "./types";
import { appKey, compact, slug } from "../normalize";

export function documentReported(d: EstateData): Draft[] {
  const out: Draft[] = [];
  for (const r of auxRecords(d.auxClaims("finding_report"))) {
    const a = r.attrs;
    if (/^(closed|resolved|fixed|remediated|false positive)$/i.test(String(a.status ?? ""))) continue;
    const doc = d.docs.get(r.documentId);
    const cve = a.cve ? String(a.cve) : null;
    const comp = a.component ? String(a.component).toLowerCase() : "";
    const affected = new Set<string>();
    const app = a.application ? d.byKey.get(`application|${appKey(String(a.application))}`) ?? [...d.byType("application")].find((e) => compact(e.name) === compact(String(a.application))) : undefined;
    if (app) affected.add(app.id);
    if (cve) { const v = d.byKey.get(`vulnerability|${slug(cve)}`) ?? d.byType("vulnerability").find((e) => e.name.toUpperCase() === cve); if (v) affected.add(v.id); }
    // The library the report names, when the manifest inventory has it.
    const libs = comp ? d.byType("library").filter((l) => String(l.attributes.package ?? "").endsWith(comp) && (!a.version || String(l.attributes.version) === String(a.version))) : [];
    for (const l of libs) affected.add(l.id);
    const title = String(a.title ?? r.name);
    out.push({
      domain: cve || comp ? "dependencies" : "application",
      title: cve && !title.includes(cve) ? `${title} (${cve})` : title,
      description: `Reported in ${doc?.file_name ?? "a scan report"}${a.reported_id ? ` as ${a.reported_id}` : ""}: ${a.description ?? title}.${a.component ? ` Component: ${a.component}${a.version ? ` ${a.version}` : ""}.` : ""}${a.application ? ` Application: ${a.application}.` : ""} Document-reported; not independently verified.`,
      severity: asSeverity(a.severity),
      confidence: 0.7,
      sourceKind: "document_reported",
      remediation: String(a.remediation ?? (a.fixed_in ? `Upgrade ${a.component ?? "the component"} to ${a.fixed_in} or later.` : "Validate the reported issue and remediate per the report.")),
      owner: app ? ownerOf(d, app) : null,
      cve,
      fingerprint: `document_reported|${cve ?? slug(title)}|${comp}|${app ? app.key : slug(String(a.application ?? ""))}`,
      correlation: cve && comp ? `${cve}|${comp.split(":").pop()}` : undefined,
      entityIds: [...affected],
      claimIds: r.claims.map((c) => c.id),
      sources: [r.documentId],
    });
  }
  return out;
}
