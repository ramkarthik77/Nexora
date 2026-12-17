// Every relationship type the intelligence engine emits must be classified by the single blast-radius engine
// (src/server/response/graph.ts) with the intended direction.
import { describe, expect, it } from "vitest";
import { relationshipSemantics } from "@/server/response/graph";

// [type, sourceType, targetType, semantics, partDirection?]
const EMITTED: [string, string, string, string, ("up" | "down")?][] = [
  ["owns", "person", "application", "owner"],
  ["has_baid", "application", "baid", "part", "up"],
  ["hosts_website", "domain", "website", "prov"],             // website depends on its domain
  ["serves", "website", "application", "part", "up"],          // website is the application's delivery surface
  ["runs_on", "application", "platform", "dep"],
  ["runs_on", "dispatcher", "domain", "dep"],                  // farm depends on its nodes
  ["deployed_to", "website", "environment", "dep"],
  ["has_tier", "application", "aem_tier", "part", "down"],
  ["has_brand", "website", "brand", "part", "down"],
  ["routes_through", "website", "dispatcher", "dep"],
  ["routes_through", "website", "cdn", "dep"],
  ["routes_through", "application", "dispatcher", "dep"],
  ["depends_on", "application", "integration", "dep"],
  ["depends_on", "repository", "library", "dep"],
  ["uses_repository", "application", "repository", "dep"],
  ["has_certificate", "domain", "certificate", "dep"],         // a certificate failing impacts the domain, not vice versa
  ["protected_by", "website", "waf", "dep"],
  ["monitored_by", "website", "monitor", "doc"],
  ["documented_in", "application", "recovery_plan", "doc"],
  ["documented_in", "dispatcher", "runbook", "doc"],
  ["has_account", "application", "privileged_account", "part", "down"],
  ["has_role", "privileged_account", "role", "part", "down"],
  ["located_in", "website", "region", "dep"],
  ["vulnerable_to", "application", "vulnerability", "doc"],
  ["raised_by", "alert", "monitor", "doc"],
  ["alerted_by", "website", "alert", "doc"],
  ["part_of", "domain", "dns_zone", "part", "up"],
];

describe("relationship semantics for engine-emitted types", () => {
  for (const [type, s, t, sem, dir] of EMITTED) {
    it(`${s} -${type}-> ${t} is ${sem}${dir ? ` (${dir})` : ""}`, () => {
      const r = relationshipSemantics(type, s, t);
      expect(r.known).toBe(true);
      expect(r.semantics).toBe(sem);
      if (dir) expect(r.partDirection).toBe(dir);
    });
  }
});
