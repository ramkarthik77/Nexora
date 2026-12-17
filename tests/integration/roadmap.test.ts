import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q, closePool } from "@/server/db";
import { listRoadmap, regenerateRoadmap, schedule, themeForDomain } from "@/server/roadmap";
import { buildFixture, dropFixture, type EFixture } from "./fixtures/agent-e";

let f: EFixture;
beforeAll(async () => { f = await buildFixture(); });
afterAll(async () => { if (f) await dropFixture(f); await closePool(); });

const now = new Date("2026-12-17T12:00:00Z");

describe("remediation roadmap", () => {
  it("schedules by theme and applies overrides", () => {
    expect(themeForDomain("dependencies")).toBe("Engineering improvements");
    expect(themeForDomain("monitoring")).toBe("Operational resilience");
    expect(themeForDomain("access")).toBe("Security foundations");
    expect(schedule({ severity: "critical", domain: "documentation", slaDueAt: null, now, year: 2027 }).phase).toBe("immediate");
    expect(schedule({ severity: "medium", domain: "documentation", slaDueAt: null, now, year: 2027 }).phase).toBe("q4");
    const sla = schedule({ severity: "medium", domain: "documentation", slaDueAt: new Date("2027-02-15T00:00:00Z"), now, year: 2027 });
    expect(sla.phase).toBe("q1");
    expect(sla.overrideReason).toMatch(/SLA due 2027-02-15 overrides Q4 2027/);
    expect(sla.targetDate).toBe("2027-02-15");
    expect(schedule({ severity: "low", domain: "monitoring", slaDueAt: new Date("2026-12-20T00:00:00Z"), now, year: 2027 }).phase).toBe("immediate");
    expect(schedule({ severity: "low", domain: "monitoring", slaDueAt: new Date("2026-12-01T00:00:00Z"), now, year: 2027 }).overrideReason).toMatch(/overdue/);
    expect(schedule({ severity: "high", domain: "documentation", slaDueAt: null, now, year: 2027 }).phase).toBe("q1");
  });

  it("generates from findings, debt and gaps, retaining source ids, owners, dates and acceptance criteria", async () => {
    const r = await regenerateRoadmap(f.ws, f.admin.id);
    const { items, phases } = await listRoadmap(f.ws);
    // 5 open findings (closed excluded), 2 open debt items (done excluded), 1 open gap.
    expect(r.items).toBe(8);
    expect(items.length).toBe(8);
    expect(phases.map((p) => p.id)).toEqual(["immediate", "q1", "q2", "q3", "q4"]);
    for (const i of items) {
      expect(i.source_id).toBeTruthy();
      expect(i.source_ref).toBeTruthy();
      expect(i.target_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(i.acceptance_criteria.length).toBeGreaterThan(10);
      expect(i.rationale.length).toBeGreaterThan(5);
    }
    const byRef = (ref: string) => items.find((i) => i.source_ref === ref)!;
    expect(byRef("NXF-0001").source_id).toBe(f.findings.cert);
    expect(byRef("NXF-0001").phase).toBe("immediate");
    expect(byRef("NXF-0001").theme).toBe("Critical remediation");
    expect(byRef("NXF-0001").owner).toBe("Dana Ops");
    expect(byRef("NXF-0001").acceptance_criteria).toMatch(/regression evidence/);
    expect(byRef("NXF-0004").phase).toBe("q1"); // documentation → Q4 theme, SLA override to Q1
    expect(byRef("NXF-0004").override_reason).toMatch(/SLA/);
    expect(byRef("TD-001").source_id).toBe(f.debts.cicd);
    expect(byRef("TD-001").phase).toBe("q2");
    expect(byRef("TD-001").acceptance_criteria).toBe("Pipeline blocks merges failing tests and SAST");
    expect(items.find((i) => i.source_type === "gap")!.source_id).toBe(f.gapId);
    expect(items.some((i) => i.source_ref === "NXF-0006")).toBe(false);
    // Critical items always precede quarterly items and nothing critical is scheduled later.
    expect(items.filter((i) => i.severity === "critical").every((i) => i.phase === "immediate")).toBe(true);
  });

  it("regenerates idempotently (upsert by source) and drops resolved sources", async () => {
    const before = await listRoadmap(f.ws);
    const certItem = before.items.find((i) => i.source_ref === "NXF-0001")!;
    await regenerateRoadmap(f.ws, f.admin.id);
    const again = await listRoadmap(f.ws);
    expect(again.items.length).toBe(before.items.length);
    expect(again.items.find((i) => i.source_ref === "NXF-0001")!.id).toBe(certItem.id);
    await q(`update findings set status = 'closed' where id = $1`, [f.findings.cert]);
    await regenerateRoadmap(f.ws, f.admin.id);
    const after = await listRoadmap(f.ws);
    expect(after.items.some((i) => i.source_ref === "NXF-0001")).toBe(false);
    await q(`update findings set status = 'confirmed' where id = $1`, [f.findings.cert]);
    const audits = await q(`select count(*)::int n from audit_log where workspace_id = $1 and action = 'roadmap.regenerated'`, [f.ws]);
    expect(audits[0].n).toBeGreaterThanOrEqual(3);
    expect((await listRoadmap(f.otherWs)).items.length).toBe(0);
  });
});
