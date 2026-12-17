// Deterministic scanner rules over the correlated estate: dependency manifests against the offline advisory
// dataset, dispatcher filter analysis, CDN TLS / origin protection, WAF enforcement, certificate expiry,
// privileged access, credential exposure (never the value), alert delivery and integration authentication.
import { auxRecords, ownerOf, type EntityRow, type EstateData } from "./data";
import type { Draft } from "./types";
import { fixedVersion, vulnerabilitiesFor } from "../advisories";
import { daysBetween, parseDate, referenceDate, yesNo } from "../normalize";

const PROD = (v: unknown) => /prod|live/i.test(String(v ?? ""));
const ids = (d: EstateData, e: EntityRow, preds?: string[]) => d.claimsOf(e.id).filter((c) => !preds || preds.includes(c.predicate)).map((c) => c.id);
const docsOf = (d: EstateData, e: EntityRow, preds?: string[]) => [...new Set(d.claimsOf(e.id).filter((c) => !preds || preds.includes(c.predicate)).map((c) => c.document_id))];

/** Applications reached from an entity through ownership / usage relationships (one hop or via repository). */
function appsFor(d: EstateData, e: EntityRow): EntityRow[] {
  const out = new Map<string, EntityRow>();
  const visit = (x: EntityRow, depth: number) => {
    if (x.type === "application") { out.set(x.id, x); return; }
    if (depth > 2) return;
    for (const { source } of d.inn(x.id)) if (["application", "repository", "website"].includes(source.type)) visit(source, depth + 1);
    for (const { target } of d.out(x.id, "serves")) visit(target, depth + 1);
  };
  visit(e, 0);
  return [...out.values()];
}

export function scanner(d: EstateData): Draft[] {
  const out: Draft[] = [];
  const ref = referenceDate();

  // ── Dependencies: manifest versions vs offline advisories ──
  for (const lib of d.byType("library")) {
    const eco = String(lib.attributes.ecosystem ?? ""), pkg = String(lib.attributes.package ?? ""), ver = String(lib.attributes.version ?? "");
    if (!eco || !pkg || !ver) continue;
    const repos = d.inn(lib.id, "depends_on").map((x) => x.source);
    const apps = repos.flatMap((r) => appsFor(d, r));
    for (const adv of vulnerabilitiesFor(eco, pkg, ver)) {
      const fix = fixedVersion(adv, ver);
      out.push({
        domain: "dependencies", title: `${adv.cve}: ${adv.title} in ${pkg.split(":").pop()} ${ver}`,
        description: `${pkg} ${ver} is declared in ${repos.map((r) => r.name).join(", ") || "a dependency manifest"} and is affected by ${adv.cve} (CVSS ${adv.cvss}). Detected by the offline advisory scanner from the manifest.`,
        severity: adv.severity, confidence: 0.9, sourceKind: "scanner",
        remediation: `Upgrade ${pkg} to ${fix} or later and rebuild; verify no transitive copies of the vulnerable version remain.`,
        owner: apps[0] ? ownerOf(d, apps[0]) : repos[0] ? ownerOf(d, repos[0]) : null, cve: adv.cve,
        fingerprint: `scanner|dependency|${adv.cve}|${pkg}@${ver}`, correlation: `${adv.cve}|${pkg.split(":").pop()!.toLowerCase()}`,
        entityIds: [lib.id, ...repos.map((r) => r.id), ...apps.map((a) => a.id)], claimIds: ids(d, lib, ["version", "package"]), sources: docsOf(d, lib),
      });
    }
  }

  // ── Dispatcher filters ──
  for (const disp of d.byType("dispatcher")) {
    const a = disp.attributes;
    const apps = d.inn(disp.id, "routes_through").map((x) => x.source).filter((x) => x.type === "application");
    const sites = d.inn(disp.id, "routes_through").map((x) => x.source).filter((x) => x.type === "website");
    const affected = [disp.id, ...apps.map((x) => x.id)];
    const exposed = [a.exposed_paths ?? []].flat().map(String);
    if (exposed.length) out.push({
      domain: "dispatcher", title: `Dispatcher ${disp.name} allows administrative paths`,
      description: `The publish filter of ${disp.name} allows: ${exposed.join("; ")}. ${sites.length} website(s) are served through this dispatcher.`,
      severity: exposed.some((p) => /console|crx|querybuilder/i.test(p)) ? "critical" : "high", confidence: 0.9, sourceKind: "scanner",
      remediation: "Deny /system/*, /crx/*, /bin/querybuilder* and *.infinity.json in the publish filter (deny-by-default, then allow only content paths) and redeploy the farm.",
      owner: ownerOf(d, disp) ?? (apps[0] ? ownerOf(d, apps[0]) : null), cve: null,
      fingerprint: `scanner|dispatcher-exposed|${disp.key}`, entityIds: affected, claimIds: ids(d, disp, ["exposed_paths"]), sources: docsOf(d, disp, ["exposed_paths"]),
    });
    if (a.deny_by_default === false) out.push({
      domain: "dispatcher", title: `Dispatcher ${disp.name} filter is not deny-by-default`,
      description: `The /filter section of ${disp.name} does not start with a deny-all rule, so unlisted paths are reachable.`,
      severity: "high", confidence: 0.85, sourceKind: "scanner", remediation: "Start the filter with /0001 { /type \"deny\" /url \"*\" } and allow only required paths.",
      owner: ownerOf(d, disp), cve: null, fingerprint: `scanner|dispatcher-allow-default|${disp.key}`, entityIds: affected, claimIds: ids(d, disp, ["deny_by_default"]), sources: docsOf(d, disp, ["deny_by_default"]),
    });
    if (a.invalidation_open_to_all === true) out.push({
      domain: "dispatcher", title: `Dispatcher ${disp.name} accepts cache invalidation from any client`,
      description: `/allowedClients on ${disp.name} allows all hosts, so anyone who can reach the dispatcher can flush its cache.`,
      severity: "high", confidence: 0.85, sourceKind: "scanner", remediation: "Restrict /cache/allowedClients to the publish instance IPs.",
      owner: ownerOf(d, disp), cve: null, fingerprint: `scanner|dispatcher-invalidation|${disp.key}`, entityIds: affected, claimIds: ids(d, disp, ["invalidation_open_to_all"]), sources: docsOf(d, disp, ["invalidation_open_to_all"]),
    });
  }

  // ── Websites: CDN TLS, origin protection, WAF enforcement ──
  for (const site of d.byType("website")) {
    const a = site.attributes;
    const apps = appsFor(d, site);
    const owner = apps[0] ? ownerOf(d, apps[0]) : null;
    const ent = [site.id, ...apps.map((x) => x.id)];
    const tls = a.tls_min ? Number.parseFloat(String(a.tls_min)) : NaN;
    if (!Number.isNaN(tls) && tls < 1.2) out.push({
      domain: "cdn", title: `${site.name} accepts TLS ${a.tls_min}`,
      description: `The CDN configuration for ${site.name} allows TLS ${a.tls_min}; TLS 1.0/1.1 are deprecated.`,
      severity: PROD(a.environment) ? "high" : "medium", confidence: 0.9, sourceKind: "scanner", remediation: "Set the minimum TLS version to 1.2 on the CDN property.",
      owner, cve: null, fingerprint: `scanner|tls-min|${site.key}`, entityIds: ent, claimIds: ids(d, site, ["tls_min"]), sources: docsOf(d, site, ["tls_min"]),
    });
    if (a.origin_protection === false) out.push({
      domain: "cdn", title: `${site.name} origin is not protected`,
      description: `The origin behind ${site.name} accepts traffic that does not come through the CDN, so the WAF can be bypassed.`,
      severity: PROD(a.environment) ? "high" : "medium", confidence: 0.85, sourceKind: "scanner", remediation: "Enable origin protection (mTLS, shared secret header or IP allow-listing of the CDN).",
      owner, cve: null, fingerprint: `scanner|origin-protection|${site.key}`, entityIds: ent, claimIds: ids(d, site, ["origin_protection"]), sources: docsOf(d, site, ["origin_protection"]),
    });
    const mode = String(a.waf_mode ?? "");
    if (PROD(a.environment) && (mode === "monitoring_only" || mode === "disabled" || mode === "off" || mode === "none")) out.push({
      domain: "waf", title: `WAF for ${site.name} is not blocking`,
      description: `The WAF policy ${a.waf_policy ?? ""} for production site ${site.name} is in ${mode.replace(/_/g, " ")} mode, so attacks are logged but not blocked.`,
      severity: "high", confidence: 0.85, sourceKind: "scanner", remediation: "Move the WAF policy to blocking (enforced) mode after reviewing false positives.",
      owner, cve: null, fingerprint: `scanner|waf-mode|${site.key}`, entityIds: ent, claimIds: ids(d, site, ["waf_mode"]), sources: docsOf(d, site, ["waf_mode"]),
    });
  }

  // ── Certificates ──
  for (const cert of d.byType("certificate")) {
    const exp = parseDate(cert.attributes.expiry);
    if (!exp) continue;
    const days = daysBetween(exp, ref);
    if (days > 30) continue;
    const domains = d.inn(cert.id, "has_certificate").map((x) => x.source);
    const conflicting = cert.verification_status === "conflicting";
    out.push({
      domain: "certificates", title: days < 0 ? `Certificate ${cert.name} expired` : `Certificate ${cert.name} expires in ${days} days`,
      description: `${cert.name} ${days < 0 ? `expired on ${exp} (${-days} days before the reference date)` : `expires on ${exp}`}.${domains.length ? ` Used by ${domains.slice(0, 6).map((x) => x.name).join(", ")}${domains.length > 6 ? "…" : ""}.` : ""}${conflicting ? " Sources disagree on this certificate's details; see the open conflict." : ""}`,
      severity: days < 0 ? "critical" : "high", confidence: conflicting ? 0.7 : 0.9, sourceKind: "scanner",
      remediation: "Renew and deploy the certificate, then confirm the new expiry in the certificate inventory.",
      owner: cert.attributes.owner ? String(cert.attributes.owner) : ownerOf(d, cert), cve: null,
      fingerprint: `scanner|certificate-expiry|${cert.key}`, entityIds: [cert.id, ...domains.map((x) => x.id)], claimIds: ids(d, cert, ["expiry"]), sources: docsOf(d, cert, ["expiry"]),
    });
  }

  // ── Privileged access ──
  for (const acc of d.byType("privileged_account")) {
    const a = acc.attributes;
    const owner = a.owner ?? d.inn(acc.id, "owns")[0]?.source.name;
    if (yesNo(a.mfa) === false) out.push({
      domain: "identity", title: `Privileged account ${acc.name} has no MFA`,
      description: `${acc.name}${a.role ? ` (${a.role})` : ""}${a.system ? ` on ${a.system}` : ""} can sign in without multi-factor authentication.`,
      severity: "high", confidence: 0.85, sourceKind: "scanner", remediation: "Enforce MFA for the account or replace it with a federated, MFA-protected identity.",
      owner: owner ? String(owner) : null, cve: null, fingerprint: `scanner|privileged-mfa|${acc.key}`, entityIds: [acc.id], claimIds: ids(d, acc, ["mfa"]), sources: docsOf(d, acc, ["mfa"]),
    });
    if (!owner) out.push({
      domain: "identity", title: `Privileged account ${acc.name} has no accountable owner`,
      description: `No owner is recorded for ${acc.name}${a.system ? ` on ${a.system}` : ""}; access cannot be reviewed or revoked by anyone accountable.`,
      severity: "medium", confidence: 0.8, sourceKind: "scanner", remediation: "Assign an accountable owner and include the account in the periodic access review.",
      owner: null, cve: null, fingerprint: `scanner|privileged-owner|${acc.key}`, entityIds: [acc.id], claimIds: ids(d, acc), sources: docsOf(d, acc),
    });
  }

  // ── Secrets: credential material in documents (type + location only) ──
  const byDoc = new Map<string, { types: Set<string>; claims: string[] }>();
  for (const c of d.auxClaims("document")) {
    if (c.predicate !== "secret_exposure") continue;
    const e = byDoc.get(c.document_id) ?? { types: new Set(), claims: [] };
    e.types.add(String((c.value as any)?.type ?? "secret"));
    e.claims.push(c.id);
    byDoc.set(c.document_id, e);
  }
  for (const [docId, e] of byDoc) {
    const doc = d.docs.get(docId);
    const identities = d.byType("service_identity").filter((s) => s.attributes.credential_exposed_in_documents && d.claimsOf(s.id).some((c) => c.document_id === docId));
    out.push({
      domain: "secrets", title: `Credential material found in ${doc?.file_name ?? "a document"}`,
      description: `${doc?.rel_path ?? "A document"} contains ${[...e.types].map((t) => t.replace(/_/g, " ")).join(", ")} value(s). The values were redacted at intake and are not stored by STRATUM; treat them as exposed.`,
      severity: [...e.types].some((t) => /private_key|aws|password|connection/.test(t)) ? "critical" : "high", confidence: 0.9, sourceKind: "scanner",
      remediation: "Rotate the exposed credentials, remove them from the document and store secrets in the approved vault.",
      owner: identities[0] ? ownerOf(d, identities[0]) : null, cve: null,
      fingerprint: `scanner|secret-exposure|${doc?.rel_path ?? docId}`, entityIds: identities.map((s) => s.id), claimIds: e.claims, sources: [docId],
    });
  }

  // ── Monitoring: alerts routed to failed / decommissioned channels ──
  for (const m of d.byType("monitor")) {
    const failed = d.inn(m.id, "raised_by").map((x) => x.source).filter((a) => a.attributes.delivered === false || a.attributes.lifecycle_stage === "delivery_failed");
    if (!failed.length) continue;
    const covered = d.out(m.id).length ? [] : [...d.inn(m.id, "monitored_by").map((x) => x.source)];
    out.push({
      domain: "monitoring", title: `Alerts from ${m.name} were not delivered`,
      description: `${failed.length} alert(s) from ${m.name} failed delivery (${[...new Set(failed.map((a) => String(a.attributes.delivery_status ?? "failed")))].join("; ")}) to ${[...new Set(failed.map((a) => String(a.attributes.delivered_to ?? "")))].filter(Boolean).join(", ")}.`,
      severity: failed.some((a) => /critical/i.test(String(a.attributes.severity))) ? "high" : "medium", confidence: 0.9, sourceKind: "scanner",
      remediation: "Route the monitor to an active on-call channel and test end-to-end delivery.",
      owner: null, cve: null, fingerprint: `scanner|alert-delivery|${m.key}`, entityIds: [m.id, ...failed.map((a) => a.id), ...covered.map((x) => x.id)], claimIds: failed.flatMap((a) => ids(d, a, ["delivery_status", "delivered"])), sources: [...new Set(failed.flatMap((a) => docsOf(d, a)))],
    });
  }

  // ── Integrations with weak authentication ──
  for (const i of d.byType("integration")) {
    const weak = i.attributes.weak_authentication;
    if (!weak) continue;
    const apps = d.inn(i.id, "depends_on").map((x) => x.source).filter((x) => x.type === "application");
    out.push({
      domain: "integrations", title: `Integration ${i.name} uses weak authentication`,
      description: `${i.name} authenticates with ${i.attributes.authentication ?? weak}${i.attributes.data_classification ? ` and carries ${i.attributes.data_classification} data` : ""}.`,
      severity: /confidential|restricted|pii|payment/i.test(String(i.attributes.data_classification ?? "")) ? "high" : "medium", confidence: 0.8, sourceKind: "scanner",
      remediation: "Move the integration to OAuth 2.0 client credentials or mTLS with rotated, vaulted credentials.",
      owner: i.attributes.owner ? String(i.attributes.owner) : apps[0] ? ownerOf(d, apps[0]) : null, cve: null,
      fingerprint: `scanner|integration-auth|${i.key}`, entityIds: [i.id, ...apps.map((x) => x.id)], claimIds: ids(d, i, ["authentication", "weak_authentication"]), sources: docsOf(d, i),
    });
  }
  return out;
}

/** Engineering-health heuristics → technical debt candidates. */
export { auxRecords };
