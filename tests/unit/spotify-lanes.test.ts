import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Usage counters write to the database; here they go nowhere.
vi.mock("@/server/db", () => {
  const chain = { values: () => chain, onConflictDoUpdate: () => Promise.resolve() };
  return { db: () => ({ insert: () => chain }), schema: { apiUsage: {}, appSettings: {} } };
});

const { spotifyQueueState, resetSpotifyCooldown } = await import("@/server/spotify/http");
const { SpotifyCatalog } = await import("@/server/spotify/catalog");
const { catalogueMatcher } = await import("@/server/curation/match");
const { matchSuggestions } = await import("@/server/creative/handoff");

afterEach(() => {
  vi.unstubAllGlobals();
  resetSpotifyCooldown();
});

/*
  Regression: the generation matchers (curation v2 and the ChatGPT handoff) searched in the
  interactive lane, so two generations' eight workers filled every slot and a search someone was
  typing, an import or a Sync queued behind them. They now search in the bulk lane, which never
  takes the last slot.
*/
describe("generation searches use the bulk lane", () => {
  it("a typed search starts at once while both matchers hold their slots", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const started: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      const q = new URL(String(url)).searchParams.get("q") ?? "";
      started.push(q);
      // Generation lookups are slow; the typed search answers at once.
      if (!q.startsWith("typed")) await gate;
      return new Response(JSON.stringify({ tracks: { items: [] } }), { status: 200 });
    });
    const catalog = new SpotifyCatalog(() => Promise.resolve("t"));
    const recordings = Array.from({ length: 12 }, (_, i) => ({ mbid: `m${i}`, title: `Song ${i}`, artists: [{ mbid: "", name: `Artist ${i}` }], isrcs: [], lengthMs: null, year: null }));
    const suggestions = Array.from({ length: 12 }, (_, i) => ({ title: `Tune ${i}`, artist: `Band ${i}` }));
    const generations = Promise.all([
      catalogueMatcher(catalog, { maxCalls: 70 }).match(recordings, { avoidExplicit: false }),
      matchSuggestions({ source: catalog }, suggestions, { avoidExplicit: false }),
    ]);
    await new Promise((r) => setTimeout(r, 30));
    expect(spotifyQueueState().active).toBeGreaterThan(0);

    const typed = catalog.search("typed words", ["track"]);
    const outcome = await Promise.race([typed.then(() => "answered"), new Promise((r) => setTimeout(() => r("still waiting"), 300))]);
    expect(outcome).toBe("answered");

    release();
    await generations;
    expect(spotifyQueueState()).toEqual({ active: 0, waiting: 0 });
  });

  it("search stays in the interactive lane by default and can be asked for the bulk lane", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal("fetch", async () => {
      await gate;
      return new Response(JSON.stringify({ tracks: { items: [] } }), { status: 200 });
    });
    const catalog = new SpotifyCatalog(() => Promise.resolve("t"));
    // Bulk calls may hold at most all but one slot, so the rest of these wait.
    const bulk = Array.from({ length: 6 }, (_, i) => catalog.search(`bulk ${i}`, ["track"], { lane: "bulk" }));
    await new Promise((r) => setTimeout(r, 10));
    expect(spotifyQueueState()).toEqual({ active: 4, waiting: 2 });
    const interactive = catalog.search("someone typing", ["track"]);
    await new Promise((r) => setTimeout(r, 10));
    expect(spotifyQueueState()).toEqual({ active: 5, waiting: 2 });
    release();
    await Promise.all([...bulk, interactive]);
    expect(spotifyQueueState()).toEqual({ active: 0, waiting: 0 });
  });
});
