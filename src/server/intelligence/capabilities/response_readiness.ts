// Capability 10 — Response readiness: recovery objectives and restore-test evidence, incident runbooks and the
// applications / shared infrastructure they cover.
import type { Capability, ExtractInput } from "../types";
import { clean, isBlankish, parseDate } from "../normalize";
import { CONF, ClaimSink, DISPATCHER_ID_RE, hasRole, prose, roleRows, splitAlias } from "./helpers";
import { appRefOf } from "./component_inventory";

const NAME = "[A-Z][A-Za-z0-9&'’-]*(?: (?:[A-Z][A-Za-z0-9&'’-]*|of|and|&)){0,5}";
const LIST = new RegExp(`(?:owners of|tier of|affecting|applications?:?|services?:?|for)\\s+(${NAME}(?:,\\s*(?:and\\s+)?${NAME})*(?:,?\\s+and\\s+${NAME})?)`, "g");
const APP_BAID = /([A-Z][A-Za-z0-9&'’-]*(?: [A-Z][A-Za-z0-9&'’-]*){0,5})\s*\((?:BAID|BA)[-\s]?\d{3,}\)/g;

function docTitle(doc: ExtractInput): string {
  return clean(doc.parsed.title || doc.parsed.segments.find((s) => s.kind === "heading")?.text || doc.fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "));
}

export const isRunbook = (doc: ExtractInput) => doc.classification === "runbook" || (doc.topics.includes("runbook") && /runbook|playbook|incident response|escalation/i.test(doc.parsed.text.slice(0, 5000)));

export const responseReadiness: Capability = {
  id: "response_readiness",
  applies: (doc) => hasRole(doc, "recovery") || isRunbook(doc),
  extract(doc) {
    const sink = new ClaimSink("response_readiness");
    const title = docTitle(doc);
    for (const t of roleRows(doc, ["recovery"], ["application", "rto", "rpo", "recovery_method", "last_test", "test_result", "owner"])) {
      const planLoc = t.rows[0]?.locator;
      let planCreated = false;
      for (const r of t.rows) {
        const app = appRefOf(r);
        if (!app) continue;
        const name = splitAlias(app).name;
        const rto = r.get("rto"), rpo = r.get("rpo"), method = r.get("recovery_method");
        const key = sink.entity("application", name, r.locator, CONF.table)!;
        const add = (p: string, v: unknown) => sink.attr("application", key, name, p, v, r.locator, CONF.table);
        if (isBlankish(rto) && isBlankish(rpo) && isBlankish(method)) { add("recovery_plan_status", "not documented"); continue; }
        if (!planCreated && planLoc) { sink.entity("recovery_plan", title, planLoc, CONF.table, { document: doc.relPath }); planCreated = true; }
        add("rto", rto); add("rpo", rpo); add("recovery_method", method);
        const last = parseDate(r.get("last_test"));
        add("last_recovery_test", last);
        add("recovery_test_result", r.get("test_result"));
        sink.rel("application", name, "documented_in", "recovery_plan", title, r.locator, CONF.table);
      }
    }
    if (isRunbook(doc)) {
      const first = doc.parsed.segments[0]?.locator ?? { paragraph: 1 };
      sink.entity("runbook", title, first, CONF.record, { document: doc.relPath });
      for (const s of prose(doc)) {
        const text = s.text.replace(/\s+/g, " ");
        const names = new Set<string>();
        for (const m of text.matchAll(APP_BAID)) names.add(m[1]);
        for (const m of text.matchAll(LIST)) for (const n of m[1].replace(/\s+and\s+/g, ", ").split(/\s*,\s*/)) if (n.split(" ").length >= 2 && n.split(" ").length <= 5) names.add(n.trim());
        for (const n of names) if (!/^(Platform Engineering|Security Engineering|Web Ops|SRE Team|Business|The)/.test(n)) sink.rel("application", n, "documented_in", "runbook", title, s.locator, CONF.prose);
        for (const m of text.matchAll(DISPATCHER_ID_RE)) sink.rel("dispatcher", m[1].toLowerCase().replace(/(\d)[a-z]$/, "$1"), "documented_in", "runbook", title, s.locator, CONF.prose);
      }
    }
    return sink.claims;
  },
};
