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
let toasts: string[] = [];

vi.mock("@/components/ui/toaster", () => ({ toast: (text: string) => toasts.push(text) }));

beforeEach(async () => {
  vi.resetModules();
  store.clear();
  toasts = [];
  vi.stubGlobal("sessionStorage", { setItem: (k: string, v: string) => store.set(k, v), getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => store.delete(k) });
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
