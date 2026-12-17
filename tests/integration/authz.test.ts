// Authorization matrix: every API route module and exported method, its minimum role, and enforcement checks
// (unauthenticated → 401, role below the minimum → 403, cross-origin mutation → 403). Handlers are invoked in-process
// with real sessions (createSession) against nexora_test.
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("next/headers", () => import("./fixtures/next-headers-mock"));
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { createSession } from "@/server/auth";
import type { Role } from "@/lib/domain";
import { callRoute, fill, METHODS, paramNames, routeFiles, type Method } from "./fixtures/http";

type Min = Role | "public";
/** Authoritative authorization matrix (documented in docs/security-review.md). */
export const MATRIX: Record<string, Partial<Record<Method, Min>>> = {
  "/api/assessments": { GET: "viewer", POST: "analyst" },
  "/api/assessments/[id]": { GET: "viewer" },
  "/api/assessments/[id]/results/[controlId]": { POST: "analyst" },
  "/api/assistant": { GET: "viewer", POST: "viewer" }, // asking is read-only over records; the conversation is the user's own
  "/api/assistant/[id]": { GET: "viewer", DELETE: "viewer" }, // own conversations only (user_id scoped)
  "/api/audit": { GET: "admin" },
  "/api/auth/login": { POST: "public" },
  "/api/auth/logout": { POST: "public" },
  "/api/auth/me": { GET: "viewer" },
  "/api/controls/[id]": { GET: "viewer" },
  "/api/controls/[id]/mappings": { POST: "analyst" },
  "/api/controls/[id]/mappings/[mappingId]": { PATCH: "analyst" },
  "/api/dashboard": { GET: "viewer" },
  "/api/debt": { GET: "viewer", POST: "analyst" },
  "/api/debt/[id]": { GET: "viewer", PATCH: "analyst" },
  "/api/documents": { GET: "viewer" },
  "/api/documents/[id]": { GET: "viewer" },
  "/api/entities": { GET: "viewer" },
  "/api/entities/[id]": { GET: "viewer" },
  "/api/entities/applications": { GET: "viewer" },
  "/api/entities/infrastructure": { GET: "viewer" },
  "/api/findings": { GET: "viewer" },
  "/api/findings/[id]": { GET: "viewer", PATCH: "analyst" },
  "/api/findings/[id]/duplicate": { POST: "analyst" },
  "/api/findings/[id]/events": { POST: "analyst" },
  "/api/findings/[id]/transition": { POST: "analyst" },
  "/api/frameworks": { GET: "viewer" },
  "/api/frameworks/[id]/diff": { GET: "viewer" },
  "/api/frameworks/versions/[versionId]": { GET: "viewer" },
  "/api/gaps": { GET: "viewer" },
  "/api/graph": { GET: "viewer" },
  "/api/graph/blast": { GET: "viewer" },
  "/api/graph/relationships": { GET: "viewer" },
  "/api/health": { GET: "public" },
  "/api/impact/[entityId]": { GET: "viewer" },
  "/api/investigations": { GET: "viewer", POST: "analyst" },
  "/api/investigations/[id]": { GET: "viewer", PATCH: "analyst" },
  "/api/investigations/targets": { GET: "viewer" },
  "/api/jobs": { GET: "viewer" },
  "/api/jobs/[id]/retry": { POST: "admin" },
  "/api/policies": { GET: "viewer", POST: "admin" },
  "/api/policies/[id]": { PATCH: "admin" },
  "/api/posture": { GET: "viewer" },
  "/api/priority": { GET: "viewer" },
  "/api/recovery": { GET: "viewer" },
  "/api/reports": { GET: "viewer", POST: "analyst" },
  "/api/reports/[id]": { GET: "viewer" },
  "/api/reports/[id]/export": { GET: "viewer" },
  "/api/reports/options": { GET: "viewer" },
  "/api/reports/preview": { GET: "viewer" },
  "/api/roadmap": { GET: "viewer", POST: "analyst" },
  "/api/roadmap/export": { GET: "viewer" },
  "/api/search": { GET: "viewer" },
  "/api/settings": { GET: "viewer", PATCH: "admin" },
  "/api/settings/ai": { GET: "viewer", PUT: "admin", POST: "analyst" }, // POST = provider health check (no state change besides audit)
  "/api/settings/backup": { GET: "admin", POST: "admin" },
  "/api/settings/frameworks": { GET: "viewer" },
  "/api/settings/frameworks/[id]": { PATCH: "admin" },
  "/api/settings/retention": { POST: "admin" },
  "/api/users": { GET: "admin", POST: "admin" },
  "/api/users/[id]": { PATCH: "admin" },
  // Estate intelligence pipeline and review (src/server/pipeline)
  "/api/evidence-roots": { GET: "viewer", POST: "admin" },
  "/api/evidence-roots/[id]": { DELETE: "admin" },
  "/api/pipeline/runs": { GET: "viewer", POST: "analyst" },
  "/api/pipeline/runs/[id]": { GET: "viewer" },
  "/api/pipeline/runs/[id]/cancel": { POST: "analyst" },
  "/api/review": { GET: "viewer" },
  "/api/review/claims": { GET: "viewer", POST: "analyst" },
  "/api/review/claims/[id]": { POST: "analyst" },
  "/api/review/conflicts": { GET: "viewer" },
  "/api/review/conflicts/[id]": { POST: "analyst" },
};
/** Methods a viewer may call although they are not GET (documented exceptions above). */
const VIEWER_MUTATIONS = new Set(["POST /api/assistant", "DELETE /api/assistant/[id]"]);
const RANK: Record<Role, number> = { viewer: 1, analyst: 2, admin: 3 };

const tokens: Partial<Record<Role, string>> = {};
let ws = "";
const files = routeFiles();
const mods = new Map<string, Record<string, any>>();

beforeAll(async () => {
  await migrate();
  const tag = crypto.randomBytes(4).toString("hex");
  ws = (await one<{ id: string }>(`insert into workspaces(slug, name) values ($1,'AuthZ test') returning id`, [`authz-${tag}`]))!.id;
  for (const role of ["viewer", "analyst", "admin"] as Role[]) {
    const u = (await one<{ id: string }>(`insert into users(email, name, password_hash) values ($1,$2,'x') returning id`, [`authz-${role}-${tag}@test.local`, `AuthZ ${role}`]))!.id;
    await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,$3)`, [ws, u, role]);
    tokens[role] = await createSession(u, ws);
  }
  for (const f of files) mods.set(f.route, await import(/* @vite-ignore */ f.file));
}, 120_000);
afterAll(async () => { await q(`delete from workspaces where id = $1`, [ws]); await closePool(); });

const exported = (route: string) => METHODS.filter((m) => typeof mods.get(route)?.[m] === "function");
const dummyParams = (route: string) => Object.fromEntries(paramNames(route).map((p) => [p, crypto.randomUUID()]));

describe("authorization matrix", () => {
  it("classifies every route module and exported method", () => {
    const unclassified: string[] = [];
    for (const f of files) for (const m of exported(f.route)) if (!MATRIX[f.route]?.[m]) unclassified.push(`${m} ${f.route}`);
    expect(unclassified, "add new routes to MATRIX (and docs/security-review.md)").toEqual([]);
    expect(files.length).toBeGreaterThan(50);
  });

  it("mutations require at least the analyst role unless explicitly documented", () => {
    const weak: string[] = [];
    for (const [route, methods] of Object.entries(MATRIX)) for (const [m, min] of Object.entries(methods)) {
      if (m === "GET" || min === "public") continue;
      if (min === "viewer" && !VIEWER_MUTATIONS.has(`${m} ${route}`)) weak.push(`${m} ${route}`);
    }
    expect(weak).toEqual([]);
  });

  it("rejects unauthenticated requests with 401 on every non-public route", async () => {
    const bad: string[] = [];
    for (const f of files) for (const m of exported(f.route)) {
      if ((MATRIX[f.route]?.[m] ?? "viewer") === "public") continue;
      const params = dummyParams(f.route);
      const r = await callRoute(mods.get(f.route)!, m, fill(f.route, params), { params, body: m === "GET" ? undefined : {} });
      if (r.status !== 401) bad.push(`${m} ${f.route} → ${r.status}`);
    }
    expect(bad).toEqual([]);
  });

  it("rejects every role below the minimum with 403 (viewers can never mutate; analysts never reach admin actions)", async () => {
    const bad: string[] = [];
    for (const f of files) for (const m of exported(f.route)) {
      const min = MATRIX[f.route]?.[m] ?? (m === "GET" ? "viewer" : "analyst");
      if (min === "public") continue;
      for (const role of ["viewer", "analyst"] as Role[]) {
        if (RANK[role] >= RANK[min]) continue;
        const params = dummyParams(f.route);
        const r = await callRoute(mods.get(f.route)!, m, fill(f.route, params), { token: tokens[role], params, body: m === "GET" ? undefined : {} });
        if (r.status !== 403) bad.push(`${role} ${m} ${f.route} → ${r.status}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("allows each role at its minimum through the role gate (no 401/403) for read routes", async () => {
    const bad: string[] = [];
    for (const f of files) {
      if (!exported(f.route).includes("GET")) continue;
      const min = MATRIX[f.route]?.GET;
      if (!min || min === "public") continue;
      const params = dummyParams(f.route);
      const r = await callRoute(mods.get(f.route)!, "GET", fill(f.route, params), { token: tokens[min], params });
      if (r.status === 401 || r.status === 403 || r.status >= 500) bad.push(`${min} GET ${f.route} → ${r.status} ${r.text.slice(0, 120)}`);
    }
    expect(bad).toEqual([]);
  });

  it("rejects cross-origin mutations with 403 even for admins (CSRF), including Origin: null", async () => {
    const roadmap = mods.get("/api/roadmap")!;
    expect((await callRoute(roadmap, "POST", "/api/roadmap", { token: tokens.admin, body: {}, headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await callRoute(roadmap, "POST", "/api/roadmap", { token: tokens.admin, body: {}, headers: { origin: "null" } })).status).toBe(403);
    expect((await callRoute(roadmap, "POST", "/api/roadmap", { token: tokens.admin, body: {}, headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    const ok = await callRoute(roadmap, "POST", "/api/roadmap", { token: tokens.admin, body: {}, headers: { origin: "http://localhost" } });
    expect(ok.status).toBe(200);
    const login = mods.get("/api/auth/login")!;
    expect((await callRoute(login, "POST", "/api/auth/login", { body: { email: "a@b.co", password: "x" }, headers: { origin: "https://evil.example" } })).status).toBe(403);
  });

  it("revokes access when a session expires, is logged out, or the user is disabled", async () => {
    const me = mods.get("/api/auth/me")!;
    const u = (await one<{ id: string }>(`insert into users(email, name, password_hash) values ($1,'Expiring','x') returning id`, [`authz-exp-${crypto.randomUUID()}@test.local`]))!.id;
    await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,'viewer')`, [ws, u]);
    const t1 = await createSession(u, ws);
    expect((await callRoute(me, "GET", "/api/auth/me", { token: t1 })).status).toBe(200);
    await q(`update sessions set expires_at = now() - interval '1 second' where user_id = $1`, [u]);
    expect((await callRoute(me, "GET", "/api/auth/me", { token: t1 })).status).toBe(401);
    const t2 = await createSession(u, ws);
    expect((await callRoute(mods.get("/api/auth/logout")!, "POST", "/api/auth/logout", { token: t2 })).status).toBe(200);
    expect((await callRoute(me, "GET", "/api/auth/me", { token: t2 })).status).toBe(401);
    const t3 = await createSession(u, ws);
    await q(`update users set disabled = true where id = $1`, [u]);
    expect((await callRoute(me, "GET", "/api/auth/me", { token: t3 })).status).toBe(401);
  });

  it("never leaks stack traces or SQL errors", async () => {
    const r = await callRoute(mods.get("/api/graph")!, "GET", "/api/graph", { token: tokens.viewer, query: "focus=00000000-0000-0000-0000-00000000000z" });
    expect(r.status).toBeLessThan(500);
    expect(r.text).not.toMatch(/at \w+ \(|syntax|relation|uuid:/i);
    const bad = await callRoute(mods.get("/api/assessments")!, "POST", "/api/assessments", { token: tokens.analyst, body: "not json" as any });
    expect(bad.status).toBe(400);
  });
});
