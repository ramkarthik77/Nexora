// Capability 1 — Self-assessment orchestration. Per document, the Extract stage records which capabilities were
// selected (see stages/extract.ts). This capability itself reads validated developer skill packages: each
// declared check becomes a claim that maps onto framework control ids, so the Assess stage can attach package
// checks to controls. Package content is declarative data; nothing in it is executed.
import type { Capability } from "../types";
import { clean } from "../normalize";
import { CONF, ClaimSink, hasRole, roleRows } from "./helpers";

export const selfAssessment: Capability = {
  id: "self_assessment",
  applies: (doc) => doc.classification === "skill_package" && hasRole(doc, "skill_checks"),
  extract(doc) {
    const sink = new ClaimSink("self_assessment");
    const rec = (k: string) => doc.parsed.segments.find((s) => s.kind === "record" && s.text.startsWith(`${k}:`))?.text.slice(k.length + 1).trim();
    const pkgName = rec("name") || doc.fileName;
    const display = rec("displayName") || pkgName;
    const loc = doc.parsed.segments[0]?.locator ?? { path: "$" };
    sink.entityKeyed("skill_package", pkgName, display, loc, CONF.record);
    sink.attr("skill_package", pkgName, display, "version", rec("version"), loc, CONF.record);
    sink.attr("skill_package", pkgName, display, "author", rec("author"), loc, CONF.record);
    for (const t of roleRows(doc, ["skill_checks"], ["severity", "title"])) {
      for (const r of t.rows) {
        const id = clean(r.values.id ?? r.values.ID ?? "");
        if (!id) continue;
        const maps = clean(r.values.maps ?? r.values["maps to"] ?? "").split(/\s*[,;]\s*/).filter(Boolean);
        sink.attr("skill_package", pkgName, display, "check", { id, title: r.get("title") || clean(r.values.title), severity: r.get("severity").toLowerCase(), appliesTo: clean(r.values.appliesTo ?? ""), evidence: clean(r.values.evidence ?? ""), maps }, r.locator, CONF.table);
      }
    }
    return sink.claims;
  },
};
