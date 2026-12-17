// Intelligence Engine — generalisation and negative tests on the unseen estate (different company, wording,
// layout and formats), with hostile/unsupported files added: encrypted, empty, image, invalid skill package,
// symlink escape; plus unauthorized folders.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrate } from "@/server/migrate";
import { closePool, one, q } from "@/server/db";
import { HttpError } from "@/server/auth";
import { UNSEEN_GROUND_TRUTH as GT } from "@/server/estate-gen/ground-truth";
import { addEvidenceRoot } from "@/server/pipeline/review-service";
import { startRun } from "@/server/pipeline";
import { addRoot, build, makeEstate, makeWorkspace, stageStats, type BFixture } from "./fixtures/agent-b";

let f: BFixture; let dir = ""; let rootId = ""; let runId = "";
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "stratum-outside-"));

beforeAll(async () => {
  await migrate();
  f = await makeWorkspace("unseen");
  dir = await makeEstate("unseen", "unseen");
  const extra = path.join(dir, "Odd Files");
  fs.mkdirSync(extra);
  // Password-protected Office workbook (OLE container with an EncryptedPackage stream).
  const body = Buffer.alloc(2048);
  Buffer.from("EncryptionInfo", "utf16le").copy(body, 512);
  Buffer.from("EncryptedPackage", "utf16le").copy(body, 640);
  fs.writeFileSync(path.join(extra, "Protected Budget.xlsx"), Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), body]));
  fs.writeFileSync(path.join(extra, "empty-notes.txt"), "");
  fs.writeFileSync(path.join(extra, "whiteboard-photo.jpg"), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from("JFIF"), Buffer.alloc(256)]));
  fs.writeFileSync(path.join(extra, "skill-package.json"), JSON.stringify({ schema: "nexora.skill-package/v1", name: "Bad Package!", version: "one", description: "short", checks: [] }, null, 2));
  // A link that escapes the authorized folder must be skipped and reported, never read.
  fs.writeFileSync(path.join(outside, "outside-secret.txt"), "password=OutsideOnly123!");
  fs.symlinkSync(path.join(outside, "outside-secret.txt"), path.join(extra, "linked-secret.txt"));
  rootId = await addRoot(f.ws, dir);
  const r = await build(f, rootId, "full");
  runId = r.runId;
  console.log(`[perf] full build of the unseen estate: ${r.ms} ms, status ${r.status}`);
}, 240_000);
afterAll(async () => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); await closePool(); });

describe("unseen estate — extraction generalises", () => {
  it("extracts the service catalogue as applications with owners", async () => {
    const apps = await q<{ name: string; attributes: any }>(`select name, attributes from entities where workspace_id = $1 and type = 'application'`, [f.ws]);
    expect(apps.map((a) => a.name).sort()).toEqual(GT.applications.map((a) => a.name).sort());
    for (const t of GT.applications) {
      const a = apps.find((x) => x.name === t.name)!;
      expect(a.attributes.baid ?? null, t.name).toBe(t.baid);
    }
  });

  it("extracts websites and certificates, bucketing the expired ones", async () => {
    const sites = await one<{ n: number }>(`select count(*)::int as n from entities where workspace_id = $1 and type = 'website'`, [f.ws]);
    expect(sites!.n).toBe(GT.websites.total);
    const certs = await q<{ key: string; bucket: string }>(
      `select e.key, o.observed->>'bucket' as bucket from entities e left join observations o on o.entity_id = e.id and o.contract = 'certificates' where e.workspace_id = $1 and e.type = 'certificate'`, [f.ws]);
    expect(certs.length).toBe(GT.certificates.total);
    for (const cn of GT.certificates.expired) expect(certs.find((c) => c.key === cn)?.bucket, cn).toBe("expired");
  });

  it("detects the conflicts and the vulnerable dependencies", async () => {
    const cf = await q<{ subject_key: string; attribute: string }>(`select subject_key, attribute from conflicts where workspace_id = $1`, [f.ws]);
    expect(cf.some((c) => c.subject_key === GT.conflicts[0].subject && c.attribute === "expiry")).toBe(true);
    expect(cf.some((c) => c.attribute === "technical_owner")).toBe(true);
    for (const v of GT.vulnerableDependencies) {
      const n = await one<{ n: number }>(`select count(*)::int as n from findings where workspace_id = $1 and cve = $2 and duplicate_of is null`, [f.ws, v.cve]);
      expect(n!.n, v.cve).toBe(1);
    }
  });

  it("imports the control catalogue as a framework with its families and controls", async () => {
    const v = await one<{ id: string }>(`select v.id from framework_versions v join frameworks fw on fw.id = v.framework_id where fw.workspace_id = $1 and fw.name = $2 and v.status = 'active'`, [f.ws, GT.framework.name]);
    expect(v).toBeTruthy();
    const top = await one<{ n: number }>(`select count(*)::int as n from framework_sections where framework_version_id = $1 and parent_id is null`, [v!.id]);
    expect(top!.n).toBe(GT.framework.families);
    const ctl = await q<{ original_id: string }>(`select original_id from controls where framework_version_id = $1`, [v!.id]);
    expect(ctl.length).toBe(GT.framework.controls);
    for (const id of GT.framework.sampleControlIds) expect(ctl.map((c) => c.original_id)).toContain(id);
  });

  it("raises the missing recovery plan gap", async () => {
    for (const name of GT.missingRecoveryPlan) {
      const g = await one(`select 1 from evidence_gaps g join entities e on e.id = g.entity_id where g.workspace_id = $1 and e.name = $2 and g.gap_type like '%recovery%'`, [f.ws, name]);
      expect(g, name).toBeTruthy();
    }
  });
});

describe("hostile and unsupported inputs", () => {
  const statusOf = async (rel: string) => one<{ processing_status: string; processing_message: string | null }>(
    `select processing_status, processing_message from documents where workspace_id = $1 and rel_path = $2`, [f.ws, rel]);

  it("gives every problem file an explicit status and actionable message; the run is partial", async () => {
    expect((await one<{ status: string }>(`select status from pipeline_runs where id = $1`, [runId]))!.status).toBe("partial");
    const enc = await statusOf("Odd Files/Protected Budget.xlsx");
    expect(enc!.processing_status).toBe("encrypted");
    expect(enc!.processing_message).toMatch(/password/i);
    expect((await statusOf("Odd Files/empty-notes.txt"))!.processing_status).toBe("empty");
    const img = await statusOf("Odd Files/whiteboard-photo.jpg");
    expect(img!.processing_status).toBe("unsupported");
    expect(img!.processing_message).toBeTruthy();
    const st = await stageStats(runId);
    expect(st.understand.stats.encrypted).toBe(1);
    expect(st.understand.stats.empty).toBe(1);
    expect(st.understand.stats.rejected).toBe(1);
  });

  it("rejects an invalid developer skill package with actionable errors", async () => {
    const d = await statusOf("Odd Files/skill-package.json");
    expect(d!.processing_status).toBe("rejected");
    expect(d!.processing_message).toMatch(/name: name must be lowercase/);
    expect(d!.processing_message).toMatch(/version: version must be semantic/);
    expect(d!.processing_message).toMatch(/checks: a package must declare at least one check/);
    const claims = await one<{ n: number }>(`select count(*)::int as n from claims c join documents d on d.id = c.document_id where d.workspace_id = $1 and d.rel_path = 'Odd Files/skill-package.json'`, [f.ws]);
    expect(claims!.n).toBe(0);
  });

  it("skips and reports symlinks that escape the folder, never reading their target", async () => {
    const st = await stageStats(runId);
    expect(st.discover.stats.symlink_escapes).toBe(1);
    expect(st.discover.stats.symlink_escape_paths).toContain("Odd Files/linked-secret.txt");
    expect(await statusOf("Odd Files/linked-secret.txt")).toBeNull();
    const leak = await one<{ n: number }>(`select count(*)::int as n from document_segments where workspace_id = $1 and text like '%OutsideOnly123%'`, [f.ws]);
    expect(leak!.n).toBe(0);
  });

  it("rejects unauthorized folders with 403 and an actionable message (audited)", async () => {
    const err = await addEvidenceRoot(f.ws, f.admin, { path: outside, label: "Outside" }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(403);
    expect(err.message).toMatch(/not authorized.*NEXORA_ALLOWED_ROOTS/);
    const aud = await one(`select 1 from audit_log where workspace_id = $1 and action = 'evidence_root.rejected'`, [f.ws]);
    expect(aud).toBeTruthy();
    // A root row pointing outside the allowed roots (e.g. config changed later) cannot be built.
    const bad = (await one<{ id: string }>(`insert into evidence_roots(workspace_id, path, label) values ($1,$2,'Stale') returning id`, [f.ws, outside]))!.id;
    const e2 = await startRun({ workspaceId: f.ws, rootId: bad, userId: f.analyst, mode: "full", enqueueJob: false }).catch((e) => e);
    expect(e2.status).toBe(403);
  });
});
