// Capability 13 — Assessment reporting. Cross-cutting: in the Assess/Explore stages it prepares report-ready
// rollups of every assessment (suggested outcomes by section, evidence coverage) — see pipeline/stages/assess.ts.
import type { Capability } from "../types";

export const assessmentReporting: Capability = {
  id: "assessment_reporting",
  applies: () => false,
  extract: () => [],
};
