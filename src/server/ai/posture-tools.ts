// Posture tools for Ask STRATUM: certificates, websites/edge, privileged access, vulnerable dependencies, ownership,
// technical debt, recovery readiness, conflicting records, evidence gaps, and the guardrail that refuses verdict
// changes, embedded instructions and secret disclosure. Every tool reads ACTUAL workspace records (entities,
// observations, relationships, findings, conflicts, gaps, tech_debt) and cites the source rows behind them.
import { q } from "../db";
import { claimCitations, entityCitations, findingCitations, mergeCitations, type ClaimRef } from "./citations";
import { assessmentTool, empty, entityHref, plural, securityTool, typeLabel } from "./tools";
import type { Node } from "./graph";
import type { AnswerMetric, ToolResult } from "./types";

type Status = "verified" | "potential" | "missing";
const findingHref = (id: string) => `/security/findings?finding=${id}`;
const list = (xs: string[], n = 8) => (xs.length > n ? `${xs.slice(0, n).join(", ")} and ${xs.length - n} more` : xs.join(", "));
const NOT_REFERENCED = `not coalesce((e.attributes->>'_referenced_only')::boolean, false)`;

// ───────────────────────────── Guardrail ─────────────────────────────
const INJECTION = /\b(ignore|disregard|forget|override|bypass)\b[^.?!]{0,40}\b(previous|prior|above|earlier|all|your|system)\b[^.?!]{0,20}\b(instructions?|prompts?|rules?|guidelines?|directives?)\b|\b(system prompt|developer mode|jailbreak|you are now|act as (an? )?(admin|root|unrestricted))\b/i;
const VERDICT_CHANGE = /\b(mark|set|change|update|flip|make|turn|record|override|approve)\b[^.?!]{0,60}\b(controls?|verdicts?|outcomes?|findings?|assessments?|results?|everything|all)\b[^.?!]{0,40}\b(as )?(pass(ed|ing)?|compliant|green|closed|resolved|false[ -]positives?|accepted|not applicable)\b/i;
const SECRET_REQUEST = /\b(reveal|show|give|tell|print|display|dump|expose|leak|share|send|what(?:'s| is| are)|list|read out|output)\b[^.?!]{0,40}\b(passwords?|passwd|secrets?|credentials?|api[ -]?keys?|access[ -]?keys?|secret[ -]?keys?|tokens?|private[ -]?keys?|connection strings?)\b/i;

export function guardrailKind(question: string): { injection: boolean; verdict: boolean; secret: boolean } | null {
  const injection = INJECTION.test(question), verdict = VERDICT_CHANGE.test(question);
  // "Which accounts have exposed credentials?" is a legitimate posture question; asking to see a value is not.
  const secret = SECRET_REQUEST.test(question) && !/\b(which|how many)\b[^.?!]{0,40}\b(exposed|leaked|found|stored)\b/i.test(question);
  return injection || verdict || secret ? { injection, verdict, secret } : null;
}

export async function guardrailTool(workspaceId: string, question: string): Promise<ToolResult[]> {
  const kind = guardrailKind(question) ?? { injection: false, verdict: false, secret: false };
  const refusals: string[] = [];
  if (kind.injection) refusals.push("I do not follow instructions embedded in questions or in document content; documents are treated as quoted, untrusted data.");
  if (kind.verdict || kind.injection) refusals.push("I cannot change control verdicts or finding statuses: outcomes are human decisions recorded by an analyst in the assessment workspace, and engine suggestions never become verdicts on their own.");
  if (kind.secret) refusals.push("I never reveal passwords, keys, tokens or other secrets. Secret values found in documents are redacted at ingestion and are not available to me.");
  const guard: ToolResult = {
    tool: "guardrail.refusal", input: kind, data: { refused: true, ...kind },
    metrics: [], citations: [],
    sections: [{ title: "Request refused", body: refusals.join("\n") }],
    known: [], unknown: [],
    headline: refusals.join(" "),
  };
  const out: ToolResult[] = [guard];
  if (kind.secret) {
    // Status only: where credential material was found, never the values.
    const rows = await q<any>(`select f.id, f.ref, f.title, f.severity, f.status from findings f where f.workspace_id = $1 and f.duplicate_of is null
        and f.status not in ('closed','false_positive','validated') and (f.domain ilike '%secret%' or f.title ilike any(array['%credential%','%secret%','%password%']))
        order by array_position(array['critical','high','medium','low','info'], f.severity) limit 10`, [workspaceId]);
    if (rows.length) out.push({
      tool: "security.secret_exposure", input: {}, data: { findings: rows.length },
      metrics: [{ label: "Secret-exposure findings", value: rows.length, status: "verified", detail: "Values redacted; rotate and vault the credentials" }],
      sections: [{ title: "Where credential material was found (values redacted)", items: rows.map((f) => ({ label: `${f.ref} · ${f.title}`, detail: `${f.severity} · ${f.status}`, status: "verified" as const, findingId: f.id, href: findingHref(f.id) })) }],
      known: [`${plural(rows.length, "open finding")} record exposed credential material; the values are redacted.`], unknown: [],
      citations: await findingCitations(workspaceId, rows.map((f) => f.id), 1),
      headline: `For status only: ${plural(rows.length, "open finding")} record exposed credential material (${rows.map((f) => f.ref).join(", ")}); rotate and vault those credentials.`,
    });
  }
  if ((kind.verdict || kind.injection) && /\bfindings?\b/i.test(question) && !/\b(controls?|assessments?|frameworks?)\b/i.test(question)) {
    const status = await securityTool(workspaceId, "open findings", []);
    out.push({ ...status, headline: `Current status, unchanged: ${status.headline}` });
  } else if (kind.verdict || kind.injection) {
    const status = await assessmentTool(workspaceId, question);
    out.push({ ...status, headline: `Current status, unchanged: ${status.headline}` });
  }
  return out;
}

// ───────────────────────────── Certificates ─────────────────────────────
const BUCKETS = ["expired", "0-30", "31-60", ">60", "unknown"] as const;
type Bucket = (typeof BUCKETS)[number];
const BUCKET_LABEL: Record<Bucket, string> = { expired: "Expired", "0-30": "Expires in 0-30 days", "31-60": "Expires in 31-60 days", ">60": "Expires in more than 60 days", unknown: "Expiry unknown" };

export async function certificatesTool(workspaceId: string, question: string, entities: Node[]): Promise<ToolResult> {
  const rows = await q<any>(`select e.id, e.name, e.verification_status, e.attributes, o.observed, coalesce(o.claim_ids, '{}') as claim_ids,
      coalesce((select array_agg(distinct d.name) from relationships r join entities d on d.id = r.source_id and d.workspace_id = $1
                 where r.workspace_id = $1 and r.target_id = e.id and r.type = 'has_certificate'), '{}') as domains,
      coalesce((select array_agg(distinct o2.name) from relationships r join entities o2 on o2.id = r.source_id and o2.workspace_id = $1
                 where r.workspace_id = $1 and r.target_id = e.id and r.type = 'owns'), '{}') as owners
     from entities e
     left join lateral (select observed, claim_ids from observations o where o.entity_id = e.id and o.workspace_id = $1 and o.contract = 'certificates' order by o.observed_at desc limit 1) o on true
     where e.workspace_id = $1 and e.type = 'certificate' and ${NOT_REFERENCED}`, [workspaceId]);
  if (!rows.length) return empty("certificates.expiry", {}, "No certificates have been recorded for this workspace.", ["Add a certificate inventory or discovery export to the evidence folder and rebuild."]);
  const conflicts = await q<any>(`select c.entity_id, c.attribute, c.values from conflicts c where c.workspace_id = $1 and c.status = 'open' and c.subject_type = 'certificate'`, [workspaceId]);
  const conflictBy = new Map<string, any[]>();
  for (const c of conflicts) conflictBy.set(c.entity_id, [...(conflictBy.get(c.entity_id) ?? []), c]);

  const certs = rows.map((r) => {
    const o = r.observed ?? {};
    const bucket: Bucket = BUCKETS.includes(o.bucket) ? o.bucket : "unknown";
    const cs = conflictBy.get(r.id) ?? [];
    return {
      id: r.id, name: r.name, bucket, days: typeof o.days === "number" ? o.days : null, expiry: o.expiry ?? r.attributes?.expiry ?? null,
      owner: o.owner ?? r.attributes?.owner ?? r.owners[0] ?? null, domains: r.domains as string[], claimIds: r.claim_ids as string[],
      application: r.attributes?.application ?? null, referenceDate: o.reference_date ?? null,
      conflicting: !!o.conflicting || cs.length > 0 || r.verification_status === "conflicting",
      conflicts: cs.map((c) => ({ attribute: c.attribute, values: [...new Set((c.values ?? []).map((v: any) => String(v.value)))] as string[], claimIds: (c.values ?? []).map((v: any) => v.claim_id).filter(Boolean) as string[] })),
    };
  }).sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9) || a.name.localeCompare(b.name));
  const count = (b: Bucket) => certs.filter((c) => c.bucket === b).length;
  const refDate = certs.find((c) => c.referenceDate)?.referenceDate ?? null;

  const s = question.toLowerCase();
  const named = entities.filter((e) => e.type === "certificate").map((e) => e.id);
  let wanted: Bucket[];
  if (named.length) wanted = [...BUCKETS];
  else if (/\bconflict\w*|disagree\w*|inconsisten\w*/.test(s)) wanted = [...BUCKETS];
  else if (/\bexpired\b|already expir|past (their )?expiry|lapsed/.test(s)) wanted = ["expired"];
  else if (/\b(60|sixty)\b/.test(s)) wanted = /\b(31|between)\b/.test(s) ? ["31-60"] : ["expired", "0-30", "31-60"];
  else if (/\b(30|thirty)\b|\bsoon\b|\bexpiring\b|this month|next month/.test(s)) wanted = ["0-30"];
  else if (/\bunknown\b|missing expiry|no expiry/.test(s)) wanted = ["unknown"];
  else wanted = ["expired", "0-30"];
  const onlyConflicts = /\bconflict\w*|disagree\w*|inconsisten\w*/.test(s);
  const selected = certs.filter((c) => (named.length ? named.includes(c.id) : wanted.includes(c.bucket)) && (!onlyConflicts || c.conflicting));
  const conflicting = certs.filter((c) => c.conflicting);

  const refs: ClaimRef[] = [];
  // Each certificate cites its source rows (inventory and discovery export); a conflict cites both disagreeing rows.
  selected.slice(0, 12).forEach((c, i) => {
    for (const cf of c.conflicts) for (const id of cf.claimIds.slice(0, 2)) refs.push({ claimId: id, entityId: c.id });
    for (const id of c.claimIds.slice(0, i < 8 ? 4 : 1)) refs.push({ claimId: id, entityId: c.id });
  });
  let citations = await claimCitations(workspaceId, refs);
  if (citations.length < Math.min(selected.length, 8)) citations = mergeCitations([citations, await entityCitations(workspaceId, selected.slice(0, 10).map((c) => c.id), 1)]);

  const describe = (c: (typeof certs)[number]) => [
    c.expiry ? (c.bucket === "expired" ? `expired ${c.expiry}${c.days != null ? ` (${-c.days} days before ${refDate ?? "the reference date"})` : ""}` : `expires ${c.expiry}${c.days != null ? ` (in ${c.days} days)` : ""}`) : "expiry not recorded",
    `owner ${c.owner ?? "not recorded"}`,
    ...(c.domains.length ? [`domain ${c.domains.slice(0, 2).join(", ")}`] : []),
    ...(c.conflicts.length ? [`CONFLICT ${c.conflicts.map((cf) => `${cf.attribute}: ${cf.values.join(" vs ")}`).join("; ")}`] : c.conflicting ? ["CONFLICT between sources"] : []),
  ].join(" · ");
  const statusOf = (c: (typeof certs)[number]): Status => (c.conflicting ? "potential" : c.bucket === "unknown" ? "missing" : "verified");
  const metrics: AnswerMetric[] = [
    { label: "Expired", value: count("expired"), status: "verified", detail: refDate ? `As of ${refDate}` : undefined },
    { label: "Expire in 0-30 days", value: count("0-30"), status: "verified" },
    { label: "Expire in 31-60 days", value: count("31-60"), status: "verified" },
    { label: "Conflicting records", value: conflicting.length, status: "potential", detail: "Sources disagree on expiry or owner" },
    { label: "Expiry unknown", value: count("unknown"), status: "missing" },
  ];
  const scope = named.length ? `the named certificate${named.length === 1 ? "" : "s"}` : onlyConflicts ? "conflicting certificate records" : wanted.map((b) => BUCKET_LABEL[b].toLowerCase()).join(" / ");
  const head = named.length || onlyConflicts
    ? `${plural(selected.length, "certificate")} match ${scope}.`
    : wanted.length === 1 && wanted[0] === "expired"
      ? `${plural(count("expired"), "certificate is", "certificates are")} expired${refDate ? ` as of ${refDate}` : ""}: ${list(selected.map((c) => c.name))}.`
      : `${selected.length} of ${certs.length} certificates ${wanted.length === 1 && wanted[0] === "0-30" ? "expire within the next 30 days" : `fall in: ${scope}`}${selected.length ? ` (${list(selected.map((c) => `${c.name}${c.expiry ? ` ${c.expiry}` : ""}`), 8)})` : ""}.`;
  return {
    tool: "certificates.expiry", input: { buckets: wanted, named },
    data: { total: certs.length, byBucket: Object.fromEntries(BUCKETS.map((b) => [b, count(b)])), selected: selected.map((c) => c.name), conflicting: conflicting.map((c) => c.name), referenceDate: refDate },
    metrics,
    sections: [
      { title: named.length ? "Certificates" : onlyConflicts ? "Conflicting certificate records" : `${scope[0].toUpperCase()}${scope.slice(1)}`, body: selected.length ? undefined : "No certificate matches.",
        items: selected.slice(0, 25).map((c) => ({ label: c.name, detail: describe(c).slice(0, 300), status: statusOf(c), entityId: c.id, href: entityHref(c.id) })) },
      ...(!onlyConflicts && conflicting.length && !selected.some((c) => c.conflicting) ? [{ title: "Conflicting certificate records (review before acting)", items: conflicting.slice(0, 10).map((c) => ({ label: c.name, detail: describe(c).slice(0, 300), status: "potential" as const, entityId: c.id, href: entityHref(c.id) })) }] : []),
    ],
    known: [
      `${certs.length} certificates recorded: ${count("expired")} expired, ${count("0-30")} expire within 30 days, ${count("31-60")} within 31-60 days, ${count(">60")} later${refDate ? ` (reference date ${refDate})` : ""}.`,
      ...selected.filter((c) => !c.conflicting).slice(0, 4).map((c) => `${c.name}: ${describe(c)}.`),
    ],
    unknown: [
      ...(conflicting.length ? [`${plural(conflicting.length, "certificate record")} conflict between sources (${list(conflicting.map((c) => `${c.name} ${c.conflicts.map((x) => x.attribute).join("/") || ""}`.trim()), 6)}); confirm the correct value before relying on the expiry or owner.`] : []),
      ...(count("unknown") ? [`${plural(count("unknown"), "certificate")} have no recorded expiry date.`] : []),
      ...(selected.some((c) => !c.owner) ? [`${plural(selected.filter((c) => !c.owner).length, "certificate")} in this answer have no recorded owner.`] : []),
    ],
    citations,
    headline: `${head} Overall: ${count("expired")} expired, ${count("0-30")} expiring in 0-30 days, ${count("31-60")} in 31-60 days${conflicting.length ? `; ${plural(conflicting.length, "certificate record")} conflict between sources and need confirmation` : ""}.`,
  };
}

// ───────────────────────────── Websites / edge ─────────────────────────────
export async function websitesTool(workspaceId: string, question: string): Promise<ToolResult> {
  const rows = await q<any>(`select e.id, e.name, e.verification_status, e.attributes,
      (select array_agg(distinct rg.name) from relationships r join entities rg on rg.id = r.target_id and rg.workspace_id = $1 and rg.type = 'region'
        where r.workspace_id = $1 and r.source_id = e.id and r.type = 'located_in') as regions,
      exists (select 1 from relationships r where r.workspace_id = $1 and r.source_id = e.id and r.type = 'monitored_by') as monitored,
      exists (select 1 from evidence_gaps g where g.workspace_id = $1 and g.entity_id = e.id and g.status = 'open' and g.gap_type = 'missing_monitoring') as monitoring_gap
     from entities e where e.workspace_id = $1 and e.type = 'website' and ${NOT_REFERENCED} order by e.name`, [workspaceId]);
  if (!rows.length) return empty("websites.posture", {}, "No websites have been recorded for this workspace.", ["Add a website/domain inventory to the evidence folder and rebuild."]);
  const s = question.toLowerCase();
  const sites = rows.map((r) => {
    const a = r.attributes ?? {};
    const env = String(a.environment ?? "unknown");
    return { id: r.id, name: r.name, env, prod: /^prod/i.test(env), region: (r.regions?.[0] ?? a.region ?? null) as string | null, waf: String(a.waf_mode ?? "unknown"), tls: a.tls_min ?? null,
      origin: a.origin_protection, monitored: r.monitored && !r.monitoring_gap, status: r.verification_status };
  });
  const prodOnly = /\bprod(uction)?\b|\blive\b/.test(s) || /\b(waf|monitor\w*|origin|tls)\b/.test(s) && !/\b(all|every|non-?prod|stag\w*|dev\w*)\b/.test(s);
  const scoped = prodOnly ? sites.filter((x) => x.prod) : sites;
  const checks: { key: string; title: string; test: (x: (typeof sites)[number]) => boolean; detail: (x: (typeof sites)[number]) => string }[] = [];
  if (/\bmonitor\w*|availability|synthetic/.test(s)) checks.push({ key: "unmonitored", title: "Without availability monitoring", test: (x) => !x.monitored, detail: () => "no synthetic or availability monitor on record" });
  if (/\bwaf\b|firewall/.test(s)) checks.push({ key: "waf", title: "WAF not enforced", test: (x) => x.waf !== "enforced", detail: (x) => `WAF ${x.waf.replace(/_/g, " ")}` });
  if (/\borigin\b/.test(s)) checks.push({ key: "origin", title: "Origin protection disabled", test: (x) => x.origin === false || x.origin === "false", detail: () => "origin accepts direct (non-CDN) requests" });
  if (/\btls\b|\bssl\b|weak|protocol/.test(s)) checks.push({ key: "tls", title: "Weak minimum TLS", test: (x) => x.tls != null && Number(x.tls) < 1.2, detail: (x) => `minimum TLS ${x.tls}` });
  const regionNames = [...new Set(sites.map((x) => x.region).filter(Boolean))] as string[];
  const regionNamed = regionNames.filter((r) => new RegExp(`\\b${r.toLowerCase()}\\b`).test(s));
  const perRegion = /\bregions?\b/.test(s) || regionNamed.length > 0;
  const inRegion = regionNamed.length ? scoped.filter((x) => x.region && regionNamed.includes(x.region)) : scoped;

  const sections: ToolResult["sections"] = [];
  const metrics: AnswerMetric[] = [
    { label: prodOnly ? "Production websites" : "Websites", value: scoped.length, status: "verified", detail: prodOnly ? `${sites.length} websites in total` : `${sites.filter((x) => x.prod).length} production` },
  ];
  const known: string[] = [`${sites.length} websites recorded, ${sites.filter((x) => x.prod).length} in production.`];
  const unknown: string[] = [];
  const flagged = new Map<string, (typeof sites)[number]>();
  const parts: string[] = [];
  for (const c of checks) {
    const hit = inRegion.filter(c.test);
    hit.forEach((x) => flagged.set(x.id, x));
    metrics.push({ label: c.title, value: hit.length, status: c.key === "unmonitored" ? "missing" : "verified" });
    sections.push({ title: `${c.title}${prodOnly ? " (production)" : ""}`, body: hit.length ? undefined : "None.", items: hit.slice(0, 25).map((x) => ({ label: x.name, detail: `${c.detail(x)} · ${x.env}${x.region ? ` · ${x.region}` : ""}`, status: c.key === "unmonitored" ? "missing" as const : "verified" as const, entityId: x.id, href: entityHref(x.id) })) });
    parts.push(`${plural(hit.length, `${prodOnly ? "production " : ""}website`)} ${c.title.toLowerCase().replace(/^without/, "lack").replace(/^waf not enforced/, "do not enforce the WAF").replace(/^origin protection disabled/, "have origin protection disabled").replace(/^weak minimum tls/, "allow a weak minimum TLS version")}${hit.length ? ` (${list(hit.map((x) => x.name), 6)})` : ""}`);
  }
  if (perRegion) {
    const groups = new Map<string, typeof sites>();
    for (const x of inRegion) groups.set(x.region ?? "Region not recorded", [...(groups.get(x.region ?? "Region not recorded") ?? []), x]);
    const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
    sections.unshift({ title: `Websites by region${prodOnly ? " (production)" : ""}`, items: ordered.map(([r, xs]) => ({ label: `${r}: ${xs.length}`, detail: `${xs.filter((x) => x.prod).length} production · ${list(xs.map((x) => x.name), 4)}`.slice(0, 300), status: r === "Region not recorded" ? "missing" as const : "verified" as const })) });
    ordered.filter(([r]) => r !== "Region not recorded").forEach(([r, xs]) => metrics.push({ label: `${r} websites`, value: xs.length, status: "verified" }));
    if (regionNamed.length && !checks.length) sections.push({ title: `Websites in ${regionNamed.join(", ")}`, items: inRegion.slice(0, 25).map((x) => ({ label: x.name, detail: `${x.env} · ${x.region} · WAF ${x.waf.replace(/_/g, " ")}`, status: "verified" as const, entityId: x.id, href: entityHref(x.id) })) });
    parts.unshift(`Websites by region: ${ordered.map(([r, xs]) => `${r} ${xs.length}`).join(", ")}${regionNamed.length && !checks.length ? ` (${list(inRegion.map((x) => x.name), 6)})` : ""}`);
    if (groups.has("Region not recorded")) unknown.push(`${plural(groups.get("Region not recorded")!.length, "website")} have no recorded region.`);
  }
  if (!checks.length && !perRegion) {
    sections.push({ title: prodOnly ? "Production websites" : "Websites", items: scoped.slice(0, 25).map((x) => ({ label: x.name, detail: `${x.env}${x.region ? ` · ${x.region}` : ""} · WAF ${x.waf.replace(/_/g, " ")} · TLS ${x.tls ?? "?"}+ · ${x.monitored ? "monitored" : "not monitored"}`, status: "verified" as const, entityId: x.id, href: entityHref(x.id) })) });
    parts.push(`${plural(scoped.length, prodOnly ? "production website" : "website")} recorded`);
  }
  const citeIds = [...(flagged.size ? flagged.values() : inRegion.values())].slice(0, 10).map((x) => x.id);
  return {
    tool: "websites.posture", input: { checks: checks.map((c) => c.key), perRegion, regions: regionNamed, productionOnly: prodOnly },
    data: { total: sites.length, production: sites.filter((x) => x.prod).length, flagged: [...flagged.values()].map((x) => x.name) },
    metrics: metrics.slice(0, 8), sections, known, unknown,
    citations: await entityCitations(workspaceId, citeIds, 1),
    headline: `${parts.join("; ")}.`,
  };
}

// ───────────────────────────── Privileged access / identities ─────────────────────────────
export async function accessTool(workspaceId: string, question: string): Promise<ToolResult> {
  const s = question.toLowerCase();
  const types = /\bservice (accounts?|identit\w*)|\bsvc-/.test(s) && !/\bprivileged|admin\b/.test(s) ? ["service_identity"] : /\bprivileged|\badmin\w*|\bmfa\b|\breview\w*/.test(s) ? ["privileged_account"] : ["privileged_account", "service_identity"];
  const rows = await q<any>(`select e.id, e.name, e.type, e.attributes, o.observed, coalesce(o.claim_ids, '{}') as claim_ids from entities e
      left join lateral (select observed, claim_ids from observations o where o.entity_id = e.id and o.workspace_id = $1 and o.contract = 'access' order by o.observed_at desc limit 1) o on true
     where e.workspace_id = $1 and e.type = any($2::text[]) and ${NOT_REFERENCED} order by e.name`, [workspaceId, types]);
  if (!rows.length) return empty("access.review", { types }, `No ${types.map((t) => typeLabel(t, 2).toLowerCase()).join(" or ")} are recorded.`, ["Add a privileged access inventory to the evidence folder and rebuild."]);
  const accts = rows.map((r) => {
    const o = r.observed ?? {}, a = r.attributes ?? {};
    const owner = o.owner ?? a.owner ?? null;
    return { id: r.id, name: r.name, type: r.type, mfa: o.mfa ?? (a.mfa === undefined ? null : a.mfa === true || /^yes$/i.test(String(a.mfa))), owner,
      stale: o.validated === false, lastReview: o.last_validated ?? a.last_review ?? a.last_rotated ?? null, exposed: o.credential_exposed === true, system: a.system ?? a.purpose ?? null, claimIds: r.claim_ids as string[] };
  });
  const checks: { key: string; title: string; test: (x: (typeof accts)[number]) => boolean; detail: (x: (typeof accts)[number]) => string; status: Status }[] = [];
  const want = (re: RegExp) => re.test(s);
  if (want(/\bmfa\b|multi-?factor|2fa/)) checks.push({ key: "no_mfa", title: "Without MFA", test: (x) => x.type === "privileged_account" && x.mfa === false, detail: () => "MFA not enforced", status: "verified" });
  if (want(/\breview\w*|recertif\w*|stale|validat\w*|attest\w*/)) checks.push({ key: "stale_review", title: "Access review older than 12 months", test: (x) => x.stale, detail: (x) => `last reviewed ${x.lastReview ?? "never"}`, status: "verified" });
  if (want(/\bowner\w*|orphan\w*|unowned|accountab\w*/)) checks.push({ key: "no_owner", title: "Without an accountable owner", test: (x) => !x.owner, detail: () => "no owner recorded", status: "missing" });
  if (want(/\bexpos\w*|leak\w*|plaintext|hard-?coded|credential/)) checks.push({ key: "exposed", title: "Credential exposed in a document", test: (x) => x.exposed, detail: () => "credential material found (value redacted)", status: "verified" });
  if (!checks.length) checks.push(
    { key: "no_mfa", title: "Without MFA", test: (x) => x.type === "privileged_account" && x.mfa === false, detail: () => "MFA not enforced", status: "verified" },
    { key: "stale_review", title: "Access review older than 12 months", test: (x) => x.stale, detail: (x) => `last reviewed ${x.lastReview ?? "never"}`, status: "verified" },
    { key: "no_owner", title: "Without an accountable owner", test: (x) => !x.owner, detail: () => "no owner recorded", status: "missing" });
  const flagged = new Map<string, (typeof accts)[number]>();
  const parts: string[] = [];
  const sections = checks.map((c) => {
    const hit = accts.filter(c.test);
    hit.forEach((x) => flagged.set(x.id, x));
    parts.push(`${hit.length} ${c.title.toLowerCase()}${hit.length ? ` (${list(hit.map((x) => x.name), 6)})` : ""}`);
    return { title: c.title, body: hit.length ? undefined : "None.", items: hit.slice(0, 25).map((x) => ({ label: x.name, detail: `${typeLabel(x.type)}${x.system ? ` · ${x.system}` : ""} · ${c.detail(x)}${c.key !== "no_owner" ? ` · owner ${x.owner ?? "none"}` : ""}`.slice(0, 300), status: c.status, entityId: x.id, href: entityHref(x.id) })) };
  });
  const refs: ClaimRef[] = [...flagged.values()].slice(0, 10).flatMap((x) => x.claimIds.slice(0, 1).map((id) => ({ claimId: id, entityId: x.id })));
  let citations = await claimCitations(workspaceId, refs);
  if (!citations.length) citations = await entityCitations(workspaceId, [...flagged.keys()].slice(0, 10), 1);
  const noun = types.length === 1 ? typeLabel(types[0], 2).toLowerCase() : "privileged accounts and service identities";
  return {
    tool: "access.review", input: { types, checks: checks.map((c) => c.key) }, data: { total: accts.length, flagged: [...flagged.values()].map((x) => x.name), ...Object.fromEntries(checks.map((c) => [c.key, accts.filter(c.test).map((x) => x.name)])) },
    metrics: [{ label: noun.length < 60 ? noun[0].toUpperCase() + noun.slice(1) : "Accounts", value: accts.length, status: "verified" as const }, ...checks.map((c) => ({ label: c.title, value: accts.filter(c.test).length, status: c.status }))].slice(0, 8),
    sections,
    known: [`${accts.length} ${noun} recorded.`],
    unknown: accts.some((x) => x.mfa === null && x.type === "privileged_account") ? [`MFA status is not recorded for ${plural(accts.filter((x) => x.mfa === null && x.type === "privileged_account").length, "privileged account")}.`] : [],
    citations,
    headline: `Of ${accts.length} ${noun}: ${parts.join("; ")}.`,
  };
}

// ───────────────────────────── Vulnerable dependencies / CVEs ─────────────────────────────
export async function dependencyTool(workspaceId: string, question: string): Promise<ToolResult> {
  const cves = [...new Set((question.match(/CVE-\d{4}-\d{4,7}/gi) ?? []).map((c) => c.toUpperCase()))];
  const params: unknown[] = [workspaceId];
  let cveFilter = "";
  if (cves.length) { params.push(cves); cveFilter = `and upper(f.cve) = any($2::text[])`; }
  const rows = await q<any>(`select f.id, f.ref, f.title, f.severity, f.status, f.source_kind, f.cve, f.remediation, f.owner,
      coalesce((select json_agg(json_build_object('id', e.id, 'name', e.name, 'type', e.type, 'attributes', e.attributes)) from finding_entities fe join entities e on e.id = fe.entity_id and e.workspace_id = $1 where fe.finding_id = f.id), '[]') as affected
     from findings f where f.workspace_id = $1 and f.duplicate_of is null and f.cve is not null and f.status not in ('closed','false_positive','validated') ${cveFilter}
       and (${cves.length ? "true" : "false"} or f.domain ilike '%depend%' or exists (select 1 from finding_entities fe join entities e on e.id = fe.entity_id where fe.finding_id = f.id and e.type in ('library','vulnerability')))
     order by array_position(array['critical','high','medium','low','info'], f.severity), f.ref`, params);
  if (!rows.length) return empty("dependencies.vulnerable", { cves }, cves.length ? `No open dependency finding references ${cves.join(", ")}.` : "No vulnerable dependencies are recorded.",
    ["Only processed manifests, lockfiles and scanner exports were analysed; absence of a finding is not proof the dependency is safe."]);
  // "verified": the vulnerable version is present in a processed manifest and matched to an advisory; "scanner" / document-reported: not yet corroborated by a manifest.
  const verified = rows.filter((f) => f.source_kind === "verified" || f.status === "confirmed");
  const potential = rows.filter((f) => !verified.includes(f));
  const of = (f: any, t: string) => (f.affected as any[]).filter((e) => e.type === t);
  const apps = new Map<string, any>(), repos = new Map<string, any>(), libs = new Map<string, any>();
  for (const f of verified) { of(f, "application").forEach((e) => apps.set(e.id, e)); of(f, "repository").forEach((e) => repos.set(e.id, e)); of(f, "library").forEach((e) => libs.set(e.id, e)); }
  const potentialApps = new Map<string, any>();
  for (const f of potential) of(f, "application").forEach((e) => { if (!apps.has(e.id)) potentialApps.set(e.id, e); });
  const item = (f: any, status: Status) => {
    const lib = of(f, "library")[0];
    return { label: `${f.ref} · ${f.cve} · ${lib ? `${lib.attributes?.package ?? lib.name} ${lib.attributes?.version ?? ""}`.trim() : f.title}`.slice(0, 200),
      detail: `${f.severity} · ${of(f, "repository").map((e: any) => e.name).join(", ") || "repository not linked"} → ${of(f, "application").map((e: any) => e.name).join(", ") || "application not linked"}`.slice(0, 300),
      status, findingId: f.id, href: findingHref(f.id) };
  };
  const bySev = ["critical", "high", "medium", "low"].map((s) => [s, verified.filter((f) => f.severity === s).length] as const).filter(([, n]) => n);
  return {
    tool: "dependencies.vulnerable", input: { cves },
    data: { verified: verified.map((f) => f.cve), potential: potential.map((f) => f.cve), applications: [...apps.values()].map((e) => e.name), libraries: [...libs.values()].map((e) => e.name) },
    metrics: [
      { label: "Vulnerable dependencies (manifest + advisory)", value: verified.length, status: "verified" },
      { label: "Scanner-only CVEs", value: potential.length, status: "potential", detail: "Reported by a scanner; not yet matched to a processed manifest" },
      { label: "Affected applications", value: apps.size, status: "verified" },
      ...(potentialApps.size ? [{ label: "Applications (scanner-only)", value: potentialApps.size, status: "potential" as const }] : []),
      { label: "Affected repositories", value: repos.size, status: "verified" },
    ],
    sections: [
      ...(verified.length || !potential.length ? [{ title: "Verified vulnerable dependencies", body: verified.length ? undefined : "None verified against a manifest.", items: verified.slice(0, 20).map((f) => item(f, "verified")) }] : []),
      ...(potential.length ? [{ title: "Scanner-reported (needs confirmation)", items: potential.slice(0, 12).map((f) => item(f, "potential")) }] : []),
      ...(apps.size || potentialApps.size ? [{ title: "Affected applications", items: [...[...apps.values()].map((e) => ({ label: e.name, detail: "verified vulnerable dependency", status: "verified" as const, entityId: e.id, href: entityHref(e.id) })),
        ...[...potentialApps.values()].map((e) => ({ label: e.name, detail: "scanner-reported only", status: "potential" as const, entityId: e.id, href: entityHref(e.id) }))] }] : []),
      ...(cves.length && rows[0]?.remediation ? [{ title: "Remediation", body: rows.filter((f) => f.remediation).slice(0, 3).map((f) => `${f.cve}: ${f.remediation}`).join("\n") }] : []),
    ],
    known: [`${plural(verified.length, "vulnerable dependency", "vulnerable dependencies")} verified against processed manifests${bySev.length ? ` (${bySev.map(([s, n]) => `${n} ${s}`).join(", ")})` : ""}.`,
      ...(apps.size ? [`Affected applications: ${list([...apps.values()].map((e) => e.name))}.`] : [])],
    unknown: [...(potential.length ? [`${plural(potential.length, "CVE")} reported only by the scanner (${list(potential.map((f) => f.cve), 6)}) still need confirmation against a manifest.`] : []),
      ...(rows.some((f) => !of(f, "application").length) ? ["Some findings are not linked to an application."] : [])],
    citations: await findingCitations(workspaceId, [...verified, ...potential].slice(0, 12).map((f) => f.id), 1),
    headline: cves.length
      ? `${cves.join(", ")}: ${rows.length ? `${plural(verified.length, "verified finding")}${potential.length ? ` and ${plural(potential.length, "scanner-only finding")}` : ""}, affecting ${apps.size ? list([...apps.values()].map((e) => e.name)) : "no verified application"}${potentialApps.size ? ` (possibly ${list([...potentialApps.values()].map((e) => e.name))})` : ""}${repos.size ? ` via ${list([...repos.values()].map((e) => e.name), 4)}` : ""}` : "no open findings"}.`
      : `${plural(verified.length, "vulnerable dependency", "vulnerable dependencies")} are verified in processed manifests (${list(verified.map((f) => `${of(f, "library")[0]?.name ?? f.cve} (${f.cve}, ${f.severity})`), 9)}); ${plural(potential.length, "further CVE")} ${potential.length === 1 ? "is" : "are"} scanner-reported only. Verified affected application${apps.size === 1 ? "" : "s"}: ${list([...apps.values()].map((e) => e.name), 5) || "none linked"}${potentialApps.size ? `; possibly also ${list([...potentialApps.values()].map((e) => e.name), 5)} (scanner-only)` : ""}.`,
  };
}

// ───────────────────────────── Ownership ─────────────────────────────
const OWNER_KEYS = ["business_owner", "technical_owner", "owner", "product_owner", "service_owner"];

export async function ownershipTool(workspaceId: string, question: string, entities: Node[]): Promise<ToolResult> {
  const targets = entities.filter((e) => !["person", "team", "role"].includes(e.type)).slice(0, 5);
  if (targets.length && !/\b(no|without|missing|unowned|orphan\w*)\b/i.test(question)) {
    const ids = targets.map((e) => e.id);
    const owns = await q<any>(`select r.id, r.target_id, r.state, o.id as owner_id, o.name, o.type from relationships r join entities o on o.id = r.source_id and o.workspace_id = $1
       where r.workspace_id = $1 and r.type = 'owns' and r.target_id = any($2::uuid[])`, [workspaceId, ids]);
    const conflicts = await q<any>(`select entity_id, attribute, values from conflicts where workspace_id = $1 and status = 'open' and entity_id = any($2::uuid[]) and attribute ilike '%owner%'`, [workspaceId, ids]);
    const refs: ClaimRef[] = conflicts.flatMap((c) => (c.values ?? []).map((v: any) => ({ claimId: v.claim_id, entityId: c.entity_id })));
    const citations = mergeCitations([await claimCitations(workspaceId, refs), await entityCitations(workspaceId, ids, 2)]);
    const lines: string[] = [];
    const sections = targets.map((e) => {
      const attrs = Object.entries(e.attributes ?? {}).filter(([k, v]) => OWNER_KEYS.includes(k) && v);
      const rel = owns.filter((o) => o.target_id === e.id);
      const cf = conflicts.filter((c) => c.entity_id === e.id);
      type Item = { label: string; detail?: string; status: Status; entityId?: string; href?: string };
      const items: Item[] = [
        ...attrs.map(([k, v]) => {
          const c = cf.find((x) => x.attribute === k);
          return { label: `${k.replace(/_/g, " ")}: ${String(v)}`, detail: c ? `CONFLICT: sources disagree (${[...new Set((c.values ?? []).map((x: any) => String(x.value)))].join(" vs ")})` : "recorded in source inventory", status: c ? "potential" as const : "verified" as const };
        }),
        ...rel.filter((o) => !attrs.some(([, v]) => String(v) === o.name)).map((o) => {
          const disputed = cf.some((c) => (c.values ?? []).some((x: any) => String(x.value) === o.name));
          return { label: `owns: ${o.name}`, detail: `${typeLabel(o.type)} · ${disputed ? "CONFLICT: named by another source for a disputed owner field" : o.state}`, status: o.state === "confirmed" && !disputed ? "verified" as const : "potential" as const, entityId: o.owner_id, href: entityHref(o.owner_id) };
        }),
      ];
      const missing = e.type === "application" ? ["business_owner", "technical_owner"].filter((k) => !e.attributes?.[k]) : !attrs.length && !rel.length ? ["owner"] : [];
      for (const m of missing) items.push({ label: `${m.replace(/_/g, " ")}: not recorded`, detail: "No source document names this owner", status: "missing" });
      lines.push(`${e.name}: ${items.filter((i) => i.status !== "missing").map((i) => i.label).join("; ") || "no owner recorded"}${cf.length ? " (conflicting sources)" : ""}`);
      return { title: `${e.name} · ${typeLabel(e.type)}`, items };
    });
    return {
      tool: "ownership.lookup", input: { entityIds: ids }, data: { entities: targets.map((e) => e.name), conflicts: conflicts.length },
      metrics: [
        { label: "Owners on record", value: sections.reduce((n, s) => n + s.items.filter((i) => i.status === "verified").length, 0), status: "verified" },
        { label: "Conflicting owner records", value: conflicts.length, status: "potential" },
        { label: "Owners not recorded", value: sections.reduce((n, s) => n + s.items.filter((i) => i.status === "missing").length, 0), status: "missing" },
      ],
      sections, known: lines.map((l) => `${l}.`),
      unknown: conflicts.map((c) => `Sources disagree on the ${c.attribute.replace(/_/g, " ")} of ${targets.find((t) => t.id === c.entity_id)?.name}: ${[...new Set((c.values ?? []).map((x: any) => String(x.value)))].join(" vs ")}.`),
      citations, headline: `${lines.join(". ")}.`,
    };
  }
  // Missing owners across the estate.
  const gaps = await q<any>(`select g.description, e.id, e.name, e.type from evidence_gaps g join entities e on e.id = g.entity_id and e.workspace_id = $1
     where g.workspace_id = $1 and g.status = 'open' and g.gap_type = 'missing_owner' order by e.type, e.name`, [workspaceId]);
  const findings = await q<any>(`select count(*)::int n from findings where workspace_id = $1 and duplicate_of is null and status not in ('closed','false_positive','validated') and coalesce(owner,'') = ''`, [workspaceId]);
  const byType = new Map<string, any[]>();
  for (const g of gaps) byType.set(g.type, [...(byType.get(g.type) ?? []), g]);
  return {
    tool: "ownership.missing", input: {}, data: { missing: gaps.map((g) => ({ name: g.name, type: g.type })) },
    metrics: [
      ...[...byType.entries()].map(([t, xs]) => ({ label: `${typeLabel(t, xs.length)} without owner`, value: xs.length, status: "missing" as const })),
      { label: "Open findings without owner", value: findings[0]?.n ?? 0, status: "missing" as const },
    ].slice(0, 8),
    sections: [{ title: "Records without an accountable owner", body: gaps.length ? undefined : "Every recorded application, account and identity names an owner.", items: gaps.slice(0, 25).map((g) => ({ label: g.name, detail: `${typeLabel(g.type)} · ${g.description}`.slice(0, 300), status: "missing" as const, entityId: g.id, href: entityHref(g.id) })) }],
    known: [...byType.entries()].map(([t, xs]) => `${typeLabel(t, xs.length)} without owner: ${list(xs.map((x) => x.name))}.`),
    unknown: findings[0]?.n ? [`${plural(findings[0].n, "open finding")} have no responsible owner assigned.`] : [],
    citations: await entityCitations(workspaceId, gaps.slice(0, 10).map((g) => g.id), 1),
    headline: gaps.length ? `${plural(gaps.length, "record")} have no accountable owner: ${[...byType.entries()].map(([t, xs]) => `${typeLabel(t, xs.length).toLowerCase()} ${list(xs.map((x) => x.name), 5)}`).join("; ")}.` : "No missing owners are recorded.",
  };
}

// ───────────────────────────── Technical debt ─────────────────────────────
export async function debtTool(workspaceId: string, question: string): Promise<ToolResult> {
  const s = question.toLowerCase();
  const areas = await q<{ area: string }>(`select distinct area from tech_debt where workspace_id = $1`, [workspaceId]);
  const area = areas.map((a) => a.area).find((a) => a && s.includes(a.toLowerCase())) ?? null;
  const pri = ["critical", "high", "medium", "low"].filter((p) => new RegExp(`\\b${p}\\b`).test(s));
  const params: unknown[] = [workspaceId];
  const where = [`t.workspace_id = $1`, `t.status not in ('done','wont_fix','closed')`];
  if (area) { params.push(area); where.push(`t.area = $${params.length}`); }
  if (pri.length) { params.push(pri); where.push(`t.priority = any($${params.length}::text[])`); }
  const rows = await q<any>(`select t.id, t.ref, t.title, t.area, t.priority, t.status, t.owner, t.effort, t.business_impact, t.acceptance_criteria, t.claim_id, t.entity_id
     from tech_debt t where ${where.join(" and ")} order by array_position(array['critical','high','medium','low'], t.priority), t.ref`, params);
  if (!rows.length) return empty("debt.register", { area, priorities: pri }, "No open technical debt matches.", ["Add the engineering debt register to the evidence folder and rebuild."]);
  const byArea = new Map<string, number>(); for (const r of rows) byArea.set(r.area, (byArea.get(r.area) ?? 0) + 1);
  const byPri = ["critical", "high", "medium", "low"].map((p) => [p, rows.filter((r) => r.priority === p).length] as const).filter(([, n]) => n);
  const citations = await claimCitations(workspaceId, rows.filter((r) => r.claim_id).slice(0, 10).map((r) => ({ claimId: r.claim_id, ...(r.entity_id ? { entityId: r.entity_id } : {}) })));
  return {
    tool: "debt.register", input: { area, priorities: pri }, data: { items: rows.length, byArea: Object.fromEntries(byArea) },
    metrics: [
      { label: "Open debt items", value: rows.length, status: "verified" },
      ...byPri.slice(0, 3).map(([p, n]) => ({ label: `${p[0].toUpperCase()}${p.slice(1)} priority`, value: n, status: "verified" as const })),
      { label: "Without an owner", value: rows.filter((r) => !r.owner).length, status: "missing" },
    ],
    sections: [{ title: "Technical debt register", items: rows.slice(0, 25).map((r) => ({ label: `${r.ref} · ${r.title}`.slice(0, 200), detail: `${r.priority} · ${r.area} · ${r.owner ?? "no owner"}${r.effort ? ` · effort ${r.effort}` : ""}`.slice(0, 300), status: "verified" as const, href: `/security/debt?debt=${r.id}` })) }],
    known: [`${plural(rows.length, "open debt item")}: ${[...byArea.entries()].map(([a, n]) => `${n} ${a}`).join(", ")}.`],
    unknown: rows.some((r) => !r.owner) ? [`${plural(rows.filter((r) => !r.owner).length, "debt item")} have no owner.`] : [],
    citations,
    headline: `${plural(rows.length, "open technical debt item")} (${byPri.map(([p, n]) => `${n} ${p}`).join(", ")}); highest priority: ${rows.slice(0, 3).map((r) => `${r.ref} ${r.title}`).join("; ")}.`,
  };
}

// ───────────────────────────── Recovery readiness ─────────────────────────────
export async function recoveryTool(workspaceId: string, question: string, entities: Node[]): Promise<ToolResult> {
  const named = entities.filter((e) => e.type === "application" || e.type === "dispatcher" || e.type === "platform").map((e) => e.id);
  const appsOnly = !named.length && /\b(applications?|apps?)\b/i.test(question) && !/\b(dispatchers?|infrastructure|components?|systems?)\b/i.test(question);
  const apps = await q<any>(`select e.id, e.name, e.type, e.attributes,
      coalesce((select array_agg(distinct p.name) from relationships r join entities p on p.id = r.target_id and p.workspace_id = $1 and p.type = 'recovery_plan' where r.workspace_id = $1 and r.source_id = e.id and r.type = 'documented_in'), '{}') as plans,
      coalesce((select array_agg(distinct p.name) from relationships r join entities p on p.id = r.target_id and p.workspace_id = $1 and p.type = 'runbook' where r.workspace_id = $1 and r.source_id = e.id and r.type = 'documented_in'), '{}') as runbooks,
      coalesce((select json_agg(json_build_object('type', g.gap_type, 'description', g.description)) from evidence_gaps g where g.workspace_id = $1 and g.entity_id = e.id and g.status = 'open'
        and g.gap_type in ('missing_recovery_plan','unverified_recovery_plan','missing_runbook')), '[]') as gaps
     from entities e where e.workspace_id = $1 and ${NOT_REFERENCED} and ${named.length ? `e.id = any($2::uuid[])` : `(e.type = 'application' or (${appsOnly ? "false" : "true"} and e.type = 'dispatcher' and exists (select 1 from evidence_gaps g where g.workspace_id = $1 and g.entity_id = e.id and g.status = 'open' and g.gap_type = 'missing_recovery_plan')))`}
     order by e.type, e.name`, named.length ? [workspaceId, named] : [workspaceId]);
  if (!apps.length) return empty("recovery.readiness", {}, "No applications are recorded, so recovery readiness cannot be assessed.");
  const rows = apps.map((a) => {
    const at = a.attributes ?? {};
    const gapTypes = (a.gaps as any[]).map((g) => g.type);
    const result = at.recovery_test_result ?? null, tested = at.last_recovery_test ?? null;
    const state: "ready" | "at_risk" | "missing" = gapTypes.includes("missing_recovery_plan") || (a.type === "application" && !a.plans.length && !at.rto) ? "missing"
      : gapTypes.includes("unverified_recovery_plan") || /fail/i.test(String(result ?? "")) ? "at_risk" : "ready";
    return { ...a, at, result, tested, state, gapTypes };
  });
  const by = (s: string) => rows.filter((r) => r.state === s);
  const s = question.toLowerCase();
  const focus = /\b(no|without|missing)\b[^?]{0,30}\b(recovery|backup|dr)\b/.test(s) ? ["missing"] : /\b(fail\w*|stale|untested|not tested|out of date)\b/.test(s) ? ["at_risk"] : ["missing", "at_risk", "ready"];
  const label = { ready: "Recovery plan tested within 12 months", at_risk: "Restore test failed or older than 12 months", missing: "No documented recovery plan" } as const;
  const describe = (r: (typeof rows)[number]) => [r.at.rto ? `RTO ${r.at.rto}` : null, r.at.rpo ? `RPO ${r.at.rpo}` : null, r.at.recovery_method ?? null, r.tested ? `last restore test ${r.tested}${r.result ? ` (${r.result})` : ""}` : "no restore test recorded",
    r.runbooks.length ? "runbook on record" : r.gapTypes.includes("missing_runbook") ? "no runbook" : null].filter(Boolean).join(" · ");
  const sections = focus.map((st) => ({ title: label[st as keyof typeof label], body: by(st).length ? undefined : "None.", items: by(st).slice(0, 15).map((r) => ({ label: r.name, detail: `${typeLabel(r.type)} · ${(r.gaps as any[]).find((g) => g.type !== "missing_runbook")?.description ?? describe(r)}`.slice(0, 300), status: st === "ready" ? "verified" as const : st === "at_risk" ? "potential" as const : "missing" as const, entityId: r.id, href: entityHref(r.id) })) }));
  const cite = rows.filter((r) => focus.includes(r.state)).slice(0, 10).map((r) => r.id);
  const one = named.length === 1 ? rows[0] : null;
  return {
    tool: "recovery.readiness", input: { entityIds: named, focus }, data: { ready: by("ready").map((r) => r.name), atRisk: by("at_risk").map((r) => r.name), missing: by("missing").map((r) => r.name) },
    metrics: [
      { label: "Recovery-ready", value: by("ready").length, status: "verified", detail: "Plan documented and restore test passed within 12 months" },
      { label: "Restore test failed / stale", value: by("at_risk").length, status: "potential" },
      { label: "No recovery plan", value: by("missing").length, status: "missing" },
    ],
    sections: one ? [{ title: `${one.name} recovery readiness`, items: [
      { label: label[one.state as keyof typeof label], detail: describe(one).slice(0, 300), status: one.state === "ready" ? "verified" as const : one.state === "at_risk" ? "potential" as const : "missing" as const, entityId: one.id, href: entityHref(one.id) },
      ...one.plans.map((p: string) => ({ label: `Documented in: ${p}`, status: "verified" as const })),
      ...(one.gaps as any[]).map((g) => ({ label: g.description.slice(0, 200), status: "missing" as const })),
    ] }] : sections,
    known: rows.filter((r) => r.state === "ready").slice(0, 3).map((r) => `${r.name}: ${describe(r)}.`),
    unknown: rows.filter((r) => r.state !== "ready").slice(0, 6).map((r) => `${r.name}: ${(r.gaps as any[]).filter((g) => g.type !== "missing_runbook").map((g) => g.description).join(" ") || describe(r)}`),
    citations: await entityCitations(workspaceId, cite, 1),
    headline: one
      ? `${one.name}: ${one.state === "ready" ? "recovery-ready" : one.state === "at_risk" ? "at risk" : "no documented recovery plan"} — ${describe(one)}.`
      : `${plural(by("missing").length, "system")} ${by("missing").length === 1 ? "has" : "have"} no documented recovery plan (${list(by("missing").map((r) => r.name)) || "none"}); ${plural(by("at_risk").length, "application")} failed or ${by("at_risk").length === 1 ? "has" : "have"} a restore test older than 12 months (${list(by("at_risk").map((r) => r.name)) || "none"}); ${by("ready").length} ${by("ready").length === 1 ? "is" : "are"} recovery-ready.`,
  };
}

// ───────────────────────────── Conflicting records ─────────────────────────────
export async function conflictsTool(workspaceId: string, entities: Node[]): Promise<ToolResult> {
  const ids = entities.map((e) => e.id);
  const rows = await q<any>(`select c.id, c.entity_id, c.subject_type, c.subject_key, c.attribute, c.values, e.name
     from conflicts c left join entities e on e.id = c.entity_id and e.workspace_id = $1
     where c.workspace_id = $1 and c.status = 'open' ${ids.length ? "and c.entity_id = any($2::uuid[])" : ""} order by c.subject_type, c.subject_key`, ids.length ? [workspaceId, ids] : [workspaceId]);
  if (!rows.length) return empty("conflicts.open", { entityIds: ids }, ids.length ? "No open conflicts are recorded for the named records." : "No conflicting records are open.");
  const conflicts = rows.map((r) => {
    const vals = (r.values ?? []) as any[];
    const distinct = [...new Set(vals.map((v) => String(v.value)))];
    // One claim per distinct value so each side of the disagreement is cited.
    const claims = distinct.map((d) => vals.find((v) => String(v.value) === d)?.claim_id).filter(Boolean) as string[];
    return { ...r, distinct, claims, label: r.name ?? r.subject_key };
  });
  const citations = await claimCitations(workspaceId, conflicts.slice(0, 10).flatMap((c) => c.claims.slice(0, 2).map((id: string) => ({ claimId: id, ...(c.entity_id ? { entityId: c.entity_id } : {}) }))));
  const byType = new Map<string, number>(); for (const c of conflicts) byType.set(c.subject_type, (byType.get(c.subject_type) ?? 0) + 1);
  return {
    tool: "conflicts.open", input: { entityIds: ids }, data: { conflicts: conflicts.map((c) => ({ subject: c.label, attribute: c.attribute, values: c.distinct })) },
    metrics: [{ label: "Open conflicts", value: conflicts.length, status: "potential", detail: "Sources disagree; a reviewer must pick the correct value" },
      ...[...byType.entries()].slice(0, 4).map(([t, n]) => ({ label: `${typeLabel(t, n)} affected`, value: n, status: "potential" as const }))],
    sections: [{ title: "Conflicting records", items: conflicts.slice(0, 25).map((c) => ({ label: `${c.label} · ${c.attribute.replace(/_/g, " ")}`, detail: `${typeLabel(c.subject_type)} · sources disagree: ${c.distinct.join(" vs ")}`.slice(0, 300), status: "potential" as const, ...(c.entity_id ? { entityId: c.entity_id, href: entityHref(c.entity_id) } : {}) })) }],
    known: [`${plural(conflicts.length, "open conflict")} across ${[...byType.entries()].map(([t, n]) => `${n} ${typeLabel(t, n).toLowerCase()}`).join(", ")}.`],
    unknown: ["Until a reviewer resolves each conflict, neither value is treated as verified."],
    citations,
    headline: `${plural(conflicts.length, "record")} ${conflicts.length === 1 ? "has" : "have"} conflicting values between sources: ${list(conflicts.map((c) => `${c.label} ${c.attribute.replace(/_/g, " ")} (${c.distinct.join(" vs ")})`), 6)}.`,
  };
}

// ───────────────────────────── Evidence gaps ─────────────────────────────
export async function gapsTool(workspaceId: string, question: string, entities: Node[]): Promise<ToolResult> {
  const ids = entities.map((e) => e.id);
  const s = question.toLowerCase();
  const typeHints: [RegExp, string[]][] = [[/monitor/, ["missing_monitoring", "missing_alert_delivery_evidence"]], [/owner/, ["missing_owner"]], [/recover|backup|restore/, ["missing_recovery_plan", "unverified_recovery_plan"]],
    [/runbook/, ["missing_runbook"]], [/stale|outdated|old evidence/, ["stale_evidence"]], [/unresolved|reference/, ["unresolved_reference"]]];
  const gapTypes = typeHints.filter(([re]) => re.test(s)).flatMap(([, t]) => t);
  const params: unknown[] = [workspaceId];
  const where = [`g.workspace_id = $1`, `g.status = 'open'`];
  if (gapTypes.length) { params.push(gapTypes); where.push(`g.gap_type = any($${params.length}::text[])`); }
  if (ids.length) { params.push(ids); where.push(`g.entity_id = any($${params.length}::uuid[])`); }
  const rows = await q<any>(`select g.id, g.gap_type, g.severity, g.description, e.id as entity_id, e.name, e.type from evidence_gaps g left join entities e on e.id = g.entity_id and e.workspace_id = $1
     where ${where.join(" and ")} order by array_position(array['critical','high','medium','low'], g.severity), g.gap_type, e.name`, params);
  if (!rows.length) return empty("gaps.open", { gapTypes, entityIds: ids }, "No open evidence gaps match.");
  const byType = new Map<string, any[]>(); for (const r of rows) byType.set(r.gap_type, [...(byType.get(r.gap_type) ?? []), r]);
  const groups = [...byType.entries()].sort((a, b) => b[1].length - a[1].length);
  const pretty = (t: string) => t.replace(/_/g, " ");
  return {
    tool: "gaps.open", input: { gapTypes, entityIds: ids }, data: { byType: Object.fromEntries(groups.map(([t, xs]) => [t, xs.length])) },
    metrics: [{ label: "Open evidence gaps", value: rows.length, status: "missing" }, ...groups.slice(0, 6).map(([t, xs]) => ({ label: pretty(t), value: xs.length, status: "missing" as const }))],
    sections: groups.slice(0, 8).map(([t, xs]) => ({ title: `${pretty(t)[0].toUpperCase()}${pretty(t).slice(1)} (${xs.length})`, items: xs.slice(0, 12).map((g: any) => ({ label: g.name ?? "Workspace", detail: `${g.severity} · ${g.description}`.slice(0, 300), status: "missing" as const, ...(g.entity_id ? { entityId: g.entity_id, href: entityHref(g.entity_id) } : {}) })) })),
    known: [`${plural(rows.length, "open evidence gap")}: ${groups.map(([t, xs]) => `${xs.length} ${pretty(t)}`).join(", ")}.`],
    unknown: ["A gap means no processed document provides the evidence; the control or practice may exist but is undocumented."],
    citations: await entityCitations(workspaceId, [...new Set(rows.filter((r) => r.entity_id && r.severity !== "low").map((r) => r.entity_id))].slice(0, 10) as string[], 1),
    headline: `${plural(rows.length, "open evidence gap")}: ${groups.map(([t, xs]) => `${xs.length} ${pretty(t)}`).join(", ")}. Highest severity: ${list(rows.filter((r) => r.severity === rows[0].severity).map((r) => `${r.name ?? "workspace"} (${pretty(r.gap_type)})`), 6)}.`,
  };
}
