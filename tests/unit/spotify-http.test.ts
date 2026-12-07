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

describe("spotifyFetch retries", () => {
  it("retries a read once after a lost connection", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      if (++calls === 1) throw new TypeError("fetch failed");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    expect(await spotifyFetch<{ ok: boolean }>("/me", { token: "t", operation: "test" })).toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it("never repeats a POST whose answer was lost or failed with a 5xx (it may have been done)", async () => {
    for (const fail of [() => Promise.reject(new TypeError("fetch failed")), () => Promise.resolve(new Response("", { status: 502 }))]) {
      let calls = 0;
      vi.stubGlobal("fetch", () => {
        calls++;
        return fail();
      });
      await expect(spotifyFetch("/users/x/playlists", { token: "t", operation: "test", method: "POST", body: {} })).rejects.toMatchObject({ kind: "unavailable" });
      expect(calls).toBe(1);
    }
  });

  it("waits out a short Retry-After even for a POST (a 429 was not carried out)", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => (++calls === 1 ? new Response("", { status: 429, headers: { "retry-after": "0" } }) : new Response(JSON.stringify({ id: "p" }), { status: 201 })));
    expect(await spotifyFetch<{ id: string }>("/users/x/playlists", { token: "t", operation: "test", method: "POST", body: {} })).toEqual({ id: "p" });
    expect(calls).toBe(2);
  });

  it("jitter stays within ±30%", async () => {
    const { jittered } = await import("@/server/spotify/http");
    expect(jittered(1000, () => 0)).toBe(700);
    expect(jittered(1000, () => 1)).toBe(1300);
  });
});
