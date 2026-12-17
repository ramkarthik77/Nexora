import fs from "node:fs";
import path from "node:path";
import { test, expect, request as pwRequest, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { NAV, SETTINGS_NAV } from "../../src/lib/nav";
import { E2E_DIR, PASSWORD, SCREENSHOT_DIR, USERS, apiLogin, ensureEstateBuilt, expectNoHorizontalOverflow } from "./helpers";

/**
 * Every primary route and settings page, in light and dark theme: no console/page errors, exactly five primary
 * navigation areas, no horizontal overflow at 1440px, no serious/critical axe violations. Saves a 2x screenshot
 * of each page/theme to docs/screenshots/<area>-<page>-<theme>.png.
 */
const STATE = path.join(E2E_DIR, "ui-quality-admin.json");
const slug = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const ROUTES: { area: string; page: string; href: string }[] = [
  ...NAV.flatMap((a) => a.items.map((i) => ({ area: a.id, page: slug(i.label), href: i.href }))),
  ...SETTINGS_NAV.map((i) => ({ area: "settings", page: slug(i.label), href: i.href })),
];

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, storageState: STATE });

test.beforeAll(async ({ baseURL }) => {
  const empty = { cookies: [], origins: [] };
  const api = await pwRequest.newContext({ baseURL, storageState: empty });
  await apiLogin(api, "admin");
  await ensureEstateBuilt(api);
  await api.dispose();
  // Sign in once through the form and reuse the session for every page.
  const ctx = await pwRequest.newContext({ baseURL, storageState: empty });
  const res = await ctx.post("/api/auth/login", { data: { email: USERS.admin, password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
  await ctx.storageState({ path: STATE });
  await ctx.dispose();
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

/** Wait until the page has rendered its data: no skeletons/spinners and the network is quiet. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await expect(page.locator("main#main")).toBeVisible();
  await expect(page.locator("main .animate-pulse")).toHaveCount(0, { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  // Let entrance animations finish (finite ones only; spinners loop forever) so contrast is measured at rest.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
}

async function setTheme(page: Page, theme: "light" | "dark") {
  const html = page.locator("html");
  if ((await html.getAttribute("class"))?.split(" ").includes(theme)) return;
  await page.getByTestId("theme-toggle").click();
  await expect(html).toHaveClass(new RegExp(`\\b${theme}\\b`));
}

test("there are exactly five primary navigation areas", async ({ page }) => {
  await page.goto("/overview");
  const areas = page.locator("nav[aria-label=Primary] [data-testid^='nav-area-']");
  await expect(areas).toHaveCount(5);
  await expect(areas).toHaveText(["Overview", "Estate", "Security", "Response", "Reports"]);
});

for (const theme of ["light", "dark"] as const) {
  for (const r of ROUTES) {
    test(`${r.area}/${r.page} · ${theme}`, async ({ page }) => {
      const problems: string[] = [];
      page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
      page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
      await page.goto(r.href);
      await setTheme(page, theme);
      await settle(page);

      await expect(page.locator("nav[aria-label=Primary] [data-testid^='nav-area-']:visible")).toHaveCount(5);
      await expect(page.locator("h1").first()).toBeVisible();
      await expectNoHorizontalOverflow(page, `${r.href} (${theme})`);

      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      const report = serious.map((v) => `${v.impact} ${v.id}: ${v.help}\n${v.nodes.slice(0, 5).map((n) => `   ${n.target.join(" ")} — ${n.failureSummary?.split("\n").slice(1, 2).join(" ")}`).join("\n")}`).join("\n");
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${r.area}-${r.page}-${theme}.png`) });
      expect(report, `axe serious/critical violations on ${r.href} (${theme})`).toBe("");
      expect(problems, `console/page errors on ${r.href} (${theme})`).toEqual([]);
    });
  }
}
