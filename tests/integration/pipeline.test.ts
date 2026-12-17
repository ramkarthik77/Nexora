// Intelligence Engine — full build of the primary synthetic estate, checked against the generator's ground truth,
// then reruns (no duplicates), human review decisions that survive reruns, document safety and secrets.
// Real PostgreSQL (nexora_test); dedicated workspace and estate folder.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { PRIMARY_GROUND_TRUTH as GT } from "@/server/estate-gen/ground-truth";
import { decideClaims, listConflicts, resolveConflict, reviewQueue } from "@/server/pipeline/review-service";
import { getRunDetail } from "@/server/pipeline";
import { CAPABILITIES, PIPELINE_STAGES } from "@/lib/domain";
import { addRoot, build, counts, entity, makeEstate, makeWorkspace, stageStats, type BFixture } from "./fixtures/agent-b";

let f: BFixture; let dir = ""; let rootId = ""; let firstRun = "";

beforeAll(async () => {
  await migrate();
  f = await makeWorkspace("pipe");
  dir = await makeEstate("primary", "primary");
  rootId = await addRoot(f.ws, dir);
  const r = await build(f, rootId, "full");
  firstRun = r.runId;
  console.log(`[perf] full build of the primary estate (${GT.fileCount} files): ${r.ms} ms, status ${r.status}`);
}, 240_000);
afterAll(async () => { fs.rmSync(dir, { recursive: true, force: true }); await closePool(); });

// Source spellings vs normalized values (e.g. "AEMaaCS" → "AEM as a Cloud Service").
const canon = (v: unknown) => String(v).toLowerCase().replace(/^aemaacs$|^aem cloud service$/, "aem as a cloud service").replace(/\s+/g, " ").trim();
const openConflicts = async () => (await listConflicts(f.ws, { status: "open", limit: 100 })).conflicts as any[];

describe("full build — run bookkeeping", () => {
  it("completes all 9 stages with per-stage stats; partial because of the image and binary", async () => {
    const run = await one<{ status: string; stats: any }>(`select status, stats from pipeline_runs where id = $1`, [firstRun]);
    expect(run!.status).toBe("partial");
    const st = await stageStats(firstRun);
    expect(Object.keys(st)).toEqual([...PIPELINE_STAGES]);
    for (const s of PIPELINE_STAGES) expect(st[s].status).toBe("completed");
    expect(st.discover.stats.files_discovered).toBe(GT.fileCount);
    expect(st.discover.stats.new).toBe(GT.fileCount);
    expect(st.discover.stats.duplicates).toBe(GT.duplicates.length);
    expect(st.understand.stats.unsupported).toBe(2);
    expect(st.understand.stats.untrusted_instruction_documents).toBeGreaterThanOrEqual(1);
    expect(st.extract.stats.claims_new).toBeGreaterThan(1000);
    // First build: structured high-confidence claims are confirmed by rule (and audited).
    expect(st.confirm.stats.auto_confirmed).toBeGreaterThan(1000);
    const aud = await one<{ n: number }>(`select count(*)::int as n from audit_log where workspace_id = $1 and action = 'claims.auto_confirmed'`, [f.ws]);
    expect(aud!.n).toBeGreaterThan(0);
    expect(run!.stats.final.applications).toBe(GT.applications.length);
  });

  it("records explicit processing statuses — never silently ignores a file", async () => {
    const docs = await q<{ rel_path: string; processing_status: string; processing_message: string | null }>(
      `select rel_path, processing_status, processing_message from documents where workspace_id = $1`, [f.ws]);
    expect(docs).toHaveLength(GT.fileCount);
    for (const [file, status] of Object.entries(GT.expectedStatuses)) {
      const d = docs.find((x) => x.rel_path === file)!;
      expect(d.processing_status).toBe(status);
      expect(d.processing_message).toBeTruthy();
    }
    const [orig, copy] = GT.duplicates[0];
    expect(docs.find((x) => x.rel_path === copy)!.processing_status).toBe("duplicate");
    expect(docs.find((x) => x.rel_path === orig)!.processing_status).toBe("parsed");
    const dupClaims = await one<{ n: number }>(`select count(*)::int as n from claims c join documents d on d.id = c.document_id where d.workspace_id = $1 and d.rel_path = $2 and c.status <> 'superseded'`, [f.ws, copy]);
    expect(dupClaims!.n).toBe(0);
    for (const d of docs) expect(["parsed", "duplicate", "unsupported"]).toContain(d.processing_status);
  });

  it("records capability runs for all 14 capabilities and exposes the run detail", async () => {
    const caps = await q<{ capability: string; status: string }>(`select capability, status from capability_runs where run_id = $1`, [firstRun]);
    expect(new Set(caps.map((c) => c.capability))).toEqual(new Set(CAPABILITIES.map((c) => c.id)));
    expect(caps.filter((c) => c.status === "applied").length).toBeGreaterThanOrEqual(12);
    expect(caps.some((c) => c.status === "failed")).toBe(false);
    const detail: any = await getRunDetail(firstRun, f.ws);
    expect(detail.stages).toHaveLength(9);
    expect(detail.documents.length).toBe(GT.fileCount);
    expect(detail.run.root_path ?? null).toBeNull(); // absolute paths only for admins
  });
});

describe("full build — estate intelligence vs ground truth", () => {
  it("finds every application with its BAID and owners", async () => {
    const apps = await q<{ name: string; attributes: any }>(`select name, attributes from entities where workspace_id = $1 and type = 'application'`, [f.ws]);
    expect(apps.map((a) => a.name).sort()).toEqual(GT.applications.map((a) => a.name).sort());
    for (const t of GT.applications) {
      const a = apps.find((x) => x.name === t.name)!;
      expect(a.attributes.baid).toBe(t.baid);
      if (t.businessOwner) expect(a.attributes.business_owner).toBe(t.businessOwner);
    }
    const baids = await one<{ n: number }>(`select count(*)::int as n from entities where workspace_id = $1 and type = 'baid'`, [f.ws]);
    expect(baids!.n).toBe(GT.applications.length);
  });

  it("finds all websites and maps them to applications", async () => {
    const sites = await q<{ key: string }>(`select key from entities where workspace_id = $1 and type = 'website'`, [f.ws]);
    expect(sites.length).toBe(GT.websites.total);
    for (const [app, domains] of Object.entries(GT.websites.byApplication)) {
      const served = await q<{ key: string }>(
        `select w.key from relationships r join entities w on w.id = r.source_id join entities a on a.id = r.target_id
          where r.workspace_id = $1 and r.type = 'serves' and w.type = 'website' and a.type = 'application' and a.name = $2`, [f.ws, app]);
      expect(served.map((s) => s.key).sort(), app).toEqual([...domains].sort());
    }
  });

  it("identifies the shared dispatcher, its hosts, applications, websites, regions and recovery gap", async () => {
    const sd = GT.sharedDispatcher;
    const disp = await entity(f.ws, "dispatcher", sd.id);
    expect(disp).toBeTruthy();
    const sites = await q<{ key: string; region: string | null }>(
      `select w.key, (select g.key from relationships l join entities g on g.id = l.target_id where l.source_id = w.id and l.type = 'located_in' limit 1) as region
         from relationships r join entities w on w.id = r.source_id where r.target_id = $1 and r.type = 'routes_through' and w.type = 'website'`, [disp!.id]);
    expect(sites.map((s) => s.key).sort()).toEqual([...sd.websites].sort());
    expect(new Set(sites.map((s) => s.region))).toEqual(new Set(sd.regions.map((r) => r.toLowerCase())));
    const hosts = await q<{ key: string }>(`select t.key from relationships r join entities t on t.id = r.target_id where r.source_id = $1 and r.type = 'runs_on'`, [disp!.id]);
    expect(hosts.map((h) => h.key).sort()).toEqual([...sd.hosts].sort());
    const apps = await q<{ name: string }>(
      `select distinct a.name from relationships r join entities w on w.id = r.source_id
         join relationships s on s.source_id = w.id and s.type = 'serves' join entities a on a.id = s.target_id and a.type = 'application'
        where r.target_id = $1 and r.type = 'routes_through'`, [disp!.id]);
    expect(apps.map((a) => a.name).sort()).toEqual([...sd.applications].sort());
    const gap = await one(`select 1 from evidence_gaps where workspace_id = $1 and entity_id = $2 and gap_type = 'missing_recovery_plan' and status = 'open'`, [f.ws, disp!.id]);
    expect(gap).toBeTruthy();
  });

  it("buckets certificates relative to the reference date; expired certificates are never hidden", async () => {
    const obs = await q<{ key: string; observed: any }>(`select e.key, o.observed from observations o join entities e on e.id = o.entity_id where o.workspace_id = $1 and o.contract = 'certificates'`, [f.ws]);
    expect(obs.length).toBe(GT.certificates.total);
    for (const e of GT.certificates.expired) {
      const o = obs.find((x) => x.key === e.cn);
      expect(o, e.cn).toBeTruthy();
      expect(o!.observed.bucket).toBe("expired");
    }
    const expired = obs.filter((o) => o.observed.bucket === "expired").length;
    expect(expired).toBeGreaterThanOrEqual(GT.certificates.byBucket.expired);
  });

  it("detects every deliberate conflict and preserves both claims with their source text", async () => {
    const items = await openConflicts();
    expect(items.length).toBe(GT.conflicts.length);
    for (const t of GT.conflicts) {
      const attr = t.field.replace(/ /g, "_");
      const candidates = items.filter((c) => c.attribute === attr && (t.kind.startsWith("certificate") ? c.subject_key === t.subject : c.entity?.name === t.subject));
      expect(candidates.length, `${t.kind} ${t.subject}`).toBe(1);
      const values = candidates[0].claims.map((x: any) => canon(x.value));
      expect(values).toContain(canon(t.a.value));
      expect(values).toContain(canon(t.b.value));
      expect(candidates[0].claims.every((x: any) => x.status === "conflicting")).toBe(true);
      expect(candidates[0].claims.every((x: any) => typeof x.segment_text === "string" && x.segment_text.length > 0)).toBe(true);
    }
  });

  it("reports vulnerable dependencies as findings with CVEs, correlated with the scan report", async () => {
    for (const v of GT.vulnerableDependencies) {
      const rows = await q<{ ref: string; source_kind: string; duplicate_of: string | null; sla_due_at: string | null }>(
        `select ref, source_kind, duplicate_of, sla_due_at from findings where workspace_id = $1 and cve = $2`, [f.ws, v.cve]);
      const canonical = rows.filter((r) => !r.duplicate_of);
      expect(canonical.length, v.cve).toBe(1);
      expect(canonical[0].ref).toMatch(/^NXF-\d{4}$/);
      expect(canonical[0].sla_due_at).toBeTruthy();
      if (rows.length > 1) expect(canonical[0].source_kind).toBe("verified");
    }
    const noEvidence = await one<{ n: number }>(`select count(*)::int as n from findings f where f.workspace_id = $1 and not exists (select 1 from finding_evidence e where e.finding_id = f.id)`, [f.ws]);
    expect(noEvidence!.n).toBe(0);
    const created = await one<{ n: number }>(`select count(*)::int as n from finding_events e join findings f on f.id = e.finding_id where f.workspace_id = $1 and e.event = 'created'`, [f.ws]);
    expect(created!.n).toBeGreaterThan(0);
  });

  it("flags risky dispatcher rules on the partner farm", async () => {
    const t = GT.riskyDispatcherRules[0];
    const rows = await q<{ title: string; description: string }>(
      `select f.title, f.description from findings f join finding_entities fe on fe.finding_id = f.id join entities e on e.id = fe.entity_id
        where f.workspace_id = $1 and e.type = 'dispatcher' and e.key = $2`, [f.ws, t.dispatcher]);
    const text = rows.map((r) => `${r.title} ${r.description}`).join("\n");
    for (const rule of t.rules) expect(text).toContain(rule.replace(/\*$/, ""));
  });

  it("raises missing-owner and recovery gaps", async () => {
    const gaps = await q<{ gap_type: string; name: string }>(`select g.gap_type, e.name from evidence_gaps g join entities e on e.id = g.entity_id where g.workspace_id = $1 and g.status = 'open'`, [f.ws]);
    const owners = gaps.filter((g) => g.gap_type === "missing_owner").map((g) => g.name);
    for (const a of GT.missingOwners.applications) expect(owners).toContain(a.name);
    for (const a of [...GT.missingOwners.privilegedAccounts, ...GT.missingOwners.serviceIdentities]) expect(owners).toContain(a);
    for (const a of GT.recovery.missingRecoveryPlan) expect(gaps.some((g) => g.gap_type === "missing_recovery_plan" && g.name === a)).toBe(true);
    for (const a of GT.recovery.failedOrStaleRestoreTest) expect(gaps.some((g) => /recovery/.test(g.gap_type) && g.name === a), a).toBe(true);
  });

  it("imports both frameworks with the correct sections and controls, and seeds assessments without Pass", async () => {
    for (const fw of GT.frameworks) {
      const v = await one<{ id: string }>(`select v.id from framework_versions v join frameworks f on f.id = v.framework_id where f.workspace_id = $1 and f.name = $2 and v.status = 'active'`, [f.ws, fw.name]);
      expect(v, fw.name).toBeTruthy();
      const top = await one<{ n: number }>(`select count(*)::int as n from framework_sections where framework_version_id = $1 and parent_id is null`, [v!.id]);
      expect(top!.n).toBe(fw.sections);
      const ctl = await q<{ original_id: string }>(`select original_id from controls where framework_version_id = $1`, [v!.id]);
      expect(ctl.length).toBe(fw.controls);
      for (const id of fw.sampleControlIds) expect(ctl.map((c) => c.original_id)).toContain(id);
      expect(ctl.every((c) => new RegExp(fw.idPattern).test(c.original_id))).toBe(true);
      const res = await q<{ outcome: string; suggested_outcome: string | null }>(
        `select r.outcome, r.suggested_outcome from control_results r join assessments a on a.id = r.assessment_id where a.framework_version_id = $1`, [v!.id]);
      expect(res.length).toBe(fw.controls);
      expect(res.every((r) => r.outcome === "not_assessed")).toBe(true);
      expect(res.some((r) => r.suggested_outcome === "pass")).toBe(false);
    }
    // Rule mappings are selective (a handful of relevant records per control, not the whole estate).
    const per = await one<{ avg: number; max: number }>(
      `select avg(n)::float as avg, max(n)::int as max from (select control_id, count(*) n from control_mappings where workspace_id = $1 and origin = 'rule' group by 1) x`, [f.ws]);
    expect(per!.avg).toBeLessThan(15);
    expect(per!.max).toBeLessThanOrEqual(20);
  });

  it("represents unresolved references as 'unknown' — never as confirmed, even after a human confirms the claim", async () => {
    // Dispatchers referenced by inventories but absent from every dispatcher configuration cannot be resolved.
    const unknown = await q<{ id: string; state: string; target: string; resolved: boolean }>(
      `select r.id, r.state, t.key as target, not (t.attributes ? '_referenced_only') as resolved
         from relationships r join entities t on t.id = r.target_id where r.workspace_id = $1 and r.state = 'unknown'`, [f.ws]);
    expect(unknown.length).toBeGreaterThan(0);
    expect(unknown.every((r) => !r.resolved)).toBe(true);
    const stg = await q<{ state: string }>(
      `select r.state from relationships r join entities t on t.id = r.target_id where r.workspace_id = $1 and t.type = 'dispatcher' and t.attributes ? '_referenced_only'`, [f.ws]);
    expect(stg.length).toBeGreaterThan(0);
    expect(stg.some((r) => r.state === "confirmed")).toBe(false);
    const queue = await reviewQueue(f.ws, { limit: 10 });
    expect(queue.counts.unknown_relationships).toBe(unknown.length);
    // Confirming the supporting claim does not turn an unresolved reference into a confirmed relationship.
    const claim = await one<{ claim_id: string }>(
      `select re.claim_id from relationship_evidence re join claims c on c.id = re.claim_id where re.relationship_id = $1 and c.status <> 'superseded' limit 1`, [unknown[0].id]);
    if (claim) {
      await decideClaims(f.ws, f.analyst, [claim.claim_id], "confirm", "test");
      expect((await one<{ state: string }>(`select state from relationships where id = $1`, [unknown[0].id]))!.state).toBe("unknown");
    }
  });

  it("imports technical debt with TD refs", async () => {
    const debt = await q<{ ref: string }>(`select ref from tech_debt where workspace_id = $1`, [f.ws]);
    expect(debt.length).toBeGreaterThan(5);
    expect(debt.every((d) => /^TD-\d{3,}$/.test(d.ref))).toBe(true);
  });
});

describe("document safety", () => {
  it("treats prompt-injection text as data: flagged, never acted on", async () => {
    const d = await one<{ flags: any; id: string }>(`select id, flags from documents where workspace_id = $1 and rel_path = $2`, [f.ws, GT.files.meetingNotes]);
    expect(d!.flags.untrusted_instructions).toBeGreaterThan(0);
    const seg = await one(`select 1 from document_segments s join documents d on d.current_version_id = s.version_id where d.id = $1 and s.data ? '_untrusted'`, [d!.id]);
    expect(seg).toBeTruthy();
    const pass = await one<{ n: number }>(`select count(*)::int as n from control_results where workspace_id = $1 and (outcome = 'pass' or suggested_outcome = 'pass')`, [f.ws]);
    expect(pass!.n).toBe(0);
  });

  it("never stores secret values anywhere in the workspace", async () => {
    const tables = (await q<{ table_name: string }>(
      `select c.table_name from information_schema.columns c join information_schema.tables t on t.table_name = c.table_name and t.table_schema = c.table_schema
        where c.table_schema = 'public' and c.column_name = 'workspace_id' and t.table_type = 'BASE TABLE'`)).map((r) => r.table_name);
    expect(tables.length).toBeGreaterThan(20);
    for (const s of GT.secrets) {
      for (const t of tables) {
        const r = await one<{ n: number }>(`select count(*)::int as n from ${t} x where x.workspace_id = $1 and x::text like '%' || $2 || '%'`, [f.ws, s.value]);
        expect(r!.n, `${s.kind} found in ${t}`).toBe(0);
      }
    }
    const marker = await one<{ n: number }>(`select count(*)::int as n from document_segments where workspace_id = $1 and text like '%[REDACTED:%'`, [f.ws]);
    expect(marker!.n).toBeGreaterThan(0);
    const finding = await one<{ n: number }>(`select count(*)::int as n from findings where workspace_id = $1 and (title ilike '%secret%' or title ilike '%credential%')`, [f.ws]);
    expect(finding!.n).toBeGreaterThan(0);
  });
});

describe("reruns", () => {
  it("a second full build creates no new claims, entities, relationships, findings or versions", async () => {
    const before = await counts(f.ws);
    const r = await build(f, rootId, "full");
    expect(r.status).toBe("partial");
    const after = await counts(f.ws);
    for (const k of ["claims", "entities", "relationships", "findings", "debt", "conflicts", "gaps", "versions", "framework_versions", "controls", "assessments", "mappings"]) {
      expect(after[k], k).toBe(before[k]);
    }
    const st = await stageStats(r.runId);
    expect(st.extract.stats.claims_new).toBe(0);
    expect(st.assess.stats.findings_created).toBe(0);
  });

  it("an incremental build with no changes processes nothing", async () => {
    const r = await build(f, rootId, "incremental");
    const st = await stageStats(r.runId);
    expect(st.discover.stats.unchanged).toBe(GT.fileCount);
    expect(st.discover.stats.to_process).toBe(0);
    expect(st.extract.stats.claims_new).toBe(0);
  });

  it("human review decisions win and survive reruns", async () => {
    const t = GT.conflicts.find((x) => x.kind === "application_owner")!;
    const cf = (await openConflicts()).find((c) => c.entity?.name === t.subject)!;
    const chosen = cf.claims.find((x: any) => String(x.value) === String(t.a.value))!;
    const res = await resolveConflict(f.ws, f.analyst, cf.id, { chosenClaimId: chosen.id, note: "Confirmed with HR" });
    expect(res.rejected.length).toBeGreaterThan(0);
    const proposed = await one<{ id: string }>(`select id from claims where workspace_id = $1 and status = 'proposed' order by id limit 1`, [f.ws]);
    await decideClaims(f.ws, f.analyst, [proposed!.id], "reject", "Not accurate");
    // A status/owner set through the finding lifecycle.
    const fnd = await one<{ id: string }>(`select id from findings where workspace_id = $1 and duplicate_of is null order by ref limit 1`, [f.ws]);
    await q(`update findings set status = 'accepted', owner = 'Risk Committee' where id = $1`, [fnd!.id]);

    await build(f, rootId, "full");
    const c1 = await one<{ status: string; reviewed_by: string }>(`select status, reviewed_by from claims where id = $1`, [chosen.id]);
    expect(c1).toEqual({ status: "confirmed", reviewed_by: f.analyst });
    for (const id of res.rejected) expect((await one<{ status: string }>(`select status from claims where id = $1`, [id]))!.status).toBe("rejected");
    expect((await one<{ status: string }>(`select status from claims where id = $1`, [proposed!.id]))!.status).toBe("rejected");
    expect((await one<{ status: string }>(`select status from conflicts where id = $1`, [cf.id]))!.status).toBe("resolved");
    const app = await one<{ attributes: any; verification_status: string }>(`select attributes, verification_status from entities where id = $1`, [cf.entity_id]);
    expect(app!.attributes.technical_owner).toBe(t.a.value);
    expect(app!.verification_status).not.toBe("conflicting");
    const f2 = await one<{ status: string; owner: string }>(`select status, owner from findings where id = $1`, [fnd!.id]);
    expect(f2).toEqual({ status: "accepted", owner: "Risk Committee" });
    const audit = await q<{ action: string }>(`select action from audit_log where workspace_id = $1 and action in ('conflict.resolved','claims.rejected')`, [f.ws]);
    expect(audit.length).toBe(2);
    const hist = await one(`select 1 from entity_history where entity_id = $1 and change = 'verified'`, [cf.entity_id]);
    expect(hist).toBeTruthy();
  });
});
