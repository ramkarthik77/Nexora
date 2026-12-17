// Security findings lifecycle, posture and technical debt — real PostgreSQL (nexora_test), dedicated workspaces.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { addFindingEvent, getFinding, linkDuplicate, listFindings, slaState, transitionFinding, updateFinding } from "@/server/security/findings";
import { getPosture } from "@/server/security/posture";
import { createDebt, getDebt, listDebt, updateDebt } from "@/server/security/debt";
import { makeFixture, type Fixture } from "./fixtures/agent-d";

let f: Fixture;
const ids: Record<string, string> = {};

async function expectStatus(p: Promise<unknown>, status: number, msg?: RegExp) {
  try { await p; } catch (e: any) {
    expect(e.status).toBe(status);
    if (msg) expect(e.message).toMatch(msg);
    return e;
  }
  throw new Error(`expected HTTP ${status}`);
}

beforeAll(async () => {
  await migrate();
  f = await makeFixture("sec");
  ids.cert = await f.entity("certificate", "cert-www", "*.brand.example");
  ids.waf = await f.entity("waf", "waf-prod", "Prod WAF");
  ids.mon = await f.entity("monitor", "mon-1", "Uptime monitor");
  const c = await f.claim("certificate", "cert-www", "expires_at", "2026-01-01");
  ids.claim = c;
  ids.crit = await f.finding({ ref: "SEC-1", severity: "critical", entityIds: [ids.cert], claimIds: [c], slaDays: -2 });
  ids.high = await f.finding({ ref: "SEC-2", severity: "high", status: "confirmed", domain: "waf", sourceKind: "scanner", entityIds: [ids.waf] });
  ids.med = await f.finding({ ref: "SEC-3", severity: "medium", domain: "monitoring", sourceKind: "ai_suggested" });
  ids.dup = await f.finding({ ref: "SEC-4", severity: "critical", entityIds: [ids.cert] });
  ids.foreign = await f.finding({ ref: "SEC-X", severity: "low", workspace: f.other });
  await q(`insert into observations(workspace_id, entity_id, contract, observed) values ($1,$2,'certificates','{"bucket":"expired","days":-12}'),($1,$3,'waf','{"mode":"monitoring_only"}'),($1,$4,'monitoring','{"lifecycle":"delivered"}')`, [f.ws, ids.cert, ids.waf, ids.mon]);
  const pol = await one(`insert into control_policies(workspace_id, key, version, contract, name, expected, severity) values ($1,'cert-not-expired',1,'certificates','Certificates must not be expired','{"bucket_not_in":["expired"]}','critical') returning id`, [f.ws]);
  const obs = await one(`select id from observations where workspace_id = $1 and contract = 'certificates'`, [f.ws]);
  await q(`insert into policy_evaluations(workspace_id, policy_id, observation_id, verdict) values ($1,$2,$3,'violation')`, [f.ws, pol!.id, obs!.id]);
});
afterAll(async () => { await closePool(); });

describe("finding lifecycle", () => {
  it("lists findings with evidence, SLA state and domain labels", async () => {
    const list = await listFindings(f.ws);
    expect(list.map((x) => x.ref)).toEqual(expect.arrayContaining(["SEC-1", "SEC-2", "SEC-3", "SEC-4"]));
    expect(list.find((x) => x.ref === "SEC-X")).toBeUndefined();
    const crit = list.find((x) => x.ref === "SEC-1")!;
    expect(crit.sla_state).toBe("overdue");
    expect(crit.evidence_count).toBe(1);
    expect(crit.domain_label).toBe("Certificates");
    const d = await getFinding(f.ws, ids.crit);
    expect(d.evidence[0].fileName).toBe("Backup and Recovery Plan.docx");
    expect(d.evidence[0].snippet).toMatch(/golden image/);
    expect(d.evidence[0].locatorText).toMatch(/Dispatcher recovery/);
    expect(d.entities[0].name).toBe("*.brand.example");
  });

  it("rejects transitions outside FINDING_TRANSITIONS", async () => {
    await expectStatus(transitionFinding(f.ws, f.user, ids.crit, { to: "closed" }), 422, /cannot move/);
  });

  it("blocks closing/validating a critical finding without regression evidence, allows it with evidence", async () => {
    await transitionFinding(f.ws, f.user, ids.crit, { to: "reviewed" });
    await transitionFinding(f.ws, f.user, ids.crit, { to: "confirmed" });
    await transitionFinding(f.ws, f.user, ids.crit, { to: "remediated", note: "Certificate renewed" });
    await expectStatus(transitionFinding(f.ws, f.user, ids.crit, { to: "validated" }), 422, /regression or remediation evidence/);
    const d = await getFinding(f.ws, ids.crit);
    expect(d.lifecycle.blocked).toContain("validated");
    await expectStatus(addFindingEvent(f.ws, f.user, ids.crit, { kind: "regression_evidence", description: "Renewal verified", reference: "" }), 422, /reference/);
    await expectStatus(addFindingEvent(f.ws, f.user, ids.crit, { kind: "regression_evidence", description: "Renewal verified", reference: "00000000-0000-0000-0000-000000000000" }), 422, /does not exist/);
    await addFindingEvent(f.ws, f.user, ids.crit, { kind: "regression_evidence", description: "Renewed certificate scan shows 365 days remaining", reference: f.docId });
    await transitionFinding(f.ws, f.user, ids.crit, { to: "validated" });
    await transitionFinding(f.ws, f.user, ids.crit, { to: "closed" });
    const after = await getFinding(f.ws, ids.crit);
    expect(after.finding.status).toBe("closed");
    expect(after.events.map((e: any) => e.event)).toEqual(expect.arrayContaining(["regression_evidence", "status_change"]));
    expect(after.events.find((e: any) => e.event === "regression_evidence").evidence.documentName).toBe("Backup and Recovery Plan.docx");
    const audits = await q(`select action from audit_log where workspace_id = $1 and target_id = $2`, [f.ws, ids.crit]);
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["finding.transition", "finding.regression_evidence"]));
  });

  it("reopening requires fresh regression evidence before closing again", async () => {
    await transitionFinding(f.ws, f.user, ids.crit, { to: "confirmed", note: "Regression observed" });
    const d = await getFinding(f.ws, ids.crit);
    expect(d.events[0].event).toBe("reopened");
    await transitionFinding(f.ws, f.user, ids.crit, { to: "remediated" });
    await expectStatus(transitionFinding(f.ws, f.user, ids.crit, { to: "validated" }), 422);
  });

  it("high findings are gated too; medium findings close without evidence", async () => {
    await transitionFinding(f.ws, f.user, ids.high, { to: "remediated" });
    await expectStatus(transitionFinding(f.ws, f.user, ids.high, { to: "validated" }), 422);
    await transitionFinding(f.ws, f.user, ids.med, { to: "reviewed" });
    await transitionFinding(f.ws, f.user, ids.med, { to: "confirmed" });
    await transitionFinding(f.ws, f.user, ids.med, { to: "remediated" });
    await transitionFinding(f.ws, f.user, ids.med, { to: "validated" });
    await transitionFinding(f.ws, f.user, ids.med, { to: "closed" });
  });

  it("false positive and accepted risk need justification; accepted risk needs a future review date; both reopen", async () => {
    const fp = await f.finding({ ref: "SEC-5", severity: "high" });
    await expectStatus(transitionFinding(f.ws, f.user, fp, { to: "false_positive" }), 422, /justification/);
    await transitionFinding(f.ws, f.user, fp, { to: "false_positive", note: "Scanner matched a decommissioned host" });
    expect((await getFinding(f.ws, fp)).finding.resolution_note).toMatch(/decommissioned/);
    await transitionFinding(f.ws, f.user, fp, { to: "discovered" });
    expect((await getFinding(f.ws, fp)).finding.resolution_note).toBeNull();

    const ar = await f.finding({ ref: "SEC-6", severity: "medium" });
    await expectStatus(transitionFinding(f.ws, f.user, ar, { to: "accepted_risk", note: "Compensating control in place" }), 422, /review\/expiry date/);
    await expectStatus(transitionFinding(f.ws, f.user, ar, { to: "accepted_risk", note: "Compensating control in place", acceptedUntil: "2020-01-01" }), 422, /future/);
    const until = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
    await transitionFinding(f.ws, f.user, ar, { to: "accepted_risk", note: "Compensating control in place", acceptedUntil: until });
    const d = await getFinding(f.ws, ar);
    expect(d.finding.status).toBe("accepted_risk");
    expect(new Date(d.finding.accepted_until).toISOString().slice(0, 10)).toBe(until);
    await transitionFinding(f.ws, f.user, ar, { to: "confirmed", note: "Control removed" });
    const re = await getFinding(f.ws, ar);
    expect(re.finding.accepted_until).toBeNull();
    expect(re.events[0].event).toBe("reopened");
  });

  it("links duplicates (shown on both), rejects chains and self-links, and unlinks", async () => {
    await expectStatus(linkDuplicate(f.ws, f.user, ids.dup, ids.dup), 422, /itself/);
    await linkDuplicate(f.ws, f.user, ids.dup, ids.crit, "Same certificate from conflicting export");
    const dup = await getFinding(f.ws, ids.dup);
    expect(dup.duplicateOf?.ref).toBe("SEC-1");
    const primary = await getFinding(f.ws, ids.crit);
    expect(primary.duplicates.map((d: any) => d.ref)).toContain("SEC-4");
    expect(primary.events.some((e: any) => e.event === "duplicate_linked")).toBe(true);
    await expectStatus(linkDuplicate(f.ws, f.user, ids.high, ids.dup), 422, /itself a duplicate/);
    await linkDuplicate(f.ws, f.user, ids.dup, null);
    expect((await getFinding(f.ws, ids.dup)).duplicateOf).toBeNull();
  });

  it("updates the owner with an audited event", async () => {
    await updateFinding(f.ws, f.user, ids.high, { owner: "Edge Platform Team" });
    const d = await getFinding(f.ws, ids.high);
    expect(d.finding.owner).toBe("Edge Platform Team");
    expect(d.events[0].event).toBe("updated");
  });

  it("enforces tenant isolation (cross-workspace ids are 404)", async () => {
    await expectStatus(getFinding(f.ws, ids.foreign), 404);
    await expectStatus(transitionFinding(f.ws, f.user, ids.foreign, { to: "reviewed" }), 404);
    await expectStatus(linkDuplicate(f.ws, f.user, ids.high, ids.foreign), 404);
    await expectStatus(getFinding(f.ws, "not-a-uuid"), 404);
  });

  it("computes SLA states", () => {
    const day = 86400_000;
    expect(slaState({ status: "confirmed", severity: "high", sla_due_at: new Date(Date.now() - day) })).toBe("overdue");
    expect(slaState({ status: "confirmed", severity: "high", sla_due_at: new Date(Date.now() + day) })).toBe("at_risk");
    expect(slaState({ status: "confirmed", severity: "high", sla_due_at: new Date(Date.now() + 25 * day) })).toBe("on_track");
    expect(slaState({ status: "closed", severity: "high", sla_due_at: new Date(Date.now() - day) })).toBe("not_applicable");
  });
});

describe("posture", () => {
  it("separates observations from policy verdicts and covers all 14 domains", async () => {
    const p = await getPosture(f.ws);
    expect(p.contracts.certificates.buckets.expired).toBe(1);
    expect(p.contracts.waf.modes.monitoring_only).toBe(1);
    expect(p.contracts.monitoring.stages.delivered).toBe(1);
    expect(p.policies.find((x: any) => x.key === "cert-not-expired")!.violation).toBe(1);
    expect(p.domains).toHaveLength(14);
    const crypto = p.domains.find((d) => d.id === "cryptography")!;
    expect(crypto.coverage).toBe("unknown");
    expect(p.findings.bySource.scanner.high).toBeGreaterThanOrEqual(1);
    expect(p.findings.bySource.ai_suggested).toBeUndefined(); // the AI-suggested medium finding is closed
  });
});

describe("technical debt", () => {
  it("creates, enforces acceptance criteria, dependencies without cycles, and audits", async () => {
    const a = await createDebt(f.ws, f.user, { area: "testing", title: "Add regression suite for dispatcher filters", priority: "high", effort: "M" });
    const b = await createDebt(f.ws, f.user, { area: "ci_cd", title: "Add quality gate", priority: "medium", dependsOn: [a.id] });
    expect(a.ref).toMatch(/^NXD-\d{4}$/);
    await expectStatus(updateDebt(f.ws, f.user, a.id, { dependsOn: [b.id] }), 422, /cycle/);
    await expectStatus(updateDebt(f.ws, f.user, a.id, { dependsOn: [a.id] }), 422, /itself/);
    await expectStatus(updateDebt(f.ws, f.user, a.id, { status: "done" }), 422, /Cannot move/);
    await updateDebt(f.ws, f.user, a.id, { status: "in_progress" });
    await expectStatus(updateDebt(f.ws, f.user, a.id, { status: "done" }), 422, /acceptance criteria/);
    await updateDebt(f.ws, f.user, b.id, { status: "in_progress", acceptanceCriteria: "Pipeline fails on coverage drop" });
    await expectStatus(updateDebt(f.ws, f.user, b.id, { status: "done" }), 422, /dependencies first/);
    await updateDebt(f.ws, f.user, a.id, { status: "done", acceptanceCriteria: "Suite covers all filter rules" });
    await updateDebt(f.ws, f.user, b.id, { status: "done" });
    const d = await getDebt(f.ws, b.id);
    expect(d.item.status).toBe("done");
    expect(d.dependencies[0].ref).toBe(a.ref);
    expect(d.events.map((e: any) => e.event)).toEqual(expect.arrayContaining(["created", "status_change"]));
    expect((await listDebt(f.ws)).length).toBe(2);
    const audits = await q(`select action from audit_log where workspace_id = $1 and target_type = 'tech_debt'`, [f.ws]);
    expect(audits.map((x) => x.action)).toEqual(expect.arrayContaining(["debt.create", "debt.transition"]));
    await expectStatus(getDebt(f.other, a.id), 404);
  });
});
