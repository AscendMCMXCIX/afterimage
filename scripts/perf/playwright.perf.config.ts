import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";

/* Responsiveness measurements (scripts/perf/responsiveness.spec.ts): desktop only, one worker. */
export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: /responsiveness\.spec\.ts$/,
  outputDir: "../../test-results/perf-output",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  projects: (base.projects ?? []).filter((p) => p.name === "desktop"),
});
