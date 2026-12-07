import { defineConfig, devices } from "@playwright/test";

/*
  End-to-end, accessibility and responsive tests (e2e/). They run against a production build in
  demo mode (fictional catalogue, simulated music service, one-click demo sign-in):

    pnpm build && pnpm test:e2e            # starts `pnpm start` itself, or reuses a server on :3000

  Every test that changes data signs in as its own fresh demo account (e2e/helpers.ts → signIn),
  so tests run in parallel and can be re-run against the same database.
*/

// E2E_PORT lets two checkouts run their suites side by side (one server each).
const PORT = Number(process.env.E2E_PORT || 3000);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://afterimage:afterimage@127.0.0.1:5432/afterimage";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results/output",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 3,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "off",
    screenshot: "only-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    colorScheme: "dark",
    locale: "en-AU",
    timezoneId: "Australia/Sydney",
  },
  projects: [
    // An iPhone-sized touch screen, rendered by Chromium.
    { name: "phone", use: { ...devices["iPhone 13"], browserName: "chromium" } },
    // The same iPhone with Safari's engine (WebKit): the whole suite. iOS is the main platform, and
    // Chromium at an iPhone's size is no evidence of how Safari behaves.
    { name: "iphone-webkit", use: { ...devices["iPhone 13"], browserName: "webkit" } },
    // The smallest and largest current iPhone screens, in WebKit: the layout and page checks.
    { name: "iphone-se-webkit", testMatch: /(responsive|one-screen|a11y|ios)\.spec\.ts/, use: { ...devices["iPhone SE (3rd gen)"], browserName: "webkit" } },
    { name: "iphone-max-webkit", testMatch: /(responsive|one-screen|a11y|ios)\.spec\.ts/, use: { ...devices["iPhone 15 Pro Max"], browserName: "webkit" } },
    { name: "tablet", use: { browserName: "chromium", viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
    { name: "desktop", use: { browserName: "chromium", viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `pnpm exec next start -H 127.0.0.1 -p ${PORT}`,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: true,
    timeout: 120_000,
    env: { AFTERIMAGE_DEMO_MODE: "1", APP_URL: BASE_URL, DATABASE_URL },
  },
});
