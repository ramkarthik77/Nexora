import { q } from "../db";
import { OPEN_FINDING_SQL } from "../estate/common";
import { SEVERITY_RANK, type Severity } from "@/lib/domain";

export type PriorityKind = "finding" | "certificate" | "conflict" | "gap" | "recovery" | "review";

export interface PriorityItem {
  id: string; kind: PriorityKind; severity: Severity; title: string; detail: string; reason: string;
  href: string; score: number; dueAt?: string | null; entity?: { id: string; name: string; type: string } | null; ref?: string | null;
}

const DAY = 86_400_000;

/**
 * Ranked, actionable priority list derived from the database: critical/high findings past or near SLA,
 * expired/expiring certificates, open conflicts, evidence gaps, unverified recovery plans and pending review.
 */
export async function getPriorityActions(workspaceId: string, limit = 50): Promise<{ items: PriorityItem[]; counts: Record<PriorityKind, number> }> {
  const [findings, certs, conflicts, gaps, recovery, pending] = await Promise.all([
    q(`select f.id, f.ref, f.title, f.severity, f.status, f.sla_due_at, f.owner, f.domain,
              (select json_build_object('id', e.id, 'name', e.name, 'type', e.type) from finding_entities fe join entities e on e.id = fe.entity_id where fe.finding_id = f.id order by e.type = 'application' desc, e.name limit 1) as entity,
              (select count(*)::int from finding_entities fe where fe.finding_id = f.id) as entity_count
         from findings f where f.workspace_id = $1 and ${OPEN_FINDING_SQL("f")} and f.severity in ('critical','high')
        order by f.sla_due_at nulls last limit 200`, [workspaceId]),
    q(`select e.id, e.name, e.type, e.attributes, o.observed from observations o join entities e on e.id = o.entity_id
        where o.workspace_id = $1 and o.contract = 'certificates' and o.observed->>'bucket' in ('expired','0-30','31-60')`, [workspaceId]),
    q(`select c.id, c.attribute, c.values, c.subject_type, c.subject_key, c.created_at, array_length(c.claim_ids, 1) as claim_count,
              e.id as entity_id, e.name as entity_name, e.type as entity_type
         from conflicts c left join entities e on e.id = c.entity_id where c.workspace_id = $1 and c.status = 'open'`, [workspaceId]),
    q(`select g.id, g.gap_type, g.description, g.severity, g.created_at, e.id as entity_id, e.name as entity_name, e.type as entity_type
         from evidence_gaps g left join entities e on e.id = g.entity_id where g.workspace_id = $1 and g.status = 'open'`, [workspaceId]),
    q(`select e.id, e.name, e.type, e.verification_status, e.attributes from entities e
        where e.workspace_id = $1 and e.type = 'recovery_plan' and e.verification_status <> 'confirmed'`, [workspaceId]),
    q(`select count(*)::int as n from claims where workspace_id = $1 and status = 'proposed'`, [workspaceId]),
  ]);

  const now = Date.now();
  const items: PriorityItem[] = [];

  for (const f of findings) {
    const due = f.sla_due_at ? new Date(f.sla_due_at).getTime() : null;
    const daysLeft = due == null ? null : Math.round((due - now) / DAY);
    const overdue = daysLeft != null && daysLeft < 0;
    const reason = daysLeft == null ? "No remediation SLA recorded" : overdue ? `SLA breached ${-daysLeft}d ago` : `SLA due in ${daysLeft}d`;
    items.push({
      id: `finding:${f.id}`, kind: "finding", severity: f.severity, ref: f.ref, title: f.title,
      detail: [f.ref, f.domain && titleish(f.domain), f.entity_count > 1 ? `${f.entity_count} affected entities` : f.entity?.name, f.owner ? `Owner ${f.owner}` : "No owner"].filter(Boolean).join(" · "),
      reason, href: `/security/findings?finding=${f.id}`, dueAt: f.sla_due_at, entity: f.entity,
      score: SEVERITY_RANK[f.severity as Severity] * 20 + (overdue ? 30 : daysLeft != null && daysLeft <= 7 ? 15 : 0) + (f.owner ? 0 : 3),
    });
  }
  for (const c of certs) {
    const o = c.observed ?? {};
    const days = typeof o.days === "number" ? o.days : Number(o.days_remaining ?? o.daysRemaining ?? NaN);
    const bucket = String(o.bucket);
    const severity: Severity = bucket === "expired" ? "critical" : bucket === "0-30" ? "high" : "medium";
    items.push({
      id: `certificate:${c.id}`, kind: "certificate", severity, title: bucket === "expired" ? `Expired certificate: ${c.name}` : `Certificate expiring: ${c.name}`,
      detail: certDetail(o, c.attributes ?? {}),
      reason: Number.isFinite(days) ? (days < 0 ? `Expired ${-days}d ago` : `${days}d remaining`) : `Bucket ${bucket}`,
      href: `/estate/inventory?entity=${c.id}`, entity: { id: c.id, name: c.name, type: c.type },
      score: SEVERITY_RANK[severity] * 20 + (bucket === "expired" ? 35 : bucket === "0-30" ? 15 : 0),
    });
  }
  for (const c of conflicts) {
    const values = Array.isArray(c.values) ? c.values.map((v: unknown) => (typeof v === "object" && v && "value" in (v as any) ? (v as any).value : v)) : [];
    items.push({
      id: `conflict:${c.id}`, kind: "conflict", severity: "high", title: `Conflicting ${titleish(c.attribute)} for ${c.entity_name ?? c.subject_key}`,
      detail: values.slice(0, 3).map((v: unknown) => short(v)).join(" vs "), reason: `${c.claim_count ?? values.length} sources disagree`,
      href: `/overview/build?step=review&conflict=${c.id}`, entity: c.entity_id ? { id: c.entity_id, name: c.entity_name, type: c.entity_type } : null,
      score: SEVERITY_RANK.high * 20 - 4,
    });
  }
  for (const g of gaps) {
    const recovery = /recovery|backup|restor/.test(g.gap_type);
    items.push({
      id: `gap:${g.id}`, kind: recovery ? "recovery" : "gap", severity: g.severity, title: g.entity_name ? `${titleish(g.gap_type)}: ${g.entity_name}` : titleish(g.gap_type),
      detail: g.description, reason: recovery ? "Recovery readiness evidence missing" : "Evidence gap",
      href: g.entity_id ? `/estate/inventory?entity=${g.entity_id}` : `/estate/evidence?tab=gaps`,
      entity: g.entity_id ? { id: g.entity_id, name: g.entity_name, type: g.entity_type } : null,
      score: (SEVERITY_RANK[g.severity as Severity] ?? 3) * 20 - 8 + (recovery ? 4 : 0),
    });
  }
  for (const r of recovery) {
    if (items.some((i) => i.entity?.id === r.id && i.kind === "recovery")) continue;
    items.push({
      id: `recovery:${r.id}`, kind: "recovery", severity: "medium", title: `Unverified recovery plan: ${r.name}`,
      detail: r.attributes?.last_tested ? `Last tested ${r.attributes.last_tested}` : "No confirmed restoration test evidence",
      reason: `Verification status ${r.verification_status}`, href: `/estate/inventory?entity=${r.id}`, entity: { id: r.id, name: r.name, type: r.type },
      score: SEVERITY_RANK.medium * 20 - 2,
    });
  }
  const pendingN = pending[0]?.n ?? 0;
  if (pendingN > 0) {
    items.push({
      id: "review:claims", kind: "review", severity: "medium", title: `${pendingN} proposed claim${pendingN === 1 ? "" : "s"} awaiting review`,
      detail: "Confirm or reject extracted information so it becomes verified estate intelligence.", reason: "Human review required",
      href: "/overview/build?step=review", score: SEVERITY_RANK.medium * 20 - 10,
    });
  }
  items.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const counts = { finding: 0, certificate: 0, conflict: 0, gap: 0, recovery: 0, review: 0 } as Record<PriorityKind, number>;
  for (const i of items) counts[i.kind] += i.kind === "review" ? pendingN : 1;
  return { items: items.slice(0, limit), counts };
}

const titleish = (s: string) => String(s ?? "").replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
function short(v: unknown) { const s = typeof v === "string" ? v : JSON.stringify(v); return s.length > 40 ? s.slice(0, 39) + "…" : s; }

function certDetail(o: Record<string, any>, a: Record<string, any>) {
  const exp = o.expires_at ?? o.expiresAt ?? o.not_after ?? a.expires ?? a.expires_at ?? a.not_after ?? a.expiry ?? a.valid_to ?? null;
  const owner = o.owner ?? a.owner ?? null;
  const issuer = a.issuer ?? null;
  return [exp ? `Expires ${String(exp).slice(0, 10)}` : null, owner ? `Owner ${owner}` : "No owner recorded", issuer].filter(Boolean).join(" · ");
}
