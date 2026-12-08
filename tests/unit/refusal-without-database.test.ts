import { describe, expect, it, vi } from "vitest";

/*
  Regression (production, 8 December 2026): a scheduler call without the secret answered 500, not
  401, while Supabase reset the database's connections: recording the refused call (a rate-limit
  upsert) threw before the refusal was sent. A refusal must not depend on the database.
*/

vi.mock("server-only", () => ({}));
const lost = () => Object.assign(new Error("write CONNECTION_ENDED"), { code: "CONNECTION_ENDED" });
vi.mock("@/server/db", () => {
  const failing = { values: () => failing, onConflictDoUpdate: () => failing, returning: () => Promise.reject(lost()), then: (_r: unknown, reject: (e: unknown) => unknown) => reject(lost()) };
  return { db: () => ({ insert: () => failing }), schema: { rateLimits: { key: "key", windowStart: "window_start", count: "count" }, securityEvents: {}, appErrors: {} } };
});
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/server/env", () => ({ env: () => ({ CRON_SECRET: "s".repeat(40) }), devFallbackAllowed: () => false, trustProxyHeaders: () => false }));
const tick = vi.fn();
vi.mock("@/server/jobs/tick", () => ({ tick }));

const { recordThrottledSecurityEvent } = await import("@/server/rate-limit");
const { GET } = await import("@/app/api/cron/tick/route");

describe("refusing a request while the database can't be reached", () => {
  it("records the refused request only if it can, and never throws", async () => {
    await expect(recordThrottledSecurityEvent("csrf_rejected", "unknown")).resolves.toBeUndefined();
  });

  it("the scheduler endpoint still refuses a call without the secret with 401", async () => {
    const res = await GET(new Request("https://example.test/api/cron/tick"));
    expect(res.status).toBe(401);
    const wrong = await GET(new Request("https://example.test/api/cron/tick", { headers: { authorization: "Bearer wrong" } }));
    expect(wrong.status).toBe(401);
    expect(tick).not.toHaveBeenCalled();
  });
});
