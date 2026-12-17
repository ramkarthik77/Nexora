import { q } from "../db";
import { loadEntityRefs, type SourceRef } from "../security/evidence";
import { loadGraph, neighbours, type EstateGraph, type GNode } from "./graph";

export interface ReadinessFactor { id: string; label: string; points: number; max: number; status: "met" | "partial" | "missing"; detail: string; entityId?: string | null; evidence?: SourceRef | null }
export interface AppReadiness {
  id: string; name: string; key: string; score: number; grade: "ready" | "at_risk" | "not_ready";
  plan: { id: string; name: string } | null; rto: string | null; rpo: string | null;
  lastRestoreTest: string | null; restoreAgeDays: number | null; restoreFreshness: "fresh" | "aging" | "stale" | "unknown";
  runbooks: { id: string; name: string }[]; monitors: { id: string; name: string; stage: string | null }[]; backups: { id: string; name: string }[];
  factors: ReadinessFactor[]; gaps: { type: string; description: string; severity: string }[];
}

const attrOf = (nodes: (GNode | undefined)[], re: RegExp): string | null => {
  for (const n of nodes) {
    if (!n) continue;
    for (const [k, v] of Object.entries(n.attributes ?? {})) if (re.test(k) && v != null && String(v).trim() && typeof v !== "object") return String(v);
  }
  return null;
};

function parseDate(s: string | null): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

const WEIGHTS = { plan: 25, objectives: 15, restore: 20, runbook: 15, monitoring: 10, alerts: 5, backup: 10 } as const;

/** Recovery readiness for one application, computed from estate records only (no invented data). */
export function assessApplication(g: EstateGraph, app: GNode, monitorStages: Map<string, string>, refs: Map<string, SourceRef[]>, gaps: any[], now = new Date()): AppReadiness {
  const direct = neighbours(g, app.id);
  // Websites/tiers of the application contribute monitoring coverage.
  const relatedIds = new Set<string>([app.id, ...direct.filter((n) => ["website", "domain", "aem_tier"].includes(n.node.type)).map((n) => n.node.id)]);
  const near = [...relatedIds].flatMap((id) => neighbours(g, id));
  const uniq = (list: { node: GNode }[], types: string[]) => [...new Map(list.filter((n) => types.includes(n.node.type)).map((n) => [n.node.id, n.node])).values()];
  const plans = uniq(direct, ["recovery_plan"]);
  const runbooks = uniq(direct, ["runbook"]);
  const backups = uniq([...direct, ...plans.flatMap((p) => neighbours(g, p.id))], ["backup"]);
  const monitors = uniq(near, ["monitor", "alert"]);
  const plan = plans[0] ?? null;
  const src = [plan ?? undefined, app];
  const rto = attrOf(src, /(^|_)rto($|_)|recovery_time/i);
  const rpo = attrOf(src, /(^|_)rpo($|_)|recovery_point/i);
  const lastTestRaw = attrOf(src, /restore.*(test|date)|last_(restore|test|tested)|tested_(on|at)|test_date/i);
  const lastTest = parseDate(lastTestRaw);
  const age = lastTest ? Math.floor((now.getTime() - lastTest.getTime()) / 86400_000) : null;
  const freshness = age == null ? "unknown" : age <= 180 ? "fresh" : age <= 365 ? "aging" : "stale";
  const backupAttr = attrOf(src, /backup/i);
  const ref = (id?: string | null) => (id ? refs.get(id)?.[0] ?? null : null);

  const factors: ReadinessFactor[] = [];
  factors.push(plan
    ? { id: "plan", label: "Recovery plan", points: WEIGHTS.plan, max: WEIGHTS.plan, status: "met", detail: `${plan.name}${plans.length > 1 ? ` (+${plans.length - 1} more)` : ""}`, entityId: plan.id, evidence: ref(plan.id) }
    : { id: "plan", label: "Recovery plan", points: 0, max: WEIGHTS.plan, status: "missing", detail: "No recovery plan is linked to this application." });
  const objPts = (rto ? WEIGHTS.objectives / 2 : 0) + (rpo ? WEIGHTS.objectives / 2 : 0);
  factors.push({ id: "objectives", label: "RTO / RPO", points: objPts, max: WEIGHTS.objectives, status: objPts === WEIGHTS.objectives ? "met" : objPts ? "partial" : "missing",
    detail: rto || rpo ? `RTO ${rto ?? "not documented"} · RPO ${rpo ?? "not documented"}` : "No recovery time or recovery point objective is documented.", entityId: plan?.id ?? app.id, evidence: ref(plan?.id) });
  factors.push({ id: "restore", label: "Restore test", points: freshness === "fresh" ? WEIGHTS.restore : freshness === "aging" ? WEIGHTS.restore / 2 : freshness === "stale" ? WEIGHTS.restore / 4 : 0, max: WEIGHTS.restore,
    status: freshness === "fresh" ? "met" : freshness === "unknown" ? "missing" : "partial",
    detail: lastTest ? `Last restore test ${lastTest.toISOString().slice(0, 10)} (${age} days ago${freshness === "stale" ? ", older than 12 months" : freshness === "aging" ? ", older than 6 months" : ""}).` : lastTestRaw ? `Restore test recorded as “${lastTestRaw}”, which is not a date.` : "No restore test is recorded.",
    entityId: plan?.id ?? null, evidence: ref(plan?.id) });
  factors.push(runbooks.length
    ? { id: "runbook", label: "Runbook coverage", points: WEIGHTS.runbook, max: WEIGHTS.runbook, status: "met", detail: runbooks.map((r) => r.name).join(", "), entityId: runbooks[0].id, evidence: ref(runbooks[0].id) }
    : { id: "runbook", label: "Runbook coverage", points: 0, max: WEIGHTS.runbook, status: "missing", detail: "No incident runbook is linked." });
  factors.push(monitors.length
    ? { id: "monitoring", label: "Monitoring", points: WEIGHTS.monitoring, max: WEIGHTS.monitoring, status: "met", detail: `${monitors.length} monitor(s): ${monitors.slice(0, 3).map((m) => m.name).join(", ")}`, entityId: monitors[0].id, evidence: ref(monitors[0].id) }
    : { id: "monitoring", label: "Monitoring", points: 0, max: WEIGHTS.monitoring, status: "missing", detail: "No monitor covers the application or its websites." });
  const delivered = monitors.filter((m) => ["delivered", "acknowledged", "resolved"].includes(monitorStages.get(m.id) ?? ""));
  factors.push({ id: "alerts", label: "Alert delivery evidence", points: delivered.length ? WEIGHTS.alerts : 0, max: WEIGHTS.alerts, status: delivered.length ? "met" : "missing",
    detail: delivered.length ? `${delivered.length} monitor(s) with delivered alert evidence.` : monitors.length ? "Monitors exist but no alert delivery evidence was found." : "No monitors, so no alert delivery evidence.", entityId: delivered[0]?.id ?? null });
  factors.push(backups.length || backupAttr
    ? { id: "backup", label: "Backup evidence", points: WEIGHTS.backup, max: WEIGHTS.backup, status: "met", detail: backups.length ? backups.map((b) => b.name).join(", ") : `Documented: ${backupAttr}`, entityId: backups[0]?.id ?? plan?.id ?? null, evidence: ref(backups[0]?.id ?? plan?.id) }
    : { id: "backup", label: "Backup evidence", points: 0, max: WEIGHTS.backup, status: "missing", detail: "No backup evidence is linked." });

  const score = Math.round(factors.reduce((s, f) => s + f.points, 0));
  return {
    id: app.id, name: app.name, key: app.key, score, grade: score >= 75 ? "ready" : score >= 45 ? "at_risk" : "not_ready",
    plan: plan ? { id: plan.id, name: plan.name } : null, rto, rpo, lastRestoreTest: lastTest ? lastTest.toISOString().slice(0, 10) : null, restoreAgeDays: age, restoreFreshness: freshness,
    runbooks: runbooks.map((r) => ({ id: r.id, name: r.name })), monitors: monitors.map((m) => ({ id: m.id, name: m.name, stage: monitorStages.get(m.id) ?? null })), backups: backups.map((b) => ({ id: b.id, name: b.name })),
    factors, gaps: gaps.filter((x) => x.entity_id === app.id).map((x) => ({ type: x.gap_type, description: x.description, severity: x.severity })),
  };
}

export async function getRecoveryReadiness(workspaceId: string) {
  const g = await loadGraph(workspaceId);
  const apps = [...g.nodes.values()].filter((n) => n.type === "application").sort((a, b) => a.name.localeCompare(b.name));
  const [obs, gaps] = await Promise.all([
    q(`select entity_id, observed from observations where workspace_id = $1 and contract = 'monitoring'`, [workspaceId]),
    q(`select entity_id, gap_type, description, severity from evidence_gaps where workspace_id = $1 and status = 'open' and entity_id is not null`, [workspaceId]),
  ]);
  const stages = new Map(obs.map((o) => [o.entity_id, String(o.observed?.lifecycle ?? o.observed?.stage ?? o.observed?.state ?? "")]));
  const evidenceIds = [...g.nodes.values()].filter((n) => ["recovery_plan", "runbook", "backup", "monitor", "alert"].includes(n.type)).map((n) => n.id);
  const refs = await loadEntityRefs(workspaceId, evidenceIds, 1);
  const rows = apps.map((a) => assessApplication(g, a, stages, refs, gaps));
  const avg = rows.length ? Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length) : null;
  return {
    applications: rows,
    summary: {
      total: rows.length, average: avg,
      ready: rows.filter((r) => r.grade === "ready").length, atRisk: rows.filter((r) => r.grade === "at_risk").length, notReady: rows.filter((r) => r.grade === "not_ready").length,
      withoutPlan: rows.filter((r) => !r.plan).length, staleRestore: rows.filter((r) => r.restoreFreshness === "stale" || r.restoreFreshness === "unknown").length,
    },
    weights: WEIGHTS,
  };
}
