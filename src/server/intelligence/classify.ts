// Content-based document classification (spec §6: never infer meaning from filenames alone). Topics are scored
// from table headers (strong signal) and body text (weak signal). The filename only breaks ties.
import type { ParsedDocument } from "../ingest/types";

interface Topic { id: string; headers: RegExp[]; text: RegExp[] }

const T = (id: string, headers: RegExp[], text: RegExp[]): Topic => ({ id, headers, text });

export const TOPICS: Topic[] = [
  T("framework", [/^(control|requirement|req)\s*(id|ref|no|number|#)?$/, /^(requirement|control statement|control description|requirement text|objective)$/, /^(section|domain|family|chapter)$/, /applicab/],
    [/\bshall\b/g, /\b(control objective|requirement[s]?|compliance|framework|baseline)\b/g, /\b[A-Z]{1,4}[-.]\d{1,2}(\.\d{1,2}){0,3}\b/g]),
  T("evidence_tracker", [/^evidence/, /(last )?review(ed)?( date)?$/, /^(control|requirement)( id| ref)?$/, /^(evidence status|collected|date collected)$/], [/\bevidence (tracker|register|log)\b/gi, /\bevidence\b/gi]),
  T("application_inventory", [/^(application|app)( name)?$/, /baid|business application id/, /business owner|technical owner/, /criticality/], [/\bapplication inventory\b/gi, /\bBAID[-\s]?\d+/g]),
  T("website_inventory", [/^(website|site|domain|url|hostname|fqdn|primary domain)( name)?$/, /^brand$/, /^(market|region|locale)$/], [/\bwebsite(s)?\b/gi, /\bdomain(s)?\b/gi]),
  T("environment_inventory", [/^(environment|env)( name)?$/, /^tier$|aem tier|instance type/, /^(program|program id)$/], [/\b(author|publish|preview)\b/gi, /\benvironment(s)?\b/gi]),
  T("cloud_program_export", [/^program/, /^pipeline/], [/\bcloud manager\b/gi, /\bprogram(Id| id)\b/gi]),
  T("repository_inventory", [/^(repo|repository)( name| url)?$/, /default branch|^branch$/, /^ci|pipeline/], [/\brepositor(y|ies)\b/gi, /\bgit\b/gi]),
  T("architecture", [], [/\barchitecture\b/gi, /\b(behind|fronted by|routes? through|served by|depends on)\b/gi, /\b(dispatcher|cdn|load balancer|origin)\b/gi]),
  T("integration", [/^(integration|interface)( id| name)?$/, /^(protocol|auth(entication)?( method)?|direction)$/, /external (system|service)/], [/\bintegration(s)?\b/gi, /\b(api|oauth|saml|sftp|soap)\b/gi]),
  T("dispatcher_config", [/^(filter|rule|glob|url|path)$/, /^farm$/], [/\/filter\s*\{/g, /\/(allow|deny)\b/gi, /\bdispatcher\b/gi, /\/(type|url|glob)\s+"/gi, /\b(virtualhosts|renders|cache)\b/gi]),
  T("cdn_config", [/^(cdn|edge|origin)/, /tls|min(imum)? protocol/, /origin protection|origin shield/], [/\bcdn\b/gi, /\borigin\b/gi, /\bTLS\s?1\.[0-3]\b/gi]),
  T("waf_policy", [/^waf/, /^(mode|action|enforcement)$/, /^(rule set|ruleset|policy)$/], [/\bwaf\b/gi, /\b(block(ing)?|monitor(ing)?[- ]only|detect(ion)? only|log only)\b/gi]),
  T("dns", [/^(record|record name|name|host)$/, /^(type|record type)$/, /^(value|target|data|points to|cname)$/, /^ttl$/], [/\b(CNAME|A|AAAA|TXT|MX|NS)\b/g, /\bzone\b/gi]),
  T("certificates", [/^(certificate|cert|common name|cn|subject)( name)?$/, /not after|expir|valid (to|until)/, /^issuer|certificate authority/, /serial|thumbprint/], [/\bcertificate(s)?\b/gi, /\bexpir(y|es|ation)\b/gi]),
  T("dependency_manifest", [/^(groupid|artifactid|version|scope)$/, /^(package|dependency|library)( name)?$/], [/\b(dependencies|devDependencies|artifactId|groupId)\b/g, /<dependency>/g]),
  T("vulnerability_scan", [/^(cve|cve id|vulnerability( id)?|advisory)$/, /^(severity|cvss|cvss score)$/, /^(fixed in|fix version|remediation)$/], [/\bCVE-\d{4}-\d{4,7}\b/g, /\bvulnerabilit(y|ies)\b/gi]),
  T("privileged_access", [/^(account|user|username|identity)( name)?$/, /^(role|privilege|access level)s?$/, /^mfa|multi.?factor|2fa/, /last review/], [/\bprivileged\b/gi, /\badmin(istrator)?\b/gi]),
  T("service_identities", [/service (account|identity)|^account$/, /credential|secret type|auth type/, /rotat/], [/\bservice (account|identit(y|ies))\b/gi, /\brotat(e|ion|ed)\b/gi]),
  T("monitoring", [/^(monitor|check|probe|alert rule|alert)( name)?$/, /^(frequency|interval|threshold|channel|notification)/], [/\bmonitor(ing|s)?\b/gi, /\b(synthetic|uptime|alert(s|ing)?)\b/gi]),
  T("alert_evidence", [/fired|triggered/, /delivered|notified/, /acknowledged|ack/, /resolved/], [/\b(fired|delivered|acknowledged|resolved)\b/gi]),
  T("runbook", [], [/\brunbook\b/gi, /\b(incident|escalat(e|ion)|on-?call|containment|severity [1-4]|sev[1-4])\b/gi]),
  T("recovery_plan", [/^rto$|recovery time/, /^rpo$|recovery point/, /last (dr )?test|restore test/], [/\b(backup|restore|disaster recovery|RTO|RPO)\b/gi]),
  T("tech_debt", [/^(debt|debt id|item)/, /effort|estimate/, /business impact|impact/, /acceptance criteria/], [/\btechnical debt\b/gi, /\b(refactor|modernis|modernization|upgrade)\w*/gi]),
  T("ownership_matrix", [/raci|accountable|responsible|consulted|informed/, /owner/], [/\b(RACI|ownership)\b/gi]),
  T("skill_package", [/^(skill|skills|check|checks)$/], [/\bskill(s)?\b/gi, /\bmanifest\b/gi, /\bassessment package\b/gi]),
];

const norm = (h: string) => h.toLowerCase().replace(/[_\-./()#:]+/g, " ").replace(/\s+/g, " ").trim();

export interface Classification { classification: string; topics: string[]; scores: Record<string, number> }

export function classifyDocument(doc: ParsedDocument, fileName = ""): Classification {
  const headers = doc.tables.flatMap((t) => t.headers.map(norm));
  const text = doc.text.slice(0, 200_000);
  const scores: Record<string, number> = {};
  for (const t of TOPICS) {
    let s = 0;
    for (const re of t.headers) if (headers.some((h) => re.test(h))) s += 3;
    for (const re of t.text) {
      const m = text.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"));
      if (m) s += Math.min(4, Math.log2(1 + m.length));
    }
    scores[t.id] = Math.round(s * 10) / 10;
  }
  // Filename is a weak tie-breaker only.
  const fn = fileName.toLowerCase();
  for (const t of TOPICS) if (fn.includes(t.id.split("_")[0])) scores[t.id] += 0.5;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const topics = ranked.filter(([, s]) => s >= 4).map(([id]) => id).slice(0, 5);
  const classification = ranked[0] && ranked[0][1] >= 3 ? ranked[0][0] : "general";
  return { classification, topics: topics.length ? topics : [classification], scores };
}
