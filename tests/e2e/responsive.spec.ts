import path from "node:path";
import { test, expect, request as pwRequest } from "@playwright/test";
import { SCREENSHOT_DIR, apiLogin, ensureEstateBuilt, expectNoHorizontalOverflow, getJson, login } from "./helpers";

/** Runs on the "mobile" project (Pixel 7), plus a tablet-width (820px) pass. */
const KEY_PAGES = [
  { name: "command-center", href: "/overview" },
  { name: "build", href: "/overview/build" },
  { name: "inventory", href: "/estate/inventory" },
  { name: "applications", href: "/estate/applications" },
  { name: "evidence", href: "/estate/evidence" },
  { name: "findings", href: "/security/findings" },
  { name: "assessments", href: "/security/assessments" },
  { name: "investigations", href: "/response/investigations" },
  { name: "leadership", href: "/reports/leadership" },
  { name: "roadmap", href: "/reports/roadmap" },
  { name: "settings", href: "/settings" },
];

test.beforeAll(async ({ baseURL }) => {
  const api = await pwRequest.newContext({ baseURL });
  await apiLogin(api, "admin");
  await ensureEstateBuilt(api);
  await api.dispose();
});

test.beforeEach(async ({ page }) => { await login(page, "admin"); });

test("navigation drawer opens, lists the five areas and navigates", async ({ page }) => {
  await expect(page.locator("aside").first()).toBeHidden();
  await page.getByTestId("open-navigation").click();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  await expect(drawer).toBeVisible();
  await expect(drawer.locator("[data-testid^='nav-area-']")).toHaveCount(5);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "mobile-navigation.png") });
  await drawer.getByTestId("nav-area-security").click();
  await expect(page).toHaveURL(/\/security\/posture/);
  await expect(drawer).toBeHidden();
  await page.getByTestId("open-navigation").click();
  await expect(drawer.getByRole("link", { name: "Findings" })).toBeVisible();
  await drawer.getByRole("link", { name: "Findings" }).click();
  await expect(page).toHaveURL(/\/security\/findings/);
  await expect(drawer).toBeHidden();
  // Close button works too.
  await page.getByTestId("open-navigation").click();
  await drawer.getByRole("button", { name: "Close navigation" }).click();
  await expect(drawer).toBeHidden();
});

test("key pages have no horizontal overflow on a phone", async ({ page }) => {
  for (const p of KEY_PAGES) {
    await page.goto(p.href);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main .animate-pulse")).toHaveCount(0, { timeout: 20_000 });
    await expectNoHorizontalOverflow(page, `${p.href} (mobile)`);
    if (["command-center", "inventory", "findings", "investigations", "leadership"].includes(p.name)) {
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `mobile-${p.name}.png`) });
    }
  }
});

test("drawers are usable on a phone: finding and entity drawers fit the screen and close", async ({ page }) => {
  const finding = (await getJson(page.request, "/api/findings")).findings.find((f: any) => f.severity === "critical");
  await page.goto(`/security/findings?finding=${finding.id}`);
  const dialog = page.getByRole("dialog");
  await expect(page.getByTestId("finding-drawer")).toBeVisible();
  await expect(dialog).toContainText(finding.ref);
  const vw = page.viewportSize()!.width;
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw + 1);
  await page.getByTestId("finding-drawer").getByTestId("finding-evidence-form").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("evidence-description")).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "mobile-finding-drawer.png") });
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("finding-drawer")).toBeHidden();
  await expect(page).not.toHaveURL(/finding=/);

  await page.goto("/estate/inventory");
  await page.getByTestId("inventory-search").fill("Global Commerce Portal");
  await page.getByTestId("inventory-table").locator("tbody tr").filter({ hasText: "Application" }).first().click();
  const entity = page.getByTestId("entity-drawer");
  await expect(entity).toBeVisible();
  await entity.getByTestId("tab-provenance").click();
  await expect(entity.getByTestId("claim-card").first()).toBeVisible();
  await expectNoHorizontalOverflow(page, "entity drawer (mobile)");
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "mobile-entity-drawer.png") });
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(entity).toBeHidden();
});

test("tablet width (820px): key pages have no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  for (const p of KEY_PAGES) {
    await page.goto(p.href);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main .animate-pulse")).toHaveCount(0, { timeout: 20_000 });
    await expectNoHorizontalOverflow(page, `${p.href} (820px)`);
  }
  await page.goto("/overview");
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "tablet-command-center.png") });
});
