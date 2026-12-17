// "Unseen" synthetic estate: a different company (Kestrel Mobility Group) with different vocabulary, header
// synonyms, folder structure and a third framework structure (Control Family / Ref / Requirement). Used to
// prove that extraction is driven by document content rather than overfit to the primary estate.
import { csv, d, docx, json, pdf, pptx, text, xlsx } from "./writers";
import type { EstateFile } from "./primary";

export const UNSEEN_COMPANY = "Kestrel Mobility Group";

export interface UService { name: string; ref: string; productOwner: string; engLead: string; runtime: string; canonicalPlatform: "AEM 6.5" | "AEMaaCS" | "Edge Delivery Services"; tier: string; dispatcher?: string }
export const U_SHARED_DISPATCHER = "dsp-pool-a";
export const U_SERVICES: UService[] = [
  { name: "Ride Booking Web", ref: "BA-77310", productOwner: "Mateo Rinaldi", engLead: "Saanvi Kapoor", runtime: "AEM Cloud Service", canonicalPlatform: "AEMaaCS", tier: "Tier 1" },
  { name: "Fleet Partner Portal", ref: "BA-77402", productOwner: "Ingrid Solberg", engLead: "Kwame Asante", runtime: "Adobe Experience Manager 6.5 (self-hosted)", canonicalPlatform: "AEM 6.5", tier: "Tier 1", dispatcher: U_SHARED_DISPATCHER },
  { name: "Driver Onboarding", ref: "BA-77455", productOwner: "", engLead: "Lucia Ferreira", runtime: "Adobe Experience Manager 6.5 (self-hosted)", canonicalPlatform: "AEM 6.5", tier: "Tier 2", dispatcher: U_SHARED_DISPATCHER },
  { name: "City Mobility Blog", ref: "BA-77519", productOwner: "Henrik Dahl", engLead: "Mei Tanaka", runtime: "Adobe Experience Manager 6.5 (self-hosted)", canonicalPlatform: "AEM 6.5", tier: "Tier 3", dispatcher: U_SHARED_DISPATCHER },
  { name: "Corporate Site", ref: "BA-77603", productOwner: "Amara Nwosu", engLead: "Pavel Novak", runtime: "Edge Delivery (Helix)", canonicalPlatform: "Edge Delivery Services", tier: "Tier 2" },
  { name: "Rider Help Centre", ref: "BA-77688", productOwner: "Yusuf Demir", engLead: "Clara Weiss", runtime: "AEM Cloud Service", canonicalPlatform: "AEMaaCS", tier: "Tier 2" },
];

export const U_SITES: { host: string; service: string; market: string; stage: string }[] = [
  { host: "www.kestrelride.example.org", service: "Ride Booking Web", market: "US", stage: "Live" },
  { host: "uk.kestrelride.example.org", service: "Ride Booking Web", market: "UK", stage: "Live" },
  { host: "es.kestrelride.example.org", service: "Ride Booking Web", market: "ES", stage: "Live" },
  { host: "fleet.kestrel-mobility.example.com", service: "Fleet Partner Portal", market: "Global", stage: "Live" },
  { host: "fleet-eu.kestrel-mobility.example.com", service: "Fleet Partner Portal", market: "EU", stage: "Live" },
  { host: "drive.kestrelride.example.org", service: "Driver Onboarding", market: "US", stage: "Live" },
  { host: "drive-uk.kestrelride.example.org", service: "Driver Onboarding", market: "UK", stage: "Live" },
  { host: "conduce.kestrelride.example.org", service: "Driver Onboarding", market: "ES", stage: "Live" },
  { host: "blog.kestrel-mobility.example.com", service: "City Mobility Blog", market: "Global", stage: "Live" },
  { host: "stories.kestrelride.example.org", service: "City Mobility Blog", market: "US", stage: "Live" },
  { host: "www.kestrel-mobility.example.com", service: "Corporate Site", market: "Global", stage: "Live" },
  { host: "investors.kestrel-mobility.example.com", service: "Corporate Site", market: "Global", stage: "Live" },
  { host: "help.kestrelride.example.org", service: "Rider Help Centre", market: "US", stage: "Live" },
  { host: "help-uk.kestrelride.example.org", service: "Rider Help Centre", market: "UK", stage: "Live" },
  { host: "uat.kestrelride.example.org", service: "Ride Booking Web", market: "US", stage: "UAT" },
  { host: "uat-fleet.kestrel-mobility.example.com", service: "Fleet Partner Portal", market: "Global", stage: "UAT" },
];

export const U_CERTS: { cn: string; expiry: string; ca: string; custodian: string }[] = [
  { cn: "www.kestrelride.example.org", expiry: "2027-03-02", ca: "Northbridge TLS CA", custodian: "Saanvi Kapoor" },
  { cn: "uk.kestrelride.example.org", expiry: "2026-11-15", ca: "Northbridge TLS CA", custodian: "Saanvi Kapoor" },
  { cn: "es.kestrelride.example.org", expiry: "2026-12-20", ca: "Northbridge TLS CA", custodian: "Saanvi Kapoor" },
  { cn: "fleet.kestrel-mobility.example.com", expiry: "2027-01-18", ca: "Northbridge TLS CA", custodian: "Kwame Asante" },
  { cn: "fleet-eu.kestrel-mobility.example.com", expiry: "2026-10-01", ca: "Northbridge TLS CA", custodian: "Kwame Asante" },
  { cn: "drive.kestrelride.example.org", expiry: "2027-05-30", ca: "Northbridge TLS CA", custodian: "Lucia Ferreira" },
  { cn: "drive-uk.kestrelride.example.org", expiry: "2027-05-30", ca: "Northbridge TLS CA", custodian: "Lucia Ferreira" },
  { cn: "blog.kestrel-mobility.example.com", expiry: "2026-11-29", ca: "Northbridge DV CA", custodian: "Mei Tanaka" },
  { cn: "www.kestrel-mobility.example.com", expiry: "2027-02-11", ca: "Edge-managed", custodian: "Pavel Novak" },
  { cn: "investors.kestrel-mobility.example.com", expiry: "2027-02-11", ca: "Edge-managed", custodian: "Pavel Novak" },
  { cn: "help.kestrelride.example.org", expiry: "2027-01-05", ca: "Edge-managed", custodian: "Clara Weiss" },
  { cn: "help-uk.kestrelride.example.org", expiry: "2026-12-28", ca: "Edge-managed", custodian: "Clara Weiss" },
  { cn: "dsp-pool-a.kestrel-mobility.example.net", expiry: "2027-08-14", ca: "Kestrel Internal CA", custodian: "Infrastructure Services" },
];
/** The TLS scan reports a different expiry for this host (conflict). */
export const U_CERT_CONFLICT = { cn: "fleet.kestrel-mobility.example.com", scanNotAfter: "2026-12-09" };

export const U_VULN_DEPS = [
  { group: "org.springframework", artifact: "spring-beans", version: "5.3.17", cve: "CVE-2022-22965", rating: "Critical" },
  { group: "com.thoughtworks.xstream", artifact: "xstream", version: "1.4.17", cve: "CVE-2021-39144", rating: "High" },
  { group: "org.apache.httpcomponents", artifact: "httpclient", version: "4.5.12", cve: "CVE-2020-13956", rating: "Medium" },
];

export const U_CONTROLS: [string, string, string, string][] = [
  ["Network and Edge", "Every public hostname is served through the CDN with the web application firewall blocking.", "All public hostnames", "Edge configuration export"],
  ["Network and Edge", "Dispatcher cache invalidation accepts requests from publish nodes only.", "AEM 6.5 self-hosted", "Dispatcher farm file"],
  ["Network and Edge", "Administrative consoles are not reachable through the dispatcher.", "AEM 6.5 self-hosted", "Dispatcher farm file"],
  ["Network and Edge", "TLS certificates are renewed at least 30 days before expiry.", "All", "Certificate register; TLS scan"],
  ["Identity and Access", "Privileged logins have an accountable person and MFA.", "All", "Access review"],
  ["Identity and Access", "Privileged entitlements are re-certified every 6 months.", "All", "Access review"],
  ["Identity and Access", "Shared generic accounts are prohibited on author instances.", "AEM", "Access review"],
  ["Operations", "Each service has an alert route to an on-call rotation.", "Tier 1; Tier 2", "Alert routing"],
  ["Operations", "Alert routes are tested quarterly.", "Tier 1", "Alert routing"],
  ["Operations", "Each hostname has a synthetic availability probe.", "All public hostnames", "Alert routing"],
  ["Software Delivery", "Builds block on dependencies with Critical CVEs.", "All", "Build manifest; security findings"],
  ["Software Delivery", "Security findings rated High are fixed within 30 days.", "All", "Security findings"],
  ["Software Delivery", "Every service has a named engineering lead.", "All", "Service catalogue"],
  ["Resilience", "Each Tier 1 and Tier 2 service has a recovery time objective.", "Tier 1; Tier 2", "Resilience plan"],
  ["Resilience", "A DR exercise is performed every 12 months.", "Tier 1; Tier 2", "Resilience plan"],
  ["Resilience", "Shared dispatcher pools have a documented failover.", "AEM 6.5 self-hosted", "Resilience plan"],
  ["Governance", "Every service has a product owner.", "All", "Service catalogue; accountability deck"],
  ["Governance", "Ownership records agree across catalogue and accountability deck.", "All", "Service catalogue; accountability deck"],
];
const FAMILY_CODE: Record<string, string> = { "Network and Edge": "NET", "Identity and Access": "IAM", Operations: "OPS", "Software Delivery": "DEV", Resilience: "RES", Governance: "GOV" };
export function uControlRefs(): string[] {
  const counter: Record<string, number> = {};
  return U_CONTROLS.map(([fam]) => {
    counter[fam] = (counter[fam] ?? 0) + 1;
    return `KCC-${FAMILY_CODE[fam]}-${String(counter[fam]).padStart(2, "0")}`;
  });
}

export const UNSEEN_FILES = {
  serviceCatalogue: "Service Catalogue/Kestrel Service Catalogue 2026.xlsx",
  siteRegister: "Service Catalogue/site-register.csv",
  certRegister: "Security Evidence/TLS Certificate Register.xlsx",
  tlsScan: "Security Evidence/tls-endpoint-scan.json",
  findings: "Security Evidence/Security Findings Q3 2026.pdf",
  accessReview: "Security Evidence/access-review-2026.csv",
  dispatcher: "Edge and Network/dsp-pool-a.farm.txt",
  edgeConfig: "Edge and Network/edge-config.xml",
  buildManifest: "Build/fleet-portal/pom.xml",
  resilience: "Resilience/Resilience Plan 2026.docx",
  alertRouting: "Resilience/alert-routing.md",
  controls: "Controls/Kestrel Control Catalogue.csv",
  accountability: "Controls/Service Accountability Deck.pptx",
} as const;

export async function buildUnseenEstate(): Promise<EstateFile[]> {
  const F = UNSEEN_FILES;
  const svc = (n: string) => U_SERVICES.find((s) => s.name === n)!;
  const files: [string, Buffer | Promise<Buffer>][] = [];

  files.push([F.serviceCatalogue, xlsx([
    { name: "Services", preamble: ["Kestrel Mobility - Digital Service Catalogue"], headers: ["Service Name", "Business App Ref", "Product Owner", "Engineering Lead", "Runtime", "Service Tier", "Dispatcher Pool"], rows: U_SERVICES.map((s) => [s.name, s.ref, s.productOwner, s.engLead, s.runtime, s.tier, s.dispatcher ?? "-"]) },
  ], { title: "Kestrel Service Catalogue 2026", creator: "Digital Office", company: UNSEEN_COMPANY })]);

  files.push([F.siteRegister, csv(["Hostname", "Service", "Market", "Stage", "Delivery Stack", "Dispatcher Pool"], U_SITES.map((s) => {
    const sv = svc(s.service);
    return [s.host, s.service.toLowerCase().replace(/ /g, "_"), s.market, s.stage, sv.runtime, sv.dispatcher ?? ""];
  }), { delimiter: ";" })]);

  files.push([F.certRegister, xlsx([
    { name: "TLS", headers: ["Common Name", "Cert Expiry", "Issuing CA", "Custodian", "Service"], rows: U_CERTS.map((c) => [c.cn, d(c.expiry), c.ca, c.custodian, U_SITES.find((s) => s.host === c.cn)?.service ?? "Shared infrastructure"]) },
  ], { title: "TLS Certificate Register", creator: "Infrastructure Services", company: UNSEEN_COMPANY })]);

  files.push([F.tlsScan, json({
    scanner: "endpoint-tls-scan",
    scannedAt: "2026-11-20T03:00:00Z",
    results: U_CERTS.filter((c) => !c.cn.startsWith("dsp-")).map((c) => ({
      endpoint: `${c.cn}:443`, subject: c.cn, notAfter: c.cn === U_CERT_CONFLICT.cn ? U_CERT_CONFLICT.scanNotAfter : c.expiry, protocols: c.cn.startsWith("blog.") ? ["TLSv1.1", "TLSv1.2"] : ["TLSv1.2", "TLSv1.3"], contact: c.custodian,
    })),
  })]);

  files.push([F.findings, pdf({
    title: "Security Findings Q3 2026", author: "Kestrel Security Office",
    footer: (p, t) => `Kestrel Mobility Group - Security Office - ${p}/${t}`,
    pages: [
      [
        { h: "Security Findings - Q3 2026", size: 18 },
        { p: "Consolidated findings from dependency analysis and configuration review for the digital services. Ratings follow CVSS v3.1." },
        { caption: "Findings register" },
        { table: { headers: ["Ref", "CVE ID", "Rating", "Package", "Service", "Opened"], widths: [50, 90, 60, 150, 90, 60], rows: [
          ...U_VULN_DEPS.map((v, i) => [`KSF-${31 + i}`, v.cve, v.rating, `${v.artifact} ${v.version}`, "Fleet Partner Portal", "2026-08-04"]),
          ["KSF-34", "None", "High", "dispatcher allowedClients *", "City Mobility Blog", "2026-09-12"],
        ] } },
      ],
      [
        { h: "Remediation notes" },
        { p: `The ${U_SHARED_DISPATCHER} dispatcher pool serves Fleet Partner Portal, Driver Onboarding and City Mobility Blog. Its cache invalidation endpoint accepts requests from any client.` },
      ],
    ],
  })]);

  files.push([F.accessReview, csv(["Login", "Entitlement", "Platform", "Accountable Person", "MFA", "Reviewed On"], [
    ["kmg-aem-admin", "administrators", "Fleet Partner Portal author", "Kwame Asante", "Enforced", "2026-05-02"],
    ["kmg-aem-admin-drv", "administrators", "Driver Onboarding author", "", "Not enforced", "2024-12-01"],
    ["cs-admins", "AEM Administrators", "Ride Booking Web (Cloud Service)", "Saanvi Kapoor", "Enforced", "2026-09-30"],
    ["helix-admin", "admin", "Corporate Site (Edge Delivery)", "Pavel Novak", "Enforced", "2026-10-14"],
    ["root@dsp-pool-a", "sudo", U_SHARED_DISPATCHER, "Infrastructure Services", "Enforced", "2025-02-20"],
    ["generic-author", "content-authors", "City Mobility Blog author", "", "Not enforced", "2025-01-10"],
  ])]);

  files.push([F.dispatcher, text([
    `# Kestrel Mobility - dispatcher pool ${U_SHARED_DISPATCHER}`,
    `# Services: Fleet Partner Portal, Driver Onboarding, City Mobility Blog`,
    ``,
    `/kestrel_pool_a {`,
    `  /virtualhosts {`,
    ...U_SITES.filter((s) => svc(s.service).dispatcher && s.stage === "Live").map((s) => `    "${s.host}"`),
    `  }`,
    `  /renders { /r1 { /hostname "172.16.40.11" /port "4503" } /r2 { /hostname "172.16.40.12" /port "4503" } }`,
    `  /filter {`,
    `    /0001 { /type "deny" /url "*" }`,
    `    /0002 { /type "allow" /url "/content/*" }`,
    `    /0003 { /type "deny" /url "/system/*" }`,
    `  }`,
    `  /cache { /docroot "/var/www/pool-a" /allowedClients { /0 { /glob "*" /type "allow" } } }`,
    `}`,
    ``,
  ].join("\n"))]);

  files.push([F.edgeConfig, text([
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<EdgeConfiguration owner="Infrastructure Services" generated="2026-11-18">`,
    ...U_SITES.map((s) => {
      const sv = svc(s.service);
      const waf = s.service === "City Mobility Blog" ? "detect" : s.stage === "UAT" ? "off" : "block";
      return `  <Site host="${s.host}" service="${sv.name}" wafAction="${waf}" minTls="${s.host.startsWith("blog.") ? "1.1" : "1.2"}" originShield="${sv.dispatcher ? "false" : "true"}"/>`;
    }),
    `</EdgeConfiguration>`,
    ``,
  ].join("\n"))]);

  files.push([F.buildManifest, text([
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<project xmlns="http://maven.apache.org/POM/4.0.0">`,
    `  <modelVersion>4.0.0</modelVersion>`,
    `  <groupId>com.kestrel.fleet</groupId>`,
    `  <artifactId>fleet-partner-portal</artifactId>`,
    `  <version>2.4.0</version>`,
    `  <dependencies>`,
    ...[...U_VULN_DEPS.map((v) => [v.group, v.artifact, v.version]), ["org.apache.commons", "commons-lang3", "3.14.0"], ["com.google.code.gson", "gson", "2.11.0"]].map(([g, a, v]) =>
      `    <dependency><groupId>${g}</groupId><artifactId>${a}</artifactId><version>${v}</version></dependency>`),
    `  </dependencies>`,
    `</project>`,
    ``,
  ].join("\n"))]);

  files.push([F.resilience, docx([
    { h: 1, text: "Resilience Plan 2026" },
    { p: "Recovery commitments for Kestrel digital services. Services not listed have no agreed recovery commitment." },
    { h: 2, text: "Recovery commitments" },
    { table: { headers: ["Service", "Recovery Time Objective", "Recovery Point Objective", "Last DR Exercise", "Outcome"], rows: [
      ["Ride Booking Web", "2h", "15m", "2026-06-11", "Met"],
      ["Fleet Partner Portal", "4h", "1h", "2025-03-04", "Not met"],
      ["City Mobility Blog", "24h", "24h", "2026-02-19", "Met"],
      ["Corporate Site", "24h", "24h", "2026-02-19", "Met"],
      ["Rider Help Centre", "8h", "4h", "2026-07-22", "Met"],
    ] } },
    { h: 2, text: "Shared dependencies" },
    { p: `Dispatcher pool ${U_SHARED_DISPATCHER} has no documented failover.` },
  ], { title: "Resilience Plan 2026", creator: "Resilience Office" })]);

  files.push([F.alertRouting, text(`# Alert routing

| Service | Probe | Route | Last route test |
| --- | --- | --- | --- |
| Ride Booking Web | http-probe www/uk/es | oncall-rides | 2026-10-02 |
| Fleet Partner Portal | http-probe fleet, fleet-eu | oncall-fleet | 2025-11-20 |
| Driver Onboarding | none | none | never |
| City Mobility Blog | http-probe blog | chat-content | 2026-04-01 |
| Corporate Site | http-probe www, investors | chat-corp | 2026-09-09 |
| Rider Help Centre | http-probe help, help-uk | oncall-help | 2026-10-02 |
`)]);

  const refs = uControlRefs();
  files.push([F.controls, csv(["Control Family", "Ref", "Requirement", "Applies To", "Evidence Source"], U_CONTROLS.map(([fam, req, applies, ev], i) => [fam, refs[i], req, applies, ev]))]);

  files.push([F.accountability, pptx([
    { kind: "title", title: "Service Accountability 2026", subtitle: "Kestrel Mobility Digital Office" },
    { kind: "table", title: "Who is accountable", headers: ["Service", "Accountable Product Owner", "Engineering Lead", "Tier"], rows: U_SERVICES.map((s) => [s.name, s.productOwner || "Vacant", s.name === "Rider Help Centre" ? "Jonah Whitfield" : s.engLead, s.tier]) },
  ], { title: "Service Accountability 2026", author: "Digital Office", company: UNSEEN_COMPANY })]);

  const out: EstateFile[] = [];
  for (const [path, content] of files) out.push({ path, content: await content });
  return out;
}
