// Generic header-synonym matching. Capabilities never key off file names or exact column titles: a column is
// recognised by what it means ("App Name", "Application", "Service name", "System" → application).
import type { Locator, ParsedTable } from "../ingest/types";
import type { ExtractInput } from "./types";

export type Field =
  | "application" | "baid" | "owner" | "business_owner" | "technical_owner" | "team" | "support_group" | "email"
  | "website" | "url" | "brand" | "region" | "locale" | "market"
  | "platform" | "hosting" | "environment" | "tier" | "criticality" | "status" | "lifecycle"
  | "dispatcher" | "farm" | "cdn" | "waf" | "waf_mode" | "origin_protection" | "tls" | "dns_type" | "dns_value" | "ttl"
  | "repository" | "repo_type" | "branch" | "ci" | "language" | "last_commit" | "tests" | "quality_gate" | "visibility"
  | "certificate" | "common_name" | "sans" | "issuer" | "expiry" | "not_before" | "serial" | "key_algorithm"
  | "library" | "group" | "version" | "ecosystem" | "scope" | "cve" | "severity" | "cvss" | "fixed_in" | "component"
  | "title" | "description" | "finding" | "remediation"
  | "account" | "role" | "system" | "mfa" | "last_review" | "account_type" | "credential_type" | "last_rotated" | "rotation_policy" | "purpose" | "notes"
  | "integration" | "integration_id" | "direction" | "protocol" | "auth" | "external" | "data_class"
  | "monitor" | "check_type" | "target" | "frequency" | "channel" | "fired" | "delivered" | "acknowledged" | "resolved"
  | "rto" | "rpo" | "recovery_method" | "last_test" | "test_result" | "runbook"
  | "control_id" | "requirement" | "section" | "section_title" | "applicability" | "evidence_hint" | "control_title"
  | "evidence" | "evidence_date" | "evidence_status" | "reviewer"
  | "debt_id" | "area" | "impact" | "effort" | "priority" | "acceptance" | "depends_on" | "target_date" | "program" | "id";

/** [exact phrases, contains-regex]. Header text is lowercased, punctuation folded to spaces. */
const F: Record<Field, [string[], RegExp?, RegExp?]> = {
  application: [["application", "app", "app name", "application name", "service name", "service", "digital service", "system name", "business application", "business service", "application service", "product", "digital product", "solution", "workload", "owning application", "related application", "consumer application", "source application", "affected application", "application s", "applications", "app s", "apps"], /\b(application|app)\b.*\bname\b|^(owning|parent|affected|related) (app|application)/, /\b(owner|id|baid|type|tier|count|url|repo|criticality)\b/],
  baid: [["baid", "ba id", "business application id", "business app ref", "business application ref", "ba ref", "baid ref", "app ref", "business app reference", "bus app id", "app id", "application id", "business app id", "bapp id", "apm id", "cmdb id", "ci id"], /\bbaid\b|business app(lication)? (id|identifier|ref|reference)/],
  owner: [["owner", "owned by", "owner name", "asset owner", "system owner", "primary owner", "contact", "owner contact", "accountable", "responsible", "custodian", "steward", "accountable person", "certificate owner", "account owner", "integration owner", "responsible person", "accountable party"], /\bowner\b|custodian|accountable (person|party)/, /\b(business|product|technical|tech|engineering|email|team)\b/],
  business_owner: [["business owner", "product owner", "accountable product owner", "accountable owner business", "accountable owner", "business contact", "service owner", "accountable business owner", "business owner a"], /\b(business|product) owner\b|^accountable/],
  technical_owner: [["technical owner", "tech owner", "engineering owner", "tech lead", "engineering lead", "lead engineer", "dev lead", "development lead", "technical lead", "responsible engineer", "technical contact", "application owner technical", "technical owner r"], /\b(technical|tech|engineering|development|dev) (owner|lead|contact)\b/],
  team: [["team", "owning team", "responsible team", "squad", "department", "group owner", "delivery team"], /\bteam\b/, /support/],
  support_group: [["support group", "resolver group", "assignment group", "support team", "l2 support", "operations team", "on call", "escalation"], /support (group|team)|resolver|assignment group|on.?call/],
  email: [["email", "e mail", "owner email", "contact email"], /e.?mail/],
  website: [["website", "site", "domain", "hostname", "host", "fqdn", "primary domain", "web address", "domain name", "site domain", "dns name", "vanity domain", "site hostname", "public hostname", "website domain", "endpoint", "custom domains", "primary url", "site url"], /\b(domain|hostname|fqdn|website)\b/, /\b(count|type|registrar|owner|expiry|origin)\b/],
  url: [["url", "public url", "base url", "address", "link", "publish url"], /\burl\b/, /\b(author|preview|repository|repo)\b/],
  brand: [["brand", "brand name", "label", "marque"], /\bbrand\b/],
  region: [["region", "geo", "geography", "market region", "cloud region", "location", "data center", "datacenter", "hosting region"], /\bregion\b/],
  locale: [["locale", "language", "lang"], /\blocale\b/],
  market: [["market", "country", "countries"], /\b(market|country)\b/],
  platform: [["platform", "hosting platform", "technology", "cms", "aem platform", "stack", "aem flavor", "delivery platform", "runtime", "delivery stack", "tech stack", "aem runtime", "platform type"], /\bplatform\b|aem (version|flavou?r)/, /\bid\b/],
  hosting: [["hosting", "hosted on", "hosting model", "infrastructure", "hosting provider", "service model"], /\bhost(ing|ed)\b/, /\bname\b/],
  environment: [["environment", "env", "environments", "environment type", "environment name", "stage"], /\benvironment\b|^env\b/, /\b(id|count|scope)\b/],
  tier: [["aem tier", "instance type", "node type", "instance role", "tiers", "instance", "role tier", "aem instance"], /aem tier|instance (type|role)/],
  criticality: [["criticality", "business criticality", "critical", "importance", "business tier", "impact tier", "service criticality", "service tier", "tier level", "business impact tier"], /criticality|service tier/],
  status: [["status", "state", "current status", "lifecycle status"], /^status\b|\bstatus$/, /\b(evidence|test|waf|mfa)\b/],
  lifecycle: [["lifecycle", "lifecycle stage", "life cycle"], /lifecycle/],
  dispatcher: [["dispatcher", "dispatcher farm", "dispatcher cluster", "dispatcher host", "dispatcher name", "dispatcher id", "web tier", "dispatcher pool", "shared dispatcher", "dispatcher farms"], /dispatcher/, /\b(version|module)\b/],
  farm: [["farm", "farm name", "dispatcher farm"], /\bfarm\b/],
  cdn: [["cdn", "provider", "cdn vendor", "cdn provider", "cdn service", "edge", "edge provider", "cdn property", "cdn configuration", "cdn platform", "content delivery network", "delivery network", "edge network"], /\bcdn\b|content delivery|^edge\b/, /\b(tls|origin|waf)\b/],
  waf: [["waf", "waf policy", "web application firewall", "firewall", "waf profile", "security policy"], /\bwaf\b|application firewall/, /\b(mode|status|enforcement)\b/],
  waf_mode: [["waf mode", "waf status", "mode", "enforcement", "enforcement mode", "action", "waf enforcement", "policy mode", "protection mode", "waf action", "waf"], /waf (mode|status|action)|enforcement|^mode$/],
  origin_protection: [["origin protection", "origin protection enabled", "origin shield", "origin lock", "origin locked", "origin restricted", "origin access", "origin auth", "direct origin access blocked", "origin allowlist"], /origin (protection|shield|lock|restrict|access|auth|allow)/],
  tls: [["tls", "min tls", "tls min", "tls minimum", "minimum tls", "tls version", "min tls version", "minimum protocol", "tls policy", "ssl protocol", "protocols", "tls min version", "accepted protocols"], /\btls\b.*(min|version)|min.*\btls\b|\bssl\b|min(imum)? protocol|^protocols$/],
  dns_type: [["type", "record type", "rr type", "rrtype"], /record type/],
  dns_value: [["value", "target", "data", "points to", "cname target", "record value", "content", "answer", "rdata"], /points to|record (value|data)|cname target/],
  ttl: [["ttl"]],
  repository: [["repository", "repo", "git repo", "repository name", "repo name", "source repository", "git repository", "code repository", "scm", "repository url", "repo url", "source repo", "codebase", "git project"], /\brepo(sitory)?\b/, /\b(type|owner|count|visibility|branch)\b/],
  repo_type: [["repository type", "repo type", "type of repository", "kind"], /repo(sitory)? type/],
  branch: [["branch", "default branch", "main branch", "release branch"], /branch/],
  ci: [["ci", "ci cd", "ci system", "pipeline", "build pipeline", "build system", "ci tool", "deployment pipeline"], /\bci\b|pipeline|build system/, /\b(gate|quality)\b/],
  language: [["language", "primary language", "tech stack", "languages"], /language/],
  last_commit: [["last commit", "last commit date", "last push", "last activity", "updated", "last updated"], /last (commit|push|activity)/],
  tests: [["tests", "unit tests", "test coverage", "coverage", "automated tests", "has tests", "test suite"], /\btests?\b|coverage/],
  quality_gate: [["quality gate", "quality gates", "sonar", "code quality", "sast", "security scan", "scan in ci"], /quality|sonar|sast|code scan/],
  visibility: [["visibility", "access", "public private"], /visibility/],
  certificate: [["certificate", "certificate name", "cert", "cert name", "certificate id", "cert id", "certificate ref", "certificate reference"], /\bcert(ificate)?\b/, /\b(authority|owner|expir|issuer|serial|type|status)\b/],
  common_name: [["common name", "cn", "subject", "subject cn", "common name cn", "subject common name", "primary domain", "certificate subject", "host name covered", "subject name"], /common name|\bcn\b|^subject/],
  sans: [["sans", "san", "subject alternative names", "subject alt names", "alt names", "alternative names", "additional domains", "san entries"], /\bsans?\b|alternative name|alt names/],
  issuer: [["issuer", "ca", "certificate authority", "issued by", "issuing ca", "issuing authority"], /issuer|issued by|certificate authority/],
  expiry: [["expiry", "cert expiry", "certificate expiry", "expires", "expiry date", "expiration", "expiration date", "not after", "valid to", "valid until", "expires on", "valid thru", "notafter", "expiry utc", "end date", "valid through", "expires at"], /expir|not ?after|valid (to|until|thru|through)/],
  not_before: [["not before", "valid from", "issued", "issue date", "issued on", "notbefore", "start date"], /not ?before|valid from|issued( on| date)?$/],
  serial: [["serial", "serial number", "thumbprint", "fingerprint", "sha1 fingerprint", "sha256 fingerprint"], /serial|thumbprint|fingerprint/],
  key_algorithm: [["key algorithm", "key type", "algorithm", "signature algorithm", "key", "public key"], /algorithm|key (type|size)/],
  library: [["library", "package", "dependency", "artifact", "artifactid", "artifact id", "module", "package name", "dependency name", "library name", "component name", "npm package", "maven artifact"], /\b(package|library|dependency|artifact)\b/, /\b(manager|version|group|type|count|ecosystem|scope)\b/],
  group: [["groupid", "group id", "group", "namespace", "organization", "vendor"], /group ?id/],
  version: [["version", "current version", "installed version", "library version", "package version", "release", "detected version", "version in use", "resolved version"], /\bversion\b/, /\b(fix|fixed|platform|aem|tls|framework|safe|target|patched)\b/],
  ecosystem: [["ecosystem", "package manager", "package type", "language ecosystem"], /ecosystem|package (manager|type)/],
  scope: [["scope", "dependency scope", "dependency type"], /\bscope\b/],
  cve: [["cve", "cve id", "cve ids", "vulnerability id", "advisory", "advisory id", "cves", "vuln id", "cve reference", "cve number"], /\bcve\b|advisory|vuln(erability)? id/],
  severity: [["severity", "risk", "risk rating", "cvss severity", "rating", "risk level", "severity level", "sev"], /severity|risk (rating|level)/],
  cvss: [["cvss", "cvss score", "score", "base score", "cvss v3", "cvss3"], /cvss|base score/],
  fixed_in: [["fixed in", "fix version", "fixed version", "patched version", "remediated version", "upgrade to", "safe version", "target version"], /fix(ed)? (in|version)|patched|upgrade to|safe version/],
  component: [["component", "affected component", "component version", "affected package", "affected library", "asset", "affected asset", "location", "found in"], /affected (component|package|library|asset)|^component\b/, /\bname\b/],
  title: [["title", "name", "summary", "short description", "headline", "subject line", "item"], /^title\b|summary/],
  description: [["description", "details", "detail", "observation", "explanation", "narrative", "comments", "comment"], /description|details|observation/],
  finding: [["finding", "issue", "vulnerability", "vulnerability name", "finding title", "issue title", "plugin name", "check name", "weakness"], /finding|vulnerability name|issue/],
  remediation: [["remediation", "recommendation", "fix", "solution", "mitigation", "recommended action", "remediation guidance"], /remediat|recommend|mitigat/],
  account: [["account", "account name", "username", "user", "identity", "principal", "login", "login name", "user id", "service account", "service identity", "client id", "technical account", "integration user", "account id", "identity name", "privileged account", "id name"], /\baccount\b|identity|principal|user ?name/, /\b(type|owner|status)\b/],
  role: [["role", "roles", "privilege", "privileges", "access level", "permission", "permissions", "group membership", "groups", "entitlement", "entitlements", "privilege level", "access", "role entitlement"], /\brole|privilege|permission|entitlement|access level/],
  system: [["system", "target system", "platform system", "platform", "on platform", "applies to system", "resource", "scope system", "on system", "asset system", "system platform", "tool"], /^system\b|target system/],
  mfa: [["mfa", "2fa", "multi factor", "mfa enabled", "mfa status", "two factor", "mfa enforced", "strong auth"], /\bmfa\b|2fa|multi.?factor|two.?factor/],
  last_review: [["last review", "last reviewed", "review date", "last access review", "reviewed on", "reviewed at", "date reviewed", "last certification", "last recertified", "recertified"], /last (access )?review|reviewed|recertif/],
  account_type: [["account type", "type of account", "identity type", "privilege type"], /(account|identity) type/],
  credential_type: [["credential type", "credential", "auth type", "secret type", "authentication type", "credential kind"], /credential|secret type/],
  last_rotated: [["last rotated", "rotated", "last rotation", "rotation date", "credential age", "secret last rotated"], /rotated|last rotation/],
  rotation_policy: [["rotation policy", "rotation", "rotation period", "rotation interval", "policy"], /rotation (policy|period|interval)/],
  purpose: [["purpose", "usage", "used for", "function", "use case"], /purpose|used for/],
  notes: [["notes", "note", "remarks", "comments", "comment", "additional notes"], /notes?|remarks/],
  integration: [["integration", "integration name", "interface", "interface name", "api", "api name", "connection", "flow", "data flow"], /\b(integration|interface)\b/, /\bid\b/],
  integration_id: [["integration id", "interface id", "int id", "api id"], /(integration|interface) id/],
  direction: [["direction", "flow direction", "data direction"], /direction/],
  protocol: [["protocol", "transport", "interface type", "technology protocol"], /protocol|transport/],
  auth: [["authentication", "auth", "auth method", "authentication method", "auth mechanism", "authn", "security mechanism"], /auth(entication)?( method| mechanism)?$|^authn/, /type/],
  external: [["external system", "external service", "target system", "counterparty", "third party", "vendor", "provider", "partner system", "connected system", "remote system", "external party"], /external|third.?party|counterparty|vendor/],
  data_class: [["data classification", "data class", "classification", "data sensitivity", "sensitivity"], /data (class|sensitiv)|sensitivity/],
  monitor: [["monitor", "monitor name", "check", "check name", "alert", "alert name", "alert rule", "probe", "probes", "synthetic check", "monitor id", "rule name"], /\bmonitor\b|\bprobe\b|alert (rule|name)|check name/, /\b(type|frequency|channel)\b/],
  check_type: [["type", "check type", "monitor type", "probe type"], /(check|monitor|probe) type/],
  target: [["target", "monitored url", "endpoint", "url monitored", "monitored host", "target url", "resource monitored", "monitored resource", "monitored site"], /monitored|target/],
  frequency: [["frequency", "interval", "schedule", "polling interval"], /frequency|interval/],
  channel: [["channel", "notification channel", "notify", "notification", "routing", "route", "alert route", "escalation channel", "destination", "alert destination", "delivered to", "alert channels", "alert channel", "pager", "notify via"], /channel|notif|destination|^route$|routing|delivered to/],
  fired: [["fired", "fired at", "triggered", "triggered at", "alert time", "raised at", "opened at", "detected at", "fired utc"], /fired|trigger|raised|opened at|detected at/],
  delivered: [["delivered", "delivered at", "notification sent", "notified", "delivery status", "notification delivered", "sent at"], /deliver|notif(ied|ication sent)|sent at/],
  acknowledged: [["acknowledged", "acknowledged at", "ack", "acked", "ack at", "acknowledged by"], /acknowledg|\back(ed)?\b/],
  resolved: [["resolved", "resolved at", "closed at", "recovered", "recovered at", "cleared at"], /resolved|recovered|cleared|closed at/],
  rto: [["rto", "recovery time objective", "recovery time", "rto target"], /\brto\b|recovery time/],
  rpo: [["rpo", "recovery point objective", "recovery point"], /\brpo\b|recovery point/],
  recovery_method: [["backup method", "method", "recovery method", "backup approach", "backup strategy", "restore method", "backup"], /(backup|recovery|restore) (method|strategy|approach)/],
  last_test: [["last test", "last tested", "last dr test", "last restore test", "test date", "tested on", "last restore", "last exercise", "dr test date", "last dr exercise", "last route test"], /last (dr |restore |route )?(test|exercise)|tested|test date|exercise/],
  test_result: [["test result", "result", "outcome", "last result", "dr result", "restore result"], /result|outcome/],
  runbook: [["runbook", "procedure", "playbook", "runbook link", "sop"], /runbook|playbook|procedure/],
  control_id: [["control id", "control ref", "requirement id", "req id", "id", "ref", "reference", "control", "control number", "control no", "clause", "check id", "requirement ref", "req ref", "control reference", "item id", "requirement no", "#"], /^(control|requirement|req|item|check)\s*(id|ref|no|number|#)$/],
  requirement: [["requirement", "description", "control description", "control statement", "requirement text", "statement", "objective", "control objective", "requirement description", "control text", "expectation", "requirement statement"], /requirement|control (description|statement|text)|statement/, /\b(id|ref|no|number)\b/],
  section: [["section", "section id", "section no", "section number", "domain", "category", "chapter", "area", "family", "control family", "theme", "pillar", "section ref", "control domain", "control area"], /^section\b|^chapter|control family/, /title|name/],
  section_title: [["section title", "section name", "domain name", "category name", "family name", "chapter title"], /section (title|name)/],
  applicability: [["applicability", "applies to", "applicable to", "scope", "platform scope", "applicable platforms", "in scope", "environment scope"], /applic|applies to|in scope/],
  evidence_hint: [["evidence expected", "evidence required", "expected evidence", "evidence hint", "evidence source", "verification method", "evidence examples", "how to verify", "verification", "audit evidence", "suggested evidence"], /evidence|verif/, /\b(date|status|id|reviewed|owner|link|location)\b/],
  control_title: [["control title", "control name", "title", "name", "control"], /control (title|name)/],
  evidence: [["evidence", "evidence item", "evidence reference", "evidence document", "evidence file", "evidence artifact", "evidence provided", "artifact", "proof", "evidence title", "evidence name"], /evidence( item| ref| document| title| name)?$/],
  evidence_date: [["evidence date", "date collected", "collected", "collected on", "as of", "date", "evidence collected", "captured", "obtained", "review date", "reviewed on"], /collected|evidence date|captured|obtained|as of/],
  evidence_status: [["evidence status", "status", "verification status", "review status"], /evidence status|verification status/],
  reviewer: [["reviewer", "reviewed by", "assessor", "verified by"], /reviewer|reviewed by|assessor/],
  debt_id: [["debt id", "td id", "item id", "debt ref", "ref", "id", "item ref"], /debt (id|ref)|^td/],
  area: [["area", "category", "debt type", "type", "debt area", "domain", "debt category"], /debt (type|area|category)/],
  impact: [["impact", "business impact", "risk impact", "consequence"], /impact/],
  effort: [["effort", "estimate", "estimated effort", "size", "t shirt size", "story points", "person days", "effort days", "cost"], /effort|estimate|size/],
  priority: [["priority", "prio", "rank", "importance"], /priority|prio\b/],
  acceptance: [["acceptance criteria", "definition of done", "done when", "exit criteria", "success criteria"], /acceptance|definition of done|exit criteria|success criteria/],
  depends_on: [["depends on", "dependencies", "dependency", "blocked by", "prerequisite", "prerequisites"], /depends|blocked by|prerequisite/],
  target_date: [["target date", "due date", "due", "deadline", "target", "planned date", "target quarter"], /due|deadline|target (date|quarter)/],
  program: [["program", "program name", "program id", "cloud manager program"], /\bprogram\b/],
  id: [["id", "identifier", "ref", "reference", "key", "#"]],
};

export const normHeader = (h: string) => h.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().replace(/[_\-./()#:?*&'"’,]+/g, " ").replace(/\s+/g, " ").trim();

const cache = new Map<string, boolean>();
export function headerIs(header: string, field: Field): boolean {
  const ck = `${field}\u0000${header}`;
  const c = cache.get(ck);
  if (c !== undefined) return c;
  const h = normHeader(header);
  const [exact, contains, exclude] = F[field];
  let ok = exact.includes(h);
  if (!ok && contains && contains.test(h)) ok = !(exclude && exclude.test(h));
  cache.set(ck, ok);
  return ok;
}

/** Map header → field for a table. Exact phrase matches win over contains matches; one header per field. */
export function mapHeaders(headers: string[], fields: Field[]): Partial<Record<Field, string>> {
  const out: Partial<Record<Field, string>> = {};
  const used = new Set<string>();
  // Pass 1: exact matches.
  for (const f of fields) {
    const h = headers.find((x) => !used.has(x) && F[f][0].includes(normHeader(x)));
    if (h) { out[f] = h; used.add(h); }
  }
  // Pass 2: contains matches.
  for (const f of fields) {
    if (out[f]) continue;
    const h = headers.find((x) => !used.has(x) && headerIs(x, f));
    if (h) { out[f] = h; used.add(h); }
  }
  return out;
}

export interface Row { values: Record<string, string>; locator: Locator; get(f: Field): string; has(f: Field): boolean; table: ParsedTable }

export interface MappedTable { table: ParsedTable; map: Partial<Record<Field, string>>; rows: Row[] }

export function mapTable(table: ParsedTable, fields: Field[]): MappedTable {
  const map = mapHeaders(table.headers, fields);
  const rows = table.rows.map((r) => ({
    values: r.values,
    locator: r.locator,
    table,
    get: (f: Field) => (map[f] ? (r.values[map[f]!] ?? "").trim() : ""),
    has: (f: Field) => !!(map[f] && (r.values[map[f]!] ?? "").trim()),
  }));
  return { table, map, rows };
}

/** All tables in the document that contain every `required` field (and at least one of `anyOf`, if given). */
export function tablesWith(doc: ExtractInput, required: Field[], optional: Field[] = [], anyOf: Field[] = []): MappedTable[] {
  const out: MappedTable[] = [];
  for (const t of doc.parsed.tables) {
    const m = mapTable(t, [...required, ...anyOf, ...optional]);
    if (required.every((f) => m.map[f]) && (anyOf.length === 0 || anyOf.some((f) => m.map[f]))) out.push(m);
  }
  return out;
}

export function hasTableWith(doc: ExtractInput, required: Field[], anyOf: Field[] = []): boolean {
  return doc.parsed.tables.some((t) => {
    const m = mapHeaders(t.headers, [...required, ...anyOf]);
    return required.every((f) => m[f]) && (anyOf.length === 0 || anyOf.some((f) => m[f]));
  });
}
