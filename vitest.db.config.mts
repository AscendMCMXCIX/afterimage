import { defineConfig } from "vitest/config";
import path from "node:path";

// Database tests run against a real PostgreSQL (TEST_DATABASE_URL). Each file migrates a fresh schema.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/db/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
    setupFiles: ["tests/db/setup.ts"],
  },
});
