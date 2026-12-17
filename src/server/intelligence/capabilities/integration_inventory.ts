// Capability 7 — Integration inventory: APIs, interfaces and external services, how they authenticate and which
// applications depend on them.
import type { Capability } from "../types";
import { isBlankish } from "../normalize";
import { CONF, ClaimSink, hasRole, ownerType, roleRows, splitAlias } from "./helpers";
import { appRefOf } from "./component_inventory";

/** Weak authentication for integrations carrying non-public data. */
export function weakAuth(auth: string): string | null {
  const a = auth.toLowerCase();
  if (/basic/.test(a)) return "HTTP Basic authentication (static shared password)";
  if (/static (access )?key|long-lived|shared secret/.test(a)) return "static long-lived key";
  if (/^none|no auth|anonymous|unauthenticated/.test(a)) return "no authentication";
  return null;
}

export const integrationInventory: Capability = {
  id: "integration_inventory",
  applies: (doc) => hasRole(doc, "integration"),
  extract(doc) {
    const sink = new ClaimSink("integration_inventory");
    for (const t of roleRows(doc, ["integration"], ["integration_id", "integration", "application", "direction", "protocol", "auth", "external", "data_class", "owner"])) {
      for (const r of t.rows) {
        const name = r.get("integration") || r.get("integration_id");
        if (isBlankish(name)) continue;
        const key = sink.entity("integration", name, r.locator, CONF.table)!;
        const add = (p: string, v: unknown) => sink.attr("integration", key, name, p, v, r.locator, CONF.table);
        add("integration_id", r.get("integration_id"));
        add("direction", r.get("direction"));
        add("protocol", r.get("protocol"));
        add("authentication", r.get("auth"));
        add("data_classification", r.get("data_class"));
        const weak = weakAuth(r.get("auth"));
        if (weak) add("weak_authentication", weak);
        const owner = r.get("owner");
        if (!isBlankish(owner)) { add("owner", owner); sink.rel(ownerType(owner), owner, "owns", "integration", name, r.locator, CONF.table); }
        const app = appRefOf(r);
        if (app) sink.rel("application", splitAlias(app).name, "depends_on", "integration", name, r.locator, CONF.table);
        const ext = r.get("external");
        if (!isBlankish(ext)) sink.rel("integration", name, "depends_on", "external_service", ext, r.locator, CONF.table);
      }
    }
    return sink.claims;
  },
};
