import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@/lib/call-action";
import type { PlaylistDraft } from "@/lib/playlist-types";

/*
  Regression: a generation that finished after the person left the Create page was thrown away,
  though it had used one of the day's generations; one cut short by iOS suspending the page was
  lost too, and trying again generated (and charged) a second time.
*/

const draft = (name: string) => ({ name, description: "", targetDurationMs: 1_800_000, items: [], identity: {}, request: undefined, summary: { notes: [], limitations: [] } }) as unknown as PlaylistDraft;
const store = new Map<string, string>();
const local = new Map<string, string>();
const PENDING = "afterimage:generation:v1";
let toasts: string[] = [];

vi.mock("@/components/ui/toaster", () => ({ toast: (text: string) => toasts.push(text) }));

beforeEach(async () => {
  vi.resetModules();
  store.clear();
  local.clear();
  toasts = [];
  vi.stubGlobal("sessionStorage", { setItem: (k: string, v: string) => store.set(k, v), getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("localStorage", { setItem: (k: string, v: string) => local.set(k, v), getItem: (k: string) => local.get(k) ?? null, removeItem: (k: string) => local.delete(k) });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("location", { pathname: "/playlists" });
});
afterEach(() => vi.unstubAllGlobals());

type Gen = (body: unknown, onStage: (s: never) => void, opts: { signal?: AbortSignal }) => Promise<Result<PlaylistDraft>>;
const load = () => import("./generation-store");

describe("generation store", () => {
  it("a Create page opened again while it runs joins the same generation instead of starting another", async () => {
    const s = await load();
    let resolve!: (r: Result<PlaylistDraft>) => void;
    const generate = vi.fn<Gen>(() => new Promise((r) => (resolve = r)));
    const first = s.runGeneration({ name: "a" }, { signedIn: true, generate: generate as never });
    const second = s.runGeneration(null, { signedIn: true, generate: generate as never });
    expect(second).toBe(first);
    expect(generate).toHaveBeenCalledTimes(1);
    resolve({ ok: true, data: draft("a") });
    expect((await first).ok).toBe(true);
    expect(s.generationRunning()).toBe(false);
  });

  it("finishing with nobody watching keeps the draft where Create restores it and offers to open it", async () => {
    const s = await load();
    const res = await s.runGeneration({ name: "kept" }, { signedIn: true, generate: (async () => ({ ok: true, data: draft("kept") })) as never });
    expect(res.ok).toBe(true);
    expect(JSON.parse(store.get(s.DRAFT_KEY)!).name).toBe("kept");
    expect(toasts).toEqual(["Your playlist is ready."]);
    expect(s.getFinishedGeneration().draft?.name).toBe("kept");
  });

  it("on the Create page, the page opens it and no note is shown", async () => {
    const s = await load();
    vi.stubGlobal("location", { pathname: "/create" });
    await s.runGeneration({ name: "x" }, { signedIn: true, generate: (async () => ({ ok: true, data: draft("x") })) as never });
    expect(toasts).toEqual([]);
  });

  it("a stream cut short is collected again with the same key for a signed-in person", async () => {
    const s = await load();
    const generate = vi.fn<Gen>().mockResolvedValueOnce({ ok: false, code: "network", error: "Couldn't reach AFTERIMAGE." }).mockResolvedValueOnce({ ok: true, data: draft("collected") });
    const res = await s.runGeneration({ name: "c" }, { signedIn: true, generate: generate as never });
    expect(res).toMatchObject({ ok: true });
    expect(generate).toHaveBeenCalledTimes(2);
    const keys = generate.mock.calls.map((c) => (c[0] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it("one that timed out (the page was suspended past the timeout) is collected with the same key too", async () => {
    const s = await load();
    const generate = vi.fn<Gen>().mockResolvedValueOnce({ ok: false, code: "timeout", error: "No answer in time." }).mockResolvedValueOnce({ ok: true, data: draft("late") });
    const res = await s.runGeneration({ name: "t" }, { signedIn: true, generate: generate as never });
    expect(res).toMatchObject({ ok: true });
    const keys = generate.mock.calls.map((c) => (c[0] as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("Try again on a page that rejoined a generation repeats the last request, not an empty one", async () => {
    const s = await load();
    const generate = vi.fn<Gen>().mockResolvedValueOnce({ ok: false, code: "internal", error: "x" }).mockResolvedValueOnce({ ok: true, data: draft("again") });
    expect((await s.runGeneration({ name: "first", targetDurationMs: 1_800_000 }, { signedIn: true, generate: generate as never })).ok).toBe(false);
    // The rejoined page's operation retries with no request of its own.
    expect((await s.runGeneration(null, { signedIn: true, generate: generate as never })).ok).toBe(true);
    expect(generate.mock.calls[1]![0]).toMatchObject({ name: "first", targetDurationMs: 1_800_000 });
    expect((generate.mock.calls[1]![0] as { idempotencyKey: string }).idempotencyKey).not.toBe((generate.mock.calls[0]![0] as { idempotencyKey: string }).idempotencyKey);
  });

  it("with nothing started before, an empty request is refused without calling the server", async () => {
    const s = await load();
    const generate = vi.fn<Gen>();
    expect(await s.runGeneration(null, { signedIn: true, generate: generate as never })).toMatchObject({ ok: false, code: "invalid" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("a guest's isn't asked for again (nothing is kept for guests on the server)", async () => {
    const s = await load();
    const generate = vi.fn<Gen>().mockResolvedValue({ ok: false, code: "network", error: "Couldn't reach AFTERIMAGE." });
    expect((await s.runGeneration({}, { signedIn: false, generate: generate as never })).ok).toBe(false);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("Stop waiting aborts it, and a late result is neither kept nor announced", async () => {
    const s = await load();
    let resolve!: (r: Result<PlaylistDraft>) => void;
    const p = s.runGeneration({}, { signedIn: true, generate: (() => new Promise((r) => (resolve = r))) as never });
    s.cancelGeneration();
    expect(s.generationRunning()).toBe(false);
    resolve({ ok: true, data: draft("late") });
    await p;
    expect(store.size).toBe(0);
    expect(toasts).toEqual([]);
  });

  it("uses the same storage key as the editor", async () => {
    const s = await load();
    const editor = readFileSync("src/components/editor/editor.tsx", "utf8");
    expect(editor).toContain(`export const DRAFT_STORAGE_KEY = "${s.DRAFT_KEY}"`);
  });
});

/*
  Regression: the running generation's key lived only in memory. A reload, or iOS killing the page
  or the Home Screen app, lost it: the result sat on the server under a key nobody held, and
  generating again used another of the day's generations. A signed-in person's generation is now
  kept on the device and collected with the same key on the next load.
*/
describe("a generation kept across a reload or a killed app", () => {
  const pending = () => (local.has(PENDING) ? (JSON.parse(local.get(PENDING)!) as { key: string; request: Record<string, unknown>; startedAt: number }) : null);
  const keep = (p: { key: string; request: object; startedAt: number; owner?: string }) => local.set(PENDING, JSON.stringify(p));
  const keyOf = (call: unknown[]) => (call[0] as { idempotencyKey: string }).idempotencyKey;
  /** Web Locks, as one browser holds them for all its tabs. */
  const fakeLocks = (held: Set<string>) => ({
    request: async (name: string, _opts: { ifAvailable?: boolean }, cb: (lock: object | null) => unknown) => {
      if (held.has(name)) return cb(null);
      held.add(name);
      try {
        return await cb({ name });
      } finally {
        held.delete(name);
      }
    },
  });

  it("a signed-in person's generation is kept with its key and request from the moment it starts", async () => {
    const s = await load();
    let resolve!: (r: Result<PlaylistDraft>) => void;
    const generate = vi.fn<Gen>(() => new Promise((r) => (resolve = r)));
    const before = Date.now();
    const p = s.runGeneration({ name: "kept", targetDurationMs: 1_800_000 }, { signedIn: true, generate: generate as never });
    expect(pending()).toMatchObject({ key: keyOf(generate.mock.calls[0]!), request: { name: "kept", targetDurationMs: 1_800_000 } });
    expect(pending()!.startedAt).toBeGreaterThanOrEqual(before);
    // The request kept is the person's own, without the key.
    expect(pending()!.request).not.toHaveProperty("idempotencyKey");
    resolve({ ok: true, data: draft("kept") });
    await p;
  });

  it("it is cleared when the generation finishes", async () => {
    const s = await load();
    await s.runGeneration({ name: "done" }, { signedIn: true, generate: (async () => ({ ok: true, data: draft("done") })) as never });
    expect(pending()).toBeNull();
  });

  it("it is cleared when the generation fails for good", async () => {
    const s = await load();
    const res = await s.runGeneration({ name: "bad" }, { signedIn: true, generate: (async () => ({ ok: false, code: "limit", error: "No generations left today." })) as never });
    expect(res.ok).toBe(false);
    expect(pending()).toBeNull();
  });

  it("it is cleared when the person stops waiting", async () => {
    const s = await load();
    void s.runGeneration({ name: "stop" }, { signedIn: true, generate: (() => new Promise(() => {})) as never });
    expect(pending()).not.toBeNull();
    s.cancelGeneration();
    expect(pending()).toBeNull();
  });

  it("it stays while the answer was lost (as when the page goes away), for the next load to collect", async () => {
    const s = await load();
    const res = await s.runGeneration({ name: "lost" }, { signedIn: true, generate: (async () => ({ ok: false, code: "network", error: "Couldn't reach AFTERIMAGE." })) as never });
    expect(res.ok).toBe(false);
    expect(pending()?.request).toMatchObject({ name: "lost" });
  });

  it("nothing is kept for a guest (there's no result on the server to collect)", async () => {
    const s = await load();
    let resolve!: (r: Result<PlaylistDraft>) => void;
    const p = s.runGeneration({ name: "guest" }, { signedIn: false, generate: (() => new Promise((r) => (resolve = r))) as never });
    expect(local.size).toBe(0);
    resolve({ ok: false, code: "network", error: "Couldn't reach AFTERIMAGE." });
    await p;
    expect(local.size).toBe(0);
  });

  it("on the next load, it is collected with the same key and request, only collected, and the playlist is ready", async () => {
    keep({ key: "kept-key-0001", request: { name: "resumed", targetDurationMs: 1_800_000 }, startedAt: Date.now() - 60_000 });
    const s = await load();
    const generate = vi.fn<Gen>(async () => ({ ok: true, data: draft("resumed") }));
    expect(await s.resumeGeneration({ signedIn: true, generate: generate as never })).toBe(true);
    expect(s.generationRunning()).toBe(true);
    // A Create page opened meanwhile joins it rather than starting another.
    expect((await s.runGeneration(null, { signedIn: true, generate: generate as never })).ok).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]![0]).toEqual({ name: "resumed", targetDurationMs: 1_800_000, idempotencyKey: "kept-key-0001", collect: true });
    expect(toasts).toEqual(["Your playlist is ready."]);
    expect(JSON.parse(store.get(s.DRAFT_KEY)!).name).toBe("resumed");
    expect(pending()).toBeNull();
  });

  it("the shell and the Create page both asking to resume collect it once", async () => {
    keep({ key: "kept-key-0002", request: { name: "once" }, startedAt: Date.now() });
    const s = await load();
    const generate = vi.fn<Gen>(async () => ({ ok: true, data: draft("once") }));
    const [a, b] = await Promise.all([s.resumeGeneration({ signedIn: true, generate: generate as never }), s.resumeGeneration({ signedIn: true, generate: generate as never })]);
    expect([a, b]).toEqual([true, true]);
    await vi.waitFor(() => expect(s.generationRunning()).toBe(false));
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("one more than ten minutes old is dropped without asking the server", async () => {
    keep({ key: "kept-key-0003", request: { name: "stale" }, startedAt: Date.now() - 11 * 60_000 });
    const s = await load();
    const generate = vi.fn<Gen>();
    expect(await s.resumeGeneration({ signedIn: true, generate: generate as never })).toBe(false);
    expect(generate).not.toHaveBeenCalled();
    expect(pending()).toBeNull();
  });

  it("a guest's load drops one left behind and never collects it", async () => {
    keep({ key: "kept-key-0004", request: { name: "theirs" }, startedAt: Date.now() });
    const s = await load();
    const generate = vi.fn<Gen>();
    expect(await s.resumeGeneration({ signedIn: false, generate: generate as never })).toBe(false);
    expect(generate).not.toHaveBeenCalled();
    expect(pending()).toBeNull();
  });

  it("a key the server has nothing under is dropped quietly, and nothing new is generated", async () => {
    keep({ key: "kept-key-0005", request: { name: "gone" }, startedAt: Date.now() - 60_000 });
    const s = await load();
    const generate = vi.fn<Gen>(async () => ({ ok: false, code: "not_kept", error: "There's nothing to collect from this request." }));
    expect(await s.resumeGeneration({ signedIn: true, generate: generate as never })).toBe(true);
    // A Create page following it sees it end as if stopped: no error is shown.
    expect(await s.runGeneration(null, { signedIn: true, generate: generate as never })).toMatchObject({ ok: false, code: "cancelled" });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual([]);
    expect(pending()).toBeNull();
  });

  it("an unreadable entry is dropped", async () => {
    local.set(PENDING, "{not json");
    const s = await load();
    const generate = vi.fn<Gen>();
    expect(await s.resumeGeneration({ signedIn: true, generate: generate as never })).toBe(false);
    expect(generate).not.toHaveBeenCalled();
    expect(local.has(PENDING)).toBe(false);
  });

  it("another tab that is making or collecting it keeps this one from collecting it too", async () => {
    keep({ key: "kept-key-0006", request: { name: "elsewhere" }, startedAt: Date.now() });
    const held = new Set<string>([`${PENDING}:kept-key-0006`]);
    vi.stubGlobal("navigator", { onLine: true, locks: fakeLocks(held) });
    const s = await load();
    const generate = vi.fn<Gen>();
    expect(await s.resumeGeneration({ signedIn: true, generate: generate as never })).toBe(false);
    expect(generate).not.toHaveBeenCalled();
    // It is left for that tab to finish.
    expect(pending()?.key).toBe("kept-key-0006");
  });

  it("the tab that starts a generation holds its lock until it ends", async () => {
    const held = new Set<string>();
    vi.stubGlobal("navigator", { onLine: true, locks: fakeLocks(held) });
    const s = await load();
    let resolve!: (r: Result<PlaylistDraft>) => void;
    const generate = vi.fn<Gen>(() => new Promise((r) => (resolve = r)));
    const p = s.runGeneration({ name: "mine" }, { signedIn: true, generate: generate as never });
    await vi.waitFor(() => expect(held.has(`${PENDING}:${keyOf(generate.mock.calls[0]!)}`)).toBe(true));
    resolve({ ok: true, data: draft("mine") });
    await p;
    await vi.waitFor(() => expect(held.size).toBe(0));
  });

  it("signing out clears it", async () => {
    keep({ key: "kept-key-0007", request: { name: "private" }, startedAt: Date.now() });
    vi.stubGlobal("sessionStorage", { length: 0, key: () => null, removeItem: () => {} });
    const { clearLocalWork, PENDING_GENERATION_KEY } = await import("@/lib/local-work");
    expect(PENDING_GENERATION_KEY).toBe(PENDING);
    clearLocalWork({ broadcast: false });
    expect(local.has(PENDING)).toBe(false);
  });

  it("one collected within seconds of its start asks once more before giving up (the first request may not have claimed its key yet)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      keep({ key: "kept-key-0008", request: { name: "early" }, startedAt: Date.now() - 1_000 });
      const s = await load();
      const generate = vi.fn<Gen>().mockResolvedValueOnce({ ok: false, code: "not_kept", error: "Nothing yet." }).mockResolvedValueOnce({ ok: true, data: draft("early") });
      expect(await s.resumeGeneration({ signedIn: true, generate: generate as never })).toBe(true);
      await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(s.NOT_KEPT_RETRY_MS);
      await vi.waitFor(() => expect(s.generationRunning()).toBe(false));
      expect(generate).toHaveBeenCalledTimes(2);
      expect(generate.mock.calls[1]![0]).toMatchObject({ idempotencyKey: "kept-key-0008", collect: true });
      expect(toasts).toEqual(["Your playlist is ready."]);
      expect(pending()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("it carries the signed-in person's tag", async () => {
    const s = await load();
    let resolve!: (r: Result<PlaylistDraft>) => void;
    const generate = vi.fn<Gen>(() => new Promise((r) => (resolve = r)));
    const p = s.runGeneration({ name: "mine" }, { signedIn: true, owner: "owner-a-tag", generate: generate as never });
    expect(pending()).toMatchObject({ owner: "owner-a-tag" });
    resolve({ ok: true, data: draft("mine") });
    await p;
  });

  it("a load signed in as another person drops a kept generation and never collects it", async () => {
    keep({ key: "kept-key-0009", request: { name: "theirs" }, startedAt: Date.now(), owner: "owner-a-tag" });
    const s = await load();
    const generate = vi.fn<Gen>();
    expect(await s.resumeGeneration({ signedIn: true, owner: "owner-b-tag", generate: generate as never })).toBe(false);
    expect(generate).not.toHaveBeenCalled();
    expect(pending()).toBeNull();
  });

  it("signing out while it runs abandons it: the late result is neither kept nor announced", async () => {
    const s = await load();
    vi.stubGlobal("sessionStorage", { length: 0, key: () => null, setItem: (k: string, v: string) => store.set(k, v), getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => store.delete(k) });
    let resolve!: (r: Result<PlaylistDraft>) => void;
    const generate = vi.fn<Gen>(() => new Promise((r) => (resolve = r)));
    const p = s.runGeneration({ name: "late" }, { signedIn: true, owner: "owner-a-tag", generate: generate as never });
    const { clearLocalWork } = await import("@/lib/local-work");
    clearLocalWork({ broadcast: false });
    expect(s.generationRunning()).toBe(false);
    resolve({ ok: true, data: draft("late") });
    await p;
    expect(store.has(s.DRAFT_KEY)).toBe(false);
    expect(toasts).toEqual([]);
  });
});
