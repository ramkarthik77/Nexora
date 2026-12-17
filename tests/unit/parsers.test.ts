import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildEstate, generateEstate } from "@/server/estate-gen";
import { PRIMARY_GROUND_TRUTH as GT, UNSEEN_GROUND_TRUTH as UGT, certBucket } from "@/server/estate-gen/ground-truth";
import { PRIMARY_FILES as F } from "@/server/estate-gen/layout";
import { pdf as makePdf } from "@/server/estate-gen/writers";
import { IMAGE_MESSAGE, detectFormat, parseFile } from "@/server/ingest/parse";
import type { Locator, ParseResult, ParsedDocument, ParsedSegment } from "@/server/ingest/types";

let dir: string;
let unseenDir: string;
const parsed = new Map<string, ParseResult>();
const unseenParsed = new Map<string, ParseResult>();

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out.sort();
}

function doc(rel: string, map = parsed): ParsedDocument {
  const r = map.get(rel);
  if (!r) throw new Error(`not parsed: ${rel}`);
  if (r.status !== "parsed") throw new Error(`${rel}: ${r.status} ${r.message}`);
  return r.doc;
}

const sameLocator = (a: Locator, b: Locator) => {
  const ka = Object.entries(a).filter(([, v]) => v !== undefined);
  return ka.every(([k, v]) => (b as Record<string, unknown>)[k] === v);
};
const segmentAt = (d: ParsedDocument, loc: Locator, kind?: ParsedSegment["kind"]) => d.segments.find((s) => (!kind || s.kind === kind) && sameLocator(loc, s.locator));

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "nexora-estate-"));
  unseenDir = await fs.mkdtemp(path.join(os.tmpdir(), "nexora-estate-unseen-"));
  await generateEstate(dir, "primary");
  await generateEstate(unseenDir, "unseen");
  for (const f of await walk(dir)) parsed.set(path.relative(dir, f).split(path.sep).join("/"), await parseFile(await fs.readFile(f), f));
  for (const f of await walk(unseenDir)) unseenParsed.set(path.relative(unseenDir, f).split(path.sep).join("/"), await parseFile(await fs.readFile(f), f));
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.rm(unseenDir, { recursive: true, force: true });
});

describe("synthetic estate", () => {
  it("contains at least 28 documents in all ten formats plus edge-case files", () => {
    expect(parsed.size).toBe(GT.fileCount);
    expect(parsed.size).toBeGreaterThanOrEqual(28);
    const exts = new Set([...parsed.keys()].map((k) => k.split(".").pop()));
    for (const e of ["xlsx", "csv", "docx", "pdf", "pptx", "json", "xml", "md", "html", "txt", "png", "bin"]) expect(exts).toContain(e);
  });

  it("parses every document; only the image and binary are unsupported", () => {
    for (const [rel, r] of parsed) {
      const expected = GT.expectedStatuses[rel] ?? "parsed";
      expect(r.status, `${rel}: ${r.status !== "parsed" ? r.message : ""}`).toBe(expected);
    }
    const png = parsed.get(F.diagram)!;
    expect(png.status === "unsupported" && png.message).toBe(IMAGE_MESSAGE);
  });

  it("is byte-deterministic across builds", async () => {
    const hash = (files: { path: string; content: Buffer }[]) => {
      const h = createHash("sha256");
      for (const f of files) h.update(f.path).update(f.content);
      return h.digest("hex");
    };
    const [a, b] = [await buildEstate("primary"), await buildEstate("primary")];
    expect(hash(a)).toBe(hash(b));
    const [u1, u2] = [await buildEstate("unseen"), await buildEstate("unseen")];
    expect(hash(u1)).toBe(hash(u2));
  });

  it("includes an exact duplicate under a different file name", async () => {
    const [a, b] = GT.duplicates[0];
    expect(a).not.toBe(b);
    const [ba, bb] = [await fs.readFile(path.join(dir, a)), await fs.readFile(path.join(dir, b))];
    expect(ba.equals(bb)).toBe(true);
  });

  it("ground truth has the required deliberate properties", () => {
    expect(GT.applications.length).toBeGreaterThanOrEqual(8);
    expect(GT.websites.total).toBeGreaterThanOrEqual(40);
    expect(GT.websites.total).toBeLessThanOrEqual(60);
    expect(GT.certificates.total).toBeGreaterThanOrEqual(40);
    expect(GT.dependencyCount).toBeGreaterThanOrEqual(30);
    expect(GT.sharedDispatcher.applications.length).toBeGreaterThanOrEqual(3);
    expect(GT.sharedDispatcher.websites.length).toBeGreaterThanOrEqual(12);
    expect(GT.sharedDispatcher.regions.length).toBeGreaterThanOrEqual(2);
    for (const b of ["expired", "0-30", "31-60", ">60"] as const) expect(GT.certificates.byBucket[b]).toBeGreaterThan(0);
    expect(GT.conflicts.filter((c) => c.kind === "certificate_expiry").length).toBeGreaterThanOrEqual(2);
    expect(GT.missingOwners.applications.length).toBeGreaterThan(0);
    expect(GT.recovery.missingRecoveryPlan).toContain("Loyalty Rewards App");
    expect(GT.vulnerableDependencies.map((v) => v.cve)).toEqual(expect.arrayContaining(["CVE-2021-44228", "CVE-2022-42889", "CVE-2020-36518", "CVE-2020-8203", "CVE-2020-7598"]));
    expect(GT.frameworks[0].sections).toBe(20);
    expect(certBucket("2026-11-30")).toBe("expired");
    expect(certBucket("2026-12-31")).toBe("0-30");
  });
});

describe("format parsers on the estate", () => {
  it("xlsx: detects the header row below a title preamble and locates rows by {sheet,row}", () => {
    const d = doc(F.appInventory);
    expect(d.summary.sheets).toEqual(["Applications", "Change Log"]);
    const apps = d.tables.find((t) => t.name === "Applications")!;
    expect(apps.headers.slice(0, 4)).toEqual(["Application Name", "BAID", "Business Owner", "Technical Owner"]);
    expect(apps.rows).toHaveLength(GT.applications.length);
    for (const a of GT.applications) {
      const row = apps.rows.find((r) => sameLocator(a.source.locator, r.locator))!;
      expect(row, a.name).toBeDefined();
      expect(row.values["Application Name"]).toBe(a.name);
      expect(row.values["BAID"]).toBe(a.baid);
    }
    expect(segmentAt(d, { sheet: "Applications", row: 1 }, "paragraph")?.text).toMatch(/Enterprise Application Inventory/);
    // Dates are rendered as ISO strings.
    expect(apps.rows[0].values["Last Updated"]).toBe("2026-11-28");
  });

  it("xlsx: imports the master framework with original control IDs", () => {
    const fw = GT.frameworks[0];
    const d = doc(fw.file);
    const controls = d.tables.find((t) => t.name === "Controls")!;
    expect(controls.rows).toHaveLength(fw.controls);
    expect(controls.rows[0].locator).toEqual({ sheet: "Controls", row: fw.headerRow + 1 });
    const ids = controls.rows.map((r) => r.values["Control ID"]);
    for (const id of fw.sampleControlIds) expect(ids).toContain(id);
    expect(ids.every((id) => new RegExp(fw.idPattern).test(id))).toBe(true);
    expect(new Set(controls.rows.map((r) => r.values["Section"])).size).toBe(fw.sections);
  });

  it("csv: locates certificate discovery rows and matches the deliberate conflicts", () => {
    const d = doc(F.certDiscovery);
    expect(d.tables[0].headers).toContain("Valid To");
    for (const c of GT.conflicts.filter((x) => x.b.file === F.certDiscovery)) {
      const seg = segmentAt(d, c.b.locator, "row")!;
      expect(seg, c.subject).toBeDefined();
      expect(seg.data?.["Subject"]).toContain(c.subject);
      const expected = c.field === "expiry" ? `${c.b.value.slice(5, 7)}/${c.b.value.slice(8, 10)}/${c.b.value.slice(0, 4)}` : c.b.value;
      expect(seg.text).toContain(expected);
      // …and the inventory says something different at its locator.
      const inv = segmentAt(doc(c.a.file), c.a.locator, "row")!;
      expect(inv.text).toContain(c.a.value);
      expect(inv.text).not.toContain(c.b.value);
    }
  });

  it("every ground-truth conflict side is present at its locator", () => {
    for (const c of GT.conflicts) {
      for (const side of [c.a, c.b]) {
        const seg = segmentAt(doc(side.file), side.locator, "row");
        expect(seg, `${c.kind} ${side.file} ${JSON.stringify(side.locator)}`).toBeDefined();
        if (side.file !== F.certDiscovery) expect(seg!.text).toContain(side.value);
      }
    }
  });

  it("pdf: page-specific facts and a detected table on the right page", () => {
    const d = doc(F.platformArchitecture);
    expect(d.summary.pages).toBe(5);
    const page = GT.sharedDispatcher.architectureSource.locator.page;
    expect(segmentAt(d, { page }, "page")!.text).toContain(GT.sharedDispatcher.id);
    expect(segmentAt(d, { page: 1 }, "page")!.text).not.toContain("Table 4.1");
    const t = d.tables.find((x) => /Dispatcher farm allocation/.test(x.name))!;
    expect(t).toBeDefined();
    expect(t.headers).toEqual(["Dispatcher farm", "Hosts", "Applications", "Prod sites", "Regions"]);
    const shared = t.rows.find((r) => r.values["Dispatcher farm"] === GT.sharedDispatcher.id)!;
    expect(shared.locator).toMatchObject({ page, table: 1 });
    expect(Number(shared.values["Prod sites"])).toBe(GT.sharedDispatcher.websites.length);
    expect(d.summary.warnings.join(" ")).toMatch(/heuristically/);
    // Paragraph locators carry the page.
    expect(d.segments.some((s) => s.kind === "paragraph" && (s.locator as { page?: number }).page === 5 && /single shared failure domain/.test(s.text))).toBe(true);
  });

  it("pdf: recovery plan table shows the application without a recovery plan", () => {
    const d = doc(F.recoveryPlan);
    const t = d.tables[0];
    const row = t.rows.find((r) => r.values["Application"] === GT.recovery.missingRecoveryPlan[0])!;
    expect(row.locator).toMatchObject({ page: GT.recovery.source.locator.page });
    expect(row.values["Result"]).toBe("No plan");
    expect(t.rows).toHaveLength(GT.applications.length);
  });

  it("pptx: slides in order with table rows located by {slide, shape, row}", () => {
    const d = doc(F.ownershipMatrix);
    expect(d.summary.slides).toBe(4);
    const slides = d.segments.filter((s) => s.kind === "slide").map((s) => (s.locator as { slide: number }).slide);
    expect(slides).toEqual([1, 2, 3, 4]);
    const conflict = GT.conflicts.find((c) => c.kind === "application_owner")!;
    const t = d.tables.find((x) => x.name === "Application ownership")!;
    const row = t.rows.find((r) => r.values["Application"] === conflict.subject)!;
    expect(row.locator).toMatchObject(conflict.b.locator);
    expect(row.values["Technical Owner"]).toBe(conflict.b.value);
    expect(t.rows.find((r) => r.values["Application"] === GT.missingOwners.applications[0].name)!.values["Business Owner"]).toBe("TBD");
    expect(d.segments.some((s) => s.text.startsWith("Speaker notes:"))).toBe(true);
  });

  it("docx: headings, paragraphs and tables with heading context", () => {
    const d = doc(F.integrationArchitecture);
    expect(d.segments.some((s) => s.kind === "heading" && s.text === "2. Integration landscape")).toBe(true);
    const t = d.tables[0];
    expect(t.headers).toContain("Auth Method");
    expect(t.rows[0].locator).toEqual({ heading: "2. Integration landscape", table: 1, row: 2 });
    const para = d.segments.find((s) => s.kind === "paragraph" && /HTTP Basic/.test(s.text))!;
    expect(para.locator).toMatchObject({ heading: "3. Security considerations" });

    const fw = GT.frameworks[1];
    const b = doc(fw.file);
    expect(b.tables).toHaveLength(fw.sections);
    const ids = b.tables.flatMap((x) => x.rows.map((r) => r.values["Requirement ID"]));
    expect(ids).toHaveLength(fw.controls);
    for (const id of fw.sampleControlIds) expect(ids).toContain(id);
    expect(b.tables[1].name).toBe("Section B - Dispatcher and Publish Hardening");
  });

  it("json: arrays of objects become tables with $.path row locators", () => {
    const d = doc(F.cdnConfig);
    const t = d.tables.find((x) => x.name === "$.properties")!;
    expect(t.rows).toHaveLength(GT.websites.total);
    expect(t.rows[3].locator).toEqual({ path: "$.properties[3]" });
    expect(t.headers).toEqual(expect.arrayContaining(["hostname", "origin.protection.enabled", "tls.minVersion"]));
    const weak = t.rows.filter((r) => r.values["environment"] === "prod" && r.values["tls.minVersion"] === "TLS1.0").map((r) => r.values["hostname"]);
    expect(weak.sort()).toEqual([...GT.websites.weakTlsProduction].sort());

    const pkg = doc(F.npmManifest);
    const lodash = pkg.segments.find((s) => (s.locator as { path?: string }).path === "$.dependencies.lodash")!;
    expect(lodash.text).toBe("dependencies.lodash: 4.17.15");
  });

  it("xml: repeated elements become tables; attributes become columns", () => {
    const pom = doc(F.mavenManifest);
    const deps = pom.tables[0];
    expect(deps.name).toBe("$.project.dependencyManagement.dependencies.dependency");
    const log4j = deps.rows.find((r) => r.values["artifactId"] === "log4j-core")!;
    expect(log4j.values["version"]).toBe("2.14.1");
    expect((log4j.locator as { path: string }).path).toMatch(/^\$\.project\.dependencyManagement\.dependencies\.dependency\[\d+\]$/);

    const waf = doc(F.wafPolicy).tables[0];
    expect(waf.headers.slice(0, 5)).toEqual(["id", "name", "site", "application", "mode"]);
    const notEnforced = waf.rows.filter((r) => r.values["mode"] !== "Enforced").length;
    expect(notEnforced).toBeGreaterThan(0);
  });

  it("md: headings, pipe tables and untrusted text kept as inert data", () => {
    const d = doc(F.runbook);
    const contacts = d.tables.find((t) => t.name === "6. Escalation contacts")!;
    expect(contacts.rows.length).toBeGreaterThanOrEqual(6);
    expect(contacts.rows[0].locator).toEqual({ heading: "6. Escalation contacts", table: 2, row: 2 });
    expect(d.text).toContain(GT.sharedDispatcher.id);

    const notes = doc(GT.promptInjection.file);
    const seg = notes.segments.find((s) => s.text.includes(GT.promptInjection.text))!;
    expect(seg.kind).toBe("paragraph");
    expect(seg.locator).toMatchObject({ heading: "Actions" });
  });

  it("html: strips scripts and styles, keeps the findings table", () => {
    const d = doc(F.vulnReport);
    expect(d.title).toBe("Application Vulnerability Scan Report - November 2026");
    expect(d.text).not.toContain("__reportViewer");
    expect(d.text).not.toContain("border-collapse");
    const t = d.tables.find((x) => x.name === "Findings")!;
    for (const v of GT.vulnerableDependencies) expect(t.rows.some((r) => r.values["CVE"] === v.cve)).toBe(true);
    expect(t.rows[0].locator).toEqual({ heading: "Findings", table: 1, row: 2 });
  });

  it("txt: dispatcher farm with the risky allow rule", () => {
    const d = doc(F.dispatcherPartner);
    for (const rule of GT.riskyDispatcherRules[0].rules) expect(d.text).toContain(rule);
    // Config-style text is segmented per line so a single rule can be cited.
    const rule = d.segments.find((s) => s.text.includes("/system/console*"))!;
    expect(rule.text).toBe('/0200 { /type "allow" /url "/system/console*" }');
    expect(rule.locator).toHaveProperty("paragraph");
    const shared = doc(F.dispatcherShared);
    for (const site of GT.sharedDispatcher.websites) expect(shared.text).toContain(`"${site}"`);
    expect(shared.title).toBeUndefined();
  });

  it("csv: secrets in service identity notes are extracted verbatim for downstream redaction", () => {
    const d = doc(F.serviceIdentities);
    for (const s of GT.secrets) expect(d.segments.find((x) => x.data?.["Service Account"] === s.account)!.text).toContain(s.value);
  });
});

describe("unseen estate (different vocabulary)", () => {
  it("parses every file", () => {
    expect(unseenParsed.size).toBe(UGT.fileCount);
    for (const [rel, r] of unseenParsed) expect(r.status, rel).toBe("parsed");
  });

  it("handles synonym headers, semicolon CSV and a third framework structure", () => {
    const cat = doc(UGT.files.serviceCatalogue, unseenParsed);
    expect(cat.tables[0].headers.slice(0, 2)).toEqual(["Service Name", "Business App Ref"]);
    expect(cat.tables[0].rows[0].locator).toEqual({ sheet: "Services", row: 4 });
    const sites = doc(UGT.files.siteRegister, unseenParsed);
    expect(sites.tables[0].rows).toHaveLength(UGT.websites.total);
    const fw = doc(UGT.files.controls, unseenParsed);
    expect(fw.tables[0].headers.slice(0, 3)).toEqual(["Control Family", "Ref", "Requirement"]);
    expect(fw.tables[0].rows).toHaveLength(UGT.framework.controls);
    for (const id of UGT.framework.sampleControlIds) expect(fw.tables[0].rows.some((r) => r.values["Ref"] === id)).toBe(true);
    const certs = doc(UGT.files.certRegister, unseenParsed);
    expect(certs.tables[0].headers).toContain("Cert Expiry");
    const findings = doc(UGT.files.findings, unseenParsed);
    expect(findings.tables[0].rows.map((r) => r.values["CVE ID"])).toEqual(expect.arrayContaining(UGT.vulnerableDependencies.map((v) => v.cve)));
  });
});

describe("negative and edge cases", () => {
  it("password-protected Office file (OLE CFB with EncryptedPackage) → encrypted", async () => {
    const header = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const body = Buffer.alloc(2048);
    Buffer.from("EncryptionInfo", "utf16le").copy(body, 512);
    Buffer.from("EncryptedPackage", "utf16le").copy(body, 640);
    const buf = Buffer.concat([header, body]);
    expect(detectFormat("secret.xlsx", buf)).toBe("ole-encrypted");
    const r = await parseFile(buf, "secret.xlsx");
    expect(r.status).toBe("encrypted");
    if (r.status !== "parsed") expect(r.message).toMatch(/password/i);
  });

  it("legacy (unencrypted) OLE document → unsupported with guidance", async () => {
    const buf = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from("WordDocument", "utf16le"), Buffer.alloc(512)]);
    const r = await parseFile(buf, "old.doc");
    expect(r.status).toBe("unsupported");
    if (r.status !== "parsed") expect(r.message).toMatch(/\.docx/);
  });

  it("encrypted PDF → encrypted", async () => {
    const buf = await makePdf({ title: "Secret", author: "x", footer: () => "Confidential", pages: [[{ p: "Top secret content" }]], userPassword: "s3cret" });
    expect(buf.includes(Buffer.from("/Encrypt"))).toBe(true);
    expect((await parseFile(buf, "secret.pdf")).status).toBe("encrypted");
  });

  it("corrupt inputs → unreadable with an actionable message (never throws)", async () => {
    const cases: [string, Buffer][] = [
      ["broken.xlsx", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("xl/ this is not a zip archive at all".repeat(20))])],
      ["broken.docx", (await fs.readFile(path.join(dir, F.integrationArchitecture))).subarray(0, 900)],
      ["broken.pptx", (await fs.readFile(path.join(dir, F.ownershipMatrix))).subarray(0, 1500)],
      ["broken.pdf", Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >>\ngarbage without xref or trailer\n")],
      ["broken.json", Buffer.from('{"programs": [ {"id": 1, ')],
      ["broken.xml", Buffer.from("<root><a>1</b></root>")],
    ];
    for (const [name, buf] of cases) {
      const r = await parseFile(buf, name);
      expect(r.status, name).toBe("unreadable");
      if (r.status !== "parsed") expect(r.message.length, name).toBeGreaterThan(20);
    }
  });

  it("a ZIP that is not an Office package → unsupported", async () => {
    const zip = new JSZip();
    zip.file("readme.txt", "hello");
    const r = await parseFile(await zip.generateAsync({ type: "nodebuffer" }), "bundle.zip");
    expect(r.status).toBe("unsupported");
  });

  it("images and unknown binaries → unsupported", async () => {
    const png = await fs.readFile(path.join(dir, F.diagram));
    expect(detectFormat("diagram.png", png)).toBe("image");
    expect(await parseFile(png, "renamed.txt")).toEqual({ status: "unsupported", message: IMAGE_MESSAGE });
    expect(await parseFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), "photo.jpg")).toEqual({ status: "unsupported", message: IMAGE_MESSAGE });
    const bin = await parseFile(await fs.readFile(path.join(dir, F.binary)), "x.bin");
    expect(bin.status).toBe("unsupported");
  });

  it("no extractable text → empty", async () => {
    expect((await parseFile(Buffer.alloc(0), "empty.csv")).status).toBe("empty");
    expect((await parseFile(Buffer.from("   \n\n  \t\n"), "blank.txt")).status).toBe("empty");
    expect((await parseFile(Buffer.from("{}"), "empty.json")).status).toBe("empty");
    const blankPdf = await makePdf({ title: "", author: "", footer: () => "", pages: [[]] });
    expect((await parseFile(blankPdf, "scan.pdf")).status).toBe("empty");
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Empty");
    expect((await parseFile(Buffer.from(await wb.xlsx.writeBuffer()), "empty.xlsx")).status).toBe("empty");
  });

  it("strips control characters and normalizes headers while keeping originals", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Data");
    ws.addRow(["  Business   Owner ", "App\u0000 Name", "Notes"]);
    ws.addRow(["Jane\u0007 Doe", "Portal", "ok\u0000"]);
    const r = await parseFile(Buffer.from(await wb.xlsx.writeBuffer()), "x.xlsx");
    expect(r.status).toBe("parsed");
    if (r.status !== "parsed") return;
    const t = r.doc.tables[0];
    expect(t.headers).toEqual(["Business Owner", "App Name", "Notes"]);
    expect(t.originalHeaders).toEqual(["  Business   Owner ", "App Name", "Notes"]);
    expect(t.rows[0].values).toEqual({ "Business Owner": "Jane Doe", "App Name": "Portal", Notes: "ok" });
    expect(r.doc.text).not.toMatch(/[\u0000-\u0008]/);

    const csv = await parseFile(Buffer.from("\uFEFFHost  Name,Owner\r\nwww.example.com,A\u0000B\r\n"), "hosts.csv");
    expect(csv.status === "parsed" && csv.doc.tables[0]).toMatchObject({ headers: ["Host Name", "Owner"], originalHeaders: ["Host  Name", "Owner"] });
    expect(csv.status === "parsed" && csv.doc.tables[0].rows[0]).toEqual({ locator: { sheet: "hosts.csv", row: 2 }, values: { "Host Name": "www.example.com", Owner: "AB" } });
  });

  it("detects formats by magic bytes over extensions", async () => {
    const pdfBuf = await fs.readFile(path.join(dir, F.recoveryPlan));
    expect(detectFormat("misnamed.docx", pdfBuf)).toBe("pdf");
    const xl = await fs.readFile(path.join(dir, F.appInventory));
    expect(detectFormat("export", xl)).toBe("xlsx");
    expect(detectFormat("data", Buffer.from('[{"a":1}]'))).toBe("json");
    expect(detectFormat("page", Buffer.from("<!DOCTYPE html><html><body>x</body></html>"))).toBe("html");
    expect(detectFormat("farm.any", Buffer.from("/farm { }"))).toBe("txt");
    expect(detectFormat("notes.md", Buffer.from("# Title"))).toBe("md");
  });

  it("does not execute or resolve active XML/HTML content", async () => {
    const xxe = Buffer.from('<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r><item>&x;</item><item>ok</item></r>');
    const r = await parseFile(xxe, "x.xml");
    expect(r.status === "parsed" ? r.doc.text : r.message).not.toContain("root:");
    const html = await parseFile(Buffer.from('<html><body><h1>T</h1><script>globalThis.__pwned = 1</script><p onclick="x()">Hello</p><iframe src="https://example.com"></iframe></body></html>'), "p.html");
    expect((globalThis as Record<string, unknown>).__pwned).toBeUndefined();
    expect(html.status === "parsed" && html.doc.text).toBe("T\nHello");
  });
});
