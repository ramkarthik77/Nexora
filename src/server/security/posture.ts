import { q } from "../db";
import { SEVERITIES, CERT_BUCKETS, WAF_MODES } from "@/lib/domain";
import { SECURITY_DOMAINS, ACTIVE_FINDING_STATUSES, domainForFinding, domainLabel } from "@/lib/security-domains";
import { slaState } from "./findings";

/** Normalize a certificate observation to one of the §16 buckets. */
export function certBucket(o: any): (typeof CERT_BUCKETS)[number] {
  const b = String(o?.bucket ?? "").toLowerCase().replace(/\s/g, "");
  const map: Record<string, (typeof CERT_BUCKETS)[number]> = { expired: "expired", "0-30": "0-30", "0–30": "0-30", "31-60": "31-60", "31–60": "31-60", ">60": ">60", "60+": ">60", beyond60: ">60", unknown: "unknown" };
  if (map[b]) return map[b];
  const days = typeof o?.days === "number" ? o.days : typeof o?.days_remaining === "number" ? o.days_remaining : null;
  if (days == null) return "unknown";
  if (days < 0) return "expired";
  if (days <= 30) return "0-30";
  if (days <= 60) return "31-60";
  return ">60";
}

export function wafMode(o: any): (typeof WAF_MODES)[number] {
  const m = String(o?.mode ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (m === "enforced" || m === "block" || m === "blocking" || m === "enforcing") return "enforced";
  if (m === "monitoring_only" || m === "monitor" || m === "detect" || m === "detection" || m === "monitoring" || m === "count") return "monitoring_only";
  if (m === "configured") return "configured";
  return "unknown";
}

export const MONITORING_LIFECYCLE = ["configured", "triggered", "delivered", "acknowledged", "resolved", "unknown"] as const;
export function monitoringStage(o: any): (typeof MONITORING_LIFECYCLE)[number] {
  const v = String(o?.lifecycle ?? o?.stage ?? o?.state ?? "").toLowerCase();
  return (MONITORING_LIFECYCLE as readonly string[]).includes(v) ? (v as any) : v === "alerting" || v === "fired" ? "triggered" : "unknown";
}

const FRESH_BUCKETS = ["≤90 days", "91–365 days", ">365 days", "unknown"] as const;
function freshness(o: any): (typeof FRESH_BUCKETS)[number] {
  const age = typeof o?.age_days === "number" ? o.age_days : null;
  if (age == null) return "unknown";
  if (age <= 90) return "≤90 days";
  if (age <= 365) return "91–365 days";
  return ">365 days";
}

const TIERS = ["author", "publish", "preview"] as const;
function tierOf(o: any, e: any): (typeof TIERS)[number] | null {
  const raw = String(o?.tier ?? e.attributes?.tier ?? e.key ?? e.name ?? "").toLowerCase();
  return TIERS.find((t) => raw.includes(t)) ?? null;
}
const bool = (v: unknown): boolean | null => (v === true || v === "true" || v === "yes" ? true : v === false || v === "false" || v === "no" ? false : null);

function countBy<T extends string>(keys: readonly T[], values: T[]): Record<T, number> {
  const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<T, number>;
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

export async function getPosture(workspaceId: string) {
  const [findings, observations, verdicts, entityCounts, claimCounts, gaps, runs] = await Promise.all([
    q(`select id, ref, title, domain, severity, source_kind, status, sla_due_at, owner from findings where workspace_id = $1 and duplicate_of is null`, [workspaceId]),
    q(`select o.id, o.contract, o.observed, o.observed_at, o.claim_ids, e.id as entity_id, e.name, e.type, e.key, e.attributes
         from observations o join entities e on e.id = o.entity_id and e.workspace_id = o.workspace_id where o.workspace_id = $1 order by e.name`, [workspaceId]),
    q(`select p.id, p.key, p.version, p.name, p.contract, p.severity, p.active,
              count(pe.*) filter (where pe.verdict = 'compliant')::int as compliant,
              count(pe.*) filter (where pe.verdict = 'violation')::int as violation,
              count(pe.*) filter (where pe.verdict not in ('compliant','violation'))::int as unknown,
              max(pe.evaluated_at) as evaluated_at
         from control_policies p left join policy_evaluations pe on pe.policy_id = p.id and pe.workspace_id = p.workspace_id
        where p.workspace_id = $1 and p.active
        group by p.id order by p.contract, p.key, p.version desc`, [workspaceId]),
    q(`select type, count(*)::int n from entities where workspace_id = $1 group by type`, [workspaceId]),
    q(`select capability, count(*)::int n from claims where workspace_id = $1 and status <> 'rejected' group by capability`, [workspaceId]),
    q(`select count(*)::int n from evidence_gaps where workspace_id = $1 and status = 'open'`, [workspaceId]),
    q(`select id, status, finished_at from pipeline_runs where workspace_id = $1 order by created_at desc limit 1`, [workspaceId]),
  ]);

  const now = new Date();
  const active = findings.filter((f) => (ACTIVE_FINDING_STATUSES as readonly string[]).includes(f.status));
  const withSla = active.map((f) => ({ ...f, sla_state: slaState(f, now) }));
  const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, active.filter((f) => f.severity === s).length]));
  const bySource: Record<string, Record<string, number>> = {};
  for (const f of active) {
    bySource[f.source_kind] ??= Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
    bySource[f.source_kind][f.severity]++;
  }
  const byStatus: Record<string, number> = {};
  for (const f of findings) byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
  const byDomain: Record<string, { label: string; count: number; bySeverity: Record<string, number> }> = {};
  for (const f of active) {
    const d = domainForFinding(f.domain)?.id ?? f.domain;
    byDomain[d] ??= { label: domainForFinding(f.domain)?.label ?? domainLabel(f.domain), count: 0, bySeverity: Object.fromEntries(SEVERITIES.map((s) => [s, 0])) };
    byDomain[d].count++;
    byDomain[d].bySeverity[f.severity]++;
  }
  const sevRank = (s: string) => SEVERITIES.length - SEVERITIES.indexOf(s as any);
  const overdue = withSla.filter((f) => f.sla_state === "overdue").sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || +new Date(a.sla_due_at) - +new Date(b.sla_due_at));
  const atRisk = withSla.filter((f) => f.sla_state === "at_risk");

  // ── Shared assessment contract observations (spec §16) — observed conditions only, no verdicts here.
  const byContract = (c: string) => observations.filter((o) => o.contract === c);
  const certs = byContract("certificates").map((o) => ({ entityId: o.entity_id, name: o.name, bucket: certBucket(o.observed), days: o.observed?.days ?? o.observed?.days_remaining ?? null, observedAt: o.observed_at, conflicting: !!o.observed?.conflicting }));
  const wafs = byContract("waf").map((o) => ({ entityId: o.entity_id, name: o.name, mode: wafMode(o.observed), environment: o.observed?.environment ?? o.attributes?.environment ?? null }));
  const edge = byContract("edge").map((o) => ({ entityId: o.entity_id, name: o.name, tier: tierOf(o.observed, o), cdn: bool(o.observed?.cdn), waf: bool(o.observed?.waf), covered: bool(o.observed?.covered) }));
  const monitors = byContract("monitoring").map((o) => ({ entityId: o.entity_id, name: o.name, stage: monitoringStage(o.observed) }));
  const access = byContract("access").map((o) => ({ entityId: o.entity_id, name: o.name, type: o.type, privileged: bool(o.observed?.privileged) ?? o.type === "privileged_account", mfa: bool(o.observed?.mfa), ownerPresent: bool(o.observed?.owner_present), validated: bool(o.observed?.validated) }));
  const evidence = byContract("evidence").map((o) => ({ entityId: o.entity_id, name: o.name, freshness: freshness(o.observed), ageDays: o.observed?.age_days ?? null }));

  const edgeTiers = TIERS.map((tier) => {
    const rows = edge.filter((e) => e.tier === tier);
    return { tier, total: rows.length, covered: rows.filter((r) => r.covered === true).length, notCovered: rows.filter((r) => r.covered === false).length, unknown: rows.filter((r) => r.covered === null).length };
  });

  const contracts = {
    certificates: { total: certs.length, buckets: countBy(CERT_BUCKETS, certs.map((c) => c.bucket)), items: certs },
    edge: { total: edge.length, tiers: edgeTiers, items: edge },
    waf: { total: wafs.length, modes: countBy(WAF_MODES, wafs.map((w) => w.mode)), items: wafs },
    monitoring: { total: monitors.length, stages: countBy(MONITORING_LIFECYCLE, monitors.map((m) => m.stage)), items: monitors },
    access: {
      total: access.length,
      privileged: access.filter((a) => a.privileged).length,
      mfa: { yes: access.filter((a) => a.mfa === true).length, no: access.filter((a) => a.mfa === false).length, unknown: access.filter((a) => a.mfa === null).length },
      ownerMissing: access.filter((a) => a.ownerPresent === false).length,
      validated: access.filter((a) => a.validated === true).length,
      items: access,
    },
    evidence: { total: evidence.length, freshness: countBy(FRESH_BUCKETS, evidence.map((e) => e.freshness)), items: evidence },
  };

  // ── Domain cards: evidence present vs unknown for each §12 analysis domain.
  const entityN = new Map(entityCounts.map((r) => [r.type, r.n]));
  const claimN = new Map(claimCounts.map((r) => [r.capability, r.n]));
  const domains = SECURITY_DOMAINS.map((d) => {
    const domFindings = active.filter((f) => domainForFinding(f.domain)?.id === d.id);
    const entities = d.entityTypes.map((t) => ({ type: t, count: entityN.get(t) ?? 0 }));
    const obs = d.contracts.reduce((n, c) => n + byContract(c).length, 0);
    const claims = d.capabilities.reduce((n, c) => n + (claimN.get(c) ?? 0), 0);
    const unknowns: string[] = [];
    if (!d.entityTypes.length && !d.contracts.length && !d.capabilities.length && !domFindings.length) unknowns.push("No ingested source describes this domain yet.");
    for (const e of entities) if (e.count === 0) unknowns.push(`No ${e.type.replace(/_/g, " ")} records discovered.`);
    if (d.contracts.length && obs === 0) unknowns.push(`No ${d.contracts.join("/")} observations recorded.`);
    if (d.id === "certificates" && contracts.certificates.buckets.unknown) unknowns.push(`${contracts.certificates.buckets.unknown} certificate(s) without a known expiry.`);
    if (d.id === "waf" && contracts.waf.modes.unknown) unknowns.push(`${contracts.waf.modes.unknown} WAF(s) with unknown enforcement mode.`);
    if (d.id === "monitoring" && contracts.monitoring.stages.unknown) unknowns.push(`${contracts.monitoring.stages.unknown} monitor(s) without alert lifecycle evidence.`);
    if (d.id === "identity" && contracts.access.mfa.unknown) unknowns.push(`${contracts.access.mfa.unknown} identit${contracts.access.mfa.unknown === 1 ? "y" : "ies"} with unknown MFA state.`);
    const evidenceCount = entities.reduce((n, e) => n + e.count, 0) + obs + claims + domFindings.length;
    const worst = SEVERITIES.find((s) => domFindings.some((f) => f.severity === s)) ?? null;
    return {
      id: d.id, label: d.label, analysis: d.analysis, entities, observations: obs, claims,
      openFindings: domFindings.length, worstSeverity: worst,
      coverage: evidenceCount === 0 ? "unknown" : unknowns.length ? "partial" : "evidenced",
      unknowns,
    };
  });

  return {
    lastRun: runs[0] ?? null,
    findings: {
      total: findings.length, active: active.length, bySeverity, bySource, byStatus, byDomain,
      sla: { overdue: overdue.length, atRisk: atRisk.length, onTrack: withSla.filter((f) => f.sla_state === "on_track").length, noSla: withSla.filter((f) => f.sla_state === "no_sla").length,
        overdueItems: overdue.slice(0, 8).map((f) => ({ id: f.id, ref: f.ref, title: f.title, severity: f.severity, sla_due_at: f.sla_due_at, owner: f.owner })) },
    },
    contracts,
    policies: verdicts,
    domains,
    openGaps: gaps[0]?.n ?? 0,
  };
}
