// The 14 extraction capabilities, in CAPABILITIES order (src/lib/domain.ts).
import { CAPABILITIES, type CapabilityId } from "@/lib/domain";
import type { Capability } from "../types";
import { selfAssessment } from "./self_assessment";
import { componentInventory } from "./component_inventory";
import { evidenceIntake } from "./evidence_intake";
import { controlBaseline } from "./control_baseline";
import { edgeSecurity } from "./edge_security";
import { dependencyReview } from "./dependency_review";
import { integrationInventory } from "./integration_inventory";
import { accessIntelligence } from "./access_intelligence";
import { engineeringHealth } from "./engineering_health";
import { responseReadiness } from "./response_readiness";
import { ongoingControls } from "./ongoing_controls";
import { remediationPlanning } from "./remediation_planning";
import { assessmentReporting } from "./assessment_reporting";
import { exportCollection } from "./export_collection";

const ALL: Record<CapabilityId, Capability> = {
  self_assessment: selfAssessment, component_inventory: componentInventory, evidence_intake: evidenceIntake,
  control_baseline: controlBaseline, edge_security: edgeSecurity, dependency_review: dependencyReview,
  integration_inventory: integrationInventory, access_intelligence: accessIntelligence, engineering_health: engineeringHealth,
  response_readiness: responseReadiness, ongoing_controls: ongoingControls, remediation_planning: remediationPlanning,
  assessment_reporting: assessmentReporting, export_collection: exportCollection,
};

export const CAPABILITY_IMPLS: Capability[] = CAPABILITIES.map((c) => ALL[c.id]);
/** Capabilities that act across documents (recorded in the Assess/Explore stages rather than per document). */
export const CROSS_CUTTING: CapabilityId[] = ["self_assessment", "remediation_planning", "assessment_reporting"];
