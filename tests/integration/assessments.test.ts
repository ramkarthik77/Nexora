// Dynamic Assessment Framework — registry, unlimited sections, evidence rules, shared controls, history.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { diffVersions, getVersionStructure, listFrameworks } from "@/server/assessments/frameworks";
import { createAssessment, decideControl, getAssessment, listAssessments, rollup } from "@/server/assessments/assessments";
import { addManualMapping, decideMapping, getControl } from "@/server/assessments/controls";
import { suggestOutcome } from "@/server/assessments/suggest";
import { makeFixture, type Fixture } from "./fixtures/agent-d";

let f: Fixture;
let fw = "", v1 = "", v2 = "";
const C: Record<string, string> = {};
const S: Record<string, string> = {};
let app = "", app2 = "", disp = "";

async function expectStatus(p: Promise<unknown>, status: number, msg?: RegExp) {
  try { await p; } catch (e: any) { expect(e.status).toBe(status); if (msg) expect(e.message).toMatch(msg); return; }
  throw new Error(`expected HTTP ${status}`);
}
async function section(version: string, originalId: string, title: string, ordinal: number, parent: string | null = null) {
  return (await one<{ id: string }>(`insert into framework_sections(workspace_id, framework_version_id, parent_id, original_id, title, ordinal) values ($1,$2,$3,$4,$5,$6) returning id`, [f.ws, version, parent, originalId, title, ordinal]))!.id;
}
async function control(version: string, sectionId: string | null, originalId: string, title: string, ordinal: number, applicability: Record<string, unknown> = {}) {
  return (await one<{ id: string }>(`insert into controls(workspace_id, framework_version_id, section_id, original_id, title, description, applicability, ordinal) values ($1,$2,$3,$4,$5,'Original control text',$6,$7) returning id`,
    [f.ws, version, sectionId, originalId, title, JSON.stringify(applicability), ordinal]))!.id;
}

beforeAll(async () => {
  await migrate();
  f = await makeFixture("asm");
  app = await f.entity("application", "brand-portal", "Brand Portal", { platform: "AEMaaCS" });
  app2 = await f.entity("application", "careers", "Careers", { platform: "AEM 6.5" });
  disp = await f.entity("dispatcher", "disp-shared", "Shared Dispatcher");
  fw = (await one<{ id: string }>(`insert into frameworks(workspace_id, key, name) values ($1,'enterprise','Enterprise Security Framework') returning id`, [f.ws]))!.id;
  v1 = (await one<{ id: string }>(`insert into framework_versions(workspace_id, framework_id, version_no, source_version_id, content_hash, status) values ($1,$2,1,$3,'fw-h1','superseded') returning id`, [f.ws, fw, f.versionId]))!.id;
  v2 = (await one<{ id: string }>(`insert into framework_versions(workspace_id, framework_id, version_no, source_version_id, content_hash) values ($1,$2,2,$3,'fw-h2') returning id`, [f.ws, fw, f.versionId]))!.id;
  // v1: two sections
  const a1 = await section(v1, "1", "Edge", 1);
  await section(v1, "2", "Identity", 2);
  await control(v1, a1, "1.1", "WAF enforced", 1);
  await control(v1, a1, "1.2", "TLS certificates valid", 2);
  // v2: renamed section 2, new nested 1.3 subsection (depth 3), new control, changed control title.
  S.edge = await section(v2, "1", "Edge security", 1);
  S.idn = await section(v2, "2", "Identity & access", 2);
  S.sub = await section(v2, "1.3", "Origin protection", 3, S.edge);
  S.subsub = await section(v2, "1.3.1", "Dispatcher filters", 1, S.sub);
  C.waf = await control(v2, S.edge, "1.1", "WAF enforced in production", 1);
  C.tls = await control(v2, S.edge, "1.2", "TLS certificates valid", 2);
  C.filters = await control(v2, S.subsub, "1.3.1.a", "Dispatcher deny-by-default", 1, { shared: true, entity_types: ["dispatcher", "application"] });
  C.mfa = await control(v2, S.idn, "2.1", "Privileged MFA", 1, { entity_types: ["privileged_account", "application"] });
  C.java = await control(v2, S.idn, "2.2", "Java 6.5 hardening", 2, { platforms: ["AEM 6.5"] });
  // Proposed mappings from rule/AI.
  const claim = await f.claim("dispatcher", "disp-shared", "filter_default", "deny");
  C.ruleMap = (await one<{ id: string }>(`insert into control_mappings(workspace_id, control_id, entity_id, claim_id, origin, status, rationale) values ($1,$2,$3,$4,'rule','proposed','Filter rule extracted') returning id`, [f.ws, C.filters, disp, claim]))!.id;
  C.aiMap = (await one<{ id: string }>(`insert into control_mappings(workspace_id, control_id, entity_id, origin, status, rationale) values ($1,$2,$3,'ai_suggested','proposed','Mentions WAF') returning id`, [f.ws, C.waf, disp]))!.id;
});
afterAll(async () => { await closePool(); });

describe("framework registry", () => {
  it("lists frameworks with versions, source documents and counts", async () => {
    const list = await listFrameworks(f.ws);
    expect(list).toHaveLength(1);
    expect(list[0].versions.map((v: any) => v.version_no)).toEqual([2, 1]);
    expect(list[0].current.id).toBe(v2);
    expect(list[0].current.document_name).toBe("Backup and Recovery Plan.docx");
    expect(list[0].current.section_count).toBe(4);
    expect(list[0].current.control_count).toBe(5);
    expect(await listFrameworks(f.other)).toHaveLength(0);
  });

  it("builds an unlimited-depth section tree", async () => {
    const s = await getVersionStructure(f.ws, v2);
    expect(s.depth).toBe(3);
    const edge = s.roots.find((r) => r.originalId === "1")!;
    expect(edge.controlCount).toBe(3);
    expect(edge.children[0].children[0].controls[0].originalId).toBe("1.3.1.a");
  });

  it("diffs versions by original identifiers", async () => {
    const d = await diffVersions(f.ws, v1, v2);
    expect(d.sections.added.map((x: any) => x.original_id)).toEqual(["1.3", "1.3.1"]);
    expect(d.sections.changed.map((x) => x.originalId)).toEqual(["1", "2"]);
    expect(d.controls.added.map((x: any) => x.original_id)).toEqual(["1.3.1.a", "2.1", "2.2"]);
    expect(d.controls.changed.map((x) => x.originalId)).toEqual(["1.1"]);
    expect(d.controls.unchanged).toBe(1);
  });

  it("renders a newly inserted section and control with no code change", async () => {
    const newSec = await section(v2, "9", "Post-quantum readiness", 9);
    const newCtl = await control(v2, newSec, "9.1", "Crypto inventory exists", 1);
    const s = await getVersionStructure(f.ws, v2);
    expect(s.roots.map((r) => r.originalId)).toContain("9");
    expect(s.roots.find((r) => r.originalId === "9")!.controls[0].id).toBe(newCtl);
    expect((await getControl(f.ws, newCtl)).path.map((p: any) => p.original_id)).toEqual(["9"]);
  });
});

describe("assessment decisions", () => {
  let a1 = "", a2 = "";
  it("creates assessments with engine suggestions that never set the outcome", async () => {
    a1 = (await createAssessment(f.ws, f.user, { frameworkVersionId: v2, name: "Brand Portal assessment", scopeEntityId: app })).id;
    const res = await q(`select c.original_id, r.outcome, r.suggested_outcome, r.suggestion_rationale from control_results r join controls c on c.id = r.control_id where r.assessment_id = $1`, [a1]);
    expect(res.every((r) => r.outcome === "not_assessed")).toBe(true);
    const by = Object.fromEntries(res.map((r) => [r.original_id, r]));
    expect(by["1.2"].suggested_outcome).toBe("unable_to_verify");     // no evidence → never pass
    expect(by["1.3.1.a"].suggested_outcome).toBe("manual_review");   // proposed mapping awaits review
    expect(by["2.2"].suggested_outcome).toBe("not_applicable");      // platform mismatch
    const detail = await getAssessment(f.ws, a1);
    expect(detail.overall.total).toBe(6);
    expect(detail.overall.assessed).toBe(0);
    expect(detail.sections.find((s) => s.originalId === "1")!.rollup.total).toBe(3);
  });

  it("an AI/engine suggestion of pass cannot become the outcome; pass without approved evidence is rejected (422)", async () => {
    expect(suggestOutcome({ applicable: true, approved: 0, proposed: 0, rejected: 0, findings: [], violations: [] }).outcome).not.toBe("pass");
    await expectStatus(decideControl(f.ws, f.user, a1, C.tls, { outcome: "pass", rationale: "Looks fine" }), 422, /approved evidence mapping/);
    await expectStatus(decideControl(f.ws, f.user, a1, C.waf, { outcome: "pass", rationale: "AI says WAF exists" }), 422, /approved evidence/);
    await expectStatus(decideControl(f.ws, f.user, a1, C.tls, { outcome: "fail" }), 422, /rationale is required/);
    const r = await one(`select outcome from control_results where assessment_id = $1 and control_id = $2`, [a1, C.tls]);
    expect(r!.outcome).toBe("not_assessed");
  });

  it("approving a mapping updates the suggestion; a human then passes with rationale and history is retained", async () => {
    await decideMapping(f.ws, f.user, C.waf, C.aiMap, { status: "rejected", rationale: "WAF is not the dispatcher" });
    await decideMapping(f.ws, f.user, C.filters, C.ruleMap, { status: "approved" });
    const ctl = await getControl(f.ws, C.filters, a1);
    expect(ctl.result.suggested_outcome).toBe("pass");
    expect(ctl.result.outcome).toBe("not_assessed");
    expect(ctl.mappings[0].source.fileName).toBe("Backup and Recovery Plan.docx");
    await decideControl(f.ws, f.user, a1, C.filters, { outcome: "partial", rationale: "Deny-by-default but allows /system" });
    await decideControl(f.ws, f.user, a1, C.filters, { outcome: "pass", rationale: "Filter fixed and verified" });
    const after = await getControl(f.ws, C.filters, a1);
    expect(after.result.outcome).toBe("pass");
    expect(after.history.map((h: any) => h.outcome)).toEqual(["pass", "partial"]);
    expect(after.history[0].decided_by_name).toBe("Test Analyst");
  });

  it("manual mapping enables pass; rejects foreign entities", async () => {
    await expectStatus(addManualMapping(f.ws, f.user, C.tls, { entityId: app, documentId: f.docId, rationale: "both" }), 422, /exactly one/);
    const foreign = await f.entity("application", "foreign", "Foreign", {}, f.other);
    await expectStatus(addManualMapping(f.ws, f.user, C.tls, { entityId: foreign, rationale: "Not ours" }), 422, /does not exist/);
    await addManualMapping(f.ws, f.user, C.tls, { documentId: f.docId, rationale: "Certificate renewal record" });
    await decideControl(f.ws, f.user, a1, C.tls, { outcome: "pass", rationale: "Renewal record reviewed" });
  });

  it("shared controls are assessed once and reflected across scopes", async () => {
    a2 = (await createAssessment(f.ws, f.user, { frameworkVersionId: v2, name: "Careers assessment", scopeEntityId: app2 })).id;
    const inherited = await getControl(f.ws, C.filters, a2);
    expect(inherited.result.outcome).toBe("pass");
    expect(inherited.result.reflected_from).not.toBeNull();
    expect(inherited.history[0].note).toMatch(/shared/i);
    // A decision in a2 reflects back to a1.
    await decideControl(f.ws, f.user, a2, C.filters, { outcome: "fail", rationale: "New bypass found" });
    expect((await getControl(f.ws, C.filters, a1)).result.outcome).toBe("fail");
    // Non-shared controls are independent.
    expect((await getControl(f.ws, C.tls, a2)).result.outcome).toBe("not_assessed");
  });

  it("rolls up per section and framework", async () => {
    const d = await getAssessment(f.ws, a1);
    expect(d.overall.counts.pass).toBe(1);
    expect(d.overall.counts.fail).toBe(1);
    const edge = d.sections.find((s) => s.originalId === "1")!;
    expect(edge.rollup.assessed).toBe(2);
    expect(edge.rollup.pctPass).toBe(50);
    expect(rollup(["pass", "not_applicable", "not_assessed", "fail"])).toMatchObject({ assessed: 3, pctAssessed: 75, pctPass: 50 });
    const list = await listAssessments(f.ws);
    expect(list).toHaveLength(2);
  });

  it("enforces tenant isolation", async () => {
    await expectStatus(getAssessment(f.other, a1), 404);
    await expectStatus(getControl(f.other, C.tls), 404);
    await expectStatus(decideControl(f.other, f.user, a1, C.tls, { outcome: "fail", rationale: "cross tenant" }), 404);
    await expectStatus(createAssessment(f.other, f.user, { frameworkVersionId: v2, name: "x" }), 404);
  });
});
