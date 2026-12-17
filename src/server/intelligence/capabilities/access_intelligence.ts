// Capability 8 — Access intelligence: privileged accounts, service identities, roles and their owners, MFA and
// review/rotation evidence. Credential values never appear here (redacted during Understand).
import type { Capability } from "../types";
import { clean, isBlankish, parseDate, yesNo } from "../normalize";
import { CONF, ClaimSink, dispatcherId, hasRole, ownerType, roleRows, splitAlias } from "./helpers";
import { appRefOf } from "./component_inventory";

/** "GCP Author (AEM 6.5)" → "GCP": the application behind an AEM instance name. */
export function appFromSystem(raw: string): string | null {
  const s = clean(raw).replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const m = s.match(/^(.+?)\s+(author|publish|preview)\b/i);
  return m ? m[1].trim() : null;
}

export const accessIntelligence: Capability = {
  id: "access_intelligence",
  applies: (doc) => hasRole(doc, "privileged_access", "service_identity"),
  extract(doc) {
    const sink = new ClaimSink("access_intelligence");
    for (const t of roleRows(doc, ["privileged_access"], ["account", "role", "system", "owner", "mfa", "last_review", "account_type", "notes", "application"])) {
      for (const r of t.rows) {
        const acc = r.get("account");
        if (isBlankish(acc)) continue;
        const key = sink.entity("privileged_account", acc, r.locator, CONF.table)!;
        const add = (p: string, v: unknown) => sink.attr("privileged_account", key, acc, p, v, r.locator, CONF.table);
        add("role", r.get("role"));
        add("system", r.get("system"));
        const owner = r.get("owner");
        if (!isBlankish(owner)) { add("owner", owner); sink.rel(ownerType(owner), owner, "owns", "privileged_account", acc, r.locator, CONF.table); }
        if (t.map.mfa) add("mfa", yesNo(r.get("mfa")));
        add("last_review", parseDate(r.get("last_review")));
        add("account_type", r.get("account_type"));
        add("notes", r.get("notes"));
        const role = r.get("role");
        if (!isBlankish(role)) sink.rel("privileged_account", acc, "has_role", "role", role, r.locator, CONF.table);
        const app = appRefOf(r) || appFromSystem(r.get("system"));
        if (app) sink.rel("application", splitAlias(app).name, "has_account", "privileged_account", acc, r.locator, CONF.table - 0.05);
        const disp = dispatcherId(r.get("system"));
        if (disp) sink.rel("dispatcher", disp, "has_account", "privileged_account", acc, r.locator, CONF.table - 0.05);
      }
    }
    for (const t of roleRows(doc, ["service_identity"], ["account", "application", "purpose", "credential_type", "last_rotated", "rotation_policy", "owner", "notes"])) {
      for (const r of t.rows) {
        const acc = r.get("account");
        if (isBlankish(acc)) continue;
        const key = sink.entity("service_identity", acc, r.locator, CONF.table)!;
        const add = (p: string, v: unknown) => sink.attr("service_identity", key, acc, p, v, r.locator, CONF.table);
        add("purpose", r.get("purpose"));
        add("credential_type", r.get("credential_type"));
        add("last_rotated", parseDate(r.get("last_rotated")));
        add("rotation_policy", r.get("rotation_policy"));
        const owner = r.get("owner");
        if (!isBlankish(owner)) { add("owner", owner); sink.rel(ownerType(owner), owner, "owns", "service_identity", acc, r.locator, CONF.table); }
        add("notes", r.get("notes"));
        if (/\[REDACTED:/.test(r.get("notes"))) add("credential_exposed_in_documents", true);
        const app = appRefOf(r);
        if (app) sink.rel("application", splitAlias(app).name, "has_account", "service_identity", acc, r.locator, CONF.table);
      }
    }
    return sink.claims;
  },
};
