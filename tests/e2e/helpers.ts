import path from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const PASSWORD = process.env.NEXORA_DEMO_PASSWORD ?? "nexora-demo-2027";
export const USERS = {
  admin: "admin@stratum.local",
  analyst: "analyst@stratum.local",
  viewer: "viewer@stratum.local",
  outsider: "outsider@stratum.local",
} as const;
export type Who = keyof typeof USERS;

/** Folders the global setup copied for this run (authorized via NEXORA_ALLOWED_ROOTS). */
export const E2E_DIR = path.join(process.cwd(), "var/e2e");
export const ESTATE_DIR = path.join(E2E_DIR, "estate");
export const UNSEEN_DIR = path.join(E2E_DIR, "estate-unseen");
export const SCREENSHOT_DIR = path.join(process.cwd(), "docs/screenshots");

export const TERMINAL = ["completed", "partial", "failed", "cancelled"];

/** Sign in through the real login form. */
export async function login(page: Page, who: Who = "admin") {
  await page.goto("/login");
  await page.locator("#email").fill(USERS[who]);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/overview/);
}

/** Sign in an API request context (cookie jar of the context). */
export async function apiLogin(request: APIRequestContext, who: Who = "admin") {
  const res = await request.post("/api/auth/login", { data: { email: USERS[who], password: PASSWORD } });
  expect(res.status(), `login ${who}`).toBe(200);
  return (await res.json()).user as { id: string; workspaceId: string; role: string };
}

export async function getJson<T = any>(request: APIRequestContext, url: string): Promise<T> {
  const res = await request.get(url);
  expect(res.ok(), `GET ${url} → ${res.status()}`).toBeTruthy();
  return res.json();
}

/** Wait for a pipeline run to reach a terminal state (real worker, no mocking). */
export async function waitForRun(request: APIRequestContext, runId: string, timeout = 180_000) {
  let status = "";
  await expect.poll(async () => {
    const d = await getJson(request, `/api/pipeline/runs/${runId}`);
    status = d.run.status;
    return TERMINAL.includes(status);
  }, { timeout, intervals: [500, 1000] }).toBe(true);
  return getJson(request, `/api/pipeline/runs/${runId}`);
}

/** Start a build for a root via the API, tolerating an already-running build for the same root. */
export async function startRun(request: APIRequestContext, rootId: string, mode: "full" | "incremental" = "full") {
  const res = await request.post("/api/pipeline/runs", { data: { rootId, mode } });
  const body = await res.json();
  if (res.status() === 409 && body?.details?.runId) return body.details.runId as string;
  expect(res.ok(), `start run → ${res.status()} ${JSON.stringify(body)}`).toBeTruthy();
  return body.id as string;
}

export async function rootFor(request: APIRequestContext, dir: string) {
  const { roots } = await getJson<{ roots: { id: string; path: string }[] }>(request, "/api/evidence-roots");
  return roots.find((r) => r.path === dir) ?? null;
}

/** Make sure the primary estate has been built (so specs can also run on their own). */
export async function ensureEstateBuilt(request: APIRequestContext) {
  const dash = await getJson(request, "/api/dashboard");
  if (dash.hasData) return;
  const root = await rootFor(request, ESTATE_DIR);
  expect(root, "seeded evidence root for var/e2e/estate").toBeTruthy();
  const runId = await startRun(request, root!.id, "full");
  const d = await waitForRun(request, runId);
  expect(["completed", "partial"]).toContain(d.run.status);
}

/** No horizontal scrolling on the current page. */
export async function expectNoHorizontalOverflow(page: Page, label = page.url()) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(scrollWidth, `horizontal overflow on ${label}: scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`).toBeLessThanOrEqual(clientWidth + 2);
}

/** Read a download fully into memory. */
export async function downloadBuffer(download: import("@playwright/test").Download) {
  const p = await download.path();
  const fs = await import("node:fs");
  return fs.readFileSync(p!);
}
