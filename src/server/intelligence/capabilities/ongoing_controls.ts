// Capability 11 — Ongoing controls: monitors / probes and what they cover, alert routing, and the alert lifecycle
// evidence (configured → fired → delivered → acknowledged → resolved), including failed deliveries and
// decommissioned channels.
import type { Capability } from "../types";
import { clean, hostKey, isBlankish, isHostname, parseDate, slug, yesNo } from "../normalize";
import { CONF, ClaimSink, DISPATCHER_ID_RE, hasRole, keyFor, multi, roleRows, splitAlias } from "./helpers";
import { appRefOf } from "./component_inventory";
import type { Row } from "../fields";

/** Node hostnames such as disp-shared-01a → farm id disp-shared-01. */
function farmId(id: string): string { return id.toLowerCase().replace(/(\d)[a-z]$/, "$1"); }

function hostsIn(v: string): string[] {
  return multi(v.replace(/https?:\/\//g, "")).map((h) => h.split("/")[0].trim()).filter((h) => isHostname(h));
}

function deliveryOk(status: string): boolean | null {
  const s = status.toLowerCase();
  if (!s) return null;
  if (/bounce|fail|undeliver|reject|error|decommission|not delivered|dropped/.test(s)) return false;
  if (/deliver|sent|success|ok|yes|true/.test(s)) return true;
  return null;
}

const val = (r: Row, ...names: string[]) => { for (const n of names) for (const [k, v] of Object.entries(r.values)) if (k.toLowerCase() === n && v?.trim()) return v.trim(); return ""; };

export const ongoingControls: Capability = {
  id: "ongoing_controls",
  applies: (doc) => hasRole(doc, "monitor", "alert_evidence", "alert_channels"),
  extract(doc) {
    const sink = new ClaimSink("ongoing_controls");
    // Alert channels / destinations and their status.
    for (const t of roleRows(doc, ["alert_channels"], ["status", "team", "check_type"])) {
      for (const r of t.rows) {
        const id = val(r, "id", "channel", "name");
        if (!id) continue;
        const key = id.toLowerCase();
        sink.entityKeyed("alert_channel", key, id, r.locator, CONF.table);
        sink.attr("alert_channel", key, id, "channel_type", val(r, "type"), r.locator, CONF.table);
        sink.attr("alert_channel", key, id, "team", r.get("team") || val(r, "team"), r.locator, CONF.table);
        sink.attr("alert_channel", key, id, "channel_status", r.get("status") || val(r, "status"), r.locator, CONF.table);
        const st = (r.get("status") || val(r, "status")).toLowerCase();
        sink.attr("alert_channel", key, key, "active", !/decommission|inactive|disabled|retired|deleted/.test(st), r.locator, CONF.table);
      }
    }
    // Monitor / probe configuration.
    for (const t of roleRows(doc, ["monitor"], ["monitor", "check_type", "target", "frequency", "channel", "application", "last_test", "status"])) {
      for (const r of t.rows) {
        const id = val(r, "id", "monitor id");
        const name = r.get("monitor") || val(r, "name") || id;
        const app = appRefOf(r);
        if (isBlankish(name)) continue;
        // Probes named only by type ("http-probe www/uk") are made unique by the service they belong to.
        const display = id && name !== id ? `${name}` : app && !/\d/.test(name) ? `${splitAlias(app).name} - ${name}` : name;
        const key = slug(id || display);
        sink.entityKeyed("monitor", key, display, r.locator, CONF.table);
        const kf = (p: string, v: unknown) => sink.attr("monitor", key, display, p, v, r.locator, CONF.table);
        if (id) kf("monitor_id", id);
        kf("check_type", r.get("check_type") || val(r, "type"));
        kf("target", r.get("target"));
        kf("frequency", r.get("frequency"));
        const channels = multi(r.get("channel"));
        for (const c of channels) kf("alert_channel", c.toLowerCase());
        const enabled = yesNo(val(r, "enabled", "active") || r.get("status"));
        if (enabled !== null) kf("enabled", enabled);
        kf("last_route_test", parseDate(r.get("last_test")));
        kf("lifecycle_stage", "configured");
        // Coverage. Infrastructure checks target hosts (domains), availability checks target websites.
        const infra = /infra|health|tcp|ping|host|queue|replication|heap|jvm/i.test(`${r.get("check_type") || val(r, "type")}`);
        const hostType = infra ? "domain" : "website";
        const covered = new Set<string>();
        for (const h of hostsIn(r.get("target") || "")) {
          const m = h.match(DISPATCHER_ID_RE);
          DISPATCHER_ID_RE.lastIndex = 0;
          if (m) { const d = farmId(m[0]); if (!covered.has(d)) { covered.add(d); sink.relKeys("dispatcher", d, d, "monitored_by", "monitor", key, display, r.locator, CONF.table); } continue; }
          if (!covered.has(h)) { covered.add(h); sink.relKeys(hostType, hostKey(h), hostKey(h), "monitored_by", "monitor", key, display, r.locator, CONF.table); }
        }
        for (const m of `${name} ${r.get("target")}`.matchAll(DISPATCHER_ID_RE)) {
          const d = farmId(m[1]);
          if (!covered.has(d)) { covered.add(d); sink.relKeys("dispatcher", d, d, "monitored_by", "monitor", key, display, r.locator, CONF.table); }
        }
        const nameHost = name.split(/\s+-\s+/).map((x) => x.trim()).find((x) => isHostname(x));
        if (nameHost && !covered.has(hostKey(nameHost))) sink.relKeys(hostType, hostKey(nameHost), hostKey(nameHost), "monitored_by", "monitor", key, display, r.locator, CONF.table);
        if (app && !/\b(shared|platform|internal|infrastructure)\b/i.test(app.replace(/-/g, " "))) { const k = keyFor("application", splitAlias(app).name); if (k.key) sink.relKeys("application", k.key, k.name, "monitored_by", "monitor", key, display, r.locator, CONF.table); }
      }
    }
    // Alert lifecycle evidence.
    for (const t of roleRows(doc, ["alert_evidence"], ["monitor", "severity", "fired", "delivered", "channel", "acknowledged", "resolved"])) {
      for (const r of t.rows) {
        const alertId = val(r, "alert id", "alert", "id", "incident id") || `${r.get("monitor")}@${r.get("fired")}`;
        if (isBlankish(alertId)) continue;
        const monitorId = val(r, "monitor id");
        const monitorName = r.get("monitor");
        const fired = r.get("fired"), delivered = r.get("delivered"), ack = r.get("acknowledged"), res = r.get("resolved");
        // "Delivered To" may be mapped as channel; delivery status is the column with a status/outcome word.
        const statusCol = Object.keys(r.values).find((k) => /deliver/i.test(k) && /status|result|outcome/i.test(k));
        const deliveryStatus = statusCol ? clean(r.values[statusCol]) : delivered;
        const ok = deliveryOk(deliveryStatus) ?? (parseDate(delivered) ? true : null);
        const lifecycle = !fired ? "configured" : ok === false ? "delivery_failed" : !ok ? "fired" : res && ack ? "resolved" : ack ? "acknowledged" : res ? "resolved_unacknowledged" : "delivered";
        const key = alertId.toLowerCase();
        sink.entityKeyed("alert", key, alertId, r.locator, CONF.table);
        const a = (p: string, v: unknown) => sink.attr("alert", key, alertId, p, v, r.locator, CONF.table);
        a("severity", val(r, "severity"));
        a("fired_at", fired);
        a("delivered_to", r.get("channel")?.toLowerCase());
        a("delivery_status", deliveryStatus);
        if (ok !== null) a("delivered", ok);
        a("acknowledged_at", ack);
        a("resolved_at", res);
        a("lifecycle_stage", lifecycle);
        const mKey = slug(monitorId || monitorName);
        if (mKey) sink.relKeys("alert", key, alertId, "raised_by", "monitor", mKey, monitorName || monitorId, r.locator, CONF.table);
        for (const m of `${monitorName}`.matchAll(DISPATCHER_ID_RE)) sink.relKeys("dispatcher", farmId(m[1]), farmId(m[1]), "alerted_by", "alert", key, alertId, r.locator, CONF.table);
        const host = monitorName.split(/\s+-\s+/).map((x) => x.trim()).find((x) => isHostname(x));
        if (host) sink.relKeys("website", hostKey(host), hostKey(host), "alerted_by", "alert", key, alertId, r.locator, CONF.table);
      }
    }
    return sink.claims;
  },
};
