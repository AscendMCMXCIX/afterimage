import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Usage counters write to the database; here they go nowhere.
vi.mock("@/server/db", () => {
  const chain = { values: () => chain, onConflictDoUpdate: () => Promise.resolve() };
  return { db: () => ({ insert: () => chain }), schema: { apiUsage: {} } };
});

const { spotifyFetch, spotifyQueueState, MAX_CONCURRENT } = await import("@/server/spotify/http");

afterEach(() => vi.unstubAllGlobals());

describe("spotifyFetch concurrency", () => {
  it("keeps at most MAX_CONCURRENT calls in flight, and every queued call still completes", async () => {
    let inFlight = 0;
    let peak = 0;
    vi.stubGlobal("fetch", async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const results = await Promise.all(Array.from({ length: 17 }, (_, i) => spotifyFetch<{ ok: boolean }>(`/x/${i}`, { token: "t", operation: "test" })));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(peak).toBe(MAX_CONCURRENT);
    expect(spotifyQueueState()).toEqual({ active: 0, waiting: 0 });
  });

  it("frees its slot when a call fails", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const failures = await Promise.allSettled(Array.from({ length: MAX_CONCURRENT + 3 }, () => spotifyFetch("/missing", { token: "t", operation: "test" })));
    expect(failures.every((f) => f.status === "rejected")).toBe(true);
    expect(spotifyQueueState()).toEqual({ active: 0, waiting: 0 });
  });
});
