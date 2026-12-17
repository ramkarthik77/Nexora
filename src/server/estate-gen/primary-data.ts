// Canonical facts for the primary synthetic estate ("Aurelian Group"). Every document in the estate is
// rendered from these records, and the ground truth is derived from them, so tests and documents can never
// drift apart. All names, domains and identifiers are fictitious (example.com / example.net / example.org).

export const REFERENCE_DATE = "2026-12-01";
export const COMPANY = "Aurelian Group";

export type Platform = "AEM 6.5" | "AEMaaCS" | "Edge Delivery Services";
export type Region = "NA" | "EMEA" | "APAC" | "LATAM";
export type Env = "prod" | "stage" | "dev";

export interface App {
  key: string;
  name: string;
  slug: string;
  short: string;
  baid: string; // canonical "BAID-10234"
  businessOwner: string; // "" = missing
  technicalOwner: string;
  platform: Platform;
  hosting: string;
  criticality: "Critical" | "High" | "Medium" | "Low";
  status: "Live" | "Live - Sunset planned";
  supportGroup: string;
  dispatcher?: string;
  description: string;
}

export const SHARED_DISPATCHER = { id: "disp-shared-01", farm: "shared_publish_farm", hosts: ["disp-shared-01a.aurelian.example.net", "disp-shared-01b.aurelian.example.net", "disp-shared-01c.aurelian.example.net"] };
export const PARTNER_DISPATCHER = { id: "disp-partner-02", farm: "partner_publish_farm", hosts: ["disp-partner-02a.aurelian.example.net", "disp-partner-02b.aurelian.example.net"] };
export const SHARED_DISPATCHER_STAGE = { id: "disp-shared-stg-01", farm: "shared_publish_farm_stage" };

export const APPS: App[] = [
  { key: "gcp", name: "Global Commerce Portal", slug: "global-commerce-portal", short: "GCP", baid: "BAID-10234", businessOwner: "Priya Natarajan", technicalOwner: "Marcus Feld", platform: "AEM 6.5", hosting: "Adobe Managed Services (AMS)", criticality: "Critical", status: "Live", supportGroup: "WEB-COMMERCE-L2", dispatcher: SHARED_DISPATCHER.id, description: "Multi-region B2C storefront for Aurelia Home and Aurelia Outdoor brands." },
  { key: "beh", name: "Brand Experience Hub", slug: "brand-experience-hub", short: "BEH", baid: "BAID-10311", businessOwner: "Elena Varga", technicalOwner: "Tomasz Nowicki", platform: "AEM 6.5", hosting: "Adobe Managed Services (AMS)", criticality: "High", status: "Live", supportGroup: "WEB-BRANDS-L2", dispatcher: SHARED_DISPATCHER.id, description: "Brand microsites for Lumenwear, Solstice Beauty and Verdant Kitchen." },
  { key: "csc", name: "Customer Support Center", slug: "customer-support-center", short: "CSC", baid: "BAID-10422", businessOwner: "Ruth Abernathy", technicalOwner: "Kenji Watanabe", platform: "AEM 6.5", hosting: "Adobe Managed Services (AMS)", criticality: "High", status: "Live", supportGroup: "WEB-SUPPORT-L2", dispatcher: SHARED_DISPATCHER.id, description: "Self-service help centre, knowledge base and case submission." },
  { key: "ir", name: "Investor Relations Site", slug: "investor-relations-site", short: "IR", baid: "BAID-10518", businessOwner: "Samuel Achterberg", technicalOwner: "Lina Haddad", platform: "AEMaaCS", hosting: "Adobe Experience Manager as a Cloud Service", criticality: "Medium", status: "Live", supportGroup: "WEB-CORP-L2", description: "Corporate investor relations, filings and results webcasts." },
  { key: "careers", name: "Careers Portal", slug: "careers-portal", short: "CAR", baid: "BAID-10607", businessOwner: "Olivia Mensah", technicalOwner: "Helena Brandt", platform: "AEMaaCS", hosting: "Adobe Experience Manager as a Cloud Service", criticality: "Medium", status: "Live", supportGroup: "WEB-CORP-L2", description: "Global careers site integrated with the applicant tracking system." },
  { key: "partner", name: "Partner Extranet", slug: "partner-extranet", short: "PEX", baid: "BAID-10733", businessOwner: "Victor Lindqvist", technicalOwner: "Ana Sousa", platform: "AEM 6.5", hosting: "Adobe Managed Services (AMS)", criticality: "High", status: "Live", supportGroup: "WEB-PARTNER-L2", dispatcher: PARTNER_DISPATCHER.id, description: "Authenticated dealer and partner portal with price lists and order tooling." },
  { key: "catalog", name: "Product Catalog Service", slug: "product-catalog-service", short: "PCS", baid: "BAID-10841", businessOwner: "Grace Liu", technicalOwner: "Rafael Moreno", platform: "AEMaaCS", hosting: "Adobe Experience Manager as a Cloud Service", criticality: "High", status: "Live", supportGroup: "WEB-COMMERCE-L2", description: "Headless product content API (GraphQL persisted queries) consumed by storefronts and apps." },
  { key: "news", name: "Newsroom", slug: "newsroom", short: "NWS", baid: "BAID-10952", businessOwner: "Hannah Kowalski", technicalOwner: "Ibrahim Diallo", platform: "Edge Delivery Services", hosting: "Adobe Edge Delivery Services", criticality: "Low", status: "Live", supportGroup: "WEB-CORP-L2", description: "Press releases and media kit, document-authored." },
  { key: "loyalty", name: "Loyalty Rewards App", slug: "loyalty-rewards-app", short: "LRA", baid: "BAID-11027", businessOwner: "Nadia Petrova", technicalOwner: "Chris Oyelaran", platform: "AEMaaCS", hosting: "Adobe Experience Manager as a Cloud Service", criticality: "High", status: "Live", supportGroup: "WEB-LOYALTY-L2", description: "Member rewards balances, offers and redemption journeys." },
  { key: "stores", name: "Store Locator", slug: "store-locator", short: "STL", baid: "BAID-11135", businessOwner: "", technicalOwner: "Jonas Albrecht", platform: "Edge Delivery Services", hosting: "Adobe Edge Delivery Services", criticality: "Medium", status: "Live - Sunset planned", supportGroup: "WEB-RETAIL-L2", description: "Store finder and opening hours across retail brands." },
];

export const appByKey = (k: string): App => {
  const a = APPS.find((x) => x.key === k);
  if (!a) throw new Error(`unknown app ${k}`);
  return a;
};

/** Platform recorded for the Product Catalog Service in the AEM environment inventory (conflicts with the app inventory). */
export const CATALOG_ENV_INVENTORY_PLATFORM: Platform = "AEM 6.5";
/** Technical owner recorded for Careers Portal in the ownership matrix (conflicts with the app inventory). */
export const CAREERS_MATRIX_TECH_OWNER = "Daniel Okafor";

export interface Website {
  domain: string;
  app: string; // app key
  brand: string;
  region: Region;
  env: Env;
  locale: string;
  cdn: string;
  waf: "Enforced" | "Monitoring only" | "Disabled";
  originProtection: boolean;
  tlsMin: "TLS1.0" | "TLS1.2" | "TLS1.3";
  monitored: boolean;
  launched: string;
}

const GE = "GlobalEdge CDN";
const AC = "Adobe-managed CDN";
type W = [string, string, string, Region, Env, string, Partial<Pick<Website, "waf" | "originProtection" | "tlsMin" | "monitored" | "cdn">>?, string?];
const RAW_SITES: W[] = [
  // Global Commerce Portal — shared dispatcher
  ["www.aureliahome.example.com", "gcp", "Aurelia Home", "NA", "prod", "en-US", {}, "2019-04-02"],
  ["ca.aureliahome.example.com", "gcp", "Aurelia Home", "NA", "prod", "en-CA", {}, "2020-02-17"],
  ["uk.aureliahome.example.com", "gcp", "Aurelia Home", "EMEA", "prod", "en-GB", {}, "2019-09-09"],
  ["de.aureliahome.example.com", "gcp", "Aurelia Home", "EMEA", "prod", "de-DE", {}, "2020-05-04"],
  ["fr.aureliahome.example.com", "gcp", "Aurelia Home", "EMEA", "prod", "fr-FR", {}, "2020-05-04"],
  ["jp.aureliahome.example.com", "gcp", "Aurelia Home", "APAC", "prod", "ja-JP", {}, "2021-03-22"],
  ["au.aureliahome.example.com", "gcp", "Aurelia Home", "APAC", "prod", "en-AU", {}, "2021-03-22"],
  ["www.aurelia-outdoor.example.net", "gcp", "Aurelia Outdoor", "NA", "prod", "en-US", {}, "2022-06-13"],
  // Brand Experience Hub — shared dispatcher
  ["www.lumenwear.example.com", "beh", "Lumenwear", "NA", "prod", "en-US", {}, "2018-11-05"],
  ["eu.lumenwear.example.com", "beh", "Lumenwear", "EMEA", "prod", "en-GB", { originProtection: false }, "2019-07-15"],
  ["www.solsticebeauty.example.net", "beh", "Solstice Beauty", "NA", "prod", "en-US", {}, "2020-10-01"],
  ["eu.solsticebeauty.example.net", "beh", "Solstice Beauty", "EMEA", "prod", "fr-FR", { tlsMin: "TLS1.0", waf: "Monitoring only" }, "2021-01-18"],
  ["www.verdantkitchen.example.org", "beh", "Verdant Kitchen", "NA", "prod", "en-US", {}, "2022-09-26"],
  // Customer Support Center — shared dispatcher
  ["support.aurelian.example.com", "csc", "Aurelian", "NA", "prod", "en-US", {}, "2017-08-21"],
  ["help.aureliahome.example.com", "csc", "Aurelia Home", "NA", "prod", "en-US", {}, "2019-04-02"],
  ["support.eu.aurelian.example.com", "csc", "Aurelian", "EMEA", "prod", "en-GB", {}, "2018-03-12"],
  // Investor Relations
  ["investors.aurelian.example.com", "ir", "Aurelian", "NA", "prod", "en-US", { cdn: AC }, "2023-02-06"],
  ["ir.aurelian.example.net", "ir", "Aurelian", "EMEA", "prod", "en-GB", { cdn: AC }, "2023-02-06"],
  // Careers
  ["careers.aurelian.example.com", "careers", "Aurelian", "NA", "prod", "en-US", { cdn: AC, waf: "Monitoring only" }, "2023-05-15"],
  ["jobs.aurelian.example.com", "careers", "Aurelian", "NA", "prod", "en-US", { cdn: AC, waf: "Monitoring only" }, "2023-05-15"],
  ["careers.eu.aurelian.example.com", "careers", "Aurelian", "EMEA", "prod", "en-GB", { cdn: AC, waf: "Monitoring only" }, "2023-06-01"],
  ["karriere.aurelian.example.net", "careers", "Aurelian", "EMEA", "prod", "de-DE", { cdn: AC, waf: "Monitoring only" }, "2023-06-01"],
  // Partner Extranet — dedicated dispatcher
  ["partners.aurelian.example.com", "partner", "Aurelian", "NA", "prod", "en-US", { originProtection: false }, "2016-10-03"],
  ["dealers.aurelian.example.net", "partner", "Aurelian", "NA", "prod", "en-US", { originProtection: false, tlsMin: "TLS1.0" }, "2016-10-03"],
  ["partners.eu.aurelian.example.com", "partner", "Aurelian", "EMEA", "prod", "en-GB", { originProtection: false }, "2018-01-29"],
  // Product Catalog Service
  ["catalog.aurelian.example.com", "catalog", "Aurelian", "NA", "prod", "en-US", { cdn: AC }, "2024-01-08"],
  ["api-catalog.aurelian.example.com", "catalog", "Aurelian", "NA", "prod", "en-US", { cdn: AC }, "2024-01-08"],
  // Newsroom (EDS)
  ["news.aurelian.example.com", "news", "Aurelian", "NA", "prod", "en-US", { cdn: AC }, "2025-03-03"],
  ["press.aurelian.example.net", "news", "Aurelian", "EMEA", "prod", "en-GB", { cdn: AC, waf: "Disabled" }, "2025-03-03"],
  ["newsroom.eu.aurelian.example.com", "news", "Aurelian", "EMEA", "prod", "de-DE", { cdn: AC, monitored: false }, "2025-04-14"],
  // Loyalty
  ["rewards.aureliahome.example.com", "loyalty", "Aurelia Home", "NA", "prod", "en-US", { cdn: AC }, "2024-09-16"],
  ["rewards.lumenwear.example.com", "loyalty", "Lumenwear", "NA", "prod", "en-US", { cdn: AC }, "2024-09-16"],
  ["loyalty.aurelian.example.com", "loyalty", "Aurelian", "NA", "prod", "en-US", { cdn: AC }, "2024-09-16"],
  ["uk.rewards.aureliahome.example.com", "loyalty", "Aurelia Home", "EMEA", "prod", "en-GB", { cdn: AC }, "2025-02-10"],
  // Store Locator (EDS) — no monitors
  ["stores.aureliahome.example.com", "stores", "Aurelia Home", "NA", "prod", "en-US", { cdn: AC, monitored: false }, "2025-06-02"],
  ["stores.lumenwear.example.com", "stores", "Lumenwear", "NA", "prod", "en-US", { cdn: AC, monitored: false }, "2025-06-02"],
  ["find.aurelian.example.com", "stores", "Aurelian", "NA", "prod", "en-US", { cdn: AC, monitored: false }, "2025-06-02"],
  ["tiendas.aurelian.example.net", "stores", "Aurelian", "LATAM", "prod", "es-MX", { cdn: AC, monitored: false }, "2025-08-18"],
  // Non-production
  ["stage-www.aureliahome.example.com", "gcp", "Aurelia Home", "NA", "stage", "en-US", { waf: "Monitoring only", monitored: false }, "2019-04-02"],
  ["stage-uk.aureliahome.example.com", "gcp", "Aurelia Home", "EMEA", "stage", "en-GB", { waf: "Monitoring only", monitored: false }, "2019-09-09"],
  ["dev-www.aureliahome.example.com", "gcp", "Aurelia Home", "NA", "dev", "en-US", { waf: "Disabled", monitored: false, originProtection: false }, "2019-04-02"],
  ["stage.lumenwear.example.com", "beh", "Lumenwear", "NA", "stage", "en-US", { waf: "Monitoring only", monitored: false }, "2018-11-05"],
  ["dev.lumenwear.example.com", "beh", "Lumenwear", "NA", "dev", "en-US", { waf: "Disabled", monitored: false, originProtection: false }, "2018-11-05"],
  ["stage-support.aurelian.example.com", "csc", "Aurelian", "NA", "stage", "en-US", { waf: "Monitoring only", monitored: false }, "2017-08-21"],
  ["stage-partners.aurelian.example.com", "partner", "Aurelian", "NA", "stage", "en-US", { waf: "Disabled", monitored: false, originProtection: false }, "2016-10-03"],
  ["stage-careers.aurelian.example.com", "careers", "Aurelian", "NA", "stage", "en-US", { cdn: AC, waf: "Monitoring only", monitored: false }, "2023-05-15"],
  ["stage-catalog.aurelian.example.com", "catalog", "Aurelian", "NA", "stage", "en-US", { cdn: AC, waf: "Monitoring only", monitored: false }, "2024-01-08"],
  ["stage-rewards.aureliahome.example.com", "loyalty", "Aurelia Home", "NA", "stage", "en-US", { cdn: AC, waf: "Monitoring only", monitored: false }, "2024-09-16"],
];

export const WEBSITES: Website[] = RAW_SITES.map(([domain, app, brand, region, env, locale, o = {}, launched = "2020-01-01"]) => ({
  domain, app, brand, region, env, locale,
  cdn: o.cdn ?? GE,
  waf: o.waf ?? "Enforced",
  originProtection: o.originProtection ?? true,
  tlsMin: o.tlsMin ?? "TLS1.2",
  monitored: o.monitored ?? true,
  launched,
}));

export const sitesFor = (appKey: string, env?: Env) => WEBSITES.filter((w) => w.app === appKey && (!env || w.env === env));

/** Dispatcher farm serving a website (AEM 6.5 / AMS sites only). */
export function dispatcherFor(w: Website): string | undefined {
  const app = appByKey(w.app);
  if (app.platform !== "AEM 6.5") return undefined;
  if (app.key === "partner") return w.env === "prod" ? PARTNER_DISPATCHER.id : "disp-partner-stg-01";
  return w.env === "prod" ? SHARED_DISPATCHER.id : SHARED_DISPATCHER_STAGE.id;
}

// ───────────────────────────── Certificates ─────────────────────────────

export interface Cert {
  id: string;
  cn: string;
  sans: string[];
  issuer: string;
  serial: string;
  notBefore: string;
  notAfter: string;
  owner: string;
  env: Env;
  app: string;
  keyAlg: string;
}

function addDays(iso: string, days: number): string {
  const t = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + days * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
export const daysFromRef = (iso: string) =>
  Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(2026, 11, 1)) / 86400000);

const CERT_SUBJECTS: { cn: string; sans?: string[]; app: string; env?: Env; offset: number; issuer?: string; owner?: string; keyAlg?: string }[] = [
  { cn: "www.aureliahome.example.com", sans: ["aureliahome.example.com", "ca.aureliahome.example.com"], app: "gcp", offset: 44 },
  { cn: "uk.aureliahome.example.com", app: "gcp", offset: 151 },
  { cn: "de.aureliahome.example.com", sans: ["fr.aureliahome.example.com"], app: "gcp", offset: 12 },
  { cn: "jp.aureliahome.example.com", sans: ["au.aureliahome.example.com"], app: "gcp", offset: 210 },
  { cn: "www.aurelia-outdoor.example.net", sans: ["aurelia-outdoor.example.net"], app: "gcp", offset: 37 },
  { cn: "www.lumenwear.example.com", sans: ["lumenwear.example.com"], app: "beh", offset: 96 },
  { cn: "eu.lumenwear.example.com", app: "beh", offset: 23 },
  { cn: "www.solsticebeauty.example.net", app: "beh", offset: 182 },
  { cn: "eu.solsticebeauty.example.net", app: "beh", offset: -14 },
  { cn: "www.verdantkitchen.example.org", sans: ["verdantkitchen.example.org"], app: "beh", offset: 265 },
  { cn: "support.aurelian.example.com", app: "csc", offset: 52 },
  { cn: "help.aureliahome.example.com", app: "csc", offset: 120 },
  { cn: "support.eu.aurelian.example.com", app: "csc", offset: 5 },
  { cn: "investors.aurelian.example.com", app: "ir", offset: 78, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "ir.aurelian.example.net", app: "ir", offset: -11, issuer: "Meridian Trust OV CA G2" },
  { cn: "careers.aurelian.example.com", sans: ["jobs.aurelian.example.com"], app: "careers", offset: 33, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "careers.eu.aurelian.example.com", app: "careers", offset: 140, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "karriere.aurelian.example.net", app: "careers", offset: -122 },
  { cn: "partners.aurelian.example.com", app: "partner", offset: 58 },
  { cn: "dealers.aurelian.example.net", app: "partner", offset: -47 },
  { cn: "partners.eu.aurelian.example.com", app: "partner", offset: 19 },
  { cn: "catalog.aurelian.example.com", app: "catalog", offset: 301, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "api-catalog.aurelian.example.com", app: "catalog", offset: 41, issuer: "Meridian Trust OV CA G2" },
  { cn: "news.aurelian.example.com", app: "news", offset: 88, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "press.aurelian.example.net", app: "news", offset: -3, issuer: "Meridian Trust DV CA G3" },
  { cn: "newsroom.eu.aurelian.example.com", app: "news", offset: 27, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "rewards.aureliahome.example.com", sans: ["uk.rewards.aureliahome.example.com"], app: "loyalty", offset: 175, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "rewards.lumenwear.example.com", app: "loyalty", offset: 55, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "loyalty.aurelian.example.com", app: "loyalty", offset: 9, issuer: "Meridian Trust OV CA G2" },
  { cn: "stores.aureliahome.example.com", sans: ["stores.lumenwear.example.com"], app: "stores", offset: 230, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "find.aurelian.example.com", app: "stores", offset: 66, issuer: "Adobe-managed (DigiCert-chain) DV", keyAlg: "ECDSA P-256" },
  { cn: "tiendas.aurelian.example.net", app: "stores", offset: 112, issuer: "Meridian Trust DV CA G3" },
  { cn: "*.aurelian.example.com", app: "csc", offset: 199, issuer: "Meridian Trust OV CA G2", owner: "Platform Engineering" },
  { cn: "*.aurelian.example.net", app: "partner", offset: 48, issuer: "Meridian Trust OV CA G2", owner: "Platform Engineering" },
  { cn: "author-gcp.aurelian.example.net", app: "gcp", offset: 159, issuer: "Aurelian Internal Issuing CA 2", owner: "Platform Engineering" },
  { cn: "author-beh.aurelian.example.net", app: "beh", offset: 159, issuer: "Aurelian Internal Issuing CA 2", owner: "Platform Engineering" },
  { cn: "author-partner.aurelian.example.net", app: "partner", offset: -76, issuer: "Aurelian Internal Issuing CA 2", owner: "Platform Engineering" },
  { cn: "disp-shared-01.aurelian.example.net", sans: SHARED_DISPATCHER.hosts, app: "gcp", offset: 15, issuer: "Aurelian Internal Issuing CA 2", owner: "Platform Engineering" },
  { cn: "disp-partner-02.aurelian.example.net", sans: PARTNER_DISPATCHER.hosts, app: "partner", offset: 250, issuer: "Aurelian Internal Issuing CA 2", owner: "Platform Engineering" },
  { cn: "stage-www.aureliahome.example.com", sans: ["stage-uk.aureliahome.example.com"], app: "gcp", env: "stage", offset: 34, issuer: "Meridian Trust DV CA G3" },
  { cn: "stage.lumenwear.example.com", app: "beh", env: "stage", offset: 81, issuer: "Meridian Trust DV CA G3" },
  { cn: "stage-support.aurelian.example.com", app: "csc", env: "stage", offset: 133, issuer: "Meridian Trust DV CA G3" },
  { cn: "stage-partners.aurelian.example.com", app: "partner", env: "stage", offset: 290, issuer: "Meridian Trust DV CA G3" },
  { cn: "sso-bridge.aurelian.example.com", app: "partner", offset: 71, issuer: "Meridian Trust OV CA G2", owner: "Identity Engineering" },
  { cn: "api-gateway.aurelian.example.com", app: "catalog", offset: 205, issuer: "Meridian Trust OV CA G2", owner: "Integration Platform Team" },
];

export const CERTS: Cert[] = CERT_SUBJECTS.map((c, i) => {
  const app = appByKey(c.app);
  const notAfter = addDays("2026-12-01", c.offset);
  const lifetime = c.issuer?.startsWith("Adobe-managed") ? 90 : c.issuer?.includes("DV") ? 198 : 397;
  return {
    id: `CRT-${String(1001 + i)}`,
    cn: c.cn,
    sans: c.sans ?? [],
    issuer: c.issuer ?? "Meridian Trust OV CA G2",
    serial: (0x3a7f00 + i * 7919).toString(16).toUpperCase().padStart(8, "0") + "9C" + String(i * 37 + 11).padStart(4, "0"),
    notBefore: addDays(notAfter, -lifetime),
    notAfter,
    owner: c.owner ?? app.technicalOwner,
    env: c.env ?? "prod",
    app: app.key,
    keyAlg: c.keyAlg ?? "RSA 2048",
  };
});

/** Deliberate conflicts between the certificate inventory and the CertWatch discovery export. */
export const CERT_CONFLICTS = [
  { cn: "www.aureliahome.example.com", field: "expiry" as const, scanValue: "2026-12-19" },
  { cn: "partners.aurelian.example.com", field: "expiry" as const, scanValue: "2026-11-24" },
  { cn: "support.aurelian.example.com", field: "owner" as const, scanValue: "Web Operations Team" },
  { cn: "api-catalog.aurelian.example.com", field: "owner" as const, scanValue: "Integration Platform Team" },
];

// ───────────────────────────── Dependencies ─────────────────────────────

export interface Dep { ecosystem: "maven" | "npm"; group?: string; name: string; version: string; scope?: string; cve?: string; severity?: "Critical" | "High" | "Medium" | "Low"; cvss?: number; fixedIn?: string; repo: string; app: string }

const MVN_REPO = "aurelian/gcp-aem-platform";
const NPM_REPO = "aurelian/gcp-frontend";
export const DEPENDENCIES: Dep[] = [
  { ecosystem: "maven", group: "com.adobe.aem", name: "uber-jar", version: "6.5.17", scope: "provided" },
  { ecosystem: "maven", group: "com.adobe.cq", name: "core.wcm.components.core", version: "2.22.0" },
  { ecosystem: "maven", group: "org.osgi", name: "org.osgi.service.component.annotations", version: "1.4.0", scope: "provided" },
  { ecosystem: "maven", group: "javax.servlet", name: "javax.servlet-api", version: "3.1.0", scope: "provided" },
  { ecosystem: "maven", group: "org.slf4j", name: "slf4j-api", version: "1.7.36", scope: "provided" },
  { ecosystem: "maven", group: "org.apache.logging.log4j", name: "log4j-core", version: "2.14.1", cve: "CVE-2021-44228", severity: "Critical", cvss: 10.0, fixedIn: "2.17.1" },
  { ecosystem: "maven", group: "org.apache.commons", name: "commons-text", version: "1.9", cve: "CVE-2022-42889", severity: "Critical", cvss: 9.8, fixedIn: "1.10.0" },
  { ecosystem: "maven", group: "com.fasterxml.jackson.core", name: "jackson-databind", version: "2.9.10", cve: "CVE-2020-36518", severity: "High", cvss: 7.5, fixedIn: "2.12.6.1" },
  { ecosystem: "maven", group: "commons-collections", name: "commons-collections", version: "3.2.1", cve: "CVE-2015-7501", severity: "Critical", cvss: 9.8, fixedIn: "3.2.2" },
  { ecosystem: "maven", group: "org.yaml", name: "snakeyaml", version: "1.26", cve: "CVE-2022-1471", severity: "High", cvss: 8.3, fixedIn: "2.0" },
  { ecosystem: "maven", group: "org.apache.commons", name: "commons-lang3", version: "3.12.0" },
  { ecosystem: "maven", group: "commons-io", name: "commons-io", version: "2.13.0" },
  { ecosystem: "maven", group: "org.apache.httpcomponents", name: "httpclient", version: "4.5.14" },
  { ecosystem: "maven", group: "com.google.code.gson", name: "gson", version: "2.10.1" },
  { ecosystem: "maven", group: "com.google.guava", name: "guava", version: "32.1.2-jre" },
  { ecosystem: "maven", group: "org.jsoup", name: "jsoup", version: "1.15.4" },
  { ecosystem: "maven", group: "org.junit.jupiter", name: "junit-jupiter", version: "5.9.2", scope: "test" },
  { ecosystem: "maven", group: "org.mockito", name: "mockito-core", version: "4.11.0", scope: "test" },
  { ecosystem: "maven", group: "io.wcm", name: "io.wcm.testing.aem-mock.junit5", version: "5.1.2", scope: "test" },
  { ecosystem: "npm", name: "lodash", version: "4.17.15", cve: "CVE-2020-8203", severity: "High", cvss: 7.4, fixedIn: "4.17.19" },
  { ecosystem: "npm", name: "minimist", version: "1.2.0", cve: "CVE-2020-7598", severity: "Medium", cvss: 5.6, fixedIn: "1.2.3" },
  { ecosystem: "npm", name: "axios", version: "0.21.0", cve: "CVE-2020-28168", severity: "Medium", cvss: 5.9, fixedIn: "0.21.1" },
  { ecosystem: "npm", name: "node-forge", version: "0.10.0", cve: "CVE-2022-24771", severity: "High", cvss: 7.5, fixedIn: "1.3.0" },
  { ecosystem: "npm", name: "react", version: "18.2.0" },
  { ecosystem: "npm", name: "react-dom", version: "18.2.0" },
  { ecosystem: "npm", name: "aem-clientlib-generator", version: "1.8.0", scope: "dev" },
  { ecosystem: "npm", name: "webpack", version: "5.88.2", scope: "dev" },
  { ecosystem: "npm", name: "typescript", version: "5.2.2", scope: "dev" },
  { ecosystem: "npm", name: "sass", version: "1.69.5", scope: "dev" },
  { ecosystem: "npm", name: "postcss", version: "8.4.31", scope: "dev" },
  { ecosystem: "npm", name: "eslint", version: "8.52.0", scope: "dev" },
  { ecosystem: "npm", name: "jest", version: "29.7.0", scope: "dev" },
  { ecosystem: "npm", name: "@babel/core", version: "7.23.2", scope: "dev" },
  { ecosystem: "npm", name: "babel-loader", version: "9.1.3", scope: "dev" },
  { ecosystem: "npm", name: "terser", version: "5.24.0", scope: "dev" },
].map((x) => ({ ...x, repo: x.ecosystem === "maven" ? MVN_REPO : NPM_REPO, app: "gcp" })) as Dep[];

// ───────────────────────────── Repositories ─────────────────────────────

export interface Repo { name: string; type: "fullstack" | "dispatcher" | "frontend" | "config"; app?: string; owner: string; branch: string; ci: string; language: string; lastCommit: string; visibility: string }
export const REPOS: Repo[] = [
  { name: "aurelian/gcp-aem-platform", type: "fullstack", app: "gcp", owner: "Marcus Feld", branch: "develop", ci: "Cloud Manager (AMS) + Jenkins", language: "Java", lastCommit: "2026-11-27", visibility: "internal" },
  { name: "aurelian/gcp-frontend", type: "frontend", app: "gcp", owner: "Marcus Feld", branch: "main", ci: "GitHub Actions", language: "TypeScript", lastCommit: "2026-11-29", visibility: "internal" },
  { name: "aurelian/dispatcher-shared", type: "dispatcher", owner: "Platform Engineering", branch: "main", ci: "Jenkins", language: "Apache config", lastCommit: "2026-10-02", visibility: "internal" },
  { name: "aurelian/dispatcher-partner", type: "dispatcher", app: "partner", owner: "Ana Sousa", branch: "master", ci: "Jenkins", language: "Apache config", lastCommit: "2025-06-18", visibility: "internal" },
  { name: "aurelian/beh-aem-sites", type: "fullstack", app: "beh", owner: "Tomasz Nowicki", branch: "develop", ci: "Jenkins", language: "Java", lastCommit: "2026-11-20", visibility: "internal" },
  { name: "aurelian/csc-aem", type: "fullstack", app: "csc", owner: "Kenji Watanabe", branch: "develop", ci: "Jenkins", language: "Java", lastCommit: "2026-11-12", visibility: "internal" },
  { name: "aurelian/ir-cloud", type: "fullstack", app: "ir", owner: "Lina Haddad", branch: "main", ci: "Cloud Manager", language: "Java", lastCommit: "2026-11-03", visibility: "internal" },
  { name: "aurelian/careers-cloud", type: "fullstack", app: "careers", owner: "Helena Brandt", branch: "main", ci: "Cloud Manager", language: "Java", lastCommit: "2026-11-25", visibility: "internal" },
  { name: "aurelian/partner-extranet-aem", type: "fullstack", app: "partner", owner: "Ana Sousa", branch: "master", ci: "Jenkins", language: "Java", lastCommit: "2026-08-30", visibility: "private" },
  { name: "aurelian/catalog-headless", type: "fullstack", app: "catalog", owner: "Rafael Moreno", branch: "main", ci: "Cloud Manager", language: "Java", lastCommit: "2026-11-28", visibility: "internal" },
  { name: "aurelian/newsroom-eds", type: "frontend", app: "news", owner: "Ibrahim Diallo", branch: "main", ci: "AEM Code Sync", language: "JavaScript", lastCommit: "2026-11-30", visibility: "public" },
  { name: "aurelian/loyalty-cloud", type: "fullstack", app: "loyalty", owner: "Chris Oyelaran", branch: "main", ci: "Cloud Manager", language: "Java", lastCommit: "2026-11-18", visibility: "internal" },
  { name: "aurelian/store-locator-eds", type: "frontend", app: "stores", owner: "Jonas Albrecht", branch: "main", ci: "AEM Code Sync", language: "JavaScript", lastCommit: "2026-07-09", visibility: "internal" },
  { name: "aurelian/cdn-config", type: "config", owner: "Platform Engineering", branch: "main", ci: "GitHub Actions", language: "JSON", lastCommit: "2026-11-21", visibility: "internal" },
  { name: "aurelian/waf-policies", type: "config", owner: "Security Engineering", branch: "main", ci: "GitHub Actions", language: "XML", lastCommit: "2026-09-14", visibility: "internal" },
  { name: "aurelian/monitoring-as-code", type: "config", owner: "SRE Team", branch: "main", ci: "GitHub Actions", language: "JSON", lastCommit: "2026-11-26", visibility: "internal" },
];

// ───────────────────────────── Identity ─────────────────────────────

export interface PrivAccount { account: string; role: string; system: string; owner: string; mfa: "Yes" | "No"; lastReview: string; type: string; notes: string }
export const PRIV_ACCOUNTS: PrivAccount[] = [
  { account: "aem-admin-gcp", role: "AEM Administrator", system: "GCP Author (AEM 6.5)", owner: "Marcus Feld", mfa: "Yes", lastReview: "2026-09-15", type: "Shared admin", notes: "Break-glass vaulted" },
  { account: "aem-admin-beh", role: "AEM Administrator", system: "BEH Author (AEM 6.5)", owner: "Tomasz Nowicki", mfa: "Yes", lastReview: "2026-09-15", type: "Shared admin", notes: "" },
  { account: "aem-admin-csc", role: "AEM Administrator", system: "CSC Author (AEM 6.5)", owner: "Kenji Watanabe", mfa: "Yes", lastReview: "2026-08-02", type: "Shared admin", notes: "" },
  { account: "aem-admin-partner", role: "AEM Administrator", system: "Partner Extranet Author (AEM 6.5)", owner: "", mfa: "No", lastReview: "2024-11-04", type: "Shared admin", notes: "Owner left Q2 2025; reassignment pending" },
  { account: "osgi-console-partner", role: "Felix Console Admin", system: "Partner Extranet Publish", owner: "", mfa: "No", lastReview: "2024-06-19", type: "Local account", notes: "Console reachable via dispatcher - see finding" },
  { account: "disp-root-shared", role: "OS root", system: "disp-shared-01 (RHEL 8)", owner: "Platform Engineering", mfa: "Yes", lastReview: "2026-10-01", type: "OS privileged", notes: "PAM session recording" },
  { account: "disp-root-partner", role: "OS root", system: "disp-partner-02 (RHEL 7)", owner: "Platform Engineering", mfa: "Yes", lastReview: "2025-03-11", type: "OS privileged", notes: "" },
  { account: "cm-deployment-manager-ir", role: "Deployment Manager", system: "Cloud Manager - AUR-Corporate-Sites", owner: "Lina Haddad", mfa: "Yes", lastReview: "2026-10-20", type: "Named user", notes: "" },
  { account: "cm-business-owner-corp", role: "Business Owner", system: "Cloud Manager - AUR-Corporate-Sites", owner: "Olivia Mensah", mfa: "Yes", lastReview: "2026-10-20", type: "Named user", notes: "" },
  { account: "cm-deployment-manager-headless", role: "Deployment Manager", system: "Cloud Manager - AUR-Commerce-Headless", owner: "Rafael Moreno", mfa: "Yes", lastReview: "2026-10-20", type: "Named user", notes: "" },
  { account: "aemcs-admin-loyalty", role: "AEM Administrators group", system: "Loyalty Author (AEMaaCS)", owner: "Chris Oyelaran", mfa: "Yes", lastReview: "2025-07-30", type: "IMS group", notes: "" },
  { account: "aemcs-admin-careers", role: "AEM Administrators group", system: "Careers Author (AEMaaCS)", owner: "Helena Brandt", mfa: "Yes", lastReview: "2026-06-12", type: "IMS group", notes: "" },
  { account: "cdn-portal-admin", role: "CDN Property Admin", system: "GlobalEdge CDN control panel", owner: "Platform Engineering", mfa: "Yes", lastReview: "2026-04-08", type: "Named user", notes: "" },
  { account: "waf-policy-admin", role: "WAF Policy Admin", system: "GlobalEdge WAF", owner: "Security Engineering", mfa: "Yes", lastReview: "2026-04-08", type: "Named user", notes: "" },
  { account: "dns-zone-admin", role: "DNS Zone Admin", system: "DNS (aurelian zones)", owner: "Network Operations", mfa: "Yes", lastReview: "2025-01-21", type: "Named user", notes: "" },
  { account: "git-org-owner", role: "Organization Owner", system: "Git hosting - aurelian org", owner: "Engineering Enablement", mfa: "Yes", lastReview: "2026-09-01", type: "Named user", notes: "" },
  { account: "jenkins-admin", role: "Jenkins Administrator", system: "Jenkins (AMS pipelines)", owner: "", mfa: "No", lastReview: "2025-02-14", type: "Shared admin", notes: "No named owner since tooling team merger" },
  { account: "eds-admin-news", role: "Admin", system: "EDS - newsroom project", owner: "Ibrahim Diallo", mfa: "Yes", lastReview: "2026-11-02", type: "Named user", notes: "" },
  { account: "eds-admin-stores", role: "Admin", system: "EDS - store-locator project", owner: "Jonas Albrecht", mfa: "Yes", lastReview: "2026-03-09", type: "Named user", notes: "" },
  { account: "vault-admin-web", role: "Secrets Engine Admin", system: "Secrets vault - web namespace", owner: "Security Engineering", mfa: "Yes", lastReview: "2026-10-28", type: "Named user", notes: "" },
];
/** Reviews older than 365 days before the reference date are stale. */
export const STALE_REVIEW_CUTOFF = "2025-12-01";

export interface ServiceIdentity { account: string; app: string; purpose: string; credType: string; lastRotated: string; policy: string; owner: string; notes: string }
export const FAKE_SECRETS = { password: "password=Sup3rS3cret!", awsKey: "AKIAZX3EXAMPLE5Q7RT2" };
export const SERVICE_IDENTITIES: ServiceIdentity[] = [
  { account: "svc-gcp-replication", app: "gcp", purpose: "Author to publish replication agent", credType: "Password", lastRotated: "2026-06-30", policy: "180 days", owner: "Marcus Feld", notes: "" },
  { account: "svc-gcp-commerce-api", app: "gcp", purpose: "Commerce engine API calls (orders, pricing)", credType: "OAuth client credentials", lastRotated: "2026-09-01", policy: "90 days", owner: "Marcus Feld", notes: "" },
  { account: "svc-gcp-search-indexer", app: "gcp", purpose: "Push content to search index", credType: "API key", lastRotated: "2024-12-10", policy: "90 days", owner: "Marcus Feld", notes: "Rotation overdue" },
  { account: "svc-beh-dam-sync", app: "beh", purpose: "DAM asset sync from brand agency", credType: "SFTP key", lastRotated: "2026-02-18", policy: "365 days", owner: "Tomasz Nowicki", notes: "" },
  { account: "svc-csc-crm", app: "csc", purpose: "Case creation in CRM", credType: "OAuth client credentials", lastRotated: "2026-10-05", policy: "90 days", owner: "Kenji Watanabe", notes: "" },
  { account: "svc-csc-chatbot", app: "csc", purpose: "Chat widget backend token", credType: "API key", lastRotated: "2025-04-22", policy: "180 days", owner: "Kenji Watanabe", notes: "" },
  { account: "svc-partner-erp", app: "partner", purpose: "Price list and order sync with ERP (SOAP)", credType: "Basic auth", lastRotated: "2023-09-12", policy: "Not defined", owner: "", notes: `Legacy integration; temporary creds left in runbook: ${FAKE_SECRETS.password} (must be rotated)` },
  { account: "svc-partner-sso", app: "partner", purpose: "SAML SP signing", credType: "Certificate", lastRotated: "2026-01-15", policy: "365 days", owner: "Identity Engineering", notes: "" },
  { account: "svc-ir-webcast", app: "ir", purpose: "Webcast provider embed token", credType: "API key", lastRotated: "2026-08-08", policy: "180 days", owner: "Lina Haddad", notes: "" },
  { account: "svc-careers-ats", app: "careers", purpose: "Job feed pull from applicant tracking system", credType: "OAuth client credentials", lastRotated: "2026-07-21", policy: "90 days", owner: "Helena Brandt", notes: "" },
  { account: "svc-catalog-pim-export", app: "catalog", purpose: "Nightly PIM export to object storage", credType: "Cloud access key", lastRotated: "2024-05-03", policy: "90 days", owner: "Rafael Moreno", notes: `Legacy key ${FAKE_SECRETS.awsKey} used by nightly export job` },
  { account: "svc-loyalty-points", app: "loyalty", purpose: "Points ledger API", credType: "mTLS certificate", lastRotated: "2026-09-29", policy: "365 days", owner: "Chris Oyelaran", notes: "" },
  { account: "svc-stores-geo", app: "stores", purpose: "Geocoding / maps API", credType: "API key", lastRotated: "2025-06-02", policy: "365 days", owner: "Jonas Albrecht", notes: "" },
  { account: "svc-monitoring-synthetics", app: "gcp", purpose: "Synthetic checks login (test user)", credType: "Password", lastRotated: "2026-11-01", policy: "90 days", owner: "SRE Team", notes: "" },
];

// ───────────────────────────── Recovery ─────────────────────────────

export interface Recovery { app: string; rto: string; rpo: string; method: string; lastTest: string; result: string }
export const RECOVERY: Recovery[] = [
  { app: "gcp", rto: "4 hours", rpo: "1 hour", method: "AMS snapshot + offsite", lastTest: "2026-09-18", result: "Passed" },
  { app: "beh", rto: "8 hours", rpo: "4 hours", method: "AMS snapshot", lastTest: "2026-05-27", result: "Passed" },
  { app: "csc", rto: "8 hours", rpo: "4 hours", method: "AMS snapshot", lastTest: "2026-05-27", result: "Partial" },
  { app: "ir", rto: "24 hours", rpo: "24 hours", method: "AEMaaCS managed backup", lastTest: "2026-03-10", result: "Passed" },
  { app: "careers", rto: "24 hours", rpo: "24 hours", method: "AEMaaCS managed backup", lastTest: "2026-03-10", result: "Passed" },
  { app: "partner", rto: "8 hours", rpo: "4 hours", method: "AMS snapshot", lastTest: "2024-02-12", result: "Failed" },
  { app: "catalog", rto: "4 hours", rpo: "1 hour", method: "AEMaaCS backup + pkg export", lastTest: "2026-10-07", result: "Passed" },
  { app: "news", rto: "24 hours", rpo: "24 hours", method: "Git + document source (EDS)", lastTest: "2026-06-30", result: "Passed" },
  { app: "loyalty", rto: "None", rpo: "None", method: "Not documented", lastTest: "Never", result: "No plan" },
  { app: "stores", rto: "48 hours", rpo: "24 hours", method: "Git + document source (EDS)", lastTest: "2025-08-21", result: "Passed" },
];

// ───────────────────────────── Integrations ─────────────────────────────

export const INTEGRATIONS: { id: string; name: string; app: string; direction: string; protocol: string; auth: string; external: string; data: string; owner: string }[] = [
  { id: "INT-001", name: "Commerce engine order API", app: "gcp", direction: "Outbound", protocol: "REST/HTTPS", auth: "OAuth 2.0 client credentials", external: "Commerce Engine (SaaS)", data: "Confidential", owner: "Marcus Feld" },
  { id: "INT-002", name: "Payment hosted fields", app: "gcp", direction: "Outbound", protocol: "HTTPS (iframe)", auth: "Publishable key", external: "Payment Service Provider", data: "Restricted", owner: "Marcus Feld" },
  { id: "INT-003", name: "Search indexing push", app: "gcp", direction: "Outbound", protocol: "REST/HTTPS", auth: "API key", external: "Hosted Search SaaS", data: "Public", owner: "Marcus Feld" },
  { id: "INT-004", name: "Product content GraphQL", app: "gcp", direction: "Inbound", protocol: "GraphQL/HTTPS", auth: "None (public persisted queries)", external: "Product Catalog Service", data: "Public", owner: "Rafael Moreno" },
  { id: "INT-005", name: "Agency DAM sync", app: "beh", direction: "Inbound", protocol: "SFTP", auth: "SSH key", external: "Brand Agency DAM", data: "Internal", owner: "Tomasz Nowicki" },
  { id: "INT-006", name: "CRM case creation", app: "csc", direction: "Outbound", protocol: "REST/HTTPS", auth: "OAuth 2.0 client credentials", external: "CRM Platform", data: "Confidential", owner: "Kenji Watanabe" },
  { id: "INT-007", name: "Chat assistant widget", app: "csc", direction: "Outbound", protocol: "WebSocket/HTTPS", auth: "API key", external: "Chat Vendor", data: "Confidential", owner: "Kenji Watanabe" },
  { id: "INT-008", name: "ERP price list and orders", app: "partner", direction: "Bidirectional", protocol: "SOAP/HTTPS", auth: "HTTP Basic", external: "ERP (on-premises)", data: "Restricted", owner: "Ana Sousa" },
  { id: "INT-009", name: "Partner SSO", app: "partner", direction: "Inbound", protocol: "SAML 2.0", auth: "Signed assertions", external: "Corporate IdP", data: "Confidential", owner: "Identity Engineering" },
  { id: "INT-010", name: "Webcast embed", app: "ir", direction: "Outbound", protocol: "HTTPS", auth: "API key", external: "Webcast Provider", data: "Public", owner: "Lina Haddad" },
  { id: "INT-011", name: "Applicant tracking job feed", app: "careers", direction: "Inbound", protocol: "REST/HTTPS", auth: "OAuth 2.0 client credentials", external: "ATS SaaS", data: "Internal", owner: "Helena Brandt" },
  { id: "INT-012", name: "PIM nightly export", app: "catalog", direction: "Outbound", protocol: "S3-compatible API", auth: "Static access key", external: "Object Storage", data: "Internal", owner: "Rafael Moreno" },
  { id: "INT-013", name: "Points ledger API", app: "loyalty", direction: "Bidirectional", protocol: "REST/HTTPS", auth: "mTLS", external: "Loyalty Ledger Platform", data: "Restricted", owner: "Chris Oyelaran" },
  { id: "INT-014", name: "Maps and geocoding", app: "stores", direction: "Outbound", protocol: "REST/HTTPS", auth: "API key (referrer-restricted)", external: "Maps Provider", data: "Public", owner: "Jonas Albrecht" },
];

// ───────────────────────────── Framework (master) ─────────────────────────────

export const FRAMEWORK_SECTIONS: { no: number; title: string; controls: [string, string, string, string][] }[] = [
  { no: 1, title: "Governance and Ownership", controls: [
    ["Application ownership", "Every application has a named business owner and technical owner recorded in the application inventory.", "All", "Application inventory; ownership matrix"],
    ["Ownership review", "Ownership records are reviewed at least annually and after organisational change.", "All", "Ownership review minutes"],
    ["Risk acceptance", "Deviations from this framework are documented with a time-bound risk acceptance signed by the business owner.", "All", "Risk acceptance register"],
    ["Security contacts", "Each application publishes a security escalation contact reachable 24x7 for Critical applications.", "Production", "Runbook escalation table"],
  ] },
  { no: 2, title: "Asset and Website Inventory", controls: [
    ["Website inventory", "All production websites and domains are recorded with owning application, brand, region and platform.", "All", "Website and domain inventory"],
    ["Environment inventory", "All AEM environments are inventoried with tier (author/publish/preview), hosting and dispatcher assignment.", "AEM 6.5; AEMaaCS", "AEM environment inventory"],
    ["Repository inventory", "Source repositories are mapped to applications with an accountable owner.", "All", "Repository inventory"],
    ["Inventory reconciliation", "Inventories are reconciled quarterly against DNS, CDN and Cloud Manager exports.", "All", "Reconciliation report"],
    ["Decommissioning", "Retired sites are removed from DNS, CDN and dispatcher configuration within 30 days.", "All", "Change records; DNS export"],
  ] },
  { no: 3, title: "Edge Protection (CDN and WAF)", controls: [
    ["CDN fronting", "All production websites are served through the approved CDN.", "Production", "CDN configuration export"],
    ["WAF enforcement", "WAF policies for production websites run in enforced (blocking) mode.", "Production", "WAF policy export"],
    ["Origin protection", "Origins only accept traffic from the CDN (allow-listing, mTLS or secret header).", "Production", "CDN configuration export"],
    ["Bot and rate controls", "Rate limiting is configured for authentication and search endpoints.", "Production", "WAF policy export"],
    ["Edge change control", "CDN and WAF changes are peer reviewed and version controlled.", "All", "Repository history"],
  ] },
  { no: 4, title: "Dispatcher Hardening", controls: [
    ["Deny-by-default filters", "Dispatcher filters deny all requests by default and allow only required paths.", "AEM 6.5", "Dispatcher configuration"],
    ["Administrative paths blocked", "/system/console, /crx/de, /crx/explorer and /bin/querybuilder are blocked on publish dispatchers.", "AEM 6.5", "Dispatcher configuration"],
    ["Cache invalidation protection", "Cache flush agents are restricted to publish instance IP addresses.", "AEM 6.5", "Dispatcher configuration"],
    ["Shared farm isolation", "Shared dispatcher farms isolate virtual hosts per application and document blast radius.", "AEM 6.5", "Platform architecture"],
  ] },
  { no: 5, title: "TLS and Certificates", controls: [
    ["Certificate inventory", "All public certificates are inventoried with expiry date and accountable owner.", "All", "Certificate inventory"],
    ["Expiry management", "No certificate is allowed to expire; renewals start 60 days before expiry.", "All", "Certificate inventory; discovery scan"],
    ["Minimum TLS version", "Production endpoints accept TLS 1.2 or higher only.", "Production", "CDN configuration export"],
    ["Certificate discovery", "Certificate discovery scans are reconciled with the inventory monthly.", "All", "Discovery export"],
  ] },
  { no: 6, title: "Identity and Privileged Access", controls: [
    ["Privileged inventory", "All privileged accounts are inventoried with a named owner.", "All", "Privileged access inventory"],
    ["MFA for privileged access", "Privileged accounts require multi-factor authentication.", "All", "Privileged access inventory"],
    ["Access reviews", "Privileged access is reviewed at least every 12 months.", "All", "Access review evidence"],
    ["Shared admin accounts", "Shared administrative accounts are vaulted with check-out and session recording.", "AEM 6.5", "PAM configuration"],
    ["Author access", "AEM author access is federated through corporate SSO.", "AEM 6.5; AEMaaCS", "IdP configuration"],
  ] },
  { no: 7, title: "Service Identities and Secrets", controls: [
    ["Service identity inventory", "Service accounts are inventoried with purpose, owner and credential type.", "All", "Service identity inventory"],
    ["Credential rotation", "Service credentials are rotated per policy (maximum 90 days for API keys).", "All", "Rotation evidence"],
    ["No secrets in documents", "Secrets are never stored in documents, tickets or source code.", "All", "Secret scanning results"],
    ["Static cloud keys", "Long-lived static cloud access keys are prohibited.", "All", "Service identity inventory"],
  ] },
  { no: 8, title: "Vulnerability Management", controls: [
    ["Scanning coverage", "All production applications are scanned at least monthly.", "Production", "Vulnerability scan report"],
    ["Remediation SLAs", "Critical findings are remediated within 7 days and High within 30 days.", "All", "Vulnerability scan report"],
    ["Exception handling", "Findings outside SLA have an approved exception.", "All", "Exception register"],
    ["AEM service packs", "AEM 6.5 instances run a supported service pack (SP17 or later).", "AEM 6.5", "AEM environment inventory"],
  ] },
  { no: 9, title: "Dependency and Supply Chain", controls: [
    ["Dependency manifests", "Every repository has a dependency manifest under version control.", "All", "pom.xml; package.json"],
    ["Known-vulnerable components", "No component with a known Critical vulnerability is deployed.", "All", "Dependency manifests; scan report"],
    ["Software composition analysis", "SCA runs in CI for every build and fails on Critical findings.", "All", "CI configuration"],
    ["Third-party package sources", "Packages are pulled only from approved registries.", "All", "Build configuration"],
  ] },
  { no: 10, title: "Secure Development", controls: [
    ["Code review", "Changes to production branches require peer review.", "All", "Repository settings"],
    ["Quality gates", "Cloud Manager or CI quality gates block deployment on security rule failures.", "AEMaaCS; AEM 6.5", "Pipeline configuration"],
    ["Technical debt tracking", "Security-relevant technical debt is tracked with owner and acceptance criteria.", "All", "Technical debt register"],
  ] },
  { no: 11, title: "Integration Security", controls: [
    ["Integration inventory", "All integrations are documented with protocol, authentication and data classification.", "All", "Integration architecture"],
    ["Strong authentication", "Integrations carrying Confidential or Restricted data use OAuth 2.0, mTLS or signed tokens (no HTTP Basic).", "All", "Integration architecture"],
    ["Transport encryption", "All integrations use TLS 1.2+.", "All", "Integration architecture"],
    ["Third-party scripts", "Third-party scripts embedded in pages are inventoried and integrity-protected.", "Production", "Integration architecture"],
  ] },
  { no: 12, title: "Logging and Monitoring", controls: [
    ["Availability monitoring", "Every production website has an availability monitor.", "Production", "Monitoring configuration"],
    ["Infrastructure monitoring", "Shared infrastructure (dispatchers, CDN origins) has health monitors.", "Production", "Monitoring configuration"],
    ["Log retention", "Web, dispatcher and AEM logs are retained for at least 90 days.", "Production", "Logging configuration"],
    ["Security event forwarding", "WAF and authentication events are forwarded to the SIEM.", "Production", "SIEM onboarding evidence"],
  ] },
  { no: 13, title: "Alerting and Response Routing", controls: [
    ["Alert routing", "Alerts route to an active on-call channel for the owning team.", "Production", "Monitoring configuration"],
    ["Alert delivery evidence", "Alert delivery and acknowledgement is evidenced for the last quarter.", "Production", "Alert delivery evidence"],
    ["Acknowledgement SLA", "Critical alerts are acknowledged within 15 minutes.", "Production", "Alert delivery evidence"],
  ] },
  { no: 14, title: "Incident Response", controls: [
    ["Runbooks", "Critical and High applications have incident runbooks covering shared dependencies.", "Production", "Incident response runbook"],
    ["Escalation contacts", "Runbooks list current escalation contacts.", "Production", "Incident response runbook"],
    ["Exercises", "Incident response is exercised at least annually.", "All", "Exercise report"],
    ["Post-incident review", "Post-incident reviews are completed within 10 business days.", "All", "PIR records"],
  ] },
  { no: 15, title: "Backup and Recovery", controls: [
    ["Recovery objectives", "Each application has documented RTO and RPO.", "All", "Backup and recovery plan"],
    ["Restore testing", "Restores are tested at least annually and meet RTO.", "All", "Backup and recovery plan"],
    ["Shared dependency recovery", "Recovery of shared infrastructure (dispatchers, CDN) is documented.", "AEM 6.5", "Backup and recovery plan"],
    ["Backup protection", "Backups are immutable or stored offsite.", "All", "Backup and recovery plan"],
  ] },
  { no: 16, title: "Environment Segregation", controls: [
    ["Non-production isolation", "Non-production environments are not publicly indexable and are access restricted.", "Stage; Dev", "Website inventory; WAF export"],
    ["Production data in lower environments", "Production personal data is not copied to lower environments.", "Stage; Dev", "Data handling procedure"],
    ["Preview tier exposure", "AEMaaCS preview tiers are IP allow-listed.", "AEMaaCS", "Cloud Manager export"],
  ] },
  { no: 17, title: "AEM Author Security", controls: [
    ["Author not internet-exposed", "Author instances are reachable only via VPN or IP allow-list.", "AEM 6.5; AEMaaCS", "AEM environment inventory"],
    ["Default credentials", "Default admin credentials are changed on all instances.", "AEM 6.5", "Hardening checklist"],
    ["CRXDE disabled", "CRXDE Lite is disabled on production.", "AEM 6.5", "Hardening checklist"],
  ] },
  { no: 18, title: "Content Delivery and Caching", controls: [
    ["Cache rules", "Cache rules exclude personalised and authenticated content.", "Production", "CDN configuration export"],
    ["Cache TTLs", "HTML TTLs are defined and documented per site.", "Production", "CDN configuration export"],
    ["Security headers", "HSTS, CSP and X-Frame-Options are set at the edge.", "Production", "CDN configuration export"],
  ] },
  { no: 19, title: "DNS and Domain Management", controls: [
    ["DNS inventory", "DNS records for all zones are exported and reviewed quarterly.", "All", "DNS export"],
    ["Dangling records", "No DNS record points to a decommissioned origin.", "All", "DNS export"],
    ["Registrar protection", "Registrar lock and DNSSEC are enabled for primary zones.", "All", "Registrar evidence"],
  ] },
  { no: 20, title: "Third-party and Vendor Risk", controls: [
    ["Vendor inventory", "External services used by integrations are on the vendor register.", "All", "Integration architecture; vendor register"],
    ["Vendor assessments", "Vendors handling Restricted data are assessed annually.", "All", "Vendor assessments"],
    ["Contractual security", "Contracts include breach notification obligations.", "All", "Contract clauses"],
  ] },
];

export const FRAMEWORK_NAME = "Aurelian Enterprise Web Security Assessment Framework";
export const FRAMEWORK_VERSION = "3.2";

// ───────────────────────────── Second framework (AEM Baseline) ─────────────────────────────

export const AEM_BASELINE: { letter: string; title: string; reqs: [string, string, string][] }[] = [
  { letter: "A", title: "Platform Currency", reqs: [
    ["AEM 6.5 instances SHALL run Service Pack 17 or later with the latest security hotfixes.", "AEM 6.5", "Check product information page / environment inventory"],
    ["AEMaaCS environments SHALL be on a release no older than 60 days.", "AEMaaCS", "Cloud Manager environment export"],
    ["Edge Delivery Services projects SHALL use a supported AEM boilerplate version.", "Edge Delivery Services", "Repository review"],
  ] },
  { letter: "B", title: "Dispatcher and Publish Hardening", reqs: [
    ["Publish dispatchers SHALL deny /system/*, /crx/*, /bin/querybuilder* and *.infinity.json.", "AEM 6.5", "Dispatcher filter review"],
    ["Dispatcher cache invalidation SHALL be restricted to publish IPs.", "AEM 6.5", "Dispatcher /allowedClients review"],
    ["Selectors and suffixes SHALL be allow-listed per component.", "AEM 6.5", "Dispatcher filter review"],
    ["Shared dispatcher farms SHALL have a documented failover and capacity plan.", "AEM 6.5", "Architecture and recovery documentation"],
  ] },
  { letter: "C", title: "Author Environment Protection", reqs: [
    ["Author SHALL NOT be reachable from the internet without IP allow-listing.", "AEM 6.5; AEMaaCS", "Network / Cloud Manager IP allow-list"],
    ["Administrator group membership SHALL be reviewed every 6 months.", "AEM 6.5; AEMaaCS", "Access review evidence"],
    ["OSGi web console SHALL be disabled or restricted on publish.", "AEM 6.5", "Dispatcher and OSGi configuration"],
  ] },
  { letter: "D", title: "Delivery and Edge", reqs: [
    ["Production delivery SHALL use a CDN with WAF in blocking mode.", "All", "CDN / WAF export"],
    ["TLS 1.2 SHALL be the minimum protocol version.", "All", "CDN export / TLS scan"],
    ["Origin SHALL reject direct (non-CDN) requests.", "All", "CDN export"],
  ] },
  { letter: "E", title: "Code and Dependencies", reqs: [
    ["Builds SHALL fail on dependencies with Critical CVEs.", "All", "CI configuration / scan report"],
    ["Custom code SHALL pass Cloud Manager code quality security rules.", "AEMaaCS; AEM 6.5", "Pipeline report"],
    ["Frontend packages SHALL be pinned via lockfile.", "All", "Repository review"],
  ] },
  { letter: "F", title: "Operations and Recovery", reqs: [
    ["Each AEM application SHALL have a tested restore procedure within the last 12 months.", "All", "Backup and recovery plan"],
    ["Synthetic availability monitoring SHALL cover every production website.", "Production", "Monitoring configuration"],
    ["Runbooks SHALL describe failure of shared dispatchers and CDN.", "AEM 6.5", "Incident response runbook"],
  ] },
];
export const AEM_BASELINE_NAME = "AEM Security Baseline";
export const AEM_BASELINE_VERSION = "1.4";
