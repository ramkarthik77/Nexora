// Capability 2 — Component inventory: applications, BAIDs, owners, websites, platforms, environments, tiers,
// regions and the infrastructure they are delivered through.
import type { Capability, ClaimDraft, ExtractInput } from "../types";
import type { Locator } from "../../ingest/types";
import { appKey, clean, environmentKey, hostKey, isBlankish, isHostname, platformKey, tierKey } from "../normalize";
import { CONF, ClaimSink, keyFor, DISPATCHER_ID_RE, dispatcherId, hasRole, multi, ownerType, prose, roleRows, splitAlias } from "./helpers";
import type { Row } from "../fields";

const APP_FIELDS = ["application", "baid", "business_owner", "technical_owner", "owner", "platform", "hosting", "criticality", "lifecycle", "status", "support_group", "description", "dispatcher", "region"] as const;
const SITE_FIELDS = ["website", "url", "application", "baid", "brand", "region", "locale", "market", "platform", "environment", "cdn", "dispatcher", "owner"] as const;
const ENV_FIELDS = ["environment", "application", "baid", "tier", "platform", "hosting", "dispatcher", "url", "website", "region", "status"] as const;

/** "shared-platform", "Platform (shared)", "All applications", "multiple" are not application references. */
export function isSharedRef(v: string): boolean {
  return /^(shared|platform|all|multiple|various|many|any|n\/?a|none|internal|infrastructure)([\s-]+(platform|shared|apps?|applications?|services?))?$/i.test(v.trim());
}

export function appRefOf(r: Row): string {
  const a = r.get("application");
  if (a && !isBlankish(a) && !isSharedRef(a)) return a;
  const b = r.get("baid");
  return b && !isBlankish(b) ? b : "";
}

/** Record an application row (inventory, ownership matrix, service catalogue …). */
export function applicationRow(sink: ClaimSink, r: Row, conf: number) {
  const raw = appRefOf(r);
  if (!raw) return;
  const parts = multi(raw);
  const disp = dispatcherId(r.get("dispatcher"));
  if (parts.length > 1) {
    // A cell naming several applications is a reference list (e.g. "GCP, BEH, CSC"), not an inventory row.
    for (const p of parts) if (disp) sink.rel("application", p, "routes_through", "dispatcher", disp, r.locator, conf - 0.05);
    return;
  }
  const { name, alias } = splitAlias(raw);
  const key = sink.entity("application", name, r.locator, conf);
  if (!key) return;
  const add = (p: string, v: unknown) => sink.attr("application", key, name, p, v, r.locator, conf);
  if (alias) add("alias", alias);
  const baid = r.get("baid");
  if (baid && !isBlankish(baid) && baid !== raw) {
    add("baid", baid);
    sink.rel("application", name, "has_baid", "baid", baid, r.locator, conf);
  }
  const bo = r.get("business_owner"), to = r.get("technical_owner"), ow = r.get("owner");
  if (!isBlankish(bo)) add("business_owner", bo);
  if (!isBlankish(bo)) sink.rel(ownerType(bo), bo, "owns", "application", name, r.locator, conf, { role: "business" });
  if (!isBlankish(to)) { add("technical_owner", to); sink.rel(ownerType(to), to, "owns", "application", name, r.locator, conf, { role: "technical" }); }
  if (!isBlankish(ow)) { add("owner", ow); sink.rel(ownerType(ow), ow, "owns", "application", name, r.locator, conf); }
  const plat = r.get("platform");
  if (!isBlankish(plat)) { const p = platformKey(plat); add("platform", p.name); sink.rel("application", name, "runs_on", "platform", plat, r.locator, conf); }
  const host = r.get("hosting");
  if (!isBlankish(host)) add("hosting", host);
  add("criticality", r.get("criticality"));
  add("lifecycle", r.get("lifecycle") || r.get("status"));
  const sg = r.get("support_group");
  if (!isBlankish(sg)) { add("support_group", sg); }
  add("description", r.get("description"));
  if (disp) sink.rel("application", name, "routes_through", "dispatcher", disp, r.locator, conf);
}

function websiteRow(sink: ClaimSink, r: Row, conf: number) {
  const rawHost = r.get("website") || r.get("url");
  if (!rawHost || !isHostname(rawHost)) return;
  const host = hostKey(rawHost);
  const key = sink.entity("website", host, r.locator, conf);
  if (!key) return;
  const add = (p: string, v: unknown) => sink.attr("website", key, host, p, v, r.locator, conf);
  const url = r.get("url");
  if (url && /^https?:\/\//i.test(url)) add("url", url);
  const env = r.get("environment");
  if (!isBlankish(env)) { const e = environmentKey(env); add("environment", e.name); sink.rel("website", host, "deployed_to", "environment", env, r.locator, conf); }
  const brand = r.get("brand");
  if (!isBlankish(brand)) { add("brand", brand); sink.rel("website", host, "has_brand", "brand", brand, r.locator, conf); }
  // "NA" in a region column means North America, not "n/a".
  const regionRaw = r.get("region");
  const region = /^na$/i.test(regionRaw.trim()) ? "North America" : regionRaw;
  if (!isBlankish(region)) { add("region", /^north america$/i.test(region) ? "NA" : region); sink.rel("website", host, "located_in", "region", region, r.locator, conf); }
  const loc = r.get("locale") || r.get("market");
  if (!isBlankish(loc)) add("locale", loc);
  const plat = r.get("platform");
  if (!isBlankish(plat)) add("platform", platformKey(plat).name);
  const app = appRefOf(r);
  if (app) {
    const { name, alias } = splitAlias(app);
    sink.rel("website", host, "serves", "application", name, r.locator, conf);
    if (alias) sink.claims.push({ capability: sink.capability, subjectType: "application", subjectKey: keyOfApp(name), subjectName: name, predicate: "alias", value: alias, locator: r.locator, confidence: conf });
  }
  const cdn = r.get("cdn");
  if (!isBlankish(cdn)) { add("cdn", cdn); sink.rel("website", host, "routes_through", "cdn", cdn, r.locator, conf); }
  const disp = dispatcherId(r.get("dispatcher"));
  if (disp) sink.rel("website", host, "routes_through", "dispatcher", disp, r.locator, conf);
}

const keyOfApp = (n: string) => keyFor("application", n).key;

function environmentRow(sink: ClaimSink, r: Row, conf: number) {
  const app = appRefOf(r);
  if (!app) return;
  const { name } = splitAlias(app);
  const env = r.get("environment");
  const tier = tierKey(r.get("tier") || r.get("environment"));
  const appKeyStr = keyOfApp(name);
  if (!isBlankish(env)) {
    const e = environmentKey(env);
    sink.rel("application", name, "deployed_to", "environment", e.name, r.locator, conf);
    sink.attr("application", appKeyStr, name, "environments", e.name, r.locator, conf);
  }
  if (tier) { sink.rel("application", name, "has_tier", "aem_tier", tier.name, r.locator, conf); sink.attr("application", appKeyStr, name, "tiers", tier.name, r.locator, conf); }
  const plat = r.get("platform");
  if (!isBlankish(plat)) { sink.attr("application", appKeyStr, name, "platform", platformKey(plat).name, r.locator, conf); sink.rel("application", name, "runs_on", "platform", plat, r.locator, conf); }
  const disp = dispatcherId(r.get("dispatcher"));
  if (disp && (!tier || tier.key !== "author")) sink.rel("application", name, "routes_through", "dispatcher", disp, r.locator, conf);
}

/** "Global Commerce Portal (BAID-10234) - AEM 6.5" style mentions in prose. */
const APP_BAID_RE = /([A-Z][A-Za-z0-9&'’.-]*(?: [A-Z0-9&][A-Za-z0-9&'’.-]*){0,6})\s*\(\s*((?:BAID|BA)[-\s]?\d{3,})\s*\)(?:\s*[-–:]\s*(AEM 6\.5|AEMaaCS|AEM as a Cloud Service|AEM Cloud Service|Edge Delivery Services|EDS))?/g;

function proseApps(sink: ClaimSink, doc: ExtractInput) {
  for (const s of prose(doc)) {
    for (const m of s.text.matchAll(APP_BAID_RE)) {
      const name = m[1].replace(/^(The|A|An|And|Of|For|On|In)\s+/, "").trim();
      if (name.split(" ").length < 1 || /^(BAID|BA)$/i.test(name)) continue;
      const key = sink.entity("application", name, s.locator, CONF.prose + 0.1);
      if (!key) continue;
      sink.attr("application", key, name, "baid", m[2], s.locator, CONF.prose + 0.1);
      sink.rel("application", name, "has_baid", "baid", m[2], s.locator, CONF.prose + 0.1);
      if (m[3]) sink.rel("application", name, "runs_on", "platform", m[3], s.locator, CONF.prose);
    }
  }
}

/** RACI tables: the accountable party (A) for activities naming shared infrastructure owns it. */
function raciRows(sink: ClaimSink, rows: Row[]) {
  for (const r of rows) {
    const cells = Object.entries(r.values);
    const activity = cells[0]?.[1] ?? "";
    const ids = [...activity.matchAll(DISPATCHER_ID_RE)].map((m) => m[1].toLowerCase());
    if (!ids.length) continue;
    for (const [header, v] of cells.slice(1)) {
      if (!/\bA\b/.test(v)) continue;
      for (const id of ids) sink.rel(ownerType(header), header, "owns", "dispatcher", id, r.locator, CONF.table - 0.05, { raci: v });
    }
  }
}

export const componentInventory: Capability = {
  id: "component_inventory",
  applies: (doc) => hasRole(doc, "application", "website", "environment", "raci") || prose(doc).some((s) => APP_BAID_RE.test(s.text) && ((APP_BAID_RE.lastIndex = 0), true)),
  extract(doc) {
    const sink = new ClaimSink("component_inventory");
    for (const t of roleRows(doc, ["application"], [...APP_FIELDS])) for (const r of t.rows) applicationRow(sink, r, CONF.table);
    for (const t of roleRows(doc, ["website"], [...SITE_FIELDS])) for (const r of t.rows) websiteRow(sink, r, CONF.table);
    for (const t of roleRows(doc, ["environment"], [...ENV_FIELDS])) for (const r of t.rows) environmentRow(sink, r, CONF.table);
    for (const t of roleRows(doc, ["raci"], [])) raciRows(sink, t.rows);
    proseApps(sink, doc);
    return sink.claims;
  },
};

export type { ClaimDraft, Locator };
