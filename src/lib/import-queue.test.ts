import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ABANDON_AFTER_MS, createImportQueue, MAX_AUTO_RETRIES, SLOW_AFTER_MS, summarize, type ImportResult } from "./import-queue";
import { resetConnectivity } from "./connectivity";
import { noteNavigation } from "./call-action";

/*
  The Import page's queue (src/lib/import-queue.ts): order, one import at a time, removal, the
  rate-limit pause, the slot an abandoned action keeps, and one idempotency key per import.
*/

interface Call {
  providerPlaylistId: string;
  idempotencyKey: string;
  resolve: (r: ImportResult) => void;
  reject: (e: unknown) => void;
}

function setup(opts: { libraryChanged?: boolean; onSessionChanged?: () => void } = {}) {
  const calls: Call[] = [];
  let n = 0;
  const libraryChanged = vi.fn(async () => ({ ok: true as const, data: null }));
  const q = createImportQueue({
    importPlaylist: (input) =>
      new Promise<ImportResult>((resolve, reject) => {
        calls.push({ ...input, resolve, reject });
      }),
    libraryChanged: opts.libraryChanged === false ? undefined : libraryChanged,
    newKey: () => `key-0000${++n}`,
    onSessionChanged: opts.onSessionChanged,
  });
  return { q, calls, libraryChanged };
}

const ok = (id: string, existing = false): ImportResult => ({ ok: true, data: { id, existing } });
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => {
  noteNavigation();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetConnectivity();
});

describe("import queue", () => {
  it("runs imports one at a time, in the order they were pressed", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    q.enqueue("c", "C");
    await flush();
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a"]);
    expect(q.getState().items.a?.status).toBe("importing");
    expect(q.getState().items.b?.status).toBe("queued");
    expect(summarize(q.getState())?.text).toBe("Importing 1 of 3…");

    calls[0]!.resolve(ok("p-a"));
    await flush();
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a", "b"]);
    expect(q.getState().items.a).toMatchObject({ status: "done", result: { id: "p-a", existing: false } });
    expect(summarize(q.getState())?.text).toBe("Importing 2 of 3…");

    calls[1]!.resolve(ok("p-b"));
    await flush();
    calls[2]!.resolve(ok("p-c", true));
    await flush();
    expect(calls).toHaveLength(3);
    expect(q.getState().active).toBeNull();
    expect(summarize(q.getState())).toEqual({ active: false, text: "2 imported · 1 already in your library" });
  });

  it("ignores a second press on a row that's queued, importing or done", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("a", "A");
    await flush();
    q.enqueue("a", "A");
    expect(q.getState().queue).toEqual([]);
    calls[0]!.resolve(ok("p-a"));
    await flush();
    q.enqueue("a", "A");
    await flush();
    expect(calls).toHaveLength(1);
  });

  it("removes a queued item without sending it; an import under way can't be removed", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    q.enqueue("c", "C");
    await flush();
    q.remove("b");
    q.remove("a");
    expect(q.getState().items.b).toBeUndefined();
    expect(q.getState().items.a?.status).toBe("importing");
    expect(summarize(q.getState())?.text).toBe("Importing 1 of 2…");
    calls[0]!.resolve(ok("p-a"));
    await flush();
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a", "c"]);
  });

  it("a failure on one row leaves the rest importing, and Try again reuses its key", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    await flush();
    calls[0]!.resolve({ ok: false, code: "provider_not_found", error: "Spotify couldn't find that playlist." });
    await flush();
    expect(q.getState().items.a?.status).toBe("failed");
    expect(q.getState().items.a?.error).toMatchObject({ title: "Spotify refused this", message: "Spotify couldn't find that playlist." });
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a", "b"]);
    calls[1]!.resolve(ok("p-b"));
    await flush();
    expect(summarize(q.getState())?.text).toBe("1 imported · 1 failed");

    q.retry("a");
    await flush();
    expect(calls).toHaveLength(3);
    expect(calls[2]!.idempotencyKey).toBe(calls[0]!.idempotencyKey);
    // A new run: the summary counts only the retried row.
    expect(summarize(q.getState())?.text).toBe("Importing 1 playlist…");
  });

  it("retries a lost answer by itself with the same key, then gives up with Try again", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    await flush();
    for (let i = 0; i <= MAX_AUTO_RETRIES; i++) {
      calls[i]!.reject(new TypeError("Failed to fetch"));
      await vi.advanceTimersByTimeAsync(15_000);
    }
    expect(calls.slice(0, MAX_AUTO_RETRIES + 1).map((c) => c.providerPlaylistId)).toEqual(Array(MAX_AUTO_RETRIES + 1).fill("a"));
    expect(new Set(calls.slice(0, MAX_AUTO_RETRIES + 1).map((c) => c.idempotencyKey)).size).toBe(1);
    expect(q.getState().items.a).toMatchObject({ status: "failed", error: { kind: "unreachable", retryable: true } });
    // Only then does the next one start.
    expect(calls[MAX_AUTO_RETRIES + 1]?.providerPlaylistId).toBe("b");
  });

  it("an answer saying the first request is still running is asked again, with the same key", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    await flush();
    calls[0]!.resolve({ ok: false, code: "in_progress", error: "Still being done." });
    await vi.advanceTimersByTimeAsync(4000);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.idempotencyKey).toBe(calls[0]!.idempotencyKey);
    calls[1]!.resolve(ok("p-a"));
    await flush();
    expect(q.getState().items.a?.status).toBe("done");
  });

  it("pauses on a Spotify rate limit instead of sending the rest, then carries on by itself", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    await flush();
    calls[0]!.resolve({ ok: false, code: "provider_rate_limited", error: "Spotify is limiting requests.", retryAfterSeconds: 20 });
    await flush();
    const s = q.getState();
    expect(s.paused).not.toBeNull();
    expect(s.paused!.until - s.paused!.at).toBe(20_000);
    expect(s.items.a?.status).toBe("queued");
    expect(s.queue).toEqual(["a", "b"]);
    expect(summarize(s, s.paused!.at + 5000)).toEqual({ active: true, text: "Spotify is busy, so the rest are waiting.", detail: "Carrying on in 15 seconds." });

    await vi.advanceTimersByTimeAsync(19_000);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(q.getState().paused).toBeNull();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ providerPlaylistId: "a", idempotencyKey: calls[0]!.idempotencyKey });
  });

  it("our own rate limit pauses too; Carry on now and Cancel the rest end the pause", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    q.enqueue("c", "C");
    await flush();
    calls[0]!.resolve({ ok: false, code: "rate_limited", error: "Too many requests.", retryAfterSeconds: 60 });
    await flush();
    expect(q.getState().paused).not.toBeNull();
    q.resume();
    await flush();
    expect(q.getState().paused).toBeNull();
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a", "a"]);

    calls[1]!.resolve({ ok: false, code: "provider_rate_limited", error: "Spotify is limiting requests." });
    await flush();
    // No Retry-After: a default wait.
    expect(q.getState().paused!.until - q.getState().paused!.at).toBe(30_000);
    q.cancelQueued();
    await flush();
    expect(q.getState()).toMatchObject({ paused: null, queue: [], active: null });
    expect(q.getState().items.b).toBeUndefined();
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
  });

  it("keeps the slot after Stop waiting until the abandoned action settles, then shows its answer", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    await flush();
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS);
    expect(q.getState().items.a?.slow).toBe(true);
    q.stop("a");
    expect(q.getState().items.a?.status).toBe("stopped");
    expect(q.getState().active).toBe("a");
    expect(summarize(q.getState())?.text).toBe("Waiting for the stopped import to finish before the next one…");

    // Long past the old 45-second client timeout: still nothing else sent behind it.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(1);

    calls[0]!.resolve(ok("p-a"));
    await flush();
    expect(q.getState().items.a).toMatchObject({ status: "done", result: { id: "p-a" } });
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a", "b"]);
  });

  it("a stopped import that later fails isn't retried by itself", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    await flush();
    q.stop("a");
    calls[0]!.reject(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toHaveLength(1);
    expect(q.getState().items.a?.status).toBe("failed");
  });

  it("frees the slot if an answer never comes", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    await flush();
    await vi.advanceTimersByTimeAsync(ABANDON_AFTER_MS);
    expect(q.getState().items.a).toMatchObject({ status: "failed", error: { kind: "timeout" } });
    // Next.js would hold the next import behind the unanswered one, so it isn't sent: it says to
    // reload instead of waiting out another five minutes (src/lib/call-action.ts).
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a"]);
    expect(q.getState().items.b).toMatchObject({ status: "failed", error: { code: "blocked" } });
    expect(q.getState().active).toBeNull();
  });

  it("revalidates the library once after a run that added playlists, holding the slot meanwhile", async () => {
    const { q, calls, libraryChanged } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    await flush();
    calls[0]!.resolve(ok("p-a"));
    await flush();
    expect(libraryChanged).not.toHaveBeenCalled();
    calls[1]!.resolve(ok("p-b"));
    await flush();
    expect(libraryChanged).toHaveBeenCalledTimes(1);
    expect(q.getState().refreshing).toBe(false);

    // A run that only found playlists already in the library changes nothing.
    q.enqueue("c", "C");
    await flush();
    calls[2]!.resolve(ok("p-c", true));
    await flush();
    expect(libraryChanged).toHaveBeenCalledTimes(1);
  });

  it("an import pressed while the library revalidates waits for it", async () => {
    let finish: () => void = () => {};
    const calls: string[] = [];
    const q = createImportQueue({
      importPlaylist: async ({ providerPlaylistId }) => {
        calls.push(providerPlaylistId);
        return ok(`p-${providerPlaylistId}`);
      },
      libraryChanged: () => new Promise((r) => (finish = () => r({ ok: true, data: null }))),
    });
    q.enqueue("a", "A");
    await flush();
    expect(q.getState().refreshing).toBe(true);
    q.enqueue("b", "B");
    await flush();
    expect(calls).toEqual(["a"]);
    // The run had ended: this press starts a new one.
    expect(q.getState().batch).toEqual(["b"]);
    finish();
    await flush();
    expect(calls).toEqual(["a", "b"]);
  });

  it("tells subscribers about every change and survives without any (the page left and came back)", async () => {
    const { q, calls } = setup({ libraryChanged: false });
    const seen: string[] = [];
    const unsubscribe = q.subscribe(() => seen.push(q.getState().items.a?.status ?? "-"));
    q.enqueue("a", "A");
    await flush();
    unsubscribe();
    calls[0]!.resolve(ok("p-a"));
    await flush();
    expect(seen).toContain("importing");
    expect(q.getState().items.a?.status).toBe("done");
  });
});

describe("import queue: allowances, the connection, and taking a stored queue back", () => {
  it("when the account's allowance has run out, the rest aren't sent into the same refusal; Try again sends them later", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    q.enqueue("c", "C");
    await flush();
    calls[0]!.resolve({ ok: false, code: "limit", error: "You can keep up to 25 playlists. Delete one to save another.", allowance: true });
    await flush();
    expect(calls).toHaveLength(1);
    for (const id of ["a", "b", "c"]) expect(q.getState().items[id]).toMatchObject({ status: "failed", error: { kind: "limit", message: "You can keep up to 25 playlists. Delete one to save another.", retryable: true } });
    expect(q.getState()).toMatchObject({ queue: [], active: null });
    expect(summarize(q.getState())?.text).toBe("0 imported · 3 failed");

    q.retry("b");
    await flush();
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a", "b"]);
    expect(calls[1]!.idempotencyKey).not.toBe(calls[0]!.idempotencyKey);
  });

  it("a queue kept for another account than the one signed in now stops at once and is let go (review regression)", async () => {
    const onSessionChanged = vi.fn();
    const { q, calls } = setup({ onSessionChanged });
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    q.enqueue("c", "C");
    await flush();
    calls[0]!.resolve({ ok: false, code: "session_changed", error: "This page was opened by another account." });
    await flush();
    expect(calls).toHaveLength(1);
    expect(onSessionChanged).toHaveBeenCalledTimes(1);
    for (const id of ["a", "b", "c"]) expect(q.getState().items[id]).toMatchObject({ status: "failed", error: { kind: "session", retryable: false } });
    expect(q.getState()).toMatchObject({ queue: [], active: null });
  });

  it("a refusal about one playlist (not the allowance) leaves the rest importing", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    await flush();
    calls[0]!.resolve({ ok: false, code: "limit", error: "That playlist is empty, so there's nothing to import yet." });
    await flush();
    expect(q.getState().items.a).toMatchObject({ status: "failed", error: { retryable: false } });
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a", "b"]);
  });

  it("sends nothing while the device is offline and carries on, same key, once it's back", async () => {
    let offline = true;
    const calls: { providerPlaylistId: string; idempotencyKey: string; resolve: (r: ImportResult) => void }[] = [];
    const q = createImportQueue({
      importPlaylist: (input) => new Promise<ImportResult>((resolve) => calls.push({ ...input, resolve })),
      isOffline: () => offline,
    });
    q.enqueue("a", "A");
    q.enqueue("b", "B");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(0);
    expect(q.getState().items.a?.status).toBe("queued");
    offline = false;
    q.wake();
    await flush();
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a"]);

    // The connection drops while it's sent: back to the front, no retries used up, nothing failed.
    offline = true;
    calls[0]!.resolve({ ok: false, code: "offline", error: "You're offline." });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(q.getState().items.a).toMatchObject({ status: "queued", retries: 0 });
    expect(q.getState().queue).toEqual(["a", "b"]);
    expect(calls).toHaveLength(1);
    offline = false;
    q.wake();
    await flush();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.idempotencyKey).toBe(calls[0]!.idempotencyKey);
  });

  it("taking a stored queue back sends the import that was under way again first, with its key; a stopped one stays stopped", async () => {
    const first = setup();
    first.q.enqueue("a", "A");
    first.q.enqueue("b", "B");
    first.q.enqueue("c", "C");
    await flush();
    const saved = first.q.snapshot();
    expect(saved).toMatchObject({ active: "a", queue: ["b", "c"] });

    const { q, calls, libraryChanged } = setup();
    q.adopt(saved, "lead");
    await flush();
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["a"]);
    expect(calls[0]!.idempotencyKey).toBe(first.calls[0]!.idempotencyKey);
    expect(summarize(q.getState())?.text).toBe("Importing 1 of 3…");
    calls[0]!.resolve(ok("p-a"));
    await flush();
    calls[1]!.resolve(ok("p-b"));
    await flush();
    calls[2]!.resolve(ok("p-c"));
    await flush();
    expect(summarize(q.getState())?.text).toBe("3 imported");
    expect(libraryChanged).toHaveBeenCalledTimes(1);

    // Stopped waiting before the page went: shown as stopped, and the next one goes.
    first.q.stop("a");
    const again = setup();
    again.q.adopt(first.q.snapshot(), "lead");
    await flush();
    expect(again.q.getState().items.a?.status).toBe("stopped");
    expect(again.calls.map((c) => c.providerPlaylistId)).toEqual(["b"]);
  });

  it("a mirrored queue is shown but sends nothing; a stored pause ends when it was going to", async () => {
    const first = setup();
    first.q.enqueue("a", "A");
    await flush();
    first.calls[0]!.resolve({ ok: false, code: "provider_rate_limited", error: "Busy.", retryAfterSeconds: 60 });
    await flush();
    await vi.advanceTimersByTimeAsync(20_000);
    const saved = first.q.snapshot();

    const mirror = setup();
    mirror.q.setLeading(false);
    mirror.q.adopt(saved, "mirror");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mirror.calls).toHaveLength(0);
    expect(mirror.q.getState().paused).toEqual(saved.paused);

    const { q, calls } = setup();
    q.adopt(saved, "lead");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.idempotencyKey).toBe(first.calls[0]!.idempotencyKey);
  });

  it("after the reload a stuck page asked for, the imports it couldn't send go, with their keys; the unanswered one stays failed", async () => {
    const first = setup();
    first.q.enqueue("a", "A");
    first.q.enqueue("b", "B");
    first.q.enqueue("c", "C");
    await flush();
    await vi.advanceTimersByTimeAsync(ABANDON_AFTER_MS);
    expect(first.q.getState().items.c).toMatchObject({ status: "failed", error: { code: "blocked" } });
    const saved = first.q.snapshot();

    // The reload: a new page, with nothing unanswered.
    noteNavigation();
    const { q, calls } = setup();
    q.adopt(saved, "lead");
    await flush();
    expect(q.getState().items.a).toMatchObject({ status: "failed", error: { kind: "timeout" } });
    expect(q.getState().items.c).toMatchObject({ status: "queued", error: null });
    expect(calls.map((c) => c.providerPlaylistId)).toEqual(["b"]);
    expect(calls[0]!.idempotencyKey).toBe(saved.items.b!.key);
  });

  it("an answer that arrives after the state was replaced changes nothing", async () => {
    const { q, calls } = setup();
    q.enqueue("a", "A");
    await flush();
    q.reset();
    calls[0]!.resolve(ok("p-a"));
    await flush();
    expect(q.getState().items).toEqual({});
  });
});

describe("summarize", () => {
  it("says nothing before the first press", () => {
    const { q } = setup();
    expect(summarize(q.getState())).toBeNull();
  });
});
