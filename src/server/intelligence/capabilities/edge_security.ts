// Capability 5 — Edge security: dispatcher farms and filters, CDN and WAF posture, origin protection, TLS and
// certificates (the edge's trust material).
import type { Capability, ExtractInput } from "../types";
import type { Locator } from "../../ingest/types";
import { clean, hostKey, isBlankish, isHostname, parseDate, yesNo } from "../normalize";
import { CONF, ClaimSink, DISPATCHER_ID_RE, HAS_DISPATCHER_ID, dispatcherId, hasRole, multi, ownerType, prose, roleRows, splitAlias } from "./helpers";
import { appRefOf } from "./component_inventory";

export function wafMode(raw: string): "enforced" | "monitoring_only" | "configured" | "disabled" | "unknown" {
  const s = clean(raw).toLowerCase();
  if (!s) return "unknown";
  if (/(disabled|off|none|bypass|not configured|inactive)/.test(s)) return "disabled";
  if (/(monitor|detect|log[- ]?only|count|report[- ]?only|simulat|learning|alert[- ]?only)/.test(s)) return "monitoring_only";
  if (/(enforc|block|prevent|deny|active|on\b|protect)/.test(s)) return "enforced";
  if (/(configured|enabled|true|yes)/.test(s)) return "configured";
  return "unknown";
}

export function tlsMin(raw: string): string | null {
  const s = clean(raw).toUpperCase().replace(/\s+/g, "");
  const all = [...s.matchAll(/(?:TLS(?:V)?|SSL(?:V)?)?(1\.[0-3]|1\b|[23]\.0)/g)].map((m) => m[1] === "1" ? "1.0" : m[1]);
  if (!all.length) return null;
  return all.sort()[0];
}

export function issuerNorm(raw: string): string {
  return clean(raw).replace(/certificate authority/gi, "CA").replace(/\s+/g, " ");
}

/** "CN=www.example.com, O=…" → "www.example.com"; "host:443" → "host". */
export function certSubject(raw: string): string {
  const v = clean(raw);
  const m = v.match(/CN\s*=\s*([^,/]+)/i);
  return (m ? m[1] : v).replace(/:\d+$/, "").trim().toLowerCase();
}

function docVendor(doc: ExtractInput): string | null {
  for (const s of doc.parsed.segments) {
    if (s.kind !== "record") continue;
    const p = (s.locator as any).path as string;
    if (/\.(vendor|provider)$/i.test(p)) { const v = Object.values(s.data ?? {})[0]; if (v) return v; }
  }
  return null;
}

function edgeRows(sink: ClaimSink, doc: ExtractInput) {
  const vendor = docVendor(doc);
  for (const t of roleRows(doc, ["edge"], ["website", "url", "waf_mode", "origin_protection", "tls", "cdn", "application", "environment", "id"])) {
    const originCol = t.rows[0]?.table.headers.find((h) => /^origin[ ._-]?host(name)?$|^origin$/i.test(h) || /origin\.hostname/i.test(h));
    const protMethodCol = t.rows[0]?.table.headers.find((h) => /protection[ ._-]?method/i.test(h));
    const shieldCol = t.rows[0]?.table.headers.find((h) => /shield/i.test(h));
    for (const r of t.rows) {
      const raw = r.get("website") || r.get("url");
      if (!isHostname(raw)) continue;
      const host = hostKey(raw);
      const key = sink.entity("website", host, r.locator, CONF.record)!;
      const add = (p: string, v: unknown) => sink.attr("website", key, host, p, v, r.locator, CONF.record);
      if (t.map.waf_mode) {
        const mode = wafMode(r.get("waf_mode"));
        add("waf_mode", mode);
        const wafName = vendor ? `${vendor} WAF` : r.get("cdn") ? `${r.get("cdn")} WAF` : "Edge WAF";
        if (mode !== "disabled" && mode !== "unknown") sink.rel("website", host, "protected_by", "waf", wafName, r.locator, CONF.record, { mode });
        const id = r.get("id");
        if (id && /waf|pol/i.test(id)) add("waf_policy", id);
      }
      if (t.map.tls) { const v = tlsMin(r.get("tls")); if (v) add("tls_min", v); }
      if (t.map.origin_protection) {
        const enabled = yesNo(r.get("origin_protection"));
        if (enabled !== null) add("origin_protection", enabled);
        if (protMethodCol && r.values[protMethodCol]) add("origin_protection_method", r.values[protMethodCol]);
      } else if (shieldCol) {
        const v = yesNo(r.values[shieldCol]);
        if (v !== null) add("origin_protection", v);
      }
      const cdn = r.get("cdn");
      if (!isBlankish(cdn)) { add("cdn", cdn); sink.rel("website", host, "routes_through", "cdn", cdn, r.locator, CONF.record); }
      else if (t.map.tls || t.map.origin_protection) sink.rel("website", host, "routes_through", "cdn", vendor ? `${vendor} CDN` : "Edge CDN", r.locator, CONF.record - 0.05);
      if (originCol) {
        const disp = dispatcherId(r.values[originCol] ?? "");
        if (disp) sink.rel("website", host, "routes_through", "dispatcher", disp, r.locator, CONF.record);
        else if (r.values[originCol]) add("origin", r.values[originCol]);
      }
      const app = appRefOf(r);
      if (app) sink.rel("website", host, "serves", "application", splitAlias(app).name, r.locator, CONF.record);
    }
  }
}

function certificateRows(sink: ClaimSink, doc: ExtractInput) {
  for (const t of roleRows(doc, ["certificate"], ["common_name", "certificate", "sans", "issuer", "expiry", "not_before", "serial", "key_algorithm", "owner", "application", "environment", "website", "tls"])) {
    const endpointCol = t.rows[0]?.table.headers.find((h) => /endpoint/i.test(h));
    for (const r of t.rows) {
      const subj = r.get("common_name") || (isHostname(r.get("certificate")) ? r.get("certificate") : "");
      if (!subj) continue;
      const cn = certSubject(subj);
      if (!cn || !/[.*]/.test(cn)) continue;
      const key = sink.entity("certificate", cn, r.locator, CONF.table)!;
      const add = (p: string, v: unknown) => sink.attr("certificate", key, cn, p, v, r.locator, CONF.table);
      const exp = parseDate(r.get("expiry"));
      if (exp) add("expiry", exp);
      const nb = parseDate(r.get("not_before"));
      if (nb) add("not_before", nb);
      if (r.get("issuer")) add("issuer", issuerNorm(r.get("issuer")));
      add("serial", r.get("serial"));
      add("key_algorithm", r.get("key_algorithm"));
      const owner = r.get("owner");
      if (!isBlankish(owner)) { add("owner", owner); sink.rel(ownerType(owner), owner, "owns", "certificate", cn, r.locator, CONF.table); }
      const id = r.get("certificate");
      if (id && !isHostname(id)) add("certificate_id", id);
      const env = r.get("environment");
      if (!isBlankish(env)) add("environment", env);
      const app = appRefOf(r);
      if (app) add("application", splitAlias(app).name);
      const hosts = new Set<string>();
      if (!cn.startsWith("*.")) hosts.add(cn);
      for (const s of multi(r.get("sans"))) if (isHostname(s) && !s.startsWith("*")) hosts.add(hostKey(s));
      if (endpointCol && isHostname(r.values[endpointCol] ?? "")) hosts.add(hostKey(r.values[endpointCol]));
      if (r.get("sans")) add("sans", multi(r.get("sans")).map((s) => s.toLowerCase()));
      for (const h of hosts) sink.rel("domain", h, "has_certificate", "certificate", cn, r.locator, CONF.table);
      const protocols = r.get("tls");
      if (protocols) {
        const min = tlsMin(protocols);
        for (const h of hosts) { sink.attr("domain", h, h, "tls_protocols", protocols, r.locator, CONF.record); if (min) sink.attr("domain", h, h, "tls_min", min, r.locator, CONF.record); }
      }
    }
  }
}

// ── Dispatcher configuration files (Apache dispatcher .any syntax) ──
const SENSITIVE_PROBES: { path: string; label: string }[] = [
  { path: "/system/console/bundles", label: "/system/console (OSGi Felix web console)" },
  { path: "/crx/de/index.jsp", label: "/crx/de (CRXDE Lite)" },
  { path: "/crx/packmgr/index.jsp", label: "/crx/packmgr (package manager)" },
  { path: "/bin/querybuilder.json", label: "/bin/querybuilder.json (QueryBuilder)" },
  { path: "/libs/granite/core/content/login.html", label: "/libs/granite login" },
  { path: "/content/site.infinity.json", label: "*.infinity.json (content enumeration)" },
  { path: "/etc/replication/agents.author.html", label: "/etc/replication (replication agents)" },
];

function globToRe(glob: string): RegExp {
  return new RegExp("^" + glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
}

export function analyzeDispatcherFilters(text: string): { denyByDefault: boolean; exposed: { label: string; rule: string; url: string }[]; rules: number; invalidationOpen: boolean } {
  const block = blockOf(text, "filter");
  const rules: { id: string; type: string; url?: string; glob?: string; selectors?: string; extension?: string }[] = [];
  if (block) {
    for (const m of block.matchAll(/\/([0-9A-Za-z_-]+)\s*\{([^{}]*)\}/g)) {
      const body = m[2];
      const g = (k: string) => body.match(new RegExp(`\\/${k}\\s+["']([^"']*)["']`))?.[1];
      const type = g("type");
      if (!type) continue;
      rules.push({ id: m[1], type: type.toLowerCase(), url: g("url") ?? g("path"), glob: g("glob"), selectors: g("selectors"), extension: g("extension") });
    }
  }
  const matches = (r: (typeof rules)[number], path: string) => {
    if (r.url) {
      if (!globToRe(r.url).test(path)) return false;
    } else if (r.glob) {
      if (!globToRe(r.glob).test(`GET ${path} HTTP/1.1`) && !globToRe(r.glob).test(path)) return false;
    } else if (!r.selectors && !r.extension) return false;
    if (r.selectors) { const sel = path.split("/").pop()!.split(".").slice(1, -1); if (!sel.some((s) => new RegExp(`^${r.selectors}$`).test(s))) return false; }
    if (r.extension) { const ext = path.split(".").pop()!; if (!new RegExp(`^${r.extension}$`).test(ext)) return false; }
    return true;
  };
  const exposed: { label: string; rule: string; url: string }[] = [];
  for (const p of SENSITIVE_PROBES) {
    let last: (typeof rules)[number] | null = null;
    for (const r of rules) if (matches(r, p.path)) last = r;
    if (last && last.type === "allow") exposed.push({ label: p.label, rule: last.id, url: last.url ?? last.glob ?? "" });
  }
  const first = rules[0];
  const denyByDefault = !!first && first.type === "deny" && (first.url === "*" || first.glob === "*");
  const ac = blockOf(text, "allowedClients");
  const invalidationOpen = !!ac && /\/glob\s+["']\*["']\s*\/type\s+["']allow["']|\/type\s+["']allow["']\s*\/glob\s+["']\*["']/.test(ac) && !/\/type\s+["']deny["']/.test(ac.split(/\/type\s+["']allow["']/)[1] ?? "");
  return { denyByDefault, exposed, rules: rules.length, invalidationOpen };
}

function blockOf(text: string, name: string): string | null {
  const i = text.search(new RegExp(`\\/${name}\\s*\\{`));
  if (i < 0) return null;
  let depth = 0;
  for (let j = text.indexOf("{", i); j < text.length; j++) {
    if (text[j] === "{") depth++;
    else if (text[j] === "}") { depth--; if (depth === 0) return text.slice(i, j + 1); }
  }
  return text.slice(i);
}

export const isDispatcherConfig = (doc: ExtractInput) => /\/(virtualhosts|filter|renders)\s*\{/.test(doc.parsed.text);

function dispatcherConfig(sink: ClaimSink, doc: ExtractInput) {
  const text = doc.parsed.text.replace(/\r/g, "");
  const segs = doc.parsed.segments;
  const locOf = (re: RegExp): Locator => segs.find((s) => re.test(s.text))?.locator ?? segs[0]?.locator ?? { paragraph: 1 };
  const header = (label: RegExp) => text.match(new RegExp(`^\\s*#\\s*(?:${label.source})\\s*:\\s*(.+)$`, "im"))?.[1]?.trim();
  const farmM = text.match(/^\s*\/([A-Za-z][\w-]*)\s*\{\s*$/m) ?? text.match(/^\s*\/([A-Za-z][\w-]*)\s*\{/m);
  const farm = farmM && !/^(filter|cache|virtualhosts|renders|clientheaders|rules|invalidate)$/.test(farmM[1]) ? farmM[1] : null;
  const dispRaw = header(/dispatcher|dispatcher pool|pool/) ?? text.match(DISPATCHER_ID_RE)?.[0] ?? farm;
  if (!dispRaw) return;
  const disp = dispatcherId(dispRaw) ?? dispRaw.split(/[\s(]/)[0].toLowerCase();
  const loc = locOf(/dispatcher|farm/i);
  const conf = 0.86; // configuration files are authoritative for what the dispatcher serves
  const key = sink.entity("dispatcher", disp, loc, conf)!;
  const add = (p: string, v: unknown, l: Locator = loc) => sink.attr("dispatcher", key, disp, p, v, l, conf);
  if (farm) add("farms", farm);
  const hosts = (dispRaw.match(/\(([^)]*)\)/)?.[1] ?? "").split(/[,\s]+/).filter(isHostname);
  if (hosts.length) {
    add("hosts", hosts);
    // The farm runs on its nodes: a node outage degrades the farm (and everything routed through it).
    for (const h of hosts) if (isHostname(h)) sink.relKeys("dispatcher", key, disp, "runs_on", "domain", hostKey(h), hostKey(h), loc, conf);
  }
  // Applications / services declared in the farm header.
  const apps = header(/applications?|services?/);
  if (apps) for (const a of multi(apps.replace(/\s+and\s+/g, ", "))) sink.rel("application", splitAlias(a.replace(/\s*\((?:BAID|BA)[-\s]?\d+\)/i, "")).name, "routes_through", "dispatcher", disp, locOf(/applications?|services?/i), conf);
  const repo = header(/repository|repo/);
  if (repo) sink.rel("dispatcher", disp, "uses_repository", "repository", repo.split(/\s+/)[0], locOf(/repository/i), conf);
  const managed = header(/managed by|owner/);
  if (managed) add("managed_by", managed);
  const vh = blockOf(text, "virtualhosts");
  const vhLoc = locOf(/\/virtualhosts/);
  if (vh) for (const m of vh.matchAll(/["']([^"']+)["']/g)) if (isHostname(m[1]) && !m[1].includes("*")) sink.rel("website", hostKey(m[1]), "routes_through", "dispatcher", disp, vhLoc, conf);
  const f = analyzeDispatcherFilters(text);
  const fLoc = locOf(/\/filter/);
  add("filter_rules", f.rules, fLoc);
  add("deny_by_default", f.denyByDefault, fLoc);
  if (f.exposed.length) add("exposed_paths", f.exposed.map((e) => `${e.label} — allowed by rule /${e.rule} (${e.url})`), fLoc);
  add("invalidation_open_to_all", f.invalidationOpen, locOf(/allowedClients/));
}

// ── Prose: shared dispatcher dependencies described in architecture documents and runbooks ──
const NAME = "[A-Z][A-Za-z0-9&'’-]*(?: (?:[A-Z][A-Za-z0-9&'’-]*|of|and|&)){0,5}";
function nameList(s: string): string[] {
  return s.replace(/\s+and\s+/g, ", ").split(/\s*,\s*/).map((x) => x.replace(/\s*\((?:BAID|BA)[-\s]?\d+\)/i, "").trim()).filter((x) => new RegExp(`^${NAME}$`).test(x) && x.split(" ").length <= 6);
}
function proseDispatcher(sink: ClaimSink, doc: ExtractInput) {
  for (const s of prose(doc)) {
    const t = s.text.replace(/\s+/g, " ");
    if (!HAS_DISPATCHER_ID.test(t)) continue;
    for (const sentence of t.split(/(?<=\.)\s+(?=[A-Z0-9•-])|\s•\s/)) {
      const ids = [...sentence.matchAll(DISPATCHER_ID_RE)].map((m) => m[1].toLowerCase());
      if (!ids.length) continue;
      const disp = ids[0];
      // "Websites behind disp-x: a, b, c"
      const w = sentence.match(/(?:websites?|sites?|hostnames?|domains?) (?:behind|served by|on|using|routed through)\s+[\w-]+\s*:\s*(.+)$/i);
      if (w) for (const h of w[1].split(/[,\s]+/).map((x) => x.replace(/\.$/, ""))) if (isHostname(h)) sink.rel("website", hostKey(h), "routes_through", "dispatcher", disp, s.locator, CONF.prose);
      // "the publish tier of A, B and C is fronted by … (disp-x" / "disp-x … fronts the publish tier of A, B, C" / "pool disp-x serves A, B and C"
      const m1 = sentence.match(new RegExp(`(?:publish tier of|tier of|applications?)\\s+(${NAME}(?:,\\s*(?:and\\s+)?${NAME})*)\\s+(?:is|are)\\s+(?:fronted|served|delivered)`));
      const m2 = sentence.match(new RegExp(`(?:fronts|serves|supports|hosts) (?:the )?(?:publish tier of |traffic for )?(${NAME}(?:,\\s*(?:and\\s+)?${NAME})*)`));
      const m3 = sentence.match(new RegExp(`^(?:The )?(${NAME}(?:\\s*\\((?:BAID|BA)[-\\s]?\\d+\\))?)\\s+(?:runs on|uses|is served by|sits behind|is fronted by)\\s+(?:a |the )?(?:dedicated |shared )?(?:dispatcher|farm|pool)`));
      for (const m of [m1, m2, m3]) if (m) for (const n of nameList(m[1])) if (!/^(The|Publish|Dispatcher|Websites?|Its)$/i.test(n) && !HAS_DISPATCHER_ID.test(n)) sink.rel("application", n, "routes_through", "dispatcher", disp, s.locator, CONF.prose);
      }
  }
}

export const edgeSecurity: Capability = {
  id: "edge_security",
  applies: (doc) => hasRole(doc, "edge", "certificate") || isDispatcherConfig(doc) || /\b(disp|dsp)[-_][a-z0-9-]+/i.test(doc.parsed.text),
  extract(doc) {
    const sink = new ClaimSink("edge_security");
    edgeRows(sink, doc);
    certificateRows(sink, doc);
    if (isDispatcherConfig(doc)) dispatcherConfig(sink, doc);
    else proseDispatcher(sink, doc);
    return sink.claims;
  },
};
