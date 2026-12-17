// Cross-module consistency: one pipeline run must produce the same facts in every module
// (dashboard, inventory, graph, impact engine, Ask STRATUM, reports) and match the estate ground truth.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { closePool, one, q } from "@/server/db";
import { migrate } from "@/server/migrate";
import { hashPassword } from "@/server/auth";
import { runPipeline, startRun } from "@/server/pipeline";
import { getDashboard } from "@/server/dashboard/dashboard";
import { listEntities } from "@/server/estate/entities";
import { downstreamDependents } from "@/server/estate/graph";
import { computeBlastRadius } from "@/server/response/blast-radius";
import { ask } from "@/server/ai/orchestrator";
import { generateSnapshot } from "@/server/reports";
import { PRIMARY_GROUND_TRUTH as GT } from "@/server/estate-gen/ground-truth";

let ws: string;
let user: any;

beforeAll(async () => {
  await migrate();
  const slug = `consistency-${Date.now()}`;
  ws = (await one<{ id: string }>(`insert into workspaces(slug, name) values ($1, 'Consistency') returning id`, [slug]))!.id;
  const u = (await one<{ id: string }>(`insert into users(email, name, password_hash) values ($1,'Consistency Admin',$2) returning id`, [`${slug}@test.local`, hashPassword("x-unused-password")]))!;
  await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,'admin')`, [ws, u.id]);
  user = { id: u.id, email: `${slug}@test.local`, name: "Consistency Admin", workspaceId: ws, workspaceName: "Consistency", role: "admin" };
  const root = (await one<{ id: string }>(`insert into evidence_roots(workspace_id, label, path) values ($1,'estate',$2) returning id`, [ws, path.resolve("estate")]))!;
  const run = await startRun({ workspaceId: ws, rootId: root.id, userId: u.id, mode: "full", enqueueJob: false });
  const r = await runPipeline(run.id);
  expect(["completed", "partial"]).toContain(r.status);
}, 300_000);

afterAll(async () => {
  await q(`delete from workspaces where id = $1`, [ws]);
  await closePool();
});

describe("one source of truth across modules", () => {
  it("dashboard, inventory and report agree on applications and websites (= ground truth)", async () => {
    const d: any = await getDashboard(ws);
    const apps = await listEntities(ws, { type: ["application"], page: 1, pageSize: 100 } as any);
    const sites = await listEntities(ws, { type: ["website"], page: 1, pageSize: 100 } as any);
    expect(d.kpis.applications.value).toBe(GT.applications.length);
    expect(d.kpis.websites.value).toBe(GT.websites.total);
    expect((apps as any).total).toBe(GT.applications.length);
    expect((sites as any).total).toBe(GT.websites.total);
    const exec = await generateSnapshot(user, "executive_summary", {});
    const model: any = (exec as any).model ?? exec;
    const metric = (label: string) => model.metrics.find((m: any) => m.label === label)?.value;
    expect(metric("Applications")).toBe(GT.applications.length);
    expect(metric("Open risks")).toBe(d.kpis.openRisks.value);
  });

  it("shared dispatcher impact is identical in the graph, investigations engine and Ask STRATUM (= ground truth)", async () => {
    const disp = await one<{ id: string }>(`select id from entities where workspace_id = $1 and type = 'dispatcher' and key = $2`, [ws, GT.sharedDispatcher.id]);
    expect(disp).toBeTruthy();
    const br = await computeBlastRadius(ws, disp!.id, "unavailable");
    const apps = br.affected.filter((a) => a.type === "application").map((a) => a.name).sort();
    expect(apps).toEqual([...GT.sharedDispatcher.applications].sort());
    expect(br.counts.total.websites).toBe(GT.sharedDispatcher.websites.length);
    expect(br.counts.total.regions).toBe(GT.sharedDispatcher.regions.length);
    const g = await downstreamDependents(ws, disp!.id, 10);
    expect(g.affected.length).toBe(br.affected.length);
    const answer: any = (await ask(user, { question: "Which applications are at risk if our shared Dispatcher fails?" })).message;
    const a = answer.answer;
    const appMetric = a.metrics.find((m: any) => /application/i.test(m.label));
    expect(appMetric.value).toBe(br.counts.confirmed.applications);
    expect(answer.citations.length).toBeGreaterThan(0);
  });

  it("findings reference real evidence and every finding cites a document locator", async () => {
    const orphan = await one<{ n: number }>(`select count(*)::int n from findings f where f.workspace_id = $1 and f.duplicate_of is null and not exists (select 1 from finding_evidence fe where fe.finding_id = f.id)`, [ws]);
    expect(orphan!.n).toBe(0);
  });

  it("assessments come from the imported frameworks with no automatic Pass", async () => {
    const fw = await q<{ name: string; controls: number }>(`select f.name, count(c.id)::int controls from frameworks f join framework_versions v on v.framework_id = f.id and v.status = 'active' join controls c on c.framework_version_id = v.id where f.workspace_id = $1 group by f.name`, [ws]);
    for (const t of GT.frameworks) expect(fw.find((f) => f.name === t.name)?.controls).toBe(t.controls);
    const pass = await one<{ n: number }>(`select count(*)::int n from control_results where workspace_id = $1 and outcome = 'pass'`, [ws]);
    expect(pass!.n).toBe(0);
  });

  it("roadmap items trace back to existing findings, debt or gaps", async () => {
    const dangling = await one<{ n: number }>(
      `select count(*)::int n from roadmap_items r where r.workspace_id = $1 and not exists (
         select 1 from findings f where f.id = r.source_id union all select 1 from tech_debt t where t.id = r.source_id union all select 1 from evidence_gaps g where g.id = r.source_id)`, [ws]);
    expect(dangling!.n).toBe(0);
    const total = await one<{ n: number }>(`select count(*)::int n from roadmap_items where workspace_id = $1`, [ws]);
    expect(total!.n).toBeGreaterThan(0);
  });

  it("secret values from documents never reach any table", async () => {
    for (const s of GT.secrets) {
      const hits = await one<{ n: number }>(
        `select (select count(*) from document_segments where workspace_id = $1 and (text like '%' || $2 || '%' or coalesce(data::text,'') like '%' || $2 || '%'))
              + (select count(*) from claims where workspace_id = $1 and coalesce(value::text,'') like '%' || $2 || '%')
              + (select count(*) from findings where workspace_id = $1 and (description like '%' || $2 || '%' or title like '%' || $2 || '%'))
              + (select count(*) from entities where workspace_id = $1 and attributes::text like '%' || $2 || '%') as n`, [ws, s.value]);
      expect(Number(hits!.n)).toBe(0);
    }
  });
});
