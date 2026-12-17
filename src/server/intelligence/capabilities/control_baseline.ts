// Capability 4 — Control baseline: recognises requirement catalogues (any framework, standard or baseline) and
// records each control as evidence-backed claims. The Assess stage imports the same parse into versioned
// frameworks / sections / controls (see intelligence/frameworks.ts).
import type { Capability } from "../types";
import { looksLikeFramework, parseFramework } from "../frameworks";
import { CONF, ClaimSink } from "./helpers";

export const controlBaseline: Capability = {
  id: "control_baseline",
  applies: (doc) => looksLikeFramework(doc.parsed),
  extract(doc) {
    const sink = new ClaimSink("control_baseline");
    const fw = parseFramework(doc.parsed, doc.fileName);
    if (!fw) return [];
    const loc = doc.parsed.segments[0]?.locator ?? fw.controls[0].locator;
    sink.entityKeyed("framework", fw.key, fw.name, loc, CONF.record);
    sink.attr("framework", fw.key, fw.name, "version_label", fw.label, loc, CONF.record);
    sink.attr("framework", fw.key, fw.name, "section_count", fw.sections.length, loc, CONF.record);
    sink.attr("framework", fw.key, fw.name, "control_count", fw.controls.length, loc, CONF.record);
    sink.attr("framework", fw.key, fw.name, "content_hash", fw.contentHash, loc, CONF.record);
    const secTitle = new Map(fw.sections.map((s) => [s.code, s.title]));
    for (const c of fw.controls) {
      const key = `${fw.key}:${c.id}`;
      const name = `${c.id} ${c.title}`.slice(0, 200);
      sink.entityKeyed("control", key, name, c.locator, CONF.table);
      const a = (p: string, v: unknown) => sink.attr("control", key, name, p, v, c.locator, CONF.table);
      a("framework", fw.name);
      a("control_id", c.id);
      a("title", c.title);
      a("requirement", c.description);
      if (c.section) a("section", `${c.section}${secTitle.get(c.section) ? ` ${secTitle.get(c.section)}` : ""}`);
      if (Object.keys(c.applicability).length) a("applicability", c.applicability);
      if (c.evidenceHints.length) a("evidence_hints", c.evidenceHints);
    }
    return sink.claims;
  },
};
