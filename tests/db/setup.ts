/*
  Setup for the database tests (vitest.db.config.mts). Runs before every test file:
  - points the app at the test database (TEST_DATABASE_URL overrides the default) in demo mode;
  - replaces "server-only" and the Next.js request APIs with in-memory stand-ins (next-mocks.ts);
  - empties every table before each file, and closes the pool after it.
*/
import { afterAll, beforeAll, vi } from "vitest";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://afterimage:afterimage@127.0.0.1:5432/afterimage_test";
process.env.AFTERIMAGE_DEMO_MODE = "1";
process.env.APP_URL = "http://127.0.0.1:3000";
process.env.SESSION_SECRET = "test-session-secret-0123456789-abcdefghijklmnop"; // secret-scan: allow (test-only value)
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.DB_POOL_MAX = "10";
delete process.env.TOKEN_ENCRYPTION_KEY_PREVIOUS;
delete process.env.VERCEL_ENV;
delete process.env.PREVIEW_MODE;
delete process.env.OWNER_SPOTIFY_USER_IDS;
delete process.env.SPOTIFY_CLIENT_ID;
delete process.env.SPOTIFY_CLIENT_SECRET;
delete process.env.CRON_SECRET;

vi.mock("server-only", () => ({}));
vi.mock("next/headers", async () => {
  const m = await import("./next-mocks");
  return { cookies: m.cookies, headers: m.headers };
});
vi.mock("next/cache", async () => {
  const m = await import("./next-mocks");
  return { revalidatePath: m.revalidatePath, revalidateTag: m.revalidateTag };
});
vi.mock("next/navigation", async () => {
  const m = await import("./next-mocks");
  return { redirect: m.redirect, notFound: m.notFound, unstable_rethrow: m.unstableRethrow };
});

beforeAll(async () => {
  const { resetEnvCache } = await import("@/server/env");
  resetEnvCache();
  const { truncateAll } = await import("./helpers");
  await truncateAll();
});

afterAll(async () => {
  const g = globalThis as unknown as { __afterimageSql?: { end: (o?: { timeout?: number }) => Promise<void> }; __afterimageDb?: unknown };
  if (g.__afterimageSql) await g.__afterimageSql.end({ timeout: 5 });
  delete g.__afterimageSql;
  delete g.__afterimageDb;
});
