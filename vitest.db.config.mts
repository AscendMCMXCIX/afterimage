import { defineConfig } from "vitest/config";
import path from "node:path";

// Database tests run against a real PostgreSQL (TEST_DATABASE_URL), migrated once by the global setup;
// every file starts from empty tables.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/db/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
    globalSetup: ["tests/db/global-setup.ts"],
    setupFiles: ["tests/db/setup.ts"],
  },
});
