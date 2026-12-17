// Capability 9 — Engineering health: repositories, CI/CD pipelines and quality gates, and the technical debt
// register (imported as tech_debt claims; the Assess stage turns them into the debt register).
import type { Capability } from "../types";
import { clean, isBlankish, parseDate, slug, yesNo } from "../normalize";
import { CONF, ClaimSink, hasRole, keyFor, ownerType, roleRows, splitAlias } from "./helpers";
import { appRefOf } from "./component_inventory";

const PIPELINE_TOKENS = /-(prod|production|stage|staging|dev|development|fullstack|full-stack|frontend|front-end|web-tier|webtier|config|pipeline|deploy|code-quality|ci|build|rde)(?=-|$)/g;

export const engineeringHealth: Capability = {
  id: "engineering_health",
  applies: (doc) => hasRole(doc, "repository", "tech_debt", "pipeline"),
  extract(doc) {
    const sink = new ClaimSink("engineering_health");
    for (const t of roleRows(doc, ["repository"], ["repository", "repo_type", "application", "owner", "branch", "ci", "language", "visibility", "last_commit", "tests", "quality_gate"])) {
      for (const r of t.rows) {
        const repo = r.get("repository");
        if (isBlankish(repo)) continue;
        const key = sink.entity("repository", repo, r.locator, CONF.table)!;
        const add = (p: string, v: unknown) => sink.attr("repository", key, key, p, v, r.locator, CONF.table);
        add("repo_type", r.get("repo_type"));
        add("default_branch", r.get("branch"));
        add("ci", r.get("ci"));
        add("language", r.get("language"));
        add("visibility", r.get("visibility"));
        add("last_commit", parseDate(r.get("last_commit")));
        if (t.map.tests) add("has_tests", yesNo(r.get("tests")) ?? r.get("tests"));
        if (t.map.quality_gate) add("quality_gate", yesNo(r.get("quality_gate")) ?? r.get("quality_gate"));
        const owner = r.get("owner");
        if (!isBlankish(owner)) { add("owner", owner); sink.rel(ownerType(owner), owner, "owns", "repository", repo, r.locator, CONF.table); }
        const app = appRefOf(r);
        if (app) sink.rel("application", splitAlias(app).name, "uses_repository", "repository", repo, r.locator, CONF.table);
      }
    }
    for (const t of roleRows(doc, ["tech_debt"], ["debt_id", "title", "area", "owner", "impact", "effort", "priority", "acceptance", "depends_on", "status", "description", "target_date", "application"])) {
      for (const r of t.rows) {
        const title = r.get("title") || r.get("description");
        if (isBlankish(title)) continue;
        const id = r.get("debt_id");
        const key = (id && !isBlankish(id) ? id : slug(title)).toLowerCase();
        const fields: Record<string, unknown> = {
          source_ref: id || null, title, area: r.get("area"), owner: r.get("owner"), business_impact: r.get("impact"), effort: r.get("effort"),
          priority: r.get("priority"), acceptance_criteria: r.get("acceptance"), depends_on: r.get("depends_on"), status: r.get("status"),
          description: r.get("description") && r.get("description") !== title ? r.get("description") : null, target_date: parseDate(r.get("target_date")),
          application: appRefOf(r) ? splitAlias(appRefOf(r)).name : null,
        };
        sink.claims.push({ capability: "engineering_health", subjectType: "tech_debt", subjectKey: key, subjectName: title, predicate: "exists", value: null, locator: r.locator, confidence: CONF.table });
        for (const [p, v] of Object.entries(fields)) if (v !== null && v !== undefined && !(typeof v === "string" && isBlankish(v))) sink.claims.push({ capability: "engineering_health", subjectType: "tech_debt", subjectKey: key, subjectName: title, predicate: p, value: typeof v === "string" ? clean(v) : v, locator: r.locator, confidence: CONF.table });
      }
    }
    for (const t of roleRows(doc, ["pipeline"], [])) {
      for (const r of t.rows) {
        const name = r.values.name ?? Object.values(r.values)[0] ?? "";
        const gateH = r.table.headers.find((h) => /quality ?gate/i.test(h.replace(/([a-z])([A-Z])/g, "$1 $2")));
        const targetH = r.table.headers.find((h) => /^target$|environment/i.test(h));
        const appSlug = slug(name).replace(PIPELINE_TOKENS, "").replace(PIPELINE_TOKENS, "");
        if (!appSlug || !gateH || appSlug.split("-").length < 2) continue;
        const gate = r.values[gateH];
        const target = targetH ? r.values[targetH] : "";
        sink.claims.push({ capability: "engineering_health", subjectType: "application", subjectKey: keyFor("application", appSlug).key, predicate: `ci_quality_gate${/prod/i.test(target) ? "" : `_${slug(target) || "other"}`}`, value: gate, locator: r.locator, confidence: CONF.record });
      }
    }
    return sink.claims;
  },
};
