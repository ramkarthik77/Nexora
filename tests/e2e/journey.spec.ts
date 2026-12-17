import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { PRIMARY_GROUND_TRUTH as GT } from "../../src/server/estate-gen/ground-truth";
import { ESTATE_DIR, TERMINAL, downloadBuffer, getJson, login, waitForRun } from "./helpers";

/**
 * Spec §24 — the 14-step first-time-user journey, against the real production build, a real worker
 * and a fresh database (tests/e2e/global-setup.ts). Steps run serially in one signed-in browser session.
 */
test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let firstRunId = "";

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page = await context.newPage();
});
test.afterAll(async () => { await context?.close(); });

const app = GT.applications.find((a) => a.name === "Global Commerce Portal")!;
const sharedDispatcher = GT.sharedDispatcher;

test("1 · open STRATUM, sign in, first-run Command Center explains where to begin", async () => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText("Sign in to STRATUM")).toBeAttached();
  await login(page, "admin");
  await expect(page.getByTestId("first-run")).toBeVisible();
  await expect(page.getByTestId("first-run")).toContainText("Turn your documentation into estate intelligence");
  await expect(page.getByTestId("first-run")).toContainText("1 authorized evidence location ready");
  const cta = page.getByTestId("first-run").getByTestId("build-intelligence-cta");
  await expect(cta).toBeVisible();
  await cta.click();
  await expect(page).toHaveURL(/\/overview\/build/);
});

test("2 · Build Intelligence shows the authorized evidence folder", async () => {
  await expect(page.getByRole("heading", { name: "Build Intelligence" })).toBeVisible();
  const root = page.getByTestId("evidence-root");
  await expect(root).toHaveCount(1);
  await expect(root).toContainText(ESTATE_DIR);
  await expect(root).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("start-build")).toBeEnabled();
});

test("3 · build: nine stages progress live with the real worker, partial outcome, 14 capabilities", async () => {
  await page.getByTestId("mode-full").click();
  const started = page.waitForResponse((r) => r.url().endsWith("/api/pipeline/runs") && r.request().method() === "POST");
  await page.getByTestId("start-build").click();
  const res = await started;
  expect(res.ok(), `start build → ${res.status()}`).toBeTruthy();
  firstRunId = (await res.json()).id;
  await expect(page).toHaveURL(new RegExp(`run=${firstRunId}`));

  // Sample the stepper while the build runs: it must change over time and end with all nine stages completed.
  const stepper = page.getByTestId("stage-stepper");
  await expect(stepper).toBeVisible();
  const snapshots = new Set<string>();
  const runStatuses = new Set<string>();
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const states = await stepper.locator("li[data-testid^='stage-']").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-testid")}=${e.getAttribute("data-status")}`).join(","));
    snapshots.add(states);
    runStatuses.add(((await page.getByTestId("run-status").textContent()) ?? "").trim().toLowerCase());
    if (await page.getByTestId("run-outcome").isVisible()) break;
    await page.waitForTimeout(100); // sampling interval for observing live progress, not a synchronisation wait
  }
  await expect(page.getByTestId("run-outcome")).toBeVisible();
  expect(snapshots.size, `stage states observed while running: ${[...snapshots].join(" | ")}`).toBeGreaterThan(1);
  expect([...runStatuses].some((s) => ["queued", "running"].includes(s)), `run statuses observed: ${[...runStatuses]}`).toBeTruthy();

  const stages = stepper.locator("li[data-testid^='stage-']");
  await expect(stages).toHaveCount(9);
  for (const id of ["discover", "understand", "extract", "correlate", "validate", "review", "confirm", "assess", "explore"]) {
    await expect(page.getByTestId(`stage-${id}`)).toHaveAttribute("data-status", "completed");
  }
  await expect(page.getByTestId("run-status")).toHaveText(/partial/i);
  await expect(page.getByTestId("run-outcome")).toContainText("Build completed with limitations — 2 documents could not be fully processed");

  // Unsupported files are listed explicitly with their reason.
  const docs = page.getByTestId("run-documents");
  await docs.getByLabel("Filter by Statuses").selectOption("unsupported");
  const rows = docs.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(docs).toContainText(path.basename(GT.files.diagram));
  await expect(docs).toContainText("Image understanding requires an approved AI provider; not processed in local mode");
  await expect(docs).toContainText(path.basename(GT.files.binary));
  await expect(docs).toContainText("not a supported document format");

  // All 14 native capabilities are reported, and every one was applied to this estate.
  const caps = page.locator("[data-testid='capability-results'] > li");
  await expect(caps).toHaveCount(14);
  expect(await caps.evaluateAll((els) => els.map((e) => e.getAttribute("data-status")))).toEqual(Array(14).fill("applied"));

  const detail = await getJson(page.request, `/api/pipeline/runs/${firstRunId}`);
  expect(detail.run.status).toBe("partial");
  expect(detail.documents).toHaveLength(GT.fileCount);
});

test("4 · review discoveries: 6 conflicts, each with both claims and source locators", async () => {
  await page.getByTestId("go-review").click();
  await expect(page).toHaveURL(/step=review/);
  const panel = page.getByTestId("review-panel");
  await expect(panel).toBeVisible();
  const cards = panel.getByTestId("conflict-card");
  await expect(cards).toHaveCount(GT.conflicts.length);
  for (let i = 0; i < GT.conflicts.length; i++) {
    const card = cards.nth(i);
    const claims = card.getByTestId("claim-card");
    expect(await claims.count()).toBeGreaterThanOrEqual(2);
    for (let j = 0; j < 2; j++) {
      await expect(claims.nth(j).locator("a[href^='/estate/evidence?document=']")).toBeVisible();
      await expect(claims.nth(j).locator("span.font-mono")).toHaveText(/row|page|slide|§|table|\$/);
    }
  }
  // Ground truth: the Careers Portal technical owner disagrees between the inventory and the ownership matrix.
  const careers = cards.filter({ hasText: "Careers Portal" });
  await expect(careers).toContainText("Helena Brandt");
  await expect(careers).toContainText("Daniel Okafor");
  await expect(careers).toContainText("Applications, row 9");
  await expect(careers).toContainText("slide 2");
});

test("5 · resolve a conflict and confirm proposed claims — persisted after reload", async () => {
  const panel = page.getByTestId("review-panel");
  const careers = panel.getByTestId("conflict-card").filter({ hasText: "Careers Portal" });
  await careers.getByTestId("resolve-conflict").first().click();
  await expect(panel.getByTestId("conflict-card")).toHaveCount(GT.conflicts.length - 1);

  await panel.getByTestId("review-tab-claims").click();
  const before = (await getJson(page.request, "/api/review/claims?status=proposed&limit=1")).total as number;
  expect(before).toBeGreaterThan(2);
  const table = panel.getByTestId("proposed-claims");
  await expect(table).toBeVisible();
  const boxes = table.locator("tbody input[type=checkbox]");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await expect(panel.getByText("2 selected")).toBeVisible();
  await panel.getByTestId("bulk-confirm").click();
  await expect(panel.getByRole("status")).toHaveText("2 claims confirmed.");

  await page.reload();
  await expect(page.getByTestId("review-panel").getByTestId("conflict-card")).toHaveCount(GT.conflicts.length - 1);
  await expect(page.getByTestId("review-panel").getByTestId("conflict-card").filter({ hasText: "Careers Portal" })).toHaveCount(0);
  const open = await getJson(page.request, "/api/review/conflicts?status=open");
  expect((open.conflicts ?? open).filter((c: any) => (c.status ?? "open") === "open")).toHaveLength(GT.conflicts.length - 1);
  expect((await getJson(page.request, "/api/review/claims?status=proposed&limit=1")).total).toBe(before - 2);
});

test("6 · explore estate: inventory search, entity drawer provenance, global search", async () => {
  await page.goto("/estate/inventory");
  await page.getByTestId("inventory-search").fill(app.name);
  const table = page.getByTestId("inventory-table");
  const row = table.locator("tbody tr").filter({ hasText: app.name }).filter({ hasText: "Application" }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/entity=/);
  const drawer = page.getByTestId("entity-drawer");
  await expect(drawer).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText(app.name);
  await drawer.getByTestId("tab-provenance").click();
  const source = drawer.getByTestId("claim-card").filter({ hasText: path.basename(app.source.file) }).filter({ hasText: `${app.source.locator.sheet}, row ${app.source.locator.row}` });
  await expect(source.first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();

  // Global search (⌘K) finds a domain and a CVE.
  await page.keyboard.press("ControlOrMeta+k");
  const input = page.getByTestId("global-search-input");
  await expect(input).toBeVisible();
  await input.fill("aureliahome.example.com");
  const results = page.getByRole("listbox", { name: "Results" });
  await expect(results.getByRole("option").filter({ hasText: "Domain" }).filter({ hasText: "aureliahome.example.com" }).first()).toBeVisible();
  await input.fill("CVE-2021-44228");
  const cve = results.getByRole("option").filter({ hasText: "CVE-2021-44228" }).filter({ hasText: "Vulnerability" }).first();
  await expect(cve).toBeVisible();
  await cve.click();
  await expect(page).toHaveURL(/\/estate\/inventory\?entity=/);
  await expect(page.getByRole("dialog")).toContainText("CVE-2021-44228");
  await page.keyboard.press("Escape");
});

test("7 · knowledge graph: real nodes, search-to-focus, perspective, node panel, relationship legend", async () => {
  await page.goto("/estate/graph");
  const counts = page.getByTestId("graph-counts");
  await expect(counts).toBeVisible({ timeout: 30_000 });
  const m = (await counts.textContent())!.match(/([\d,]+) of ([\d,]+) entities · ([\d,]+) relationships/);
  expect(m, `graph counts text: ${await counts.textContent()}`).toBeTruthy();
  const [loaded, total, rels] = m!.slice(1).map((x) => Number(x.replace(/,/g, "")));
  expect(loaded).toBeGreaterThan(50);
  expect(total).toBeGreaterThanOrEqual(loaded);
  expect(rels).toBeGreaterThan(50);
  expect(await page.getByTestId("graph-canvas").locator("canvas").count()).toBeGreaterThan(0);

  const legend = page.getByTestId("graph-legend");
  for (const s of ["Confirmed", "Inferred", "Conflicting", "Stale", "Unknown"]) await expect(legend).toContainText(s);

  await page.getByTestId("perspective-security").click();
  await expect(page.getByTestId("perspective-security")).toHaveAttribute("aria-checked", "true");
  await expect(legend).toContainText("Size grows with the number of open findings");
  await page.getByTestId("perspective-architecture").click();
  await expect(legend).toContainText("Entity domains");

  await page.getByTestId("graph-search").fill(sharedDispatcher.id);
  const hit = page.getByTestId("graph-search-result").filter({ hasText: "Dispatcher" }).filter({ hasText: sharedDispatcher.id });
  await expect(hit.first()).toBeVisible();
  await hit.first().click();
  const panel = page.getByTestId("graph-node-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(sharedDispatcher.id);
  await panel.getByTestId("graph-details").click();
  await expect(page.getByTestId("entity-drawer")).toBeVisible();
  await page.getByTestId("entity-drawer").getByTestId("tab-relationships").click();
  await expect(page.getByTestId("entity-drawer").getByTestId("relationship-row").first()).toBeVisible();
  await page.keyboard.press("Escape");
});

test("8 · security posture, critical finding lifecycle gated by regression evidence, technical debt", async () => {
  await page.goto("/security/posture");
  await expect(page.getByTestId("posture-view")).toBeVisible();
  await expect(page.getByTestId("domain-cards")).toBeVisible();

  await page.goto("/security/findings");
  const table = page.getByTestId("findings-table");
  await table.getByLabel("Search table").fill("CVE-2021-44228");
  const row = table.locator("tbody tr").filter({ hasText: "CVE-2021-44228" }).first();
  await expect(row).toBeVisible();
  await row.click();
  const drawer = page.getByTestId("finding-drawer");
  await expect(drawer).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("Critical");
  await expect(drawer.getByTestId("source-ref").first()).toBeVisible();
  await expect(drawer.getByTestId("source-ref").filter({ hasText: path.basename(GT.files.vulnReport) }).first()).toBeVisible();

  const lifecycle = drawer.getByTestId("finding-lifecycle");
  const move = async (to: string) => {
    const button = lifecycle.getByTestId(`transition-${to}`);
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click(); // the button toggles the pending transition
    await lifecycle.getByTestId("transition-confirm").click();
  };
  await move("reviewed");
  await expect(lifecycle.locator("[aria-current=step]")).toHaveText("Reviewed");
  await move("confirmed");
  await expect(lifecycle.locator("[aria-current=step]")).toHaveText("Confirmed");
  await move("remediated");
  await expect(lifecycle.locator("[aria-current=step]")).toHaveText("Remediated");
  // Validation of a critical finding without regression evidence is blocked with an actionable message.
  await expect(lifecycle).toContainText("Critical findings need regression or remediation evidence before validation or closure");
  await move("validated");
  await expect(lifecycle.getByTestId("transition-error")).toContainText("Critical-severity findings need regression or remediation evidence before they can be validated");
  await expect(lifecycle.locator("[aria-current=step]")).toHaveText("Remediated");

  const form = drawer.getByTestId("finding-evidence-form");
  await form.getByTestId("evidence-description").fill("Re-scan after upgrading log4j-core to 2.17.1 shows CVE-2021-44228 is no longer present.");
  await form.getByTestId("evidence-reference").fill("CHG-1042");
  await form.getByTestId("evidence-submit").click();
  await expect(drawer.getByTestId("finding-history")).toContainText("Regression evidence attached");
  await expect(lifecycle).toContainText("Regression/remediation evidence is attached");
  await move("validated");
  await expect(lifecycle.locator("[aria-current=step]")).toHaveText("Validated");
  await move("closed");
  await expect(lifecycle.locator("[aria-current=step]")).toHaveText("Closed");
  await page.keyboard.press("Escape");

  await page.goto("/security/debt");
  const debt = page.getByTestId("debt-table");
  await expect(debt).toBeVisible();
  for (const ref of ["TD-001", "TD-016"]) await expect(debt).toContainText(ref);
  expect(await debt.locator("tbody tr").count()).toBeGreaterThanOrEqual(16);
});

test("9 · assessments: both frameworks discovered; Pass needs approved evidence; decision history shows reviewer", async () => {
  await page.goto("/security/assessments?tab=registry");
  const cards = page.getByTestId("framework-card");
  await expect(cards).toHaveCount(2);
  const sections = (c: ReturnType<typeof cards.filter>) => c.locator("dt", { hasText: "Sections" }).locator("xpath=following-sibling::dd");
  const controls = (c: ReturnType<typeof cards.filter>) => c.locator("dt", { hasText: "Controls" }).locator("xpath=following-sibling::dd");
  const web = cards.filter({ hasText: "Enterprise Web Security Assessment Framework" });
  const baseline = cards.filter({ hasText: "AEM Security Baseline" });
  await expect(sections(web)).toHaveText("20");
  await expect(controls(web)).toHaveText("76");
  await expect(sections(baseline)).toHaveText("6");
  await expect(controls(baseline)).toHaveText("19");

  await page.getByTestId("tab-assessments").click();
  const list = page.getByTestId("assessment-list");
  await list.getByRole("button").filter({ hasText: "AEM Security Baseline" }).first().click();
  const detail = page.getByTestId("assessment-detail");
  await expect(detail).toContainText("AEM Security Baseline");
  // Find a control in the first section that has engine-proposed (not yet approved) evidence.
  const controlsInTree = detail.getByTestId("framework-control");
  await expect(controlsInTree.first()).toBeVisible();
  const drawer = page.getByTestId("control-drawer");
  let found = false;
  for (let i = 0; i < await controlsInTree.count(); i++) {
    await controlsInTree.nth(i).click();
    await expect(drawer.getByTestId("control-decision")).toBeVisible();
    if (await drawer.locator("[data-testid=mapping][data-status=proposed]").count()) { found = true; break; }
  }
  expect(found, "a control with proposed evidence mappings").toBeTruthy();
  await expect(drawer.locator("[data-testid=mapping][data-status=approved]")).toHaveCount(0);

  const decision = drawer.getByTestId("control-decision");
  await decision.getByTestId("outcome-select").selectOption("pass");
  await expect(decision).toContainText("Pass requires at least one approved evidence mapping");
  await decision.getByTestId("outcome-rationale").fill("Reviewed the dispatcher configuration evidence for this requirement.");
  await decision.getByTestId("record-decision").click();
  await expect(decision.getByTestId("decision-error")).toContainText(/approved evidence/i);
  await expect(decision).toContainText("Current outcome:");
  await expect(drawer.getByTestId("control-history")).toHaveCount(0);

  await drawer.getByTestId("approve-mapping").first().click();
  await expect(drawer.locator("[data-testid=mapping][data-status=approved]")).toHaveCount(1);
  await decision.getByTestId("outcome-select").selectOption("pass");
  await decision.getByTestId("outcome-rationale").fill("Approved evidence mapping demonstrates the requirement is met.");
  await decision.getByTestId("record-decision").click();
  await expect(decision.getByRole("status")).toContainText("Decision recorded");
  const history = drawer.getByTestId("control-history");
  await expect(history.locator("li").first()).toContainText("Pass");
  await expect(history.locator("li").first()).toContainText("Avery Admin");
  await page.keyboard.press("Escape");
});

test("10 · investigate incident: shared Dispatcher unavailable → ground-truth blast radius", async () => {
  await page.goto("/response/investigations");
  await page.getByTestId("target-search").fill(sharedDispatcher.id);
  const hit = page.getByTestId("target-hit").filter({ hasText: "Dispatcher" }).filter({ hasText: new RegExp(`^${sharedDispatcher.id}Dispatcher$`) });
  await expect(hit).toHaveCount(1);
  await hit.click();
  await page.getByTestId("scenario-unavailable").check();
  await page.getByTestId("start-investigation").click();
  await expect(page).toHaveURL(/investigation=/);
  const expected = `${sharedDispatcher.id} unavailable — ${sharedDispatcher.websites.length} websites · ${sharedDispatcher.applications.length} applications · ${sharedDispatcher.regions.length} regions`;
  await expect(page.getByTestId("blast-headline")).toHaveText(expected);
  await expect(page.getByTestId("count-websites")).toContainText(`${sharedDispatcher.websites.length} confirmed`);
  await expect(page.getByTestId("count-websites")).toContainText("0 potential");
  await expect(page.getByTestId("count-applications")).toContainText(`${sharedDispatcher.applications.length} confirmed`);
  await expect(page.getByTestId("count-regions")).toContainText(`${sharedDispatcher.regions.length}`);
  const paths = page.getByTestId("blast-paths");
  for (const a of sharedDispatcher.applications) await expect(paths).toContainText(a);
  for (const w of sharedDispatcher.websites.slice(0, 3)) await expect(paths).toContainText(w);
  const containment = page.getByTestId("containment");
  await expect(containment).toContainText("recommendations for human decision");
  await expect(containment).toContainText("requires human approval");
});

test("11 · Ask STRATUM: evidence-backed answer with metrics and citations that open the source", async () => {
  await page.getByTestId("ask-nexora-launcher").click();
  const panel = page.getByTestId("assistant-panel");
  await expect(panel).toBeVisible();
  await panel.getByTestId("assistant-input").fill("Which applications are at risk if our shared Dispatcher fails?");
  await panel.getByTestId("assistant-send").click();
  const answer = panel.getByTestId("assistant-answer").last();
  await expect(answer).toBeVisible({ timeout: 60_000 });
  await expect(answer).toContainText(sharedDispatcher.id);
  const metrics = answer.getByTestId("assistant-metrics");
  await expect(metrics).toContainText(String(sharedDispatcher.applications.length));
  await expect(metrics).toContainText(/applications/i);
  await expect(metrics).toContainText(String(sharedDispatcher.websites.length));
  const citations = answer.getByTestId("assistant-citations").locator("a[href^='/estate/evidence?document=']");
  expect(await citations.count()).toBeGreaterThan(0);
  const first = citations.first();
  const name = (await first.textContent())!.trim();
  const href = (await first.getAttribute("href"))!;
  const docId = href.split("document=")[1];
  const doc = await getJson(page.request, `/api/documents/${docId}`);
  expect(doc.document.fileName).toBe(name);
  await first.click();
  await expect(page).toHaveURL(/\/estate\/evidence\?document=/);
  const drawer = page.getByTestId("document-drawer");
  await expect(drawer).toBeVisible();
  await expect(page.getByRole("dialog").filter({ has: drawer })).toContainText(name);
  await page.keyboard.press("Escape");
  if (await panel.isVisible()) await panel.getByTestId("assistant-close").click();
});

test("12 · reports: executive summary in PDF/XLSX/CSV/JSON/HTML/SARIF + SARIF for a security report", async () => {
  await page.goto("/reports/leadership");
  await expect(page.getByTestId("leadership-view")).toBeVisible();
  const signatures: Record<string, { type: RegExp; check: (b: Buffer) => void }> = {
    pdf: { type: /application\/pdf/, check: (b) => expect(b.subarray(0, 5).toString()).toBe("%PDF-") },
    xlsx: { type: /spreadsheetml/, check: (b) => expect([...b.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]) },
    csv: { type: /text\/csv/, check: (b) => { const t = b.toString("utf8"); expect(t.split("\n").length).toBeGreaterThan(3); expect(t).toContain(","); } },
    json: { type: /application\/json/, check: (b) => { const j = JSON.parse(b.toString("utf8")); expect(j.kind ?? j.model?.kind).toBe("executive_summary"); } },
    html: { type: /text\/html/, check: (b) => expect(b.toString("utf8").slice(0, 200).toLowerCase()).toContain("<!doctype html") },
    sarif: { type: /json/, check: (b) => { const j = JSON.parse(b.toString("utf8")); expect(j.version).toBe("2.1.0"); expect(j.runs?.length).toBeGreaterThan(0); } },
  };
  for (const [format, sig] of Object.entries(signatures)) {
    const button = page.getByTestId(`generate-executive_summary-${format}`).first();
    const created = page.waitForResponse((r) => r.url().endsWith("/api/reports") && r.request().method() === "POST");
    const dl = page.waitForEvent("download");
    await button.click();
    const res = await created;
    expect(res.status(), `generate ${format}`).toBe(200);
    const { exportUrl } = await res.json();
    const download = await dl;
    expect(download.suggestedFilename().toLowerCase()).toMatch(new RegExp(`\\.${format === "sarif" ? "sarif(\\.json)?" : format}$`));
    const buf = await downloadBuffer(download);
    sig.check(buf);
    const head = await page.request.get(exportUrl);
    expect(head.status()).toBe(200);
    expect(head.headers()["content-type"], `${format} content type`).toMatch(sig.type);
  }

  // SARIF for a security report (application security) from the catalog.
  const card = page.getByTestId("report-card-application_security");
  await expect(card).toBeVisible();
  const dl = page.waitForEvent("download");
  await card.getByTestId("generate-application_security-sarif").click();
  const sarif = JSON.parse((await downloadBuffer(await dl)).toString("utf8"));
  expect(sarif.version).toBe("2.1.0");
  expect(sarif.runs[0].results.length).toBeGreaterThan(0);
  expect(JSON.stringify(sarif)).toContain("CVE-2022-42889"); // open critical (the log4j finding was closed in step 8)
});

test("13 · roadmap lanes link back to source findings; regenerate", async () => {
  await page.goto("/reports/roadmap");
  const lanes = page.getByTestId("roadmap-lanes");
  await expect(lanes).toBeVisible();
  expect(await lanes.locator("[data-testid^='lane-']").count()).toBeGreaterThanOrEqual(4);
  expect(await page.getByTestId("roadmap-item").count()).toBeGreaterThan(10);

  const roadmap = await getJson(page.request, "/api/roadmap");
  const item = roadmap.items.find((i: any) => i.source_type === "finding" && i.severity === "critical") ?? roadmap.items.find((i: any) => i.source_type === "finding");
  expect(item, "a roadmap item sourced from a finding").toBeTruthy();
  await page.getByTestId("roadmap-item").filter({ hasText: item.source_ref }).first().click();
  await expect(page.getByTestId("roadmap-item-drawer")).toBeVisible();
  const link = page.getByTestId("roadmap-source-link");
  await expect(link).toHaveAttribute("href", /\/security\/findings\?finding=/);
  await link.click();
  await expect(page).toHaveURL(/\/security\/findings\?finding=/);
  await expect(page.getByTestId("finding-drawer")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText(item.source_ref);
  await page.keyboard.press("Escape");

  await page.goto("/reports/roadmap");
  const regenerated = page.waitForResponse((r) => r.url().endsWith("/api/roadmap") && r.request().method() === "POST");
  await page.getByTestId("roadmap-regenerate").click();
  expect((await regenerated).status()).toBe(200);
  await expect(page.getByText(/Roadmap regenerated: \d+ items?/)).toBeVisible();
  expect(await page.getByTestId("roadmap-item").count()).toBeGreaterThan(10);
});

test("14 · incremental rebuild: one changed document reprocessed, new version, no duplicates", async () => {
  const counts = async () => {
    const dash = await getJson(page.request, "/api/dashboard");
    const findings = (await getJson(page.request, "/api/findings")).findings.length;
    const entities = (await getJson(page.request, "/api/entities?pageSize=1")).total;
    const debt = (await getJson(page.request, "/api/debt")).items.length;
    return { ...dash.counts, findings, entitiesTotal: entities, debt, runs: undefined };
  };
  const before = await counts();

  const rel = GT.files.dnsExport;
  const file = path.join(ESTATE_DIR, rel);
  const original = fs.readFileSync(file, "utf8");
  const changed = original.replace(",86400,2024-01-10", ",43200,2024-01-10");
  expect(changed).not.toBe(original);
  fs.writeFileSync(file, changed);

  await page.goto("/overview/build");
  await page.getByTestId("mode-incremental").click();
  const started = page.waitForResponse((r) => r.url().endsWith("/api/pipeline/runs") && r.request().method() === "POST");
  await page.getByTestId("start-build").click();
  const runId = (await (await started).json()).id;
  await expect(page.getByTestId("run-outcome")).toBeVisible({ timeout: 180_000 });
  await expect(page.getByTestId("run-status")).toHaveText(/completed/i);
  await expect(page.getByTestId("run-outcome")).toContainText("Build completed — every document was processed.");

  const run = await waitForRun(page.request, runId);
  expect(TERMINAL).toContain(run.run.status);
  const discover = run.stages.find((s: any) => s.stage === "discover").stats;
  expect(discover.changed).toBe(1);
  expect(discover.new).toBe(0);
  expect(discover.to_process).toBe(1);
  const reprocessed = run.documents.filter((d: any) => d.change !== "unchanged" && d.status !== "duplicate");
  expect(reprocessed.map((d: any) => d.rel_path)).toEqual([rel]);
  const understand = run.stages.find((s: any) => s.stage === "understand").stats;
  expect(understand.processed).toBe(1);

  // UI totals for this run.
  const totals = page.getByTestId("run-panel");
  await expect(totals.locator("dt", { hasText: /^Changed$/ }).locator("xpath=following-sibling::dd")).toHaveText("1");
  await expect(totals.locator("dt", { hasText: /^New$/ }).locator("xpath=following-sibling::dd")).toHaveText("0");

  // A second version appears in the document's history.
  const docs = page.getByTestId("run-documents");
  await docs.getByLabel("Search table").fill(path.basename(rel));
  await docs.locator("tbody tr").filter({ hasText: path.basename(rel) }).click();
  const drawer = page.getByTestId("document-drawer");
  await expect(drawer).toBeVisible();
  await drawer.getByTestId("tab-versions").click();
  await expect(drawer.getByTestId("document-version")).toHaveCount(2);
  await expect(drawer.locator("[data-testid=document-version][data-current]")).toContainText("Version 2");
  await page.keyboard.press("Escape");

  const after = await counts();
  expect(after).toEqual(before);
});
