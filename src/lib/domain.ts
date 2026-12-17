// Shared domain vocabulary used by server, worker and UI. Single source of truth.

export const PIPELINE_STAGES = ["discover", "understand", "extract", "correlate", "validate", "review", "confirm", "assess", "explore"] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];
export const STAGE_LABELS: Record<PipelineStage, { title: string; description: string }> = {
  discover: { title: "Discover", description: "Locate authorized files and detect changes." },
  understand: { title: "Understand", description: "Identify document meaning, topics and entities." },
  extract: { title: "Extract", description: "Generate structured claims with source references." },
  correlate: { title: "Correlate", description: "Connect information across documents." },
  validate: { title: "Validate", description: "Detect conflicts, missing evidence and invalid claims." },
  review: { title: "Review", description: "Present discoveries and proposed decisions to users." },
  confirm: { title: "Confirm", description: "Persist approved information with audit history." },
  assess: { title: "Assess", description: "Evaluate applicable requirements and identify risks." },
  explore: { title: "Explore", description: "Populate graph, dashboard, assistant and reports." },
};

export type RunStatus = "queued" | "running" | "cancelling" | "cancelled" | "completed" | "partial" | "failed";

/** Entity types and their category (spec §10). */
export const ENTITY_TYPES = {
  application: "Business", baid: "Business", business_owner: "Business", team: "Business",
  domain: "Websites", website: "Websites", brand: "Websites", region: "Websites",
  platform: "Platforms",
  environment: "Environments",
  aem_tier: "AEM tiers",
  hosting: "Infrastructure", dispatcher: "Infrastructure", cdn: "Infrastructure", waf: "Infrastructure", dns_zone: "Infrastructure", load_balancer: "Infrastructure",
  repository: "Repositories",
  component: "Components", library: "Components",
  integration: "Integrations", api: "Integrations", external_service: "Integrations",
  certificate: "Security", vulnerability: "Security",
  role: "Identity", privileged_account: "Identity", service_identity: "Identity",
  monitor: "Operations", alert: "Operations", runbook: "Operations", recovery_plan: "Operations", backup: "Operations",
  control: "Governance", owner: "Governance", person: "Governance",
} as const;
export type EntityType = keyof typeof ENTITY_TYPES;
export const ENTITY_CATEGORIES = ["Business", "Websites", "Platforms", "Environments", "AEM tiers", "Infrastructure", "Repositories", "Components", "Integrations", "Security", "Identity", "Operations", "Governance"] as const;

export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  application: "Application", baid: "BAID", business_owner: "Business owner", team: "Team",
  domain: "Domain", website: "Website", brand: "Brand", region: "Region",
  platform: "Platform", environment: "Environment", aem_tier: "AEM tier",
  hosting: "Hosting", dispatcher: "Dispatcher", cdn: "CDN", waf: "WAF", dns_zone: "DNS zone", load_balancer: "Load balancer",
  repository: "Repository", component: "Component", library: "Library",
  integration: "Integration", api: "API", external_service: "External service",
  certificate: "Certificate", vulnerability: "Vulnerability",
  role: "Role", privileged_account: "Privileged account", service_identity: "Service identity",
  monitor: "Monitor", alert: "Alert", runbook: "Runbook", recovery_plan: "Recovery plan", backup: "Backup",
  control: "Control", owner: "Owner", person: "Person",
};

export const RELATIONSHIP_STATES = ["confirmed", "inferred", "conflicting", "stale", "unknown"] as const;
export type RelationshipState = (typeof RELATIONSHIP_STATES)[number];

export const VERIFICATION_STATUSES = ["proposed", "confirmed", "conflicting", "stale"] as const;

export const CONTROL_OUTCOMES = ["not_assessed", "manual_review", "unable_to_verify", "pass", "fail", "partial", "not_applicable"] as const;
export type ControlOutcome = (typeof CONTROL_OUTCOMES)[number];
export const OUTCOME_LABELS: Record<ControlOutcome, string> = {
  not_assessed: "Not assessed", manual_review: "Manual review required", unable_to_verify: "Unable to verify",
  pass: "Pass", fail: "Fail", partial: "Partial", not_applicable: "Not applicable",
};

export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_RANK: Record<Severity, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };
/** Remediation SLA in days per severity (shared remediation contract). */
export const SEVERITY_SLA_DAYS: Record<Severity, number> = { critical: 7, high: 30, medium: 90, low: 180, info: 365 };

export const FINDING_SOURCE_KINDS = ["document_reported", "scanner", "verified", "ai_suggested"] as const;
export type FindingSourceKind = (typeof FINDING_SOURCE_KINDS)[number];

export const FINDING_STATUSES = ["discovered", "reviewed", "confirmed", "remediated", "validated", "closed", "false_positive", "accepted_risk"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
/** Allowed finding lifecycle transitions (spec §13). */
export const FINDING_TRANSITIONS: Record<FindingStatus, FindingStatus[]> = {
  discovered: ["reviewed", "false_positive", "accepted_risk"],
  reviewed: ["confirmed", "false_positive", "accepted_risk"],
  confirmed: ["remediated", "accepted_risk"],
  remediated: ["validated", "confirmed"],
  validated: ["closed", "confirmed"],
  closed: ["confirmed"],              // reopen
  false_positive: ["discovered"],     // reopen
  accepted_risk: ["discovered", "confirmed"],
};

export const CERT_BUCKETS = ["expired", "0-30", "31-60", ">60", "unknown"] as const;
export const WAF_MODES = ["enforced", "monitoring_only", "configured", "unknown"] as const;

export const ROLES = ["admin", "analyst", "viewer"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_RANK: Record<Role, number> = { viewer: 1, analyst: 2, admin: 3 };

/** The 14 native intelligence capabilities (spec §8). */
export const CAPABILITIES = [
  { id: "self_assessment", no: 1, name: "Self-assessment orchestration", output: "Consolidated assessment" },
  { id: "component_inventory", no: 2, name: "Component inventory", output: "Components, services and dependencies" },
  { id: "evidence_intake", no: 3, name: "Evidence intake", output: "Normalized evidence and conflicts" },
  { id: "control_baseline", no: 4, name: "Control baseline", output: "Security control coverage" },
  { id: "edge_security", no: 5, name: "Edge security", output: "Dispatcher, CDN, WAF and origin posture" },
  { id: "dependency_review", no: 6, name: "Dependency review", output: "Supply-chain risks" },
  { id: "integration_inventory", no: 7, name: "Integration inventory", output: "APIs and external dependencies" },
  { id: "access_intelligence", no: 8, name: "Access intelligence", output: "Identity and privileged access" },
  { id: "engineering_health", no: 9, name: "Engineering health", output: "Technical debt and engineering risks" },
  { id: "response_readiness", no: 10, name: "Response readiness", output: "Incident and recovery readiness" },
  { id: "ongoing_controls", no: 11, name: "Ongoing controls", output: "Monitoring and recurring controls" },
  { id: "remediation_planning", no: 12, name: "Remediation planning", output: "Prioritized improvement actions" },
  { id: "assessment_reporting", no: 13, name: "Assessment reporting", output: "Evidence-backed reports" },
  { id: "export_collection", no: 14, name: "Export collection", output: "Normalized platform and repository exports" },
] as const;
export type CapabilityId = (typeof CAPABILITIES)[number]["id"];

export const SUPPORTED_FORMATS = ["xlsx", "csv", "docx", "pdf", "pptx", "json", "xml", "md", "txt", "html"] as const;
