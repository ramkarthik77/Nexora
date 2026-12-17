// Shared assessment contracts (spec §16): observed conditions per entity, kept separate from policy verdicts.
// certificates · edge · waf · monitoring · access · evidence
import { q, tx } from "../../db";
import { daysBetween, parseDate, referenceDate, yesNo } from "../normalize";
import type { EstateData, EntityRow } from "./data";

export interface Observation { entityId: string; contract: string; observed: Record<string, unknown>; claimIds: string[] }

const PROD = (v: unknown) => /prod|live/i.test(String(v ?? ""));
const truthy = (v: unknown) => v === true || yesNo(v) === true;

export function certBucket(days: number | null): string {
  if (days === null) return "unknown";
  if (days < 0) return "expired";
  if (days <= 30) return "0-30";
  if (days <= 60) return "31-60";
  return ">60";
}

function claimIds(d: EstateData, e: EntityRow, preds: string[]): string[] {
  return d.claimsOf(e.id).filter((c) => preds.includes(c.predicate)).map((c) => c.id);
}

export function computeObservations(d: EstateData): Observation[] {
  const ref = referenceDate();
  const out: Observation[] = [];
  // Certificates: expiry bucket relative to the reference date.
  for (const e of d.byType("certificate")) {
    const exp = parseDate(e.attributes.expiry);
    const days = exp ? daysBetween(exp.slice(0, 10), ref) : null;
    out.push({ entityId: e.id, contract: "certificates", observed: { bucket: certBucket(days), days, expiry: exp, reference_date: ref.toISOString().slice(0, 10), owner: e.attributes.owner ?? null, conflicting: e.verification_status === "conflicting" }, claimIds: claimIds(d, e, ["expiry", "owner"]) });
  }
  // WAF + edge coverage per website (publish / preview tiers are what visitors reach).
  for (const e of d.byType("website")) {
    const a = e.attributes;
    const cdn = d.out(e.id, "routes_through").some((x) => x.target.type === "cdn") || !!a.cdn;
    const wafRel = d.out(e.id, "protected_by").some((x) => x.target.type === "waf");
    const mode = a.waf_mode ? String(a.waf_mode) : wafRel ? "configured" : "unknown";
    const tier = /(^|[.-])preview([.-]|$)/.test(e.key) ? "preview" : /(^|[.-])author([.-]|$)/.test(e.key) ? "author" : "publish";
    out.push({ entityId: e.id, contract: "waf", observed: { mode, environment: a.environment ?? null, policy: a.waf_policy ?? null }, claimIds: claimIds(d, e, ["waf_mode", "waf_policy"]) });
    const waf = mode === "enforced" || mode === "monitoring_only" || mode === "configured" || wafRel;
    out.push({ entityId: e.id, contract: "edge", observed: { tier, cdn, waf, covered: cdn && waf, waf_mode: mode, tls_min: a.tls_min ?? null, origin_protection: a.origin_protection ?? null, environment: a.environment ?? null, production: PROD(a.environment) }, claimIds: claimIds(d, e, ["cdn", "waf_mode", "tls_min", "origin_protection"]) });
  }
  // Author / preview endpoints discovered in platform exports (domains named author-* / preview-*).
  for (const e of d.byType("domain")) {
    const tier = /^author[.-]/.test(e.key) ? "author" : /^preview[.-]/.test(e.key) ? "preview" : null;
    if (!tier) continue;
    const cdn = d.out(e.id, "routes_through").some((x) => x.target.type === "cdn");
    const waf = d.out(e.id, "protected_by").length > 0;
    out.push({ entityId: e.id, contract: "edge", observed: { tier, cdn, waf, covered: cdn && waf, ip_allowlist: e.attributes.ip_allowlist ?? null }, claimIds: [] });
  }
  // Monitoring lifecycle per monitor: configured → triggered → delivered → acknowledged → resolved.
  const RANK: Record<string, number> = { configured: 0, delivery_failed: 1, fired: 1, delivered: 2, resolved_unacknowledged: 2, acknowledged: 3, resolved: 4 };
  for (const m of d.byType("monitor")) {
    const alerts = d.inn(m.id, "raised_by").map((x) => x.source);
    let best: EntityRow | null = null;
    for (const a of alerts) if (!best || (RANK[a.attributes.lifecycle_stage] ?? 0) > (RANK[best.attributes.lifecycle_stage] ?? 0)) best = a;
    const failed = alerts.filter((a) => a.attributes.lifecycle_stage === "delivery_failed" || a.attributes.delivered === false);
    const stage = String(best?.attributes.lifecycle_stage ?? "configured");
    const lifecycle = stage === "delivery_failed" ? "fired" : stage === "resolved_unacknowledged" ? "delivered" : stage;
    const channels = [m.attributes.alert_channel ?? []].flat().map(String);
    const deadChannels = channels.filter((c) => {
      const ch = d.auxClaims("alert_channel").filter((x) => x.subject_key === c && x.predicate === "active");
      return ch.length && ch.every((x) => x.value === false);
    });
    out.push({ entityId: m.id, contract: "monitoring", observed: {
      lifecycle, enabled: m.attributes.enabled ?? null, alerts: alerts.length, delivery_failures: failed.length,
      acknowledged: alerts.filter((a) => a.attributes.acknowledged_at).length, resolved: alerts.filter((a) => a.attributes.resolved_at).length,
      channels, decommissioned_channels: deadChannels, last_route_test: m.attributes.last_route_test ?? null,
    }, claimIds: [...claimIds(d, m, ["alert_channel", "enabled"]), ...(best ? claimIds(d, best, ["lifecycle_stage"]) : [])] });
  }
  // Access: observed identities vs validated privileges.
  for (const e of [...d.byType("privileged_account"), ...d.byType("service_identity")]) {
    const a = e.attributes;
    const owner = a.owner ?? d.inn(e.id, "owns")[0]?.source.name ?? null;
    const last = parseDate(a.last_review ?? a.last_rotated);
    const age = last ? -daysBetween(last.slice(0, 10), ref) : null;
    out.push({ entityId: e.id, contract: "access", observed: {
      privileged: e.type === "privileged_account", mfa: e.type === "privileged_account" ? (a.mfa === undefined ? null : truthy(a.mfa)) : null,
      owner_present: !!owner, owner, validated: age !== null && age <= 365, last_validated: last, age_days: age,
      credential_exposed: !!a.credential_exposed_in_documents,
    }, claimIds: claimIds(d, e, ["mfa", "owner", "last_review", "last_rotated"]) });
  }
  // Evidence freshness / provenance for dated evidence on entities.
  const dated: [string, string][] = [["application", "last_recovery_test"], ["privileged_account", "last_review"], ["service_identity", "last_rotated"], ["monitor", "last_route_test"], ["repository", "last_commit"]];
  for (const [type, attr] of dated) {
    for (const e of d.byType(type)) {
      const v = parseDate(e.attributes[attr]);
      const cl = d.claimsOf(e.id, attr);
      const docs = [...new Set(cl.map((c) => d.docs.get(c.document_id)?.rel_path).filter(Boolean))];
      const age = v ? -daysBetween(v.slice(0, 10), ref) : null;
      if (v === null && type !== "application") continue;
      out.push({ entityId: e.id, contract: "evidence", observed: { attribute: attr, evidence_date: v, age_days: age, sources: docs, fresh: age !== null && age <= 365 }, claimIds: cl.map((c) => c.id) });
    }
  }
  return out;
}

/** Evaluate an observation against a policy's expected shape. */
export function evaluate(expected: Record<string, any>, o: Record<string, any>): "compliant" | "violation" | "unknown" {
  const checks: (boolean | null)[] = [];
  if (expected.bucket_not_in) checks.push(o.bucket === undefined || o.bucket === "unknown" ? null : !expected.bucket_not_in.includes(o.bucket));
  if (expected.mode_in) {
    if (o.environment !== undefined && o.environment !== null && !PROD(o.environment)) return "unknown"; // production policy
    checks.push(!o.mode || o.mode === "unknown" ? null : expected.mode_in.includes(o.mode));
  }
  if (expected.covered !== undefined) {
    if (o.tier === "author") return "unknown"; // policy targets publish / preview tiers
    checks.push(typeof o.covered === "boolean" ? o.covered === expected.covered : null);
  }
  if (expected.lifecycle_in) checks.push(o.lifecycle ? expected.lifecycle_in.includes(o.lifecycle) : null);
  if (expected.mfa !== undefined) { if (o.privileged === false) return "unknown"; checks.push(o.mfa === null || o.mfa === undefined ? null : o.mfa === expected.mfa); }
  if (expected.owner_present !== undefined) checks.push(typeof o.owner_present === "boolean" ? o.owner_present === expected.owner_present : null);
  if (expected.max_age_days !== undefined) checks.push(typeof o.age_days === "number" ? o.age_days <= expected.max_age_days : o.evidence_date === null ? false : null);
  if (!checks.length) return "unknown";
  if (checks.some((c) => c === false)) return "violation";
  if (checks.some((c) => c === null)) return "unknown";
  return "compliant";
}

/** Replace the workspace's observations with the current set and evaluate active policies. */
export async function persistObservations(workspaceId: string, obs: Observation[]) {
  return tx(async (c) => {
    const ids: string[] = [];
    for (let i = 0; i < obs.length; i += 500) {
      const chunk = obs.slice(i, i + 500);
      const rows = await q<{ id: string }>(
        `insert into observations(workspace_id, entity_id, contract, observed, claim_ids, observed_at)
         select $1, x.e, x.c, x.o, coalesce(x.ids, '{}')::uuid[], now()
           from jsonb_to_recordset($2::jsonb) as x(e uuid, c text, o jsonb, ids text[])
         on conflict (workspace_id, entity_id, contract) do update set observed = excluded.observed, claim_ids = excluded.claim_ids, observed_at = now()
         returning id`, [workspaceId, JSON.stringify(chunk.map((o) => ({ e: o.entityId, c: o.contract, o: o.observed, ids: o.claimIds })))], c);
      ids.push(...rows.map((r) => r.id));
    }
    // Observations no longer produced (entity gone stale / contract no longer applicable) are removed.
    await q(`delete from observations where workspace_id = $1 and id not in (select unnest($2::uuid[]))`, [workspaceId, ids], c);
    const policies = await q<{ id: string; contract: string; expected: any }>(`select id, contract, expected from control_policies where workspace_id = $1 and active`, [workspaceId], c);
    const all = await q<{ id: string; contract: string; observed: any }>(`select id, contract, observed from observations where workspace_id = $1`, [workspaceId], c);
    await q(`delete from policy_evaluations where workspace_id = $1`, [workspaceId], c);
    const evals: { p: string; o: string; v: string }[] = [];
    for (const p of policies) for (const o of all) if (o.contract === p.contract) evals.push({ p: p.id, o: o.id, v: evaluate(p.expected, o.observed) });
    for (let i = 0; i < evals.length; i += 1000) {
      await q(`insert into policy_evaluations(workspace_id, policy_id, observation_id, verdict)
               select $1, x.p, x.o, x.v from jsonb_to_recordset($2::jsonb) as x(p uuid, o uuid, v text)
               on conflict (policy_id, observation_id) do update set verdict = excluded.verdict, evaluated_at = now()`, [workspaceId, JSON.stringify(evals.slice(i, i + 1000))], c);
    }
    const byContract: Record<string, number> = {};
    for (const o of obs) byContract[o.contract] = (byContract[o.contract] ?? 0) + 1;
    const verdicts: Record<string, number> = {};
    for (const e of evals) verdicts[e.v] = (verdicts[e.v] ?? 0) + 1;
    return { observations: obs.length, by_contract: byContract, policy_evaluations: evals.length, verdicts };
  });
}
