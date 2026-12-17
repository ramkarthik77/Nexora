// Capability 12 — Remediation planning. Cross-cutting: it does not read documents during Extract. In the Assess
// stage it ranks open findings and technical debt into prioritised improvement actions (see
// pipeline/stages/assess.ts → planRemediation), which the roadmap consumes.
import type { Capability } from "../types";

export const remediationPlanning: Capability = {
  id: "remediation_planning",
  applies: () => false,
  extract: () => [],
};
