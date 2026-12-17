// Administration services (spec §22). Every mutation is workspace-scoped, role-checked and audited.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { q, one, tx, getPool } from "../db";
import { audit } from "../audit";
import { allowedRoots } from "../paths";
import { HttpError, hasRole, hashPassword, type SessionUser } from "../auth";
import { ROLES, type Role } from "@/lib/domain";
import { appVersion } from "../reports";

const run = promisify(execFile);

export function requireAdmin(actor: SessionUser) {
  if (!hasRole(actor, "admin")) throw new HttpError(403, "This action requires the admin role.");
}

// ───────────────────────── Users & access ─────────────────────────
export async function listMembers(actor: SessionUser) {
  requireAdmin(actor);
  return q<any>(`select u.id, u.email, u.name, u.disabled, m.role, m.created_at as joined_at,
      (select max(last_seen_at) from sessions s where s.user_id = u.id and s.workspace_id = $1) as last_seen_at,
      (select count(*)::int from memberships m2 where m2.user_id = u.id) as workspaces
     from memberships m join users u on u.id = m.user_id where m.workspace_id = $1 order by m.role, u.name`, [actor.workspaceId]);
}

async function activeAdmins(workspaceId: string, db = getPool() as any) {
  return (await one<{ n: number }>(`select count(*)::int n from memberships m join users u on u.id = m.user_id where m.workspace_id = $1 and m.role = 'admin' and not u.disabled`, [workspaceId], db))!.n;
}

export const CreateUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(1).max(120),
  role: z.enum(ROLES),
  password: z.string().min(12, "Passwords must be at least 12 characters.").max(200).optional(),
});

export async function createMember(actor: SessionUser, input: z.infer<typeof CreateUserSchema>) {
  requireAdmin(actor);
  return tx(async (c) => {
    const existing = await one<{ id: string; disabled: boolean }>(`select id, disabled from users where lower(email) = lower($1)`, [input.email], c);
    let userId: string;
    let temporaryPassword: string | null = null;
    if (existing) {
      const member = await one(`select 1 from memberships where workspace_id = $1 and user_id = $2`, [actor.workspaceId, existing.id], c);
      if (member) throw new HttpError(409, `${input.email} is already a member of this workspace.`);
      userId = existing.id;
    } else {
      temporaryPassword = input.password ? null : crypto.randomBytes(12).toString("base64url");
      const u = await one<{ id: string }>(`insert into users(email, name, password_hash) values ($1,$2,$3) returning id`, [input.email, input.name, hashPassword(input.password ?? temporaryPassword!)], c);
      userId = u!.id;
    }
    await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,$3)`, [actor.workspaceId, userId, input.role], c);
    await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "user.added", targetType: "user", targetId: userId, details: { email: input.email, role: input.role, newAccount: !existing } }, c);
    return { id: userId, email: input.email, role: input.role, temporaryPassword };
  });
}

export const UpdateMemberSchema = z.object({ role: z.enum(ROLES).optional(), disabled: z.boolean().optional() }).refine((v) => v.role !== undefined || v.disabled !== undefined, "Provide role or disabled.");

export async function updateMember(actor: SessionUser, userId: string, input: z.infer<typeof UpdateMemberSchema>) {
  requireAdmin(actor);
  return tx(async (c) => {
    // Serialise admin changes per workspace so two concurrent demotions cannot remove the last admin.
    await q(`select pg_advisory_xact_lock(hashtext($1))`, [`admins:${actor.workspaceId}`], c);
    const m = await one<{ role: Role; disabled: boolean; email: string; workspaces: number }>(`select m.role, u.disabled, u.email, (select count(*)::int from memberships x where x.user_id = u.id) workspaces
      from memberships m join users u on u.id = m.user_id where m.workspace_id = $1 and m.user_id = $2`, [actor.workspaceId, userId], c);
    if (!m) throw new HttpError(404, "User is not a member of this workspace.");
    const admins = await activeAdmins(actor.workspaceId, c);
    const losesAdmin = m.role === "admin" && !m.disabled && ((input.role && input.role !== "admin") || input.disabled === true);
    if (losesAdmin && admins <= 1) throw new HttpError(409, "This is the last active administrator. Promote another member to admin first.");
    if (input.disabled !== undefined && userId === actor.id) throw new HttpError(409, "You cannot disable your own account.");
    if (input.role && input.role !== m.role) {
      await q(`update memberships set role = $3 where workspace_id = $1 and user_id = $2`, [actor.workspaceId, userId, input.role], c);
      await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "user.role_changed", targetType: "user", targetId: userId, details: { email: m.email, from: m.role, to: input.role } }, c);
    }
    if (input.disabled !== undefined && input.disabled !== m.disabled) {
      if (m.workspaces > 1) throw new HttpError(409, "This account belongs to other workspaces too; change its role here instead, or ask an administrator of each workspace.");
      await q(`update users set disabled = $2 where id = $1`, [userId, input.disabled], c);
      if (input.disabled) await q(`delete from sessions where user_id = $1`, [userId], c);
      await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: input.disabled ? "user.disabled" : "user.enabled", targetType: "user", targetId: userId, details: { email: m.email } }, c);
    }
    return { ok: true };
  });
}

// ───────────────────────── Policies (versioned, never edited in place) ─────────────────────────
export const POLICY_CONTRACTS = ["certificates", "edge", "waf", "monitoring", "access", "evidence"] as const;
export const ExpectedSchema = z.object({
  bucket_not_in: z.array(z.enum(["expired", "0-30", "31-60", ">60", "unknown"])).min(1).optional(),
  bucket_in: z.array(z.enum(["expired", "0-30", "31-60", ">60", "unknown"])).min(1).optional(),
  mode_in: z.array(z.enum(["enforced", "monitoring_only", "configured", "unknown"])).min(1).optional(),
  covered: z.boolean().optional(),
  lifecycle_in: z.array(z.enum(["configured", "triggered", "delivered", "acknowledged", "resolved"])).min(1).optional(),
  mfa: z.boolean().optional(),
  owner_present: z.boolean().optional(),
  max_age_days: z.number().int().min(1).max(3650).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, "Expected conditions must contain at least one condition.");

export const PolicyVersionSchema = z.object({
  key: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "Use lowercase letters, digits and hyphens."),
  name: z.string().trim().min(3).max(160),
  contract: z.enum(POLICY_CONTRACTS),
  severity: z.enum(["critical", "high", "medium", "low", "info"]),
  expected: ExpectedSchema,
  activate: z.boolean().default(true),
});

export async function listPolicies(workspaceId: string) {
  return q<any>(`select p.id, p.key, p.version, p.contract, p.name, p.expected, p.severity, p.active, p.created_at, u.name as created_by,
      (select count(*)::int from policy_evaluations e where e.policy_id = p.id and e.verdict = 'violation') as violations,
      (select count(*)::int from policy_evaluations e where e.policy_id = p.id and e.verdict = 'compliant') as compliant,
      (select count(*)::int from policy_evaluations e where e.policy_id = p.id and e.verdict = 'unknown') as unknown
     from control_policies p left join users u on u.id = p.created_by where p.workspace_id = $1 order by p.key, p.version desc`, [workspaceId]);
}

export async function createPolicyVersion(actor: SessionUser, input: z.infer<typeof PolicyVersionSchema>) {
  requireAdmin(actor);
  return tx(async (c) => {
    await q(`select pg_advisory_xact_lock(hashtext($1))`, [`policy:${actor.workspaceId}:${input.key}`], c);
    const prev = await one<{ version: number; contract: string }>(`select version, contract from control_policies where workspace_id = $1 and key = $2 order by version desc limit 1`, [actor.workspaceId, input.key], c);
    if (prev && prev.contract !== input.contract) throw new HttpError(400, `Policy ${input.key} evaluates the ${prev.contract} contract; a new version cannot change the contract. Create a new policy key instead.`);
    const version = (prev?.version ?? 0) + 1;
    if (input.activate) await q(`update control_policies set active = false where workspace_id = $1 and key = $2`, [actor.workspaceId, input.key], c);
    const row = await one<{ id: string }>(`insert into control_policies(workspace_id, key, version, contract, name, expected, severity, active, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [actor.workspaceId, input.key, version, input.contract, input.name, JSON.stringify(input.expected), input.severity, input.activate, actor.id], c);
    await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "policy.version_created", targetType: "policy", targetId: row!.id, details: { key: input.key, version, expected: input.expected, active: input.activate } }, c);
    return { id: row!.id, key: input.key, version };
  });
}

export async function setPolicyActive(actor: SessionUser, policyId: string, active: boolean) {
  requireAdmin(actor);
  return tx(async (c) => {
    const p = await one<{ key: string; version: number }>(`select key, version from control_policies where id = $1 and workspace_id = $2`, [policyId, actor.workspaceId], c);
    if (!p) throw new HttpError(404, "Policy not found.");
    // Exactly one version of a policy key is active at a time; history rows are otherwise immutable.
    if (active) await q(`update control_policies set active = false where workspace_id = $1 and key = $2 and id <> $3`, [actor.workspaceId, p.key, policyId], c);
    await q(`update control_policies set active = $3 where id = $1 and workspace_id = $2`, [policyId, actor.workspaceId, active], c);
    await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: active ? "policy.activated" : "policy.deactivated", targetType: "policy", targetId: policyId, details: p }, c);
    return { ok: true };
  });
}

// ───────────────────────── Frameworks ─────────────────────────
export async function listFrameworkVersions(workspaceId: string) {
  return q<any>(`select f.id as framework_id, f.key, f.name, f.description, v.id, v.version_no, v.status, v.imported_at, d.file_name as source_file, d.id as source_document_id,
      (select count(*)::int from framework_sections s where s.framework_version_id = v.id) as sections,
      (select count(*)::int from controls c where c.framework_version_id = v.id) as controls,
      (select count(*)::int from assessments a where a.framework_version_id = v.id) as assessments
     from frameworks f join framework_versions v on v.framework_id = f.id
     left join document_versions dv on dv.id = v.source_version_id left join documents d on d.id = dv.document_id
     where f.workspace_id = $1 order by f.name, v.version_no desc`, [workspaceId]);
}

export async function setFrameworkVersionStatus(actor: SessionUser, versionId: string, status: "active" | "inactive") {
  requireAdmin(actor);
  const r = await one<{ id: string; framework: string; version_no: number }>(`update framework_versions v set status = $3 from frameworks f where v.id = $1 and v.workspace_id = $2 and f.id = v.framework_id returning v.id, f.name as framework, v.version_no`, [versionId, actor.workspaceId, status]);
  if (!r) throw new HttpError(404, "Framework version not found.");
  await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: status === "active" ? "framework.version_activated" : "framework.version_deactivated", targetType: "framework_version", targetId: versionId, details: { framework: r.framework, version: r.version_no } });
  return { ok: true };
}

// ───────────────────────── Jobs ─────────────────────────
export async function jobStatus(workspaceId: string) {
  const [counts, jobs, runs] = await Promise.all([
    q<any>(`select status, count(*)::int n from jobs where workspace_id = $1 group by status`, [workspaceId]),
    q<any>(`select id, kind, status, attempts, max_attempts, last_error, locked_by, locked_until, run_after, created_at, updated_at, payload->>'runId' as run_id
       from jobs where workspace_id = $1 order by updated_at desc limit 100`, [workspaceId]),
    q<any>(`select r.id, r.status, r.current_stage, r.mode, r.stats, r.error, r.created_at, r.started_at, r.finished_at, er.label as root,
        coalesce((select json_agg(json_build_object('stage', s.stage, 'status', s.status, 'message', s.message) order by s.ordinal) from pipeline_stages s where s.run_id = r.id), '[]') as stages
       from pipeline_runs r join evidence_roots er on er.id = r.root_id where r.workspace_id = $1 order by r.created_at desc limit 20`, [workspaceId]),
  ]);
  return { counts: Object.fromEntries(counts.map((c) => [c.status, c.n])), jobs, runs };
}

export async function retryJob(actor: SessionUser, jobId: string) {
  requireAdmin(actor);
  const r = await one<{ id: string; kind: string }>(`update jobs set status = 'queued', attempts = 0, run_after = now(), locked_by = null, locked_until = null, updated_at = now()
     where id = $1 and workspace_id = $2 and status in ('failed','cancelled') returning id, kind`, [jobId, actor.workspaceId]);
  if (!r) {
    const exists = await one(`select 1 from jobs where id = $1 and workspace_id = $2`, [jobId, actor.workspaceId]);
    if (!exists) throw new HttpError(404, "Job not found.");
    throw new HttpError(409, "Only failed or cancelled jobs can be retried.");
  }
  await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "job.retried", targetType: "job", targetId: jobId, details: { kind: r.kind } });
  return { ok: true };
}

// ───────────────────────── Audit log ─────────────────────────
export const AuditQuerySchema = z.object({
  action: z.string().max(100).optional(), actor: z.string().max(200).optional(), q: z.string().max(200).optional(),
  from: z.string().date().optional(), to: z.string().date().optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(10).max(200).default(50),
});

const likeEsc = (t: string) => `%${t.replace(/[\\%_]/g, (m) => "\\" + m)}%`;

export async function queryAudit(actor: SessionUser, query: z.infer<typeof AuditQuerySchema>) {
  requireAdmin(actor);
  const params: unknown[] = [actor.workspaceId];
  const where = ["a.workspace_id = $1"];
  if (query.action) { params.push(query.action); where.push(`a.action = $${params.length}`); }
  if (query.actor) { params.push(likeEsc(query.actor)); where.push(`(u.email ilike $${params.length} or u.name ilike $${params.length})`); }
  if (query.q) { params.push(likeEsc(query.q)); where.push(`(a.target_id ilike $${params.length} or a.details::text ilike $${params.length} or a.target_type ilike $${params.length})`); }
  if (query.from) { params.push(query.from); where.push(`a.created_at >= $${params.length}::date`); }
  if (query.to) { params.push(query.to); where.push(`a.created_at < $${params.length}::date + 1`); }
  const total = (await one<{ n: number }>(`select count(*)::int n from audit_log a left join users u on u.id = a.user_id where ${where.join(" and ")}`, params))!.n;
  params.push(query.pageSize, (query.page - 1) * query.pageSize);
  const rows = await q<any>(`select a.id, a.created_at, a.action, a.target_type, a.target_id, a.details, u.email as actor_email, u.name as actor_name
     from audit_log a left join users u on u.id = a.user_id where ${where.join(" and ")} order by a.created_at desc, a.id desc limit $${params.length - 1} offset $${params.length}`, params);
  const actions = await q<{ action: string }>(`select distinct action from audit_log where workspace_id = $1 order by action`, [actor.workspaceId]);
  return { total, page: query.page, pageSize: query.pageSize, rows, actions: actions.map((a) => a.action) };
}

// ───────────────────────── Data retention & backup ─────────────────────────
export const RetentionSchema = z.object({
  auditDays: z.number().int().min(365, "Audit history must be kept for at least 365 days.").max(3650),
  snapshotDays: z.number().int().min(7).max(3650),
  conversationDays: z.number().int().min(1).max(3650),
});
export type Retention = z.infer<typeof RetentionSchema>;
const DEFAULT_RETENTION: Retention = { auditDays: 730, snapshotDays: 365, conversationDays: 180 };

export async function getWorkspaceSettings(workspaceId: string) {
  const row = await one<{ settings: any; name: string }>(`select name, settings from workspaces where id = $1`, [workspaceId]);
  const s = row?.settings ?? {};
  return { name: row?.name ?? "", retention: { ...DEFAULT_RETENTION, ...(s.retention ?? {}) } as Retention, backup: { target: "./var/backups", ...(s.backup ?? {}) }, ai: s.ai ?? { provider: "mock" }, allowedRoots: allowedRoots() };
}

export async function updateRetention(actor: SessionUser, input: Retention) {
  requireAdmin(actor);
  await q(`update workspaces set settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{retention}', $2::jsonb) where id = $1`, [actor.workspaceId, JSON.stringify(input)]);
  await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "settings.retention_updated", targetType: "workspace", targetId: actor.workspaceId, details: input });
  return getWorkspaceSettings(actor.workspaceId);
}

export async function applyRetention(actor: SessionUser) {
  requireAdmin(actor);
  const { retention } = await getWorkspaceSettings(actor.workspaceId);
  return tx(async (c) => {
    const snaps = await q(`delete from report_snapshots where workspace_id = $1 and created_at < now() - ($2 || ' days')::interval returning id`, [actor.workspaceId, String(retention.snapshotDays)], c);
    const convs = await q(`delete from conversations where workspace_id = $1 and updated_at < now() - ($2 || ' days')::interval returning id`, [actor.workspaceId, String(retention.conversationDays)], c);
    const audits = await q(`delete from audit_log where workspace_id = $1 and created_at < now() - ($2 || ' days')::interval returning id`, [actor.workspaceId, String(retention.auditDays)], c);
    const result = { snapshots: snaps.length, conversations: convs.length, auditEntries: audits.length };
    await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "settings.retention_applied", targetType: "workspace", targetId: actor.workspaceId, details: { ...result, retention } }, c);
    return result;
  });
}

export const BACKUP_DIR = path.join(process.cwd(), "var", "backups");

export function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith(".dump")).map((f) => {
    const st = fs.statSync(path.join(BACKUP_DIR, f));
    return { file: f, path: path.join("var", "backups", f), sizeBytes: st.size, createdAt: st.mtime.toISOString() };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function pgDumpVersion(): Promise<string | null> {
  try { const { stdout } = await run("pg_dump", ["--version"], { timeout: 5000 }); return stdout.trim(); } catch { return null; }
}

export async function createBackup(actor: SessionUser) {
  requireAdmin(actor);
  const version = await pgDumpVersion();
  if (!version) throw new HttpError(503, "pg_dump was not found on this server. Install the PostgreSQL client tools (e.g. `brew install libpq` on macOS or `apt-get install postgresql-client`) and make sure pg_dump is on PATH, or run the backup command shown on this page manually.");
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const file = `stratum-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`;
  const target = path.join(BACKUP_DIR, file);
  const url = process.env.DATABASE_URL ?? "postgres://nexora:nexora@localhost:5432/nexora";
  try {
    await run("pg_dump", ["--format=custom", "--no-owner", `--file=${target}`, `--dbname=${url}`], { timeout: 10 * 60_000 });
  } catch (e) {
    try { fs.unlinkSync(target); } catch { /* nothing written */ }
    const msg = String((e as any)?.stderr || (e as Error).message).replace(/postgres(ql)?:\/\/[^@\s]+@/g, "postgres://***@").slice(0, 400);
    throw new HttpError(500, `Backup failed: ${msg}`);
  }
  const size = fs.statSync(target).size;
  await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "backup.created", targetType: "backup", targetId: file, details: { sizeBytes: size, tool: version } });
  return { file, path: path.join("var", "backups", file), sizeBytes: size };
}

// ───────────────────────── System health ─────────────────────────
export async function systemHealth() {
  const started = Date.now();
  let db: { ok: boolean; latencyMs: number | null; message: string; serverVersion?: string } = { ok: false, latencyMs: null, message: "" };
  try {
    const v = await one<{ v: string }>(`select current_setting('server_version') as v`);
    db = { ok: true, latencyMs: Date.now() - started, message: "Connected", serverVersion: v?.v };
  } catch (e) {
    db = { ok: false, latencyMs: null, message: `Database unreachable: ${(e as Error).message.replace(/postgres(ql)?:\/\/[^@\s]+@/g, "postgres://***@").slice(0, 200)}` };
  }
  let migrations = { ok: false, applied: [] as string[], pending: [] as string[] };
  if (db.ok) {
    const dir = path.join(process.cwd(), "migrations");
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort() : [];
    const applied = (await q<{ name: string }>(`select name from schema_migrations order by name`).catch(() => [])).map((r) => r.name);
    migrations = { ok: files.every((f) => applied.includes(f)), applied, pending: files.filter((f) => !applied.includes(f)) };
  }
  let worker: { ok: boolean; lastHeartbeatAt: string | null; activeJobs: number; queued: number; failed: number; message: string } = { ok: false, lastHeartbeatAt: null, activeJobs: 0, queued: 0, failed: 0, message: "" };
  if (db.ok) {
    const w = await one<any>(`select max(updated_at) filter (where locked_by is not null or status in ('completed','failed')) as last_beat,
        count(*) filter (where status = 'running' and locked_until > now())::int active, count(*) filter (where status = 'queued')::int queued,
        count(*) filter (where status = 'failed')::int failed,
        count(*) filter (where status = 'queued' and run_after < now() - interval '2 minutes')::int stuck from jobs`);
    const last = w.last_beat ? new Date(w.last_beat) : null;
    const stale = w.stuck > 0;
    worker = {
      ok: !stale, lastHeartbeatAt: last?.toISOString() ?? null, activeJobs: w.active, queued: w.queued, failed: w.failed,
      message: stale ? `${w.stuck} job(s) have waited more than 2 minutes — the worker may not be running (start it with \`npm run worker\`).` : last ? `Last worker activity ${last.toISOString()}.` : "No jobs processed yet. Start the worker with `npm run worker` before building intelligence.",
    };
  }
  let gitSha: string | null = process.env.NEXORA_GIT_SHA ?? null;
  if (!gitSha) { try { gitSha = (await run("git", ["rev-parse", "--short", "HEAD"], { timeout: 3000, cwd: process.cwd() })).stdout.trim() || null; } catch { gitSha = null; } }
  return {
    status: db.ok && migrations.ok ? (worker.ok ? "ok" : "degraded") : "down",
    version: appVersion(), gitSha, node: process.version, uptimeSeconds: Math.round(process.uptime()), checkedAt: new Date().toISOString(),
    database: db, migrations, worker,
  };
}
