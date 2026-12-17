// Tenant isolation: for EVERY dynamic [id] API route, a signed-in admin of workspace A requesting workspace B's ids
// gets 404 (never B's data, never a 5xx); every [id] route rejects a malformed id with 400. Also covers id-like
// query/body parameters (focus, blast id, preview entity, assistant conversation/context, assessment framework).
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("next/headers", () => import("./fixtures/next-headers-mock"));
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { createSession } from "@/server/auth";
import { callRoute, fill, paramNames, routeFiles, METHODS, type Method } from "./fixtures/http";

const id = async (sql: string, args: unknown[]) => (await one<{ id: string }>(sql, args))!.id;

interface Ws { ws: string; user: string; root: string; doc: string; ver: string; claim: string; entity: string; fw: string; fv: string; control: string; mapping: string; assessment: string; finding: string; debt: string; investigation: string; conversation: string; job: string; policy: string; report: string; run: string; conflict: string }

async function makeWorkspace(tag: string, role: string): Promise<Ws> {
  const ws = await id(`insert into workspaces(slug, name) values ($1,$2) returning id`, [`iso-${tag}-${crypto.randomBytes(4).toString("hex")}`, `Isolation ${tag}`]);
  const user = await id(`insert into users(email, name, password_hash) values ($1,$2,'x') returning id`, [`iso-${tag}-${crypto.randomUUID()}@test.local`, `Iso ${tag}`]);
  await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,$3)`, [ws, user, role]);
  const root = await id(`insert into evidence_roots(workspace_id, label, path) values ($1,'Iso',$2) returning id`, [ws, `/tmp/iso-${crypto.randomUUID()}`]);
  const doc = await id(`insert into documents(workspace_id, root_id, rel_path, file_name, format, processing_status) values ($1,$2,'secret/Tenant ${tag}.md','Tenant ${tag}.md','md','parsed') returning id`, [ws, root]);
  const ver = await id(`insert into document_versions(workspace_id, document_id, version_no, content_hash, size_bytes) values ($1,$2,1,$3,10) returning id`, [ws, doc, crypto.randomUUID()]);
  await q(`update documents set current_version_id = $1 where id = $2`, [ver, doc]);
  const seg = await id(`insert into document_segments(workspace_id, version_id, ordinal, kind, locator, text) values ($1,$2,1,'paragraph','{"paragraph":1}','Tenant ${tag} private text') returning id`, [ws, ver]);
  const claim = await id(`insert into claims(workspace_id, document_id, version_id, segment_id, locator, capability, subject_type, subject_key, predicate, value, confidence, status, fingerprint)
     values ($1,$2,$3,$4,'{"paragraph":1}','estate_discovery','application','app-${tag}','owner','"x"',0.9,'proposed',$5) returning id`, [ws, doc, ver, seg, crypto.randomUUID()]);
  const claim2 = await id(`insert into claims(workspace_id, document_id, version_id, segment_id, locator, capability, subject_type, subject_key, predicate, value, confidence, status, fingerprint)
     values ($1,$2,$3,$4,'{"paragraph":1}','estate_discovery','application','app-${tag}','owner','"y"',0.9,'conflicting',$5) returning id`, [ws, doc, ver, seg, crypto.randomUUID()]);
  const entity = await id(`insert into entities(workspace_id, type, key, name, category, verification_status) values ($1,'application',$2,$3,'Applications','confirmed') returning id`, [ws, `app-${tag}`, `App ${tag}`]);
  const fw = await id(`insert into frameworks(workspace_id, key, name) values ($1,$2,'FW') returning id`, [ws, `fw-${tag}`]);
  const fv = await id(`insert into framework_versions(workspace_id, framework_id, version_no, content_hash) values ($1,$2,1,$3) returning id`, [ws, fw, crypto.randomUUID()]);
  const section = await id(`insert into framework_sections(workspace_id, framework_version_id, original_id, title, ordinal) values ($1,$2,'1','S',1) returning id`, [ws, fv]);
  const control = await id(`insert into controls(workspace_id, framework_version_id, section_id, original_id, title, ordinal) values ($1,$2,$3,'1.1','C',1) returning id`, [ws, fv, section]);
  const mapping = await id(`insert into control_mappings(workspace_id, control_id, entity_id, origin, status) values ($1,$2,$3,'engine','proposed') returning id`, [ws, control, entity]);
  const assessment = await id(`insert into assessments(workspace_id, framework_version_id, name) values ($1,$2,'A') returning id`, [ws, fv]);
  await q(`insert into control_results(workspace_id, assessment_id, control_id) values ($1,$2,$3)`, [ws, assessment, control]);
  const finding = await id(`insert into findings(workspace_id, ref, title, description, domain, severity, source_kind, status, fingerprint) values ($1,'ISO-1','F','d','waf','low','document_reported','discovered',$2) returning id`, [ws, crypto.randomUUID()]);
  const debt = await id(`insert into tech_debt(workspace_id, ref, area, title, priority, fingerprint) values ($1,'NXD-0001','architecture','D','low',$2) returning id`, [ws, crypto.randomUUID()]);
  const investigation = await id(`insert into investigations(workspace_id, title, target_entity_id, scenario, status, result) values ($1,'I',$2,'unavailable','open','{}') returning id`, [ws, entity]);
  const conversation = await id(`insert into conversations(workspace_id, user_id, title) values ($1,$2,'C') returning id`, [ws, user]);
  const job = await id(`insert into jobs(workspace_id, kind, status) values ($1,'pipeline.run','failed') returning id`, [ws]);
  const policy = await id(`insert into control_policies(workspace_id, key, version, contract, name, expected) values ($1,'p',1,'waf','P','{"covered":true}') returning id`, [ws]);
  const report = await id(`insert into report_snapshots(workspace_id, kind, title, data) values ($1,'audit','R','{"kind":"audit","title":"R","subtitle":"","generatedAt":"2026-01-01T00:00:00Z","workspace":"W","metrics":[],"sections":[],"citations":[],"notes":[],"params":{}}') returning id`, [ws]);
  const run = await id(`insert into pipeline_runs(workspace_id, root_id, status) values ($1,$2,'completed') returning id`, [ws, root]);
  const conflict = await id(`insert into conflicts(workspace_id, entity_id, subject_type, subject_key, attribute, claim_ids, values, status) values ($1,$2,'application',$3,'owner',$4,'["x","y"]','open') returning id`, [ws, entity, `app-${tag}`, [claim, claim2]]);
  return { ws, user, root, doc, ver, claim, entity, fw, fv, control, mapping, assessment, finding, debt, investigation, conversation, job, policy, report, run, conflict };
}

let A: Ws, B: Ws, token = "", sameWsOtherUserConversation = "";
const mods = new Map<string, Record<string, any>>();
const files = routeFiles();

beforeAll(async () => {
  await migrate();
  A = await makeWorkspace("a", "admin");
  B = await makeWorkspace("b", "admin");
  token = await createSession(A.user, A.ws);
  const other = await id(`insert into users(email, name, password_hash) values ($1,'Other A user','x') returning id`, [`iso-a2-${crypto.randomUUID()}@test.local`]);
  await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,'viewer')`, [A.ws, other]);
  sameWsOtherUserConversation = await id(`insert into conversations(workspace_id, user_id, title) values ($1,$2,'private') returning id`, [A.ws, other]);
  for (const f of files) mods.set(f.route, await import(/* @vite-ignore */ f.file));
}, 120_000);
afterAll(async () => {
  await q(`delete from workspaces where id = any($1::uuid[])`, [[A.ws, B.ws]]);
  await closePool();
});

/** Foreign (workspace B) params and a valid body per dynamic route + method, so the request reaches the id lookup. */
const CASES: { route: string; method: Method; params: () => Record<string, string>; body?: () => unknown; query?: () => string; expect?: number }[] = [
  { route: "/api/assessments/[id]", method: "GET", params: () => ({ id: B.assessment }) },
  { route: "/api/assessments/[id]/results/[controlId]", method: "POST", params: () => ({ id: B.assessment, controlId: B.control }), body: () => ({ outcome: "manual_review" }) },
  { route: "/api/assessments/[id]/results/[controlId]", method: "POST", params: () => ({ id: A.assessment, controlId: B.control }), body: () => ({ outcome: "manual_review" }) },
  { route: "/api/assistant/[id]", method: "GET", params: () => ({ id: B.conversation }) },
  { route: "/api/assistant/[id]", method: "DELETE", params: () => ({ id: B.conversation }) },
  { route: "/api/assistant/[id]", method: "GET", params: () => ({ id: sameWsOtherUserConversation }) },
  { route: "/api/assistant/[id]", method: "DELETE", params: () => ({ id: sameWsOtherUserConversation }) },
  { route: "/api/controls/[id]", method: "GET", params: () => ({ id: B.control }) },
  { route: "/api/controls/[id]/mappings", method: "POST", params: () => ({ id: B.control }), body: () => ({ documentId: A.doc, rationale: "Supports the control" }) },
  { route: "/api/controls/[id]/mappings/[mappingId]", method: "PATCH", params: () => ({ id: B.control, mappingId: B.mapping }), body: () => ({ status: "approved" }) },
  { route: "/api/controls/[id]/mappings/[mappingId]", method: "PATCH", params: () => ({ id: A.control, mappingId: B.mapping }), body: () => ({ status: "approved" }) },
  { route: "/api/debt/[id]", method: "GET", params: () => ({ id: B.debt }) },
  { route: "/api/debt/[id]", method: "PATCH", params: () => ({ id: B.debt }), body: () => ({ title: "Hijacked" }) },
  { route: "/api/documents/[id]", method: "GET", params: () => ({ id: B.doc }) },
  { route: "/api/entities/[id]", method: "GET", params: () => ({ id: B.entity }) },
  { route: "/api/evidence-roots/[id]", method: "DELETE", params: () => ({ id: B.root }) },
  { route: "/api/findings/[id]", method: "GET", params: () => ({ id: B.finding }) },
  { route: "/api/findings/[id]", method: "PATCH", params: () => ({ id: B.finding }), body: () => ({ owner: "attacker" }) },
  { route: "/api/findings/[id]/duplicate", method: "POST", params: () => ({ id: B.finding }), body: () => ({ duplicateOf: A.finding }) },
  { route: "/api/findings/[id]/duplicate", method: "POST", params: () => ({ id: A.finding }), body: () => ({ duplicateOf: B.finding }) },
  { route: "/api/findings/[id]/events", method: "POST", params: () => ({ id: B.finding }), body: () => ({ kind: "comment", description: "cross tenant" }) },
  { route: "/api/findings/[id]/transition", method: "POST", params: () => ({ id: B.finding }), body: () => ({ to: "reviewed" }) },
  { route: "/api/frameworks/[id]/diff", method: "GET", params: () => ({ id: B.fw }), query: () => `from=${B.fv}&to=${B.fv}` },
  { route: "/api/frameworks/[id]/diff", method: "GET", params: () => ({ id: A.fw }), query: () => `from=${A.fv}&to=${B.fv}` },
  { route: "/api/frameworks/versions/[versionId]", method: "GET", params: () => ({ versionId: B.fv }) },
  { route: "/api/impact/[entityId]", method: "GET", params: () => ({ entityId: B.entity }) },
  { route: "/api/impact/[entityId]", method: "GET", params: () => ({ entityId: B.entity }), query: () => "scenario=compromised" },
  { route: "/api/investigations/[id]", method: "GET", params: () => ({ id: B.investigation }) },
  { route: "/api/investigations/[id]", method: "PATCH", params: () => ({ id: B.investigation }), body: () => ({ status: "closed" }) },
  { route: "/api/jobs/[id]/retry", method: "POST", params: () => ({ id: B.job }) },
  { route: "/api/pipeline/runs/[id]", method: "GET", params: () => ({ id: B.run }) },
  { route: "/api/pipeline/runs/[id]/cancel", method: "POST", params: () => ({ id: B.run }) },
  { route: "/api/policies/[id]", method: "PATCH", params: () => ({ id: B.policy }), body: () => ({ active: false }) },
  { route: "/api/reports/[id]", method: "GET", params: () => ({ id: B.report }) },
  { route: "/api/reports/[id]/export", method: "GET", params: () => ({ id: B.report }), query: () => "format=json" },
  { route: "/api/review/claims/[id]", method: "POST", params: () => ({ id: B.claim }), body: () => ({ decision: "reject" }) },
  { route: "/api/review/conflicts/[id]", method: "POST", params: () => ({ id: B.conflict }), body: () => ({ chosenClaimId: B.claim }) },
  { route: "/api/settings/frameworks/[id]", method: "PATCH", params: () => ({ id: B.fv }), body: () => ({ status: "inactive" }) },
  { route: "/api/users/[id]", method: "PATCH", params: () => ({ id: B.user }), body: () => ({ role: "viewer" }) },
];

describe("tenant isolation for every dynamic [id] route", () => {
  it("has a cross-workspace case for every dynamic route and method", () => {
    const missing: string[] = [];
    for (const f of files) {
      if (!paramNames(f.route).length) continue;
      for (const m of METHODS) if (typeof mods.get(f.route)?.[m] === "function" && !CASES.some((c) => c.route === f.route && c.method === m)) missing.push(`${m} ${f.route}`);
    }
    expect(missing).toEqual([]);
  });

  it("returns 404 for another workspace's (or another user's) ids and leaves their rows untouched", async () => {
    const bad: string[] = [];
    for (const c of CASES) {
      const params = c.params();
      const r = await callRoute(mods.get(c.route)!, c.method, fill(c.route, params), { token, params, body: c.body?.(), query: c.query?.() });
      if (r.status !== (c.expect ?? 404)) bad.push(`${c.method} ${fill(c.route, params)} → ${r.status} ${r.text.slice(0, 160)}`);
      if (/Tenant b|App b|ISO-1|NXD-0001/.test(r.text)) bad.push(`${c.method} ${c.route} leaked workspace B data`);
    }
    expect(bad).toEqual([]);
    const f = await one<any>(`select owner, status, duplicate_of from findings where id = $1`, [B.finding]);
    expect(f).toMatchObject({ owner: null, status: "discovered", duplicate_of: null });
    expect((await one<any>(`select title from tech_debt where id = $1`, [B.debt]))!.title).toBe("D");
    expect((await one<any>(`select status from claims where id = $1`, [B.claim]))!.status).toBe("proposed");
    expect((await one<any>(`select status from conflicts where id = $1`, [B.conflict]))!.status).toBe("open");
    expect((await one<any>(`select status from control_mappings where id = $1`, [B.mapping]))!.status).toBe("proposed");
    expect((await one<any>(`select role from memberships where user_id = $1 and workspace_id = $2`, [B.user, B.ws]))!.role).toBe("admin");
    expect(await one(`select 1 from evidence_roots where id = $1`, [B.root])).toBeTruthy();
    expect(await one(`select 1 from conversations where id = $1`, [sameWsOtherUserConversation])).toBeTruthy();
  });

  it("rejects malformed ids with 400 on every dynamic route (never 500)", async () => {
    const bad: string[] = [];
    for (const c of CASES) {
      const params = Object.fromEntries(Object.keys(c.params()).map((k) => [k, "not-a-uuid"]));
      const r = await callRoute(mods.get(c.route)!, c.method, fill(c.route, params), { token, params, body: c.body?.(), query: c.query?.() });
      if (r.status !== 400) bad.push(`${c.method} ${c.route} → ${r.status}`);
    }
    expect(bad).toEqual([]);
  });

  it("isolates id-like query and body parameters", async () => {
    const r = async (route: string, method: Method, o: { query?: string; body?: unknown }) => (await callRoute(mods.get(route)!, method, route, { token, ...o })).status;
    expect(await r("/api/graph", "GET", { query: `focus=${B.entity}` })).toBe(404);
    expect(await r("/api/graph/blast", "GET", { query: `id=${B.entity}` })).toBe(404);
    expect(await r("/api/reports/preview", "GET", { query: `kind=application_security&entityId=${B.entity}` })).toBe(404);
    expect(await r("/api/reports/preview", "GET", { query: `kind=assessment&frameworkVersionId=${B.fv}` })).toBe(404);
    expect(await r("/api/reports", "POST", { body: { kind: "incident_impact", params: { entityId: B.entity } } })).toBe(404);
    expect(await r("/api/assistant", "POST", { body: { question: "What is this?", conversationId: B.conversation } })).toBe(404);
    expect(await r("/api/assistant", "POST", { body: { question: "What is this?", context: { entityId: B.entity } } })).toBe(404);
    expect(await r("/api/assessments", "POST", { body: { frameworkVersionId: B.fv, name: "Cross tenant" } })).toBe(404);
    expect(await r("/api/assessments", "POST", { body: { frameworkVersionId: A.fv, name: "Cross scope", scopeEntityId: B.entity } })).toBe(422);
    expect(await r("/api/investigations", "POST", { body: { entityId: B.entity, scenario: "unavailable" } })).toBe(422);
    expect(await r("/api/debt", "POST", { body: { area: "architecture", title: "Cross", priority: "low", entityId: B.entity } })).toBe(422);
    expect(await r("/api/debt", "POST", { body: { area: "architecture", title: "Cross", priority: "low", dependsOn: [B.debt] } })).toBe(422);
    expect(await r("/api/pipeline/runs", "POST", { body: { rootId: B.root } })).toBe(404);
    expect(await r("/api/review/claims", "POST", { body: { ids: [B.claim], decision: "confirm" } })).toBe(404);
    const gaps = await callRoute(mods.get("/api/gaps")!, "GET", "/api/gaps", { token, query: `entity=${B.entity}` });
    expect(gaps.status).toBe(200);
    expect(gaps.json.gaps).toEqual([]);
    const ents = await callRoute(mods.get("/api/entities")!, "GET", "/api/entities", { token, query: `ids=${B.entity}` });
    expect(ents.json.rows).toEqual([]);
    const graphSet = await callRoute(mods.get("/api/graph")!, "GET", "/api/graph", { token, query: `ids=${B.entity}` });
    expect(graphSet.json.nodes).toEqual([]);
    const search = await callRoute(mods.get("/api/search")!, "GET", "/api/search", { token, query: "q=Tenant%20b" });
    expect(search.json.hits).toEqual([]);
  });
});
