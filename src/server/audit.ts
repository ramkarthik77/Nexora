import { q, type Queryable, getPool } from "./db";

export async function audit(
  entry: { workspaceId: string | null; userId?: string | null; action: string; targetType?: string; targetId?: string; details?: Record<string, unknown> },
  db: Queryable = getPool(),
) {
  await q(
    `insert into audit_log(workspace_id, user_id, action, target_type, target_id, details) values ($1,$2,$3,$4,$5,$6)`,
    [entry.workspaceId, entry.userId ?? null, entry.action, entry.targetType ?? null, entry.targetId ?? null, JSON.stringify(entry.details ?? {})],
    db,
  );
}
