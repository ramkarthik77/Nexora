import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3200);
export const E2E_DB = process.env.E2E_DATABASE_URL ?? "postgres://nexora:nexora@localhost:5432/nexora_e2e";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }], ["json", { outputFile: "test-results/e2e-results.json" }]],
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: { baseURL: `http://localhost:${PORT}`, trace: "off", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, testIgnore: /responsive\.spec\.ts/ },
    // Runs after the desktop project so the estate is already built (journey) and screenshots show real data.
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /responsive\.spec\.ts/, dependencies: ["desktop"] },
  ],
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    timeout: 600_000,
    reuseExistingServer: !!process.env.E2E_REUSE,
    env: {
      DATABASE_URL: E2E_DB,
      NEXT_DIST_DIR: ".next-e2e",
      NEXORA_ALLOWED_ROOTS: `${process.cwd()}/var/e2e`,
      NEXORA_AI_PROVIDER: "mock",
      NEXORA_REFERENCE_DATE: "2026-12-01",
    },
  },
});
