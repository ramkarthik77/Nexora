import crypto from "node:crypto";
import { q, one, tx, type Queryable } from "../db";
import { HttpError } from "../auth";
import { audit } from "../audit";
import { DEBT_TRANSITIONS, type DebtStatus } from "@/lib/security-domains";
import { loadClaimRefs } from "./evidence";

export interface DebtInput {
  area: string; title: string; description?: string | null; owner?: string | null; businessImpact?: string | null;
  effort?: string | null; priority: string; acceptanceCriteria?: string | null; dependsOn?: string[]; entityId?: string | null;
}

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

export async function listDebt(workspaceId: string) {
  return q(
    `select t.id, t.ref, t.area, t.title, t.owner, t.business_impact, t.effort, t.priority, t.status, t.depends_on, t.entity_id,
            e.name as entity_name, e.type as entity_type, t.acceptance_criteria is not null and length(trim(t.acceptance_criteria)) > 0 as has_acceptance,
            t.claim_id is not null as from_document, t.created_at, t.updated_at
       from tech_debt t left join entities e on e.id = t.entity_id and e.workspace_id = t.workspace_id
      where t.workspace_id = $1
      order by case t.priority when 'critical' then 4 when 'high' then 3 when 'medium' then 2 else 1 end desc, t.ref limit 2000`, [workspaceId]);
}

async function row(workspaceId: string, id: string, db?: Queryable, lock = false) {
  if (!isUuid(id)) throw new HttpError(404, "Technical debt item not found.");
  const r = await one(`select * from tech_debt where id = $1 and workspace_id = $2 ${lock ? "for update" : ""}`, [id, workspaceId], db);
  if (!r) throw new HttpError(404, "Technical debt item not found.");
  return r;
}

export async function getDebt(workspaceId: string, id: string) {
  const t = await row(workspaceId, id);
  const [deps, dependents, entity, events] = await Promise.all([
    t.depends_on.length ? q(`select id, ref, title, status from tech_debt where workspace_id = $1 and id = any($2::uuid[]) order by ref`, [workspaceId, t.depends_on]) : [],
    q(`select id, ref, title, status from tech_debt where workspace_id = $1 and $2 = any(depends_on) order by ref`, [workspaceId, id]),
    t.entity_id ? one(`select id, name, type from entities where id = $1 and workspace_id = $2`, [t.entity_id, workspaceId]) : null,
    q(`select ev.id, ev.event, ev.from_status, ev.to_status, ev.changes, ev.created_at, u.name as user_name from tech_debt_events ev left join users u on u.id = ev.user_id
        where ev.debt_id = $1 and ev.workspace_id = $2 order by ev.created_at desc, ev.id desc`, [id, workspaceId]),
  ]);
  const evidence = t.claim_id ? await loadClaimRefs(workspaceId, [t.claim_id]) : [];
  return { item: t, dependencies: deps, dependents, entity, events, evidence, allowedTransitions: DEBT_TRANSITIONS[t.status as DebtStatus] ?? [] };
}

/** Reject unknown/foreign ids and dependency cycles (the graph must stay acyclic). */
async function validateDependencies(workspaceId: string, selfId: string | null, deps: string[], db: Queryable) {
  const unique = [...new Set(deps)];
  if (selfId && unique.includes(selfId)) throw new HttpError(422, "An item cannot depend on itself.");
  if (!unique.length) return unique;
  if (unique.some((d) => !isUuid(d))) throw new HttpError(422, "Dependencies must reference technical debt items.");
  const found = await q(`select id from tech_debt where workspace_id = $1 and id = any($2::uuid[])`, [workspaceId, unique], db);
  if (found.length !== unique.length) throw new HttpError(422, "One or more dependencies do not exist in this workspace.");
  if (selfId) {
    // Walk the dependency graph from the proposed dependencies; reaching selfId means a cycle.
    const all = await q(`select id, depends_on from tech_debt where workspace_id = $1`, [workspaceId], db);
    const edges = new Map(all.map((r) => [r.id, r.depends_on as string[]]));
    const seen = new Set<string>();
    const stack = [...unique];
    while (stack.length) {
      const n = stack.pop()!;
      if (n === selfId) throw new HttpError(422, "These dependencies would create a cycle. An item cannot (indirectly) depend on itself.");
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...(edges.get(n) ?? []));
    }
  }
  return unique;
}

async function validateEntity(workspaceId: string, entityId: string | null | undefined, db: Queryable) {
  if (!entityId) return null;
  if (!isUuid(entityId) || !(await one(`select 1 from entities where id = $1 and workspace_id = $2`, [entityId, workspaceId], db))) throw new HttpError(422, "The linked entity does not exist in this workspace.");
  return entityId;
}

export async function createDebt(workspaceId: string, userId: string, input: DebtInput) {
  return tx(async (c) => {
    await q(`select pg_advisory_xact_lock(hashtext($1))`, [`debt-ref:${workspaceId}`], c);
    const deps = await validateDependencies(workspaceId, null, input.dependsOn ?? [], c);
    const entityId = await validateEntity(workspaceId, input.entityId, c);
    const next = await one(`select coalesce(max(nullif(regexp_replace(ref, '\\D', '', 'g'), '')::int), 0) + 1 as n from tech_debt where workspace_id = $1 and ref like 'NXD-%'`, [workspaceId], c);
    const ref = `NXD-${String(next!.n).padStart(4, "0")}`;
    const r = await one(
      `insert into tech_debt(workspace_id, ref, area, title, description, owner, business_impact, effort, priority, status, acceptance_criteria, depends_on, entity_id, fingerprint)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'open',$10,$11,$12,$13) returning id, ref`,
      [workspaceId, ref, input.area, input.title.trim(), input.description ?? null, input.owner ?? null, input.businessImpact ?? null, input.effort ?? null, input.priority,
        input.acceptanceCriteria ?? null, deps, entityId, `manual:${crypto.randomUUID()}`], c);
    await q(`insert into tech_debt_events(workspace_id, debt_id, event, to_status, changes, user_id) values ($1,$2,'created','open',$3,$4)`, [workspaceId, r!.id, JSON.stringify(input), userId], c);
    await audit({ workspaceId, userId, action: "debt.create", targetType: "tech_debt", targetId: r!.id, details: { ref, title: input.title } }, c);
    return r!;
  });
}

const FIELD_MAP: Record<string, string> = {
  area: "area", title: "title", description: "description", owner: "owner", businessImpact: "business_impact", effort: "effort",
  priority: "priority", acceptanceCriteria: "acceptance_criteria", dependsOn: "depends_on", entityId: "entity_id", status: "status",
};

export async function updateDebt(workspaceId: string, userId: string, id: string, input: Partial<DebtInput> & { status?: DebtStatus }) {
  return tx(async (c) => {
    const t = await row(workspaceId, id, c, true);
    const next: Record<string, unknown> = {};
    for (const [k, col] of Object.entries(FIELD_MAP)) if ((input as any)[k] !== undefined) next[col] = (input as any)[k];
    if (next.title !== undefined && !String(next.title).trim()) throw new HttpError(422, "Title is required.");
    if (next.depends_on !== undefined) next.depends_on = await validateDependencies(workspaceId, id, next.depends_on as string[], c);
    if (next.entity_id !== undefined) next.entity_id = await validateEntity(workspaceId, next.entity_id as string | null, c);
    const status = (next.status as DebtStatus | undefined) ?? t.status;
    if (next.status !== undefined && next.status !== t.status) {
      const allowed = DEBT_TRANSITIONS[t.status as DebtStatus] ?? [];
      if (!allowed.includes(next.status as DebtStatus)) throw new HttpError(422, `Cannot move from ${t.status.replace("_", " ")} to ${String(next.status).replace("_", " ")}. Allowed: ${allowed.join(", ").replace(/_/g, " ")}.`);
    }
    if (status === "done") {
      const criteria = (next.acceptance_criteria !== undefined ? next.acceptance_criteria : t.acceptance_criteria) as string | null;
      if (!criteria || !criteria.trim()) throw new HttpError(422, "Add acceptance criteria before marking this item done.");
      const deps = (next.depends_on ?? t.depends_on) as string[];
      if (deps.length) {
        const open = await q(`select ref from tech_debt where workspace_id = $1 and id = any($2::uuid[]) and status not in ('done','wont_fix') order by ref`, [workspaceId, deps], c);
        if (open.length) throw new HttpError(422, `Finish its dependencies first: ${open.map((o) => o.ref).join(", ")}.`);
      }
    }
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [col, v] of Object.entries(next)) if (JSON.stringify(t[col]) !== JSON.stringify(v)) changes[col] = { from: t[col], to: v };
    if (!Object.keys(changes).length) return { id };
    const cols = Object.keys(changes);
    await q(`update tech_debt set ${cols.map((col, i) => `${col} = $${i + 3}`).join(", ")}, updated_at = now() where id = $1 and workspace_id = $2`,
      [id, workspaceId, ...cols.map((col) => changes[col].to)], c);
    const statusChanged = "status" in changes;
    await q(`insert into tech_debt_events(workspace_id, debt_id, event, from_status, to_status, changes, user_id) values ($1,$2,$3,$4,$5,$6,$7)`,
      [workspaceId, id, statusChanged ? "status_change" : "updated", statusChanged ? t.status : null, statusChanged ? status : null, JSON.stringify(changes), userId], c);
    await audit({ workspaceId, userId, action: statusChanged ? "debt.transition" : "debt.update", targetType: "tech_debt", targetId: id, details: { ref: t.ref, changes } }, c);
    return { id };
  });
}
