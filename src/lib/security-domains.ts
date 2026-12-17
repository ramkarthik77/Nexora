// The 14 analysis domains of the Security Intelligence Engine (spec §12) and how estate records map onto them.
// Shared by the posture service and the UI. Finding `domain` values produced by the engine are matched via `aliases`.

export interface SecurityDomain {
  id: string;
  label: string;
  analysis: string;
  /** finding.domain values (lowercase) that belong to this analysis domain. */
  aliases: string[];
  /** Entity types whose presence is evidence for this domain. */
  entityTypes: string[];
  /** Shared assessment contracts (observations) relevant to this domain. */
  contracts: string[];
  /** Capabilities whose claims are evidence for this domain. */
  capabilities: string[];
}

export const SECURITY_DOMAINS: SecurityDomain[] = [
  { id: "aem_application", label: "AEM application security", analysis: "Java, HTL, JSP, OSGi and application configuration",
    aliases: ["aem_application", "application", "aem", "appsec", "application_security", "osgi", "code"], entityTypes: ["application", "component", "repository"], contracts: [], capabilities: ["component_inventory"] },
  { id: "dispatcher", label: "Dispatcher", analysis: "Filters, caching, access rules and exposure",
    aliases: ["dispatcher"], entityTypes: ["dispatcher"], contracts: ["edge"], capabilities: ["edge_security"] },
  { id: "cdn", label: "CDN", analysis: "Traffic controls, origin protection and TLS",
    aliases: ["cdn", "edge", "origin", "tls", "edge_security"], entityTypes: ["cdn", "load_balancer", "dns_zone"], contracts: ["edge"], capabilities: ["edge_security"] },
  { id: "waf", label: "WAF", analysis: "Configuration, coverage and enforcement evidence",
    aliases: ["waf"], entityTypes: ["waf"], contracts: ["waf"], capabilities: ["edge_security"] },
  { id: "content", label: "Content security", analysis: "Sensitive content and unintended exposure",
    aliases: ["content", "content_security", "exposure", "data_exposure"], entityTypes: ["website", "domain"], contracts: [], capabilities: [] },
  { id: "identity", label: "Identity", analysis: "Access governance and privileged identities",
    aliases: ["identity", "access", "iam", "privileged_access"], entityTypes: ["privileged_account", "service_identity", "role"], contracts: ["access"], capabilities: ["access_intelligence"] },
  { id: "dependencies", label: "Dependencies", analysis: "Known vulnerabilities and outdated libraries",
    aliases: ["dependencies", "dependency", "vulnerability", "vulnerabilities", "supply_chain", "library"], entityTypes: ["library", "vulnerability"], contracts: [], capabilities: ["dependency_review"] },
  { id: "integrations", label: "Integrations", analysis: "Authentication, dependency and exposure risks",
    aliases: ["integrations", "integration", "api"], entityTypes: ["integration", "api", "external_service"], contracts: [], capabilities: ["integration_inventory"] },
  { id: "secrets", label: "Secrets", analysis: "Potential credential exposure without retaining values",
    aliases: ["secrets", "secret", "credentials", "credential_exposure"], entityTypes: [], contracts: [], capabilities: [] },
  { id: "certificates", label: "Certificates", analysis: "Expiration, ownership and conflicting records",
    aliases: ["certificates", "certificate", "tls_certificates"], entityTypes: ["certificate"], contracts: ["certificates"], capabilities: ["edge_security", "evidence_intake"] },
  { id: "monitoring", label: "Monitoring", analysis: "Alert configuration and delivery evidence",
    aliases: ["monitoring", "alerting", "alerts", "ongoing_controls"], entityTypes: ["monitor", "alert"], contracts: ["monitoring"], capabilities: ["ongoing_controls"] },
  { id: "resilience", label: "Resilience", analysis: "Backup, restoration and continuity evidence",
    aliases: ["resilience", "recovery", "backup", "continuity", "response_readiness"], entityTypes: ["recovery_plan", "backup", "runbook"], contracts: [], capabilities: ["response_readiness"] },
  { id: "cryptography", label: "Cryptography", analysis: "Algorithm inventory and PQC readiness",
    aliases: ["cryptography", "crypto", "pqc"], entityTypes: [], contracts: [], capabilities: [] },
  { id: "drift", label: "Configuration drift", analysis: "Changes between approved baselines and observations",
    aliases: ["drift", "configuration_drift", "configuration", "evidence", "governance"], entityTypes: [], contracts: ["evidence"], capabilities: ["control_baseline"] },
];

export function domainForFinding(domain: string): SecurityDomain | undefined {
  const d = domain.toLowerCase();
  return SECURITY_DOMAINS.find((s) => s.id === d) ?? SECURITY_DOMAINS.find((s) => s.aliases.includes(d));
}

export function domainLabel(domain: string): string {
  return domainForFinding(domain)?.label ?? domain.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export const SOURCE_KIND_LABELS: Record<string, { label: string; description: string }> = {
  document_reported: { label: "Document-reported", description: "Stated in an ingested document; not independently verified." },
  scanner: { label: "Scanner", description: "Produced by a deterministic scanner export or rule." },
  verified: { label: "Verified", description: "Confirmed by a reviewer or corroborated by independent evidence." },
  ai_suggested: { label: "AI-suggested", description: "Proposed by the AI provider. A suggestion until a human confirms it." },
};

/** Finding statuses that still need work (SLA applies). */
export const ACTIVE_FINDING_STATUSES = ["discovered", "reviewed", "confirmed", "remediated"] as const;

export const DEBT_AREAS = [
  { id: "architecture", label: "Architecture", example: "Excessive coupling or obsolete patterns" },
  { id: "code_quality", label: "Code quality", example: "Duplication and maintainability issues" },
  { id: "performance", label: "Performance", example: "Inefficient queries or caching" },
  { id: "dependencies", label: "Dependencies", example: "Unsupported libraries" },
  { id: "testing", label: "Testing", example: "Missing regression coverage" },
  { id: "ci_cd", label: "CI/CD", example: "Missing quality gates" },
  { id: "documentation", label: "Documentation", example: "Outdated architecture diagrams" },
  { id: "reliability", label: "Reliability", example: "Missing monitoring or recovery procedures" },
  { id: "platform_modernization", label: "Platform modernization", example: "Migration and modernization opportunities" },
] as const;
export const DEBT_STATUSES = ["open", "planned", "in_progress", "done", "wont_fix"] as const;
export type DebtStatus = (typeof DEBT_STATUSES)[number];
export const DEBT_STATUS_LABELS: Record<DebtStatus, string> = { open: "Open", planned: "Planned", in_progress: "In progress", done: "Done", wont_fix: "Won't fix" };
export const debtStatusLabel = (s: string) => DEBT_STATUS_LABELS[s as DebtStatus] ?? s;
export const DEBT_TRANSITIONS: Record<DebtStatus, DebtStatus[]> = {
  open: ["planned", "in_progress", "wont_fix"],
  planned: ["in_progress", "open", "wont_fix"],
  in_progress: ["done", "planned", "wont_fix"],
  done: ["in_progress"],
  wont_fix: ["open"],
};
export const DEBT_PRIORITIES = ["critical", "high", "medium", "low"] as const;
export const DEBT_EFFORTS = ["S", "M", "L", "XL"] as const;

export const INVESTIGATION_SCENARIOS = [
  { id: "unavailable", label: "Unavailable", description: "The component stops serving traffic." },
  { id: "compromised", label: "Compromised", description: "An attacker controls the component." },
  { id: "degraded", label: "Degraded", description: "The component is slow or partially failing." },
] as const;
export type InvestigationScenario = (typeof INVESTIGATION_SCENARIOS)[number]["id"];
