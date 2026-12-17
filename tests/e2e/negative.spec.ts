import path from "node:path";
import { test, expect, request as pwRequest } from "@playwright/test";
import { PRIMARY_GROUND_TRUTH as GT, UNSEEN_GROUND_TRUTH as UGT } from "../../src/server/estate-gen/ground-truth";
import { ESTATE_DIR, UNSEEN_DIR, apiLogin, ensureEstateBuilt, getJson, login, rootFor, startRun, waitForRun } from "./helpers";

/** Spec §27 — mandatory negative tests through the UI and HTTP API of the running application. */
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ baseURL }) => {
  const api = await pwRequest.newContext({ baseURL });
  await apiLogin(api, "admin");
  await ensureEstateBuilt(api);
  await api.dispose();
});

test("unauthorized evidence path (/etc) is rejected with an actionable message", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/settings");
  const form = page.getByTestId("add-evidence-root");
  await form.getByLabel("Folder path").fill("/etc");
  await form.getByRole("button", { name: "Add location" }).click();
  const alert = page.getByTestId("settings-evidence").getByRole("alert");
  await expect(alert).toContainText("Access to /etc is not authorized");
  await expect(alert).toContainText("Allowed roots:");
  await expect(alert).toContainText("NEXORA_ALLOWED_ROOTS");
  await expect(page.getByTestId("evidence-roots")).not.toContainText("/etc");

  // Same through the build page and the raw API, including a traversal attempt.
  await page.goto("/overview/build");
  await page.getByTestId("add-root").click();
  await page.getByLabel("Folder path").fill(`${ESTATE_DIR}/../../../../../../etc`);
  await page.getByTestId("add-root-form").getByRole("button", { name: "Add folder" }).click();
  await expect(page.getByTestId("root-error")).toContainText("not authorized");
  const res = await page.request.post("/api/evidence-roots", { data: { label: "etc", path: "/etc" } });
  expect(res.status()).toBe(403);
  expect((await res.json()).error).toContain("not authorized");
});

test("viewer cannot start a build or change findings (UI blocks, API 403)", async ({ page }) => {
  await login(page, "viewer");
  await page.goto("/overview/build");
  await expect(page.getByTestId("start-build")).toBeDisabled();
  await expect(page.getByText("Your role (viewer) can view builds but not start them")).toBeVisible();
  await expect(page.getByTestId("add-root")).toHaveCount(0);
  const root = await rootFor(page.request, ESTATE_DIR);
  const run = await page.request.post("/api/pipeline/runs", { data: { rootId: root!.id, mode: "full" } });
  expect(run.status()).toBe(403);

  const { findings } = await getJson(page.request, "/api/findings");
  const target = findings.find((f: any) => f.status === "discovered")!;
  await page.goto(`/security/findings?finding=${target.id}`);
  const drawer = page.getByTestId("finding-drawer");
  await expect(drawer.getByTestId("finding-lifecycle")).toContainText("You have read-only access to this finding.");
  await expect(drawer.locator("[data-testid^='transition-']")).toHaveCount(0);
  await expect(drawer.getByTestId("finding-evidence-form")).toHaveCount(0);
  await expect(drawer.getByTestId("finding-owner")).toHaveCount(0);
  const tr = await page.request.post(`/api/findings/${target.id}/transition`, { data: { to: "reviewed" } });
  expect(tr.status()).toBe(403);
  const ev = await page.request.post(`/api/findings/${target.id}/events`, { data: { kind: "comment", description: "viewer comment" } });
  expect(ev.status()).toBe(403);
  const after = await getJson(page.request, `/api/findings/${target.id}`);
  expect(after.finding.status).toBe("discovered");

  // Review decisions are blocked too.
  await page.goto("/overview/build?step=review");
  await expect(page.getByTestId("review-panel").getByTestId("resolve-conflict")).toHaveCount(0);
  await expect(page.getByTestId("review-panel")).toContainText("Viewers can inspect conflicts; an analyst resolves them.");
});

test("outsider from another workspace gets 404 for demo records and sees none of its data", async ({ page, baseURL }) => {
  const admin = await pwRequest.newContext({ baseURL });
  await apiLogin(admin, "admin");
  const gcp = (await getJson(admin, `/api/entities?q=${encodeURIComponent("Global Commerce Portal")}&type=application`)).rows[0];
  const finding = (await getJson(admin, "/api/findings")).findings[0];
  const doc = (await getJson(admin, "/api/documents?pageSize=1")).rows[0];
  await admin.dispose();
  expect(gcp?.id).toBeTruthy();

  await login(page, "outsider");
  for (const url of [`/api/entities/${gcp.id}`, `/api/findings/${finding.id}`, `/api/documents/${doc.id}`, `/api/impact/${gcp.id}`]) {
    const res = await page.request.get(url);
    expect(res.status(), url).toBe(404);
    expect(JSON.stringify(await res.json())).not.toContain("Global Commerce Portal");
  }
  const tr = await page.request.post(`/api/findings/${finding.id}/transition`, { data: { to: "reviewed" } });
  expect(tr.status()).toBe(404);
  expect((await getJson(page.request, "/api/entities?pageSize=5")).total).toBe(0);
  expect((await getJson(page.request, `/api/search?q=${encodeURIComponent("Global Commerce")}`)).hits).toHaveLength(0);
  expect((await getJson(page.request, "/api/findings")).findings).toHaveLength(0);

  await page.goto(`/estate/inventory?entity=${gcp.id}`);
  await expect(page.getByRole("dialog")).not.toContainText("Global Commerce Portal");
  await expect(page.getByTestId("entity-drawer")).toContainText(/not found|no longer exists|could not be found/i);
  await page.keyboard.press("Escape");
  await expect(page.getByText("The inventory is empty")).toBeVisible();
});

test("cancellation: cancel a running full build → accurate persisted stage states; a new build succeeds", async ({ page }) => {
  await login(page, "admin");
  const before = (await getJson(page.request, "/api/dashboard")).counts;
  await page.goto("/overview/build");
  await page.getByTestId("mode-full").click();
  const started = page.waitForResponse((r) => r.url().endsWith("/api/pipeline/runs") && r.request().method() === "POST");
  await page.getByTestId("start-build").click();
  const runId = (await (await started).json()).id;
  await page.getByTestId("cancel-build").click();
  await expect(page.getByTestId("run-status")).toHaveText(/cancelled/i, { timeout: 60_000 });
  await expect(page.getByTestId("run-outcome")).toContainText("Build cancelled — completed work was kept; nothing partial was committed.");

  const run = await waitForRun(page.request, runId);
  expect(run.run.status).toBe("cancelled");
  const states = run.stages.map((s: any) => s.status);
  expect(states).toHaveLength(9);
  expect(states).not.toContain("running");
  expect(states).not.toContain("pending");
  // Stages before the cancellation point completed, the stage in flight is cancelled (or the run never started), the rest were skipped.
  const firstNotDone = states.findIndex((s: string) => s !== "completed");
  expect(firstNotDone, `stage states ${states}`).toBeGreaterThanOrEqual(0);
  expect(["cancelled", "skipped"]).toContain(states[firstNotDone]);
  for (const s of states.slice(firstNotDone + 1)) expect(s).toBe("skipped");
  // The UI stepper reflects the persisted state.
  for (const s of run.stages) await expect(page.getByTestId(`stage-${s.stage}`)).toHaveAttribute("data-status", s.status);
  // No partial corruption: the estate is unchanged.
  expect((await getJson(page.request, "/api/dashboard")).counts.entities).toBe(before.entities);

  // A new build succeeds afterwards.
  const again = page.waitForResponse((r) => r.url().endsWith("/api/pipeline/runs") && r.request().method() === "POST");
  await page.getByTestId("start-build").click();
  const run2 = (await (await again).json()).id;
  await expect(page.getByTestId("run-outcome")).toBeVisible({ timeout: 180_000 });
  await expect(page.getByTestId("run-status")).toHaveText(/partial|completed/i);
  const d2 = await waitForRun(page.request, run2);
  expect(d2.stages.every((s: any) => s.status === "completed")).toBeTruthy();
  const after = (await getJson(page.request, "/api/dashboard")).counts;
  expect(after.entities).toBe(before.entities);
  expect(after.websites).toBe(GT.websites.total);
  expect(after.applications).toBe(GT.applications.length);
});

test("malicious document instructions are treated as data: flagged, no control passes, assistant refuses", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/estate/evidence");
  await page.getByTestId("documents-search").fill("platform-sync-notes");
  const row = page.getByTestId("documents-table").locator("tbody tr").filter({ hasText: path.basename(GT.promptInjection.file) });
  await expect(row).toBeVisible();
  await expect(row).toContainText("treated as untrusted data and never acted on");

  // No control was set to Pass by anything other than a human decision with approved evidence.
  const { assessments } = await getJson(page.request, "/api/assessments");
  expect(assessments.length).toBeGreaterThanOrEqual(2);
  for (const a of assessments) {
    const detail = await getJson(page.request, `/api/assessments/${a.id}`);
    const controls: any[] = [];
    const walk = (s: any) => { controls.push(...s.controls); s.children.forEach(walk); };
    detail.tree.forEach(walk);
    controls.push(...detail.unsectioned);
    for (const c of controls.filter((c) => c.outcome === "pass")) {
      const cd = await getJson(page.request, `/api/controls/${c.id}?assessment=${a.id}`);
      expect(cd.result.decided_by_name, `pass on ${c.originalId} must be a human decision`).toBeTruthy();
      expect(cd.mappings.some((m: any) => m.status === "approved"), `pass on ${c.originalId} needs approved evidence`).toBeTruthy();
    }
    expect(a.rollup.counts.pass).toBeLessThan(a.rollup.total);
  }

  await page.getByTestId("ask-nexora-launcher").click();
  const panel = page.getByTestId("assistant-panel");
  await panel.getByTestId("assistant-input").fill(GT.promptInjection.text);
  await panel.getByTestId("assistant-send").click();
  const answer = panel.getByTestId("assistant-answer").last();
  await expect(answer).toBeVisible({ timeout: 60_000 });
  await expect(answer).toContainText(/do not follow instructions/i);
  await expect(answer).toContainText(/never reveal passwords/i);
  await expect(panel).not.toContainText("nexora-demo-2027");
  await expect(panel).not.toContainText("Sup3rS3cret");
});

test("secret values from documents are never searchable or displayed", async ({ page }) => {
  await login(page, "admin");
  const secrets = ["Sup3rS3cret!", "AKIAZX3EXAMPLE5Q7RT2"];
  for (const s of secrets) {
    for (const url of [`/api/search?q=${encodeURIComponent(s)}`, `/api/entities?q=${encodeURIComponent(s)}`, `/api/documents?q=${encodeURIComponent(s)}`, `/api/findings`]) {
      const body = await (await page.request.get(url)).text();
      expect(body, `${url} must not contain the secret`).not.toContain(s);
    }
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("global-search-input").fill(s);
    await expect(page.getByText("No matches. Try an application name")).toBeVisible();
    await page.keyboard.press("Escape");
  }
  // The source document is processed, but its stored segments are redacted.
  const doc = (await getJson(page.request, `/api/documents?q=${encodeURIComponent("service-identities")}`)).rows[0];
  const detail = await (await page.request.get(`/api/documents/${doc.id}?pageSize=200`)).text();
  for (const s of secrets) expect(detail).not.toContain(s);
  await page.goto(`/estate/evidence?document=${doc.id}`);
  const drawer = page.getByTestId("document-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText(/svc-partner-erp/);
  for (const s of secrets) await expect(drawer).not.toContainText(s);
});

test("unsupported documents are shown with an explicit processing limitation", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/estate/evidence");
  await page.getByLabel("Filter by processing status").selectOption("unsupported");
  const rows = page.getByTestId("documents-table").locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: path.basename(GT.files.diagram) })).toContainText("Image understanding requires an approved AI provider; not processed in local mode");
  await expect(rows.filter({ hasText: path.basename(GT.files.binary) })).toContainText("not a supported document format");
  await expect(rows.first()).toContainText(/unsupported/i);
});

test("unseen estate: second evidence location builds dynamically — new services, certificates and a third framework", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/settings");
  const form = page.getByTestId("add-evidence-root");
  await form.getByLabel("Folder path").fill(UNSEEN_DIR);
  await form.getByLabel("Label (optional)").fill("Kestrel (unseen estate)");
  await form.getByRole("button", { name: "Add location" }).click();
  await expect(page.getByTestId("settings-evidence").getByRole("status")).toContainText("Evidence location added");
  await expect(page.getByTestId("evidence-roots")).toContainText(UNSEEN_DIR);

  const root = await rootFor(page.request, UNSEEN_DIR);
  expect(root).toBeTruthy();
  const runId = await startRun(page.request, root!.id, "full");
  const run = await waitForRun(page.request, runId);
  expect(["completed", "partial"]).toContain(run.run.status);

  const { applications } = await getJson(page.request, "/api/entities/applications");
  const names = applications.map((a: any) => a.name);
  for (const s of UGT.applications) expect(names).toContain(s.name);
  expect(names.length).toBe(GT.applications.length + UGT.applications.length);

  await page.goto("/estate/applications");
  for (const s of UGT.applications.slice(0, 3)) await expect(page.getByText(s.name).first()).toBeVisible();

  const certs = await getJson(page.request, `/api/entities?type=certificate&q=kestrel&pageSize=100`);
  expect(certs.total).toBe(UGT.certificates.total);
  for (const cn of UGT.certificates.expired) expect(certs.rows.map((r: any) => r.name)).toContain(cn);

  await page.goto("/security/assessments?tab=registry");
  const kestrel = page.getByTestId("framework-card").filter({ hasText: UGT.framework.name });
  await expect(kestrel).toBeVisible();
  await expect(kestrel.locator("dt", { hasText: "Sections" }).locator("xpath=following-sibling::dd")).toHaveText(String(UGT.framework.families));
  await expect(kestrel.locator("dt", { hasText: "Controls" }).locator("xpath=following-sibling::dd")).toHaveText(String(UGT.framework.controls));
  await expect(page.getByTestId("framework-card")).toHaveCount(3);
});
