import crypto from "node:crypto";
import { cookies } from "next/headers";
import { one, q } from "./db";
import { ROLE_RANK, type Role } from "@/lib/domain";

export const SESSION_COOKIE = "nexora_session";
const SESSION_TTL_HOURS = 12;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, "base64"), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  role: Role;
}

export async function createSession(userId: string, workspaceId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  await q(
    `insert into sessions(id, user_id, workspace_id, expires_at) values ($1,$2,$3, now() + ($4 || ' hours')::interval)`,
    [sha256(token), userId, workspaceId, String(SESSION_TTL_HOURS)],
  );
  return token;
}

export async function destroySession(token: string) {
  await q(`delete from sessions where id = $1`, [sha256(token)]);
}

export async function userFromToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const row = await one<any>(
    `select u.id, u.email, u.name, s.workspace_id, w.name as workspace_name, m.role
       from sessions s
       join users u on u.id = s.user_id and not u.disabled
       join memberships m on m.user_id = u.id and m.workspace_id = s.workspace_id
       join workspaces w on w.id = s.workspace_id
      where s.id = $1 and s.expires_at > now()`,
    [sha256(token)],
  );
  if (!row) return null;
  // Activity tracking for Settings → Users ("last seen"), throttled to one write per session per 5 minutes.
  q(`update sessions set last_seen_at = now() where id = $1 and last_seen_at < now() - interval '5 minutes'`, [sha256(token)]).catch(() => undefined);
  return { id: row.id, email: row.email, name: row.name, workspaceId: row.workspace_id, workspaceName: row.workspace_name, role: row.role };
}

export async function login(email: string, password: string): Promise<{ token: string; user: SessionUser } | null> {
  const u = await one<any>(`select id, password_hash from users where lower(email) = lower($1) and not disabled`, [email]);
  // Constant-ish work even when the user does not exist.
  const ok = u ? verifyPassword(password, u.password_hash) : (verifyPassword(password, "scrypt$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "=="), false);
  if (!u || !ok) return null;
  const m = await one<any>(`select workspace_id from memberships where user_id = $1 order by created_at limit 1`, [u.id]);
  if (!m) return null;
  // Opportunistic cleanup: expired sessions are never accepted (see userFromToken) and are purged here.
  await q(`delete from sessions where expires_at < now()`);
  const token = await createSession(u.id, m.workspace_id);
  const user = await userFromToken(token);
  return user ? { token, user } : null;
}

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  return userFromToken(jar.get(SESSION_COOKIE)?.value);
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

export function hasRole(user: SessionUser, min: Role) {
  return ROLE_RANK[user.role] >= ROLE_RANK[min];
}

/** Use in route handlers / server actions. Throws 401/403. */
export async function requireUser(min: Role = "viewer"): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw new HttpError(401, "Sign in to continue.");
  if (!hasRole(user, min)) throw new HttpError(403, `This action requires the ${min} role.`);
  return user;
}
