// Incident response: blast radius (confirmed vs potential), investigations, impact trees, recovery readiness.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@/server/migrate";
import { closePool, q } from "@/server/db";
import { computeBlastRadius } from "@/server/response/blast-radius";
import { relationshipSemantics } from "@/server/response/graph";
import { createInvestigation, getInvestigation, listInvestigations, searchTargets, updateInvestigation } from "@/server/response/investigations";
import { getImpact } from "@/server/response/impact";
import { getRecoveryReadiness } from "@/server/response/recovery";
import { makeFixture, type Fixture } from "./fixtures/agent-d";

let f: Fixture;
const E: Record<string, string> = {};

async function expectStatus(p: Promise<unknown>, status: number) {
  try { await p; } catch (e: any) { expect(e.status).toBe(status); return; }
  throw new Error(`expected HTTP ${status}`);
}

beforeAll(async () => {
  await migrate();
  f = await makeFixture("rsp");
  const restore = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  E.disp = await f.entity("dispatcher", "disp-shared", "Shared Dispatcher");
  E.disp2 = await f.entity("dispatcher", "disp-b", "Dispatcher B");
  E.cdn = await f.entity("cdn", "cdn-edge", "Edge CDN");
  for (const n of [1, 2, 3, 4, 5, 6]) E[`w${n}`] = await f.entity("website", `w${n}.example`, `w${n}.example`);
  E.a1 = await f.entity("application", "a1", "Brand Portal", { business_owner: "Dana Business" });
  E.a2 = await f.entity("application", "a2", "Careers");
  E.baid = await f.entity("baid", "BAID-77", "BAID-77");
  E.eu = await f.entity("region", "eu", "EU");
  E.us = await f.entity("region", "us", "US");
  E.cert = await f.entity("certificate", "cert-shared", "*.example");
  E.person = await f.entity("person", "pat", "Pat Engineer");
  E.rp = await f.entity("recovery_plan", "rp-a1", "Brand Portal DR plan", { rto: "4h", rpo: "1h", last_restore_test: restore });
  E.rb = await f.entity("runbook", "rb-disp", "Dispatcher outage runbook");
  E.mon = await f.entity("monitor", "mon-w1", "w1 uptime");
  E.bk = await f.entity("backup", "bk-a1", "Nightly content backup");

  await f.rel(E.w1, E.disp, "served_by");
  await f.rel(E.w2, E.disp, "served_by");
  await f.rel(E.w3, E.disp, "served_by", "inferred");
  await f.rel(E.cdn, E.disp, "depends_on", "stale");
  await f.rel(E.w4, E.cdn, "served_by");
  await f.rel(E.w6, E.disp, "frobnicates");            // unknown semantics → never confirmed
  await f.rel(E.w5, E.disp2, "served_by");
  await f.rel(E.w1, E.a1, "part_of");
  await f.rel(E.w2, E.a1, "part_of");
  await f.rel(E.a1, E.w5, "has_website");               // must not cascade back down from A1
  await f.rel(E.w3, E.a2, "part_of");
  await f.rel(E.baid, E.a2, "has_application");
  await f.rel(E.w1, E.eu, "in_region");
  await f.rel(E.w3, E.us, "in_region");
  await f.rel(E.w1, E.cert, "uses_certificate");
  await f.rel(E.w2, E.cert, "uses_certificate");
  await f.rel(E.a1, E.person, "owned_by");
  await f.rel(E.a1, E.rp, "has_recovery_plan");
  await f.rel(E.rp, E.bk, "has_backup");
  await f.rel(E.disp, E.rb, "documented_by");
  await f.rel(E.w1, E.mon, "monitored_by");
  await q(`insert into observations(workspace_id, entity_id, contract, observed) values ($1,$2,'monitoring','{"lifecycle":"delivered"}')`, [f.ws, E.mon]);
  const c = await f.claim("runbook", "rb-disp", "exists");
  await q(`insert into entity_evidence(entity_id, claim_id) values ($1,$2)`, [E.rb, c]);
  await f.finding({ ref: "RSP-1", severity: "high", domain: "dispatcher", entityIds: [E.w1], cve: "CVE-2026-1234" });
  await f.finding({ ref: "RSP-X", severity: "low", workspace: f.other });
  E.foreign = await f.entity("dispatcher", "foreign", "Foreign dispatcher", {}, f.other);
});
afterAll(async () => { await closePool(); });

describe("relationship semantics", () => {
  it("classifies direction for known types and flags unknown types", () => {
    expect(relationshipSemantics("served_by").semantics).toBe("dep");
    expect(relationshipSemantics("serves").semantics).toBe("prov");
    expect(relationshipSemantics("owned_by").semantics).toBe("owner");
    expect(relationshipSemantics("has_runbook").semantics).toBe("doc");
    expect(relationshipSemantics("part_of")).toMatchObject({ semantics: "part", partDirection: "up" });
    expect(relationshipSemantics("frobnicates").known).toBe(false);
  });
});

describe("blast radius", () => {
  it("separates confirmed from potential impact and counts sites/apps/regions", async () => {
    const r = await computeBlastRadius(f.ws, E.disp, "unavailable");
    const by = Object.fromEntries(r.affected.map((a) => [a.name, a.impact]));
    expect(by).toMatchObject({ "w1.example": "confirmed", "w2.example": "confirmed", "Brand Portal": "confirmed", "w3.example": "potential", Careers: "potential", "Edge CDN": "potential", "w4.example": "potential", "w6.example": "potential" });
    expect(by["w5.example"]).toBeUndefined();          // no back-cascade through the application
    expect(by["*.example"]).toBeUndefined();           // dependencies are not impacted by an outage
    expect(r.counts.confirmed).toMatchObject({ websites: 2, applications: 1, regions: 1 });
    expect(r.counts.potential).toMatchObject({ websites: 3, applications: 1, regions: 1 });
    expect(r.counts.total).toMatchObject({ websites: 5, applications: 2, regions: 2 });
    expect(r.headline).toBe("Shared Dispatcher unavailable — 5 websites · 2 applications · 2 regions");
    expect(r.affected.find((a) => a.name === "w6.example")!.reason).toMatch(/unknown direction/);
    const p = r.paths.find((x) => x.toName === "Brand Portal")!;
    expect(p.nodes.map((n) => n.name)).toEqual(["Shared Dispatcher", "w1.example", "Brand Portal"]);
    expect(r.sharedDependencies.find((s) => s.name === "*.example")!.dependents).toBe(2);
    expect(r.findings.map((x) => x.ref)).toEqual(["RSP-1"]);
    expect(r.owners.technical.map((o) => o.name)).toContain("Pat Engineer");
    expect(r.owners.business.map((o) => o.name)).toContain("Dana Business");
    const rec = r.recovery.find((x) => x.name === "Dispatcher outage runbook")!;
    expect(rec.evidence[0].fileName).toBe("Backup and Recovery Plan.docx");
    expect(r.recovery.map((x) => x.name)).toContain("Brand Portal DR plan");
    expect(r.evidenceGaps.find((g) => g.kind === "missing_recovery_plan")!.entityName).toBe("Careers");
    expect(r.containment.length).toBeGreaterThan(0);
    expect(r.notice).toMatch(/no autonomous infrastructure changes/i);
    expect(r.graph.edges.every((e) => r.graph.nodes.some((n) => n.id === e.source) && r.graph.nodes.some((n) => n.id === e.target))).toBe(true);
  });

  it("cascades from a BAID down to its applications and websites", async () => {
    const r = await computeBlastRadius(f.ws, E.baid, "unavailable");
    expect(r.counts.total).toMatchObject({ applications: 1, websites: 1 });
  });

  it("follows the engine's vocabulary: routes_through, website serves application, has_baid, part_of dns_zone", async () => {
    const disp = await f.entity("dispatcher", "v-disp", "Vocab Dispatcher");
    const site = await f.entity("website", "v.example", "v.example");
    const app = await f.entity("application", "v-app", "Vocab App");
    const baid = await f.entity("baid", "BAID-V", "BAID-V");
    const zone = await f.entity("dns_zone", "v-zone", "example zone");
    const dom = await f.entity("domain", "v-dom", "v.example domain");
    await f.rel(site, disp, "routes_through");
    await f.rel(site, app, "serves");
    await f.rel(app, baid, "has_baid");
    await f.rel(dom, zone, "part_of");
    await f.rel(dom, site, "frobnicates_unrelated", "stale");
    const r = await computeBlastRadius(f.ws, disp);
    expect(r.affected.map((a) => a.name)).toEqual(expect.arrayContaining(["v.example", "Vocab App", "BAID-V"]));
    expect(r.affected.every((a) => a.name !== "example zone")).toBe(true);   // no roll-up into infrastructure containers
    const byBaid = await computeBlastRadius(f.ws, baid);
    expect(byBaid.affected.map((a) => a.name)).toEqual(expect.arrayContaining(["Vocab App", "v.example"]));
    const byZone = await computeBlastRadius(f.ws, zone);
    expect(byZone.affected.map((a) => a.name)).toContain("v.example domain");
  });

  it("compromise exposes direct dependencies", async () => {
    const r = await computeBlastRadius(f.ws, E.w1, "compromised");
    expect(r.exposedDependencies.map((d) => d.name)).toEqual(expect.arrayContaining(["Shared Dispatcher", "*.example"]));
    expect(r.headline).toMatch(/^w1\.example compromised/);
  });

  it("rejects cross-workspace targets with 404", async () => {
    await expectStatus(computeBlastRadius(f.ws, E.foreign), 404);
    await expectStatus(getImpact(f.ws, E.foreign), 404);
  });
});

describe("investigations", () => {
  it("searches targets by name and CVE, persists and refreshes investigations", async () => {
    const hits = await searchTargets(f.ws, "CVE-2026-1234");
    expect(hits[0]).toMatchObject({ group: "CVE", name: "w1.example" });
    expect((await searchTargets(f.ws, "Shared"))[0].group).toBe("Infrastructure");
    expect(await searchTargets(f.other, "Shared")).toHaveLength(0);
    const { id } = await createInvestigation(f.ws, f.user, { entityId: E.disp, scenario: "unavailable" });
    const inv = await getInvestigation(f.ws, id);
    expect(inv.result.headline).toMatch(/5 websites/);
    const list = await listInvestigations(f.ws);
    expect(list[0].totals.websites).toBe(5);
    await f.rel(E.w3, E.disp, "routes_through");      // second, confirmed path to w3
    const refreshed = await updateInvestigation(f.ws, f.user, id, { refresh: true });
    expect(refreshed.result.counts.confirmed.websites).toBe(3);
    await updateInvestigation(f.ws, f.user, id, { status: "closed" });
    expect((await getInvestigation(f.ws, id)).status).toBe("closed");
    await expectStatus(getInvestigation(f.other, id), 404);
    await expectStatus(createInvestigation(f.ws, f.user, { entityId: E.foreign, scenario: "unavailable" }), 422);
  });
});

describe("impact & recovery", () => {
  it("builds dependents and dependencies trees", async () => {
    const r = await getImpact(f.ws, E.w1);
    expect(r.dependencies.children.map((c) => c.name)).toEqual(expect.arrayContaining(["Shared Dispatcher", "*.example", "EU"]));
    expect(r.dependents.children.map((c) => c.name)).toContain("Brand Portal");
    expect(r.context.map((c) => c.name)).toContain("w1 uptime");
  });

  it("scores recovery readiness from evidence", async () => {
    const r = await getRecoveryReadiness(f.ws);
    const a1 = r.applications.find((a) => a.name === "Brand Portal")!;
    const a2 = r.applications.find((a) => a.name === "Careers")!;
    expect(a1.plan?.name).toBe("Brand Portal DR plan");
    expect(a1.rto).toBe("4h");
    expect(a1.restoreFreshness).toBe("fresh");
    expect(a1.backups.map((b) => b.name)).toContain("Nightly content backup");
    expect(a1.monitors[0].stage).toBe("delivered");
    expect(a1.factors.find((x) => x.id === "runbook")!.status).toBe("missing");
    expect(a1.score).toBe(85);
    expect(a2.score).toBe(0);
    expect(a2.grade).toBe("not_ready");
    expect(r.summary).toMatchObject({ total: 3, withoutPlan: 2 });   // incl. the vocabulary fixture app
  });
});
