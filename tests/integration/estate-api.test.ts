// Integration tests for the Estate / Overview services behind /api/entities, /api/graph, /api/documents,
// /api/gaps, /api/dashboard and /api/priority — real PostgreSQL (nexora_test), dedicated workspaces.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { HttpError } from "@/server/auth";
import { getEntityDetail, listEntities } from "@/server/estate/entities";
import { downstreamDependents, getGraph } from "@/server/estate/graph";
import { getDocumentDetail, listDocuments, listGaps } from "@/server/estate/documents";
import { listApplications, listInfrastructure } from "@/server/estate/portfolio";
import { getDashboard } from "@/server/dashboard/dashboard";
import { getPriorityActions } from "@/server/dashboard/priority";

const suffix = crypto.randomBytes(4).toString("hex");
let ws = ""; let other = "";
const E: Record<string, string> = {};
let docId = ""; let otherEntity = ""; let otherDoc = ""; let conflictId = "";

async function entity(workspace: string, type: string, key: string, name: string, category: string, attrs: Record<string, unknown> = {}, vs = "confirmed") {
  const r = await one<{ id: string }>(`insert into entities(workspace_id, type, key, name, category, attributes, verification_status) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [workspace, type, key, name, category, JSON.stringify(attrs), vs]);
  return r!.id;
}
async function rel(source: string, target: string, type: string, state = "confirmed", claimId?: string) {
  const r = await one<{ id: string }>(`insert into relationships(workspace_id, source_id, target_id, type, state, confidence) values ($1,$2,$3,$4,$5,0.9) returning id`, [ws, source, target, type, state]);
  if (claimId) await q(`insert into relationship_evidence(relationship_id, claim_id) values ($1,$2)`, [r!.id, claimId]);
  return r!.id;
}

beforeAll(async () => {
  await migrate();
  ws = (await one<{ id: string }>(`insert into workspaces(slug, name) values ($1, 'Estate test') returning id`, [`estate-test-${suffix}`]))!.id;
  other = (await one<{ id: string }>(`insert into workspaces(slug, name) values ($1, 'Other tenant') returning id`, [`estate-other-${suffix}`]))!.id;

  const root = (await one<{ id: string }>(`insert into evidence_roots(workspace_id, label, path) values ($1,'Fixture','/tmp/fixture-${suffix}') returning id`, [ws]))!.id;
  docId = (await one<{ id: string }>(`insert into documents(workspace_id, root_id, rel_path, file_name, format, processing_status, classification) values ($1,$2,'inventory/Infrastructure Inventory.xlsx','Infrastructure Inventory.xlsx','xlsx','parsed','inventory') returning id`, [ws, root]))!.id;
  const v1 = (await one<{ id: string }>(`insert into document_versions(workspace_id, document_id, version_no, content_hash, size_bytes) values ($1,$2,1,'hash-v1',1000) returning id`, [ws, docId]))!.id;
  const v2 = (await one<{ id: string }>(`insert into document_versions(workspace_id, document_id, version_no, content_hash, size_bytes) values ($1,$2,2,'hash-v2',1200) returning id`, [ws, docId]))!.id;
  await q(`update documents set current_version_id = $1 where id = $2`, [v2, docId]);
  await q(`insert into documents(workspace_id, root_id, rel_path, file_name, format, processing_status, processing_message) values ($1,$2,'legacy/locked.pdf','locked.pdf','pdf','encrypted','Document is password protected.')`, [ws, root]);
  const seg = (await one<{ id: string }>(`insert into document_segments(workspace_id, version_id, ordinal, kind, locator, text, data) values ($1,$2,14,'row',$3,'Dispatcher | disp-shared-01 | Brand Portal','{}') returning id`,
    [ws, v2, JSON.stringify({ sheet: "Dispatcher", row: 14 })]))!.id;
  await q(`insert into document_segments(workspace_id, version_id, ordinal, kind, locator, text) values ($1,$2,1,'row','{"sheet":"Dispatcher","row":1}','Header row')`, [ws, v1]);

  E.app1 = await entity(ws, "application", "brand-portal", "Brand Portal", "Business", { baid: "BAID-1001" });
  E.app2 = await entity(ws, "application", "careers", "Careers Site", "Business");
  E.disp = await entity(ws, "dispatcher", "disp-shared-01", "disp-shared-01", "Infrastructure");
  E.cdn = await entity(ws, "cdn", "fastly-main", "Fastly main", "Infrastructure");
  E.web1 = await entity(ws, "website", "www.brand.example", "www.brand.example", "Websites");
  E.web2 = await entity(ws, "website", "careers.example", "careers.example", "Websites");
  E.cert = await entity(ws, "certificate", "cert-brand", "*.brand.example", "Security", {}, "conflicting");
  E.owner = await entity(ws, "business_owner", "jane-doe", "Jane Doe", "Business");
  E.plan = await entity(ws, "recovery_plan", "rp-brand", "Brand Portal DR plan", "Operations", {}, "proposed");

  const claim = async (subjectType: string, key: string, predicate: string, value: unknown, status = "confirmed") =>
    (await one<{ id: string }>(`insert into claims(workspace_id, document_id, version_id, segment_id, locator, capability, subject_type, subject_key, predicate, value, confidence, status, fingerprint)
       values ($1,$2,$3,$4,$5,'edge_security',$6,$7,$8,$9,0.9,$10,$11) returning id`,
      [ws, docId, v2, seg, JSON.stringify({ sheet: "Dispatcher", row: 14 }), subjectType, key, predicate, JSON.stringify(value), status, crypto.randomUUID()]))!.id;
  const cDisp = await claim("dispatcher", "disp-shared-01", "exists", true);
  const cRel = await claim("website", "www.brand.example", "rel:served_by", null);
  const cOwnerA = await claim("certificate", "cert-brand", "owner", "Team A", "conflicting");
  const cOwnerB = await claim("certificate", "cert-brand", "owner", "Team B", "conflicting");
  for (const [e, c] of [[E.disp, cDisp], [E.web1, cRel], [E.cert, cOwnerA], [E.cert, cOwnerB], [E.app1, cDisp], [E.app2, cDisp], [E.web2, cRel], [E.cdn, cDisp], [E.owner, cDisp]] as const)
    await q(`insert into entity_evidence(entity_id, claim_id) values ($1,$2)`, [e, c]);

  await rel(E.web1, E.disp, "served_by", "confirmed", cRel);
  await rel(E.web2, E.disp, "served_by", "inferred");
  await rel(E.app1, E.web1, "has_website");
  await rel(E.app2, E.web2, "has_website");
  await rel(E.app1, E.disp, "uses", "conflicting");
  await rel(E.app2, E.disp, "uses", "stale");
  await rel(E.disp, E.cdn, "behind", "unknown");
  await rel(E.app1, E.owner, "owned_by");
  await rel(E.web1, E.cert, "secured_by");

  conflictId = (await one<{ id: string }>(`insert into conflicts(workspace_id, entity_id, subject_type, subject_key, attribute, claim_ids, values) values ($1,$2,'certificate','cert-brand','owner',$3,$4) returning id`,
    [ws, E.cert, [cOwnerA, cOwnerB], JSON.stringify(["Team A", "Team B"])]))!.id;
  await q(`insert into evidence_gaps(workspace_id, entity_id, gap_type, description, severity, fingerprint) values ($1,$2,'missing_recovery_plan','No restoration test evidence for Brand Portal','high',$3)`, [ws, E.app1, `gap-${suffix}`]);
  await q(`insert into observations(workspace_id, entity_id, contract, observed) values ($1,$2,'certificates','{"bucket":"expired","days":-12}')`, [ws, E.cert]);
  const f = (await one<{ id: string }>(`insert into findings(workspace_id, ref, title, description, domain, severity, source_kind, fingerprint, sla_due_at) values ($1,'NXF-0001','Expired TLS certificate','desc','certificates','critical','document_reported',$2, now() - interval '2 days') returning id`, [ws, `f-${suffix}`]))!.id;
  await q(`insert into finding_entities(finding_id, entity_id) values ($1,$2),($1,$3)`, [f, E.cert, E.app1]);
  await q(`insert into entity_history(workspace_id, entity_id, change, after) values ($1,$2,'created','{"name":"Brand Portal"}')`, [ws, E.app1]);

  // Other tenant
  otherEntity = await entity(other, "application", "secret-app", "Secret App", "Business");
  const oroot = (await one<{ id: string }>(`insert into evidence_roots(workspace_id, label, path) values ($1,'Other','/tmp/other-${suffix}') returning id`, [other]))!.id;
  otherDoc = (await one<{ id: string }>(`insert into documents(workspace_id, root_id, rel_path, file_name, format) values ($1,$2,'x.csv','x.csv','csv') returning id`, [other, oroot]))!.id;
});

afterAll(async () => {
  await q(`delete from workspaces where id = any($1::uuid[])`, [[ws, other]]);
  await closePool();
});

describe("inventory (/api/entities)", () => {
  it("filters, searches, paginates and returns facets", async () => {
    const all = await listEntities(ws, { pageSize: 3, page: 1 });
    expect(all.total).toBe(9);
    expect(all.rows).toHaveLength(3);
    const p3 = await listEntities(ws, { pageSize: 3, page: 3 });
    expect(p3.rows).toHaveLength(3);
    expect(new Set([...all.rows, ...p3.rows].map((r) => r.id)).size).toBe(6);
    const webs = await listEntities(ws, { type: ["website"] });
    expect(webs.total).toBe(2);
    expect(webs.facets.type.find((f) => f.value === "application")?.count).toBe(2); // facets ignore their own selection
    const s = await listEntities(ws, { q: "brand" });
    expect(s.rows.map((r) => r.name)).toContain("Brand Portal");
    const infra = await listEntities(ws, { category: ["Infrastructure"], verification: ["confirmed"], sort: "name", dir: "desc" });
    expect(infra.rows.map((r) => r.name)).toEqual(["Fastly main", "disp-shared-01"]);
    const cert = (await listEntities(ws, { type: ["certificate"] })).rows[0];
    expect(cert.openFindings).toBe(1);
    expect(cert.maxSeverity).toBe("critical");
    expect(cert.openConflicts).toBe(1);
  });

  it("never returns another workspace's entities", async () => {
    const r = await listEntities(ws, { q: "Secret" });
    expect(r.total).toBe(0);
  });
});

describe("entity drawer (/api/entities/[id])", () => {
  it("returns provenance with document, locator and segment text, relationships, conflicts, findings, gaps, history", async () => {
    const d = await getEntityDetail(ws, E.cert);
    expect(d.entity.name).toBe("*.brand.example");
    expect(d.provenance.length).toBeGreaterThanOrEqual(2);
    expect(d.provenance[0].documentName).toBe("Infrastructure Inventory.xlsx");
    expect(d.provenance[0].locator).toEqual({ sheet: "Dispatcher", row: 14 });
    expect(d.provenance[0].segmentText).toContain("disp-shared-01");
    expect(d.conflicts).toHaveLength(1);
    expect(d.conflicts[0].claims.map((c: any) => c.value).sort()).toEqual(["Team A", "Team B"]);
    expect(d.findings[0].ref).toBe("NXF-0001");
    expect(d.observations[0].contract).toBe("certificates");

    const disp = await getEntityDetail(ws, E.disp);
    const states = disp.relationships.map((r) => r.state).sort();
    expect(states).toEqual(["confirmed", "conflicting", "inferred", "stale", "unknown"]);
    const served = disp.relationships.find((r) => r.state === "confirmed")!;
    expect(served.direction).toBe("in");
    expect(served.evidenceCount).toBe(1);
    expect(served.evidence[0].documentName).toBe("Infrastructure Inventory.xlsx");

    const app = await getEntityDetail(ws, E.app1);
    expect(app.gaps[0].gapType).toBe("missing_recovery_plan");
    expect(app.history[0].change).toBe("created");
    expect(app.entity.covered).toBe(false);
  });

  it("returns 404 for an entity in another workspace and for malformed ids", async () => {
    await expect(getEntityDetail(ws, otherEntity)).rejects.toMatchObject({ status: 404 });
    await expect(getEntityDetail(ws, "not-a-uuid")).rejects.toBeInstanceOf(HttpError);
  });
});

describe("graph (/api/graph)", () => {
  it("overview starts from applications and shared infrastructure", async () => {
    const g = await getGraph(ws, {});
    const types = new Set(g.nodes.map((n) => n.type));
    expect(types.has("application")).toBe(true);
    expect(types.has("dispatcher")).toBe(true);
    expect(types.has("website")).toBe(false);
    const disp = g.nodes.find((n) => n.id === E.disp)!;
    expect(disp.hidden).toBeGreaterThan(0); // websites not yet expanded
    expect(g.edges.every((e) => g.nodes.some((n) => n.id === e.source) && g.nodes.some((n) => n.id === e.target))).toBe(true);
  });

  it("focus + depth expands the neighbourhood with relationship states", async () => {
    const g = await getGraph(ws, { focus: E.disp, depth: 1 });
    expect(g.nodes.map((n) => n.id).sort()).toEqual([E.app1, E.app2, E.cdn, E.disp, E.web1, E.web2].sort());
    expect(new Set(g.edges.map((e) => e.state))).toEqual(new Set(["confirmed", "inferred", "conflicting", "stale", "unknown"]));
    expect(g.nodes.find((n) => n.id === E.disp)!.distance).toBe(0);
    const capped = await getGraph(ws, { focus: E.disp, depth: 2, limit: 10 });
    expect(capped.nodes.length).toBeLessThanOrEqual(10);
    const cert = (await getGraph(ws, { focus: E.cert, depth: 1 })).nodes.find((n) => n.id === E.cert)!;
    expect(cert.findings.maxSeverity).toBe("critical");
  });

  it("blast radius follows dependency direction and skips ownership", async () => {
    const b = await downstreamDependents(ws, E.disp);
    const ids = b.affected.map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining([E.web1, E.web2, E.app1, E.app2])); // apps impacted through their websites
    expect(ids).not.toContain(E.cdn);   // the dispatcher depends on the CDN, not the reverse
    expect(ids).not.toContain(E.owner);
    expect(ids).not.toContain(E.cert);  // a certificate does not depend on the dispatcher
    // Unified impact engine: anything reached through non-confirmed (inferred/stale/unknown) links is only "potential".
    expect(b.affected.find((a) => a.id === E.web1)!.impact).toBe("confirmed");
    expect(b.affected.find((a) => a.id === E.web2)!.impact).toBe("potential");
    expect(b.affected.find((a) => a.id === E.app2)!.impact).toBe("potential");
  });

  it("rejects other-tenant focus", async () => {
    await expect(getGraph(ws, { focus: otherEntity })).rejects.toMatchObject({ status: 404 });
    await expect(downstreamDependents(ws, otherEntity)).rejects.toMatchObject({ status: 404 });
  });
});

describe("evidence (/api/documents, /api/gaps)", () => {
  it("lists documents with processing status and facets", async () => {
    const l = await listDocuments(ws, {});
    expect(l.total).toBe(2);
    const locked = l.rows.find((r) => r.fileName === "locked.pdf")!;
    expect(locked.processingStatus).toBe("encrypted");
    expect(locked.processingMessage).toMatch(/password/);
    const inv = l.rows.find((r) => r.fileName === "Infrastructure Inventory.xlsx")!;
    expect(inv.versions).toBe(2);
    expect(inv.currentVersion).toBe(2);
    expect((await listDocuments(ws, { status: ["parsed"] })).total).toBe(1);
  });

  it("document detail returns versions, paged segments, claims and produced entities", async () => {
    const d = await getDocumentDetail(ws, docId, { segmentPageSize: 5 });
    expect(d.versions.map((v) => v.contentHash)).toEqual(["hash-v2", "hash-v1"]);
    expect(d.segments.total).toBe(1);
    expect(d.segments.rows[0].locator).toEqual({ sheet: "Dispatcher", row: 14 });
    const old = await getDocumentDetail(ws, docId, { versionId: d.versions[1].id });
    expect(old.segments.rows[0].text).toBe("Header row");
    expect(d.claims.length).toBe(4);
    expect(d.entities.map((e) => e.name)).toContain("disp-shared-01");
    await expect(getDocumentDetail(ws, otherDoc)).rejects.toMatchObject({ status: 404 });
  });

  it("lists gaps with filters", async () => {
    const g = await listGaps(ws, { status: ["open"] });
    expect(g.gaps).toHaveLength(1);
    expect(g.gaps[0].entity?.name).toBe("Brand Portal");
    expect((await listGaps(ws, { severity: ["low"] })).gaps).toHaveLength(0);
    expect((await listGaps(other, {})).gaps).toHaveLength(0);
  });
});

describe("portfolio, dashboard and priority", () => {
  it("applications roll up websites, owners, findings and coverage", async () => {
    const { applications } = await listApplications(ws);
    const bp = applications.find((a) => a.name === "Brand Portal")!;
    expect(bp.baid).toBe("BAID-1001");
    expect(bp.websites).toBe(1);
    expect(bp.owners.map((o) => o.name)).toEqual(["Jane Doe"]);
    expect(bp.findings.critical).toBe(1);
    expect(bp.openGaps).toBe(1);
    const infra = await listInfrastructure(ws);
    const d = infra.items.find((i) => i.id === E.disp)!;
    expect(d.appDependents).toBe(2);
    expect(d.shared).toBe(true);
  });

  it("dashboard KPIs are computed from the database", async () => {
    const d: any = await getDashboard(ws);
    expect(d.hasData).toBe(true);
    expect(d.kpis.websites.value).toBe(2);
    expect(d.kpis.applications.value).toBe(2);
    expect(d.kpis.openRisks.value).toBe(1);
    expect(d.severity.critical).toBe(1);
    expect(d.kpis.coverage.total).toBe(9);
    expect(d.kpis.coverage.formula).toMatch(/claim/);
    expect(d.miniGraph.nodes.length).toBeGreaterThan(0);
    expect(d.recentChanges[0].entity.name).toBe("Brand Portal");
    const empty: any = await getDashboard(other);
    expect(empty.kpis?.applications?.value ?? 1).toBe(1); // other tenant sees only its own single app
  });

  it("priority actions rank overdue critical findings and expired certificates first", async () => {
    const p = await getPriorityActions(ws);
    expect(p.items[0].kind).toMatch(/finding|certificate/);
    expect(p.items.slice(0, 2).map((i) => i.kind).sort()).toEqual(["certificate", "finding"]);
    expect(p.items.find((i) => i.kind === "finding")!.reason).toMatch(/SLA breached/);
    expect(p.items.some((i) => i.kind === "conflict" && i.href.includes(conflictId))).toBe(true);
    expect(p.items.some((i) => i.kind === "recovery")).toBe(true);
    expect(p.counts.certificate).toBe(1);
  });
});
