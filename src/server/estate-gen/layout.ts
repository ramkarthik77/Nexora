// File layout and row ordering for the primary estate. Shared by the generator and the ground truth so that
// locators (sheet/row, page, slide) asserted in tests match the generated documents exactly.
import { APPS, CERTS, CERT_CONFLICTS, type Cert, type App } from "./primary-data";

export const PRIMARY_FILES = {
  appInventory: "01-Inventory/Enterprise_Application_Inventory_FY27.xlsx",
  websiteInventory: "01-Inventory/Website_and_Domain_Inventory.xlsx",
  cloudPrograms: "01-Inventory/exports/cloud-manager-programs-export.json",
  envInventory: "01-Inventory/AEM_Environment_Inventory.xlsx",
  repoInventory: "07-Engineering/repository-inventory.csv",
  repoInventoryDuplicate: "07-Engineering/archive/repository-inventory (copy).csv",
  platformArchitecture: "02-Architecture/Platform_Architecture_Overview_v2.3.pdf",
  integrationArchitecture: "02-Architecture/Integration_Architecture.docx",
  diagram: "02-Architecture/diagrams/edge-topology-overview.png",
  dispatcherShared: "03-Edge/dispatcher/shared_publish_farm.any.txt",
  dispatcherPartner: "03-Edge/dispatcher/partner_publish_farm.any.txt",
  cdnConfig: "03-Edge/cdn-configuration-export.json",
  wafPolicy: "03-Edge/waf-policy-export.xml",
  dnsExport: "03-Edge/dns-zone-export.csv",
  certInventory: "04-Security/Certificate_Inventory.xlsx",
  certDiscovery: "04-Security/certwatch-discovery-export.csv",
  vulnReport: "04-Security/vulnerability-scan-report-2026-11.html",
  mavenManifest: "07-Engineering/manifests/gcp-aem-platform/pom.xml",
  npmManifest: "07-Engineering/manifests/gcp-frontend/package.json",
  privilegedAccess: "05-Identity/Privileged_Access_Inventory.xlsx",
  serviceIdentities: "05-Identity/service-identities.csv",
  monitoring: "06-Operations/monitoring-configuration.json",
  alertEvidence: "06-Operations/alert-delivery-evidence-q4.csv",
  runbook: "06-Operations/Incident_Response_Runbook_Web_Platform.md",
  recoveryPlan: "06-Operations/Backup_and_Recovery_Plan.pdf",
  binary: "06-Operations/exports/apm-agent-snapshot.bin",
  techDebt: "07-Engineering/Technical_Debt_Register.xlsx",
  skillPackage: "07-Engineering/skill-packages/aem-dispatcher-review/skill-package.json",
  framework: "08-Assessments/Enterprise_Web_Security_Assessment_Framework_v3.2.xlsx",
  evidenceTracker: "08-Assessments/Assessment_Evidence_Tracker.xlsx",
  aemBaseline: "08-Assessments/AEM_Security_Baseline_v1.4.docx",
  ownershipMatrix: "09-Governance/Ownership_and_Responsibility_Matrix_FY27.pptx",
  meetingNotes: "09-Governance/notes/platform-sync-notes-2026-11.md",
} as const;

export const APP_INVENTORY = { sheet: "Applications", headerRow: 4 } as const;
export const WEBSITE_INVENTORY = { sheet: "Websites", headerRow: 1 } as const;
export const ENV_INVENTORY = { sheet: "Environments", headerRow: 3 } as const;
export const CERT_INVENTORY = { sheet: "Certificates", headerRow: 1 } as const;
export const FRAMEWORK_LAYOUT = { controlsSheet: "Controls", sectionsSheet: "Sections", headerRow: 4 } as const;
export const PRIV_LAYOUT = { sheet: "Privileged Accounts", headerRow: 1 } as const;
/** Ownership matrix: slide holding the owner table. */
export const OWNERSHIP_TABLE_SLIDE = 2;
/** Platform architecture PDF: page with the dispatcher farm allocation table. */
export const ARCHITECTURE_DISPATCHER_PAGE = 3;
/** Recovery plan PDF: page with the recovery objectives table. */
export const RECOVERY_TABLE_PAGE = 2;

export const appInventoryRow = (app: App) => APP_INVENTORY.headerRow + 1 + APPS.indexOf(app);
export const certInventoryRow = (cert: Cert) => CERT_INVENTORY.headerRow + 1 + CERTS.indexOf(cert);

/** Certificates as listed by the CertWatch discovery tool: production public endpoints, sorted by CN. */
export function certDiscoveryOrder(): Cert[] {
  return CERTS.filter((c) => c.env === "prod" && !c.issuer.startsWith("Aurelian Internal"))
    .slice()
    .sort((a, b) => (a.cn < b.cn ? -1 : a.cn > b.cn ? 1 : 0));
}
/** Row (1-based, header = 1) of a certificate in the discovery CSV. */
export const certDiscoveryRow = (cert: Cert) => 2 + certDiscoveryOrder().indexOf(cert);

export function discoveryValues(cert: Cert): { notAfter: string; contact: string } {
  const expiry = CERT_CONFLICTS.find((c) => c.cn === cert.cn && c.field === "expiry");
  const owner = CERT_CONFLICTS.find((c) => c.cn === cert.cn && c.field === "owner");
  return { notAfter: expiry?.scanValue ?? cert.notAfter, contact: owner?.scanValue ?? cert.owner };
}
