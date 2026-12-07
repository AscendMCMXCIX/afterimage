import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Usage counters write to the database; here they go nowhere.
vi.mock("@/server/db", () => {
  const chain = { values: () => chain, onConflictDoUpdate: () => Promise.resolve() };
  return { db: () => ({ insert: () => chain }), schema: { apiUsage: {}, appSettings: {} } };
});

const { spotifyFetch, spotifyQueueState, MAX_CONCURRENT, resetSpotifyCooldown, spotifyCooldownLeftS } = await import("@/server/spotify/http");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetSpotifyCooldown();
});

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
      await expect(spotifyFetch("/users/x/playlists", { token: "t", operation: "test", method: "POST", body: {} })).rejects.toMatchObject({ kind: "uncertain" });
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

describe("spotifyFetch lanes", () => {
  it("lets a search through while a generation's bulk lookups fill the queue", async () => {
    const order: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      await new Promise((r) => setTimeout(r, 10));
      order.push(String(url).split("/v1")[1]!);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const bulk = Array.from({ length: 20 }, (_, i) => spotifyFetch(`/artists/${i}`, { token: "t", operation: "artist", lane: "bulk" }));
    // Started after twenty bulk lookups, the search still runs among the first few calls.
    const search = spotifyFetch("/search?q=x", { token: "t", operation: "search" });
    await Promise.all([...bulk, search]);
    expect(order.indexOf("/search?q=x")).toBeLessThan(MAX_CONCURRENT);
    expect(spotifyQueueState()).toEqual({ active: 0, waiting: 0 });
  });

  it("gives up with a busy error instead of waiting for a slot without end", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal("fetch", async () => {
      await gate;
      return new Response(JSON.stringify({}), { status: 200 });
    });
    const holders = Array.from({ length: MAX_CONCURRENT }, () => spotifyFetch("/slow", { token: "t", operation: "test" }));
    const late = spotifyFetch("/late", { token: "t", operation: "test" });
    const settled = late.then(
      () => "ok",
      (e: { kind?: string }) => e.kind,
    );
    await vi.advanceTimersByTimeAsync(26_000);
    expect(await settled).toBe("unavailable");
    release();
    await Promise.all(holders);
    expect(spotifyQueueState()).toEqual({ active: 0, waiting: 0 });
  });
});

describe("spotifyFetch cooldown", () => {
  it("after a long Retry-After, later calls fail at once without reaching Spotify, saying how long to wait", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return new Response("", { status: 429, headers: { "retry-after": "600" } });
    });
    await expect(spotifyFetch("/artists/1", { token: "t", operation: "artist" })).rejects.toMatchObject({ kind: "rate_limited", retryAfterSeconds: 600 });
    expect(calls).toBe(1);
    const burst = await Promise.allSettled(Array.from({ length: 24 }, (_, i) => spotifyFetch(`/artists/${i}`, { token: "t", operation: "artist" })));
    expect(burst.every((r) => r.status === "rejected" && (r.reason as { kind: string }).kind === "rate_limited")).toBe(true);
    expect(calls).toBe(1);
    expect(spotifyCooldownLeftS()).toBeGreaterThan(590);
    await expect(spotifyFetch("/x", { token: "t", operation: "x" })).rejects.toThrow(/about 10 minutes/);
  });

  it("a short Retry-After is waited out inline and starts no cooldown", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => (++calls === 1 ? new Response("", { status: 429, headers: { "retry-after": "0" } }) : new Response("{}", { status: 200 })));
    await spotifyFetch("/x", { token: "t", operation: "x" });
    expect(spotifyCooldownLeftS()).toBe(0);
  });
});
