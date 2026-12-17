// Dynamic remediation roadmap (spec §19). Generated from confirmed findings, proposed risks, technical debt, open
// evidence gaps, business impact (application criticality) and remediation SLAs. Critical risks and SLAs always
// override quarterly planning. Persisted in roadmap_items (upsert by source; items whose source closed are removed).
import { q, tx } from "../db";
import { audit } from "../audit";
import { SEVERITIES, SEVERITY_SLA_DAYS, type Severity } from "@/lib/domain";

export const PHASES = ["immediate", "q1", "q2", "q3", "q4"] as const;
export type Phase = (typeof PHASES)[number];
export const THEMES = ["Critical remediation", "Security foundations", "Engineering improvements", "Operational resilience", "Continuous improvement"] as const;
export type Theme = (typeof THEMES)[number];

export function planYear(): number { return Number(process.env.NEXORA_ROADMAP_YEAR ?? 2027); }

export function phaseWindows(year = planYear()) {
  const d = (m: number, day: number) => new Date(Date.UTC(year, m, day, 23, 59, 59));
  const q1Start = new Date(Date.UTC(year, 0, 1));
  return {
    immediate: { label: "Immediate", theme: THEMES[0], start: null as Date | null, end: new Date(q1Start.getTime() - 1000) },
    q1: { label: `Q1 ${year}`, theme: THEMES[1], start: q1Start, end: d(2, 31) },
    q2: { label: `Q2 ${year}`, theme: THEMES[2], start: new Date(Date.UTC(year, 3, 1)), end: d(5, 30) },
    q3: { label: `Q3 ${year}`, theme: THEMES[3], start: new Date(Date.UTC(year, 6, 1)), end: d(8, 30) },
    q4: { label: `Q4 ${year}`, theme: THEMES[4], start: new Date(Date.UTC(year, 9, 1)), end: d(11, 31) },
  } satisfies Record<Phase, { label: string; theme: Theme; start: Date | null; end: Date }>;
}

const THEME_PHASE: Record<Theme, Phase> = {
  "Critical remediation": "immediate", "Security foundations": "q1", "Engineering improvements": "q2", "Operational resilience": "q3", "Continuous improvement": "q4",
};

/** Map an item's domain/area to a roadmap theme. */
export function themeForDomain(domain: string | null | undefined): Theme {
  const d = (domain ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (/(access|identity|privileg|waf|edge|cdn|dispatcher|certif|secret|crypt|pqc|content_sec|dns|tls|integration|auth|exposure|origin|drift|configuration)/.test(d)) return "Security foundations";
  if (/(depend|library|supply|code|performance|test|ci_?cd|pipeline|build|aem_app|application|java|npm|maven|quality)/.test(d)) return "Engineering improvements";
  if (/(monitor|alert|resilien|backup|recover|incident|reliab|response|runbook|continuity|availability)/.test(d)) return "Operational resilience";
  return "Continuous improvement";
}

const SEV_BASE: Record<Severity, number> = { critical: 60, high: 45, medium: 30, low: 15, info: 5 };
const asSeverity = (s: string | null | undefined): Severity => ((SEVERITIES as readonly string[]).includes(String(s)) ? (s as Severity) : "medium");

function criticalityRank(attrs: any): number {
  const v = String(attrs?.criticality ?? attrs?.business_criticality ?? attrs?.tier ?? "").toLowerCase();
  if (/(critical|tier ?0|tier ?1|^1$|high|mission)/.test(v)) return 3;
  if (/(medium|tier ?2|^2$|moderate)/.test(v)) return 2;
  if (/(low|tier ?3|^3$)/.test(v)) return 1;
  return 0;
}

export interface PlannedItem {
  phase: Phase; theme: Theme; title: string; owner: string | null; targetDate: string; acceptanceCriteria: string;
  sourceType: "finding" | "tech_debt" | "gap"; sourceId: string; sourceRef: string; priorityScore: number; rationale: string;
  domain: string; severity: Severity; slaDueAt: string | null; overrideReason: string | null;
  details: { status: string; entities: { id: string; name: string; type: string }[]; businessImpact: string | null; confidence?: number };
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

function phaseForDate(date: Date, year: number): Phase {
  const w = phaseWindows(year);
  if (date <= w.immediate.end) return "immediate";
  for (const p of ["q1", "q2", "q3", "q4"] as const) if (date <= w[p].end) return p;
  return "q4";
}

/** Decide phase/theme/target applying the override rules. Exported for unit tests. */
export function schedule(input: { severity: Severity; domain: string; slaDueAt: Date | null; now?: Date; year?: number }) {
  const year = input.year ?? planYear();
  const now = input.now ?? new Date();
  const w = phaseWindows(year);
  const theme = themeForDomain(input.domain);
  let phase: Phase = THEME_PHASE[theme];
  let overrideReason: string | null = null;
  let target: Date = w[phase].end;
  if (input.severity === "critical") {
    phase = "immediate"; overrideReason = "Critical risk overrides quarterly planning.";
  } else if (input.severity === "high" && phase !== "immediate" && phase !== "q1") {
    phase = "q1"; overrideReason = "High severity is scheduled no later than Q1.";
  }
  if (input.slaDueAt) {
    const slaPhase = phaseForDate(input.slaDueAt < now ? now : input.slaDueAt, year);
    if (input.slaDueAt < now) { phase = "immediate"; overrideReason = `Remediation SLA overdue since ${isoDate(input.slaDueAt)}.`; }
    else if (PHASES.indexOf(slaPhase) < PHASES.indexOf(phase)) { overrideReason = `Remediation SLA due ${isoDate(input.slaDueAt)} overrides ${w[phase].label} planning.`; phase = slaPhase; }
    target = input.slaDueAt < now ? new Date(now.getTime() + 7 * 864e5) : input.slaDueAt;
  }
  if (phase === "immediate" && !input.slaDueAt) target = new Date(Math.max(now.getTime() + 7 * 864e5, 0));
  if (target > w[phase].end && phase !== "immediate") target = w[phase].end;
  const finalTheme: Theme = phase === "immediate" && input.severity === "critical" ? "Critical remediation" : theme;
  return { phase, theme: finalTheme, overrideReason, targetDate: isoDate(target) };
}

/** Build the plan from current records (pure read). */
export async function planRoadmap(workspaceId: string, now = new Date()): Promise<PlannedItem[]> {
  const year = planYear();
  const [findings, debts, gaps] = await Promise.all([
    q<any>(`select f.id, f.ref, f.title, f.domain, f.severity, f.status, f.source_kind, f.confidence, f.owner, f.remediation, f.sla_due_at, f.first_seen_at,
        coalesce((select json_agg(json_build_object('id', e.id, 'name', e.name, 'type', e.type, 'attributes', e.attributes)) from finding_entities fe join entities e on e.id = fe.entity_id and e.workspace_id = $1 where fe.finding_id = f.id), '[]') as entities,
        (select max(coalesce(a.attributes->>'criticality', a.attributes->>'business_criticality', a.attributes->>'tier')) from finding_entities fe
           join relationships r on r.workspace_id = $1 and (r.source_id = fe.entity_id or r.target_id = fe.entity_id)
           join entities a on a.workspace_id = $1 and a.type = 'application' and a.id in (r.source_id, r.target_id)
          where fe.finding_id = f.id) as related_app_criticality
       from findings f where f.workspace_id = $1 and f.duplicate_of is null and f.status in ('discovered','reviewed','confirmed')`, [workspaceId]),
    q<any>(`select t.*, e.id as e_id, e.name as e_name, e.type as e_type, e.attributes as e_attrs from tech_debt t left join entities e on e.id = t.entity_id and e.workspace_id = $1
       where t.workspace_id = $1 and t.status in ('open','planned','in_progress')`, [workspaceId]),
    q<any>(`select g.*, e.id as e_id, e.name as e_name, e.type as e_type, e.attributes as e_attrs from evidence_gaps g left join entities e on e.id = g.entity_id and e.workspace_id = $1
       where g.workspace_id = $1 and g.status = 'open'`, [workspaceId]),
  ]);
  const items: PlannedItem[] = [];
  const ownerOf = (attrs: any) => (attrs?.owner ?? attrs?.technical_owner ?? attrs?.business_owner ?? null) as string | null;

  for (const f of findings) {
    const severity = asSeverity(f.severity);
    const sla = f.sla_due_at ? new Date(f.sla_due_at) : new Date(new Date(f.first_seen_at).getTime() + SEVERITY_SLA_DAYS[severity] * 864e5);
    const ents = (f.entities as any[]).map((e) => ({ id: e.id, name: e.name, type: e.type, attributes: e.attributes }));
    const crit = Math.max(0, criticalityRank({ criticality: f.related_app_criticality }), ...ents.map((e) => criticalityRank(e.attributes)));
    const s = schedule({ severity, domain: f.domain, slaDueAt: sla, now, year });
    const confirmed = f.status === "confirmed" || f.source_kind === "verified";
    const daysToSla = Math.round((sla.getTime() - now.getTime()) / 864e5);
    const urgency = daysToSla < 0 ? 20 : daysToSla <= 30 ? 12 : daysToSla <= 90 ? 6 : 0;
    const reach = Math.min(ents.length, 10);
    const score = Math.round((SEV_BASE[severity] + (confirmed ? 10 : 0) + crit * 5 + urgency + reach) * (0.6 + 0.4 * Number(f.confidence ?? 0.7)) * 10) / 10;
    items.push({
      ...s, title: `${f.ref}: ${f.title}`, owner: f.owner ?? ents.map((e) => ownerOf(e.attributes)).find(Boolean) ?? null,
      acceptanceCriteria: `${f.remediation ? `${String(f.remediation).replace(/\.?\s*$/, ".")} ` : ""}Remediation evidence attached and ${f.ref} verified as Validated${severity === "critical" || severity === "high" ? " with regression evidence (required before closing Critical/High findings)" : ""}.`,
      sourceType: "finding", sourceId: f.id, sourceRef: f.ref, priorityScore: score,
      rationale: [`${severity} severity (${SEV_BASE[severity]})`, confirmed ? "confirmed finding (+10)" : `${f.status} ${f.source_kind.replace(/_/g, " ")} risk`, crit ? `business criticality ${crit}/3 (+${crit * 5})` : null,
        urgency ? (daysToSla < 0 ? `SLA overdue by ${-daysToSla}d (+${urgency})` : `SLA due in ${daysToSla}d (+${urgency})`) : null, reach ? `${reach} affected entit${reach === 1 ? "y" : "ies"} (+${reach})` : null,
        `confidence ${Math.round(Number(f.confidence ?? 0.7) * 100)}%`].filter(Boolean).join(" · "),
      domain: f.domain, severity, slaDueAt: sla.toISOString(),
      details: { status: f.status, entities: ents.map(({ id, name, type }) => ({ id, name, type })), businessImpact: crit ? ["", "low", "medium", "high"][crit] + " business criticality" : null, confidence: Number(f.confidence) },
    });
  }

  for (const t of debts) {
    const severity = asSeverity(t.priority);
    const s = schedule({ severity, domain: t.area, slaDueAt: null, now, year });
    const crit = criticalityRank(t.e_attrs) || criticalityRank({ criticality: t.business_impact });
    const deps = (t.depends_on ?? []).length;
    const score = Math.round((SEV_BASE[severity] * 0.85 + crit * 5 + (t.status === "in_progress" ? 5 : 0) - deps * 2) * 10) / 10;
    items.push({
      ...s, title: `${t.ref}: ${t.title}`, owner: t.owner ?? ownerOf(t.e_attrs),
      acceptanceCriteria: t.acceptance_criteria?.trim() || `${t.ref} delivered and verified by its owner; register status set to Done with evidence of the change.`,
      sourceType: "tech_debt", sourceId: t.id, sourceRef: t.ref, priorityScore: score,
      rationale: [`${severity} priority technical debt (${t.area})`, t.business_impact ? `business impact: ${t.business_impact}` : null, t.effort ? `effort ${t.effort}` : null, deps ? `${deps} dependenc${deps === 1 ? "y" : "ies"} (−${deps * 2})` : null].filter(Boolean).join(" · "),
      domain: t.area, severity, slaDueAt: null,
      details: { status: t.status, entities: t.e_id ? [{ id: t.e_id, name: t.e_name, type: t.e_type }] : [], businessImpact: t.business_impact ?? null },
    });
  }

  for (const g of gaps) {
    const severity = asSeverity(g.severity);
    const sla = new Date(new Date(g.created_at).getTime() + SEVERITY_SLA_DAYS[severity] * 864e5);
    const s = schedule({ severity, domain: g.gap_type, slaDueAt: sla, now, year });
    const crit = criticalityRank(g.e_attrs);
    const score = Math.round((SEV_BASE[severity] * 0.8 + crit * 5) * 10) / 10;
    const ref = `GAP-${String(g.id).slice(0, 8).toUpperCase()}`;
    items.push({
      ...s, title: `Evidence gap: ${g.description}`.slice(0, 300), owner: ownerOf(g.e_attrs),
      acceptanceCriteria: `Evidence for "${g.gap_type.replace(/_/g, " ")}"${g.e_name ? ` on ${g.e_name}` : ""} is added to the authorized evidence folder, rebuilt and confirmed in review so the gap resolves.`,
      sourceType: "gap", sourceId: g.id, sourceRef: ref, priorityScore: score,
      rationale: [`${severity} missing/outdated evidence (${g.gap_type.replace(/_/g, " ")})`, crit ? `business criticality ${crit}/3 (+${crit * 5})` : null, `evidence SLA ${isoDate(sla)}`].filter(Boolean).join(" · "),
      domain: g.gap_type, severity, slaDueAt: sla.toISOString(),
      details: { status: g.status, entities: g.e_id ? [{ id: g.e_id, name: g.e_name, type: g.e_type }] : [], businessImpact: null },
    });
  }
  return items.sort((a, b) => PHASES.indexOf(a.phase) - PHASES.indexOf(b.phase) || b.priorityScore - a.priorityScore);
}

/** Regenerate and persist (upsert by source; remove items whose source no longer qualifies). */
export async function regenerateRoadmap(workspaceId: string, userId: string | null) {
  const items = await planRoadmap(workspaceId);
  const result = await tx(async (c) => {
    const keep: string[] = [];
    for (const i of items) {
      const row = await q<{ id: string; inserted: boolean }>(
        `insert into roadmap_items(workspace_id, phase, theme, title, owner, target_date, acceptance_criteria, source_type, source_id, source_ref, priority_score, rationale, domain, severity, sla_due_at, override_reason, details, generated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17, now())
         on conflict (workspace_id, source_type, source_id) do update set phase = excluded.phase, theme = excluded.theme, title = excluded.title, owner = excluded.owner,
           target_date = excluded.target_date, acceptance_criteria = excluded.acceptance_criteria, source_ref = excluded.source_ref, priority_score = excluded.priority_score,
           rationale = excluded.rationale, domain = excluded.domain, severity = excluded.severity, sla_due_at = excluded.sla_due_at, override_reason = excluded.override_reason,
           details = excluded.details, generated_at = now()
         returning id, (xmax = 0) as inserted`,
        [workspaceId, i.phase, i.theme, i.title, i.owner, i.targetDate, i.acceptanceCriteria, i.sourceType, i.sourceId, i.sourceRef, i.priorityScore, i.rationale, i.domain, i.severity, i.slaDueAt, i.overrideReason, JSON.stringify(i.details)], c);
      keep.push(row[0].id);
    }
    const removed = await q(`delete from roadmap_items where workspace_id = $1 and not (id = any($2::uuid[])) returning id`, [workspaceId, keep], c);
    await audit({ workspaceId, userId, action: "roadmap.regenerated", targetType: "roadmap", details: { items: items.length, removed: removed.length } }, c);
    return { items: items.length, removed: removed.length };
  });
  return result;
}

export interface RoadmapRow {
  id: string; phase: Phase; theme: Theme; title: string; owner: string | null; target_date: string; acceptance_criteria: string; source_type: PlannedItem["sourceType"];
  source_id: string; source_ref: string; priority_score: number; rationale: string; domain: string; severity: Severity; sla_due_at: string | null; override_reason: string | null;
  details: PlannedItem["details"]; generated_at: string; source_status: string | null;
}

export async function listRoadmap(workspaceId: string) {
  const rows = await q<RoadmapRow>(`select r.id, r.phase, r.theme, r.title, r.owner, to_char(r.target_date, 'YYYY-MM-DD') as target_date, r.acceptance_criteria, r.source_type, r.source_id, r.source_ref,
      r.priority_score, r.rationale, r.domain, r.severity, r.sla_due_at, r.override_reason, r.details, r.generated_at,
      case r.source_type when 'finding' then (select status from findings where id = r.source_id and workspace_id = $1)
                         when 'tech_debt' then (select status from tech_debt where id = r.source_id and workspace_id = $1)
                         else (select status from evidence_gaps where id = r.source_id and workspace_id = $1) end as source_status
     from roadmap_items r where r.workspace_id = $1 order by array_position(array['immediate','q1','q2','q3','q4'], r.phase), r.priority_score desc`, [workspaceId]);
  const w = phaseWindows();
  const phases = PHASES.map((p) => ({ id: p, label: w[p].label, theme: w[p].theme, start: w[p].start?.toISOString() ?? null, end: w[p].end.toISOString(), count: rows.filter((r) => r.phase === p).length }));
  const generatedAt = rows.reduce<string | null>((m, r) => (!m || r.generated_at > m ? r.generated_at : m), null);
  return { year: planYear(), phases, items: rows, generatedAt };
}
