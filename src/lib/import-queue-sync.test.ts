import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImportQueue, type ImportResult } from "./import-queue";
import { createImportQueueSync, LEASE_MS, type ChannelLike, type LocksLike, type StorageLike, type SyncEnv } from "./import-queue-sync";
import { FINISHED_TTL_MS, importQueueKey } from "./import-queue-storage";
import { resetConnectivity } from "./connectivity";
import { noteNavigation } from "./call-action";

/*
  The Import page's queue across page loads and tabs (src/lib/import-queue-sync.ts). A fake browser
  shares one localStorage, Web Locks (or none) and a BroadcastChannel between "tabs"; closing a
  tab is a page that died (reloaded, or a Home Screen app iOS closed): its locks go, its requests
  never answer.
*/

interface Call {
  tab: string;
  providerPlaylistId: string;
  idempotencyKey: string;
  resolve: (r: ImportResult) => void;
}

class FakeBrowser {
  data = new Map<string, string>();
  tabs: Tab[] = [];
  calls: Call[] = [];
  revalidations: string[] = [];
  holders = new Map<string, Tab>();
  waiting = new Map<string, { tab: Tab; cb: (lock: unknown) => unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void }[]>();
  channels = new Set<{ tab: Tab; ch: ChannelLike }>();
  constructor(readonly withLocks = true) {}

  grantNext(name: string) {
    if (this.holders.has(name)) return;
    const next = (this.waiting.get(name) ?? []).shift();
    if (!next) return;
    this.holders.set(name, next.tab);
    void Promise.resolve().then(async () => {
      try {
        next.resolve(await next.cb({ name }));
      } catch (e) {
        next.reject(e);
      } finally {
        if (this.holders.get(name) === next.tab && next.tab.open) {
          this.holders.delete(name);
          this.grantNext(name);
        }
      }
    });
  }

  open(owner = "tagA", opts: { offline?: () => boolean } = {}): Tab {
    const tab = new Tab(this, `tab${this.tabs.length + 1}`, opts);
    this.tabs.push(tab);
    tab.sync.attach(owner);
    return tab;
  }

  close(tab: Tab) {
    tab.open = false;
    for (const [name, holder] of this.holders) {
      if (holder === tab) {
        this.holders.delete(name);
        this.grantNext(name);
      }
    }
    for (const list of this.waiting.values()) for (let i = list.length - 1; i >= 0; i--) if (list[i]!.tab === tab) list.splice(i, 1);
    for (const c of this.channels) if (c.tab === tab) this.channels.delete(c);
  }

  /** Answers the oldest unanswered call for a playlist. */
  answer(id: string, r: ImportResult = { ok: true, data: { id: `p-${id}`, existing: false } }) {
    const call = this.calls.find((c) => c.providerPlaylistId === id && !(c as { done?: boolean }).done);
    if (!call) throw new Error(`no open call for ${id}`);
    (call as { done?: boolean }).done = true;
    call.resolve(r);
  }
}

class Tab {
  open = true;
  storageListeners = new Set<(k: string | null, v: string | null) => void>();
  wakeListeners = new Set<() => void>();
  hideListeners = new Set<(persisted: boolean) => void>();
  sync: ReturnType<typeof createImportQueueSync>;
  private n = 0;

  constructor(
    readonly b: FakeBrowser,
    readonly name: string,
    opts: { offline?: () => boolean },
  ) {
    const storage: StorageLike = {
      getItem: (k) => b.data.get(k) ?? null,
      // A page that died writes nothing more (its timers stopped with it).
      setItem: (k, v) => {
        if (!this.open) return;
        b.data.set(k, v);
        this.notify(k, v);
      },
      removeItem: (k) => {
        if (!this.open || !b.data.has(k)) return;
        b.data.delete(k);
        this.notify(k, null);
      },
      key: (i) => [...b.data.keys()][i] ?? null,
      get length() {
        return b.data.size;
      },
    };
    const locks: LocksLike = {
      request: (name, options, cb) => {
        return new Promise((resolve, reject) => {
          const queue = b.waiting.get(name) ?? [];
          b.waiting.set(name, queue);
          if (options.ifAvailable && (b.holders.has(name) || queue.length > 0)) {
            void Promise.resolve().then(() => resolve(cb(null)));
            return;
          }
          const entry = { tab: this as Tab, cb, resolve, reject };
          options.signal?.addEventListener("abort", () => {
            const i = queue.indexOf(entry);
            if (i >= 0) queue.splice(i, 1);
            reject(new Error("AbortError"));
          });
          queue.push(entry);
          b.grantNext(name);
        });
      },
    };
    const env: SyncEnv = {
      storage,
      locks: b.withLocks ? locks : null,
      openChannel: () => {
        const ch: ChannelLike = {
          onmessage: null,
          postMessage: (message) => {
            for (const other of b.channels) {
              if (other.tab === this || !other.tab.open) continue;
              const data = structuredClone(message);
              setTimeout(() => other.tab.open && other.ch.onmessage?.({ data }), 0);
            }
          },
          close() {
            for (const c of b.channels) if (c.ch === ch) b.channels.delete(c);
          },
        };
        b.channels.add({ tab: this, ch });
        return ch;
      },
      onStorage: (fn) => (this.storageListeners.add(fn), () => this.storageListeners.delete(fn)),
      onWake: (fn) => (this.wakeListeners.add(fn), () => this.wakeListeners.delete(fn)),
      onHide: (fn) => (this.hideListeners.add(fn), () => this.hideListeners.delete(fn)),
      now: Date.now,
      tabId: name,
    };
    const queue = createImportQueue({
      importPlaylist: (input) =>
        new Promise<ImportResult>((resolve) => {
          if (this.open) b.calls.push({ tab: name, ...input, resolve });
        }),
      libraryChanged: async () => {
        if (this.open) b.revalidations.push(name);
        return { ok: true, data: null };
      },
      newKey: () => `${name}-key-${String(++this.n).padStart(4, "0")}`,
      isOffline: opts.offline,
    });
    this.sync = createImportQueueSync(queue, env);
  }

  notify(k: string, v: string | null) {
    for (const other of this.b.tabs) {
      if (other === this || !other.open) continue;
      setTimeout(() => other.open && other.storageListeners.forEach((fn) => fn(k, v)), 0);
    }
  }

  wake() {
    for (const fn of this.wakeListeners) fn();
  }

  /** What clearLocalWork does on sign-out: memory first, then this browser's stored work. */
  signOut() {
    this.sync.detach();
    for (const k of [...this.b.data.keys()]) {
      if (!k.startsWith("afterimage:")) continue;
      this.b.data.delete(k);
      this.notify(k, null);
    }
  }

  get state() {
    return this.sync.getState();
  }
}

// Enough for a message or storage event to reach another tab and its answer to come back.
const flush = () => vi.advanceTimersByTimeAsync(20);
const sent = (b: FakeBrowser) => b.calls.map((c) => `${c.tab}:${c.providerPlaylistId}`);
const statuses = (t: Tab) => Object.fromEntries(Object.entries(t.state.items).map(([id, i]) => [id, i.status]));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 8, 9, 0, 0));
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetConnectivity();
  noteNavigation();
});

describe("import queue across reloads", () => {
  it("a reloaded page restores the queue and sends the import that was under way again first, with its own key", async () => {
    const b = new FakeBrowser();
    const t1 = b.open();
    t1.sync.enqueue("a", "A");
    t1.sync.enqueue("b", "B");
    t1.sync.enqueue("c", "C");
    await flush();
    expect(sent(b)).toEqual(["tab1:a"]);
    b.close(t1);

    const t2 = b.open();
    // Shown straight away, before the lock is even granted.
    expect(statuses(t2)).toEqual({ a: "importing", b: "queued", c: "queued" });
    await flush();
    expect(sent(b)).toEqual(["tab1:a", "tab2:a"]);
    expect(b.calls[1]!.idempotencyKey).toBe(b.calls[0]!.idempotencyKey);
    b.answer("a");
    b.answer("a");
    await flush();
    b.answer("b");
    await flush();
    b.answer("c");
    await flush();
    expect(sent(b)).toEqual(["tab1:a", "tab2:a", "tab2:b", "tab2:c"]);
    expect(statuses(t2)).toEqual({ a: "done", b: "done", c: "done" });
    expect(b.revalidations).toEqual(["tab2"]);
    // Finished: the lock is let go, and what's stored is just the outcome.
    expect(t2.sync.isLeading()).toBe(false);
    expect(JSON.parse(b.data.get(importQueueKey("tagA"))!)).toMatchObject({ queue: [], active: null, libraryDirty: false });
  });

  it("a run that added playlists before the reload still revalidates the library once at the end", async () => {
    const b = new FakeBrowser();
    const t1 = b.open();
    t1.sync.enqueue("a", "A");
    t1.sync.enqueue("b", "B");
    await flush();
    b.answer("a");
    await flush();
    expect(sent(b)).toEqual(["tab1:a", "tab1:b"]);
    b.close(t1);
    const t2 = b.open();
    await flush();
    b.answer("b", { ok: true, data: { id: "p-b", existing: true } });
    b.answer("b", { ok: true, data: { id: "p-b", existing: true } });
    await flush();
    expect(b.revalidations).toEqual(["tab2"]);
    expect(statuses(t2)).toEqual({ a: "done", b: "done" });
  });

  it("a rate-limit pause survives a reload and ends when it was going to", async () => {
    const b = new FakeBrowser();
    const t1 = b.open();
    t1.sync.enqueue("a", "A");
    await flush();
    b.answer("a", { ok: false, code: "provider_rate_limited", error: "Busy.", retryAfterSeconds: 60 });
    await flush();
    await vi.advanceTimersByTimeAsync(20_000);
    b.close(t1);
    const t2 = b.open();
    await flush();
    expect(t2.state.paused).not.toBeNull();
    await vi.advanceTimersByTimeAsync(39_000);
    expect(sent(b)).toEqual(["tab1:a"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent(b)).toEqual(["tab1:a", "tab2:a"]);
    expect(b.calls[1]!.idempotencyKey).toBe(b.calls[0]!.idempotencyKey);
  });

  it("an import the person stopped waiting for stays stopped after a reload, and the next one goes", async () => {
    const b = new FakeBrowser();
    const t1 = b.open();
    t1.sync.enqueue("a", "A");
    t1.sync.enqueue("b", "B");
    await flush();
    t1.sync.stop("a");
    await flush();
    b.close(t1);
    const t2 = b.open();
    await flush();
    expect(statuses(t2)).toEqual({ a: "stopped", b: "importing" });
    expect(sent(b)).toEqual(["tab1:a", "tab2:b"]);
  });

  it("never shows another person's queue, and removes it from the browser", async () => {
    const b = new FakeBrowser();
    const t1 = b.open("tagA");
    t1.sync.enqueue("a", "A");
    await flush();
    b.close(t1);
    const t2 = b.open("tagB");
    await flush();
    expect(t2.state.items).toEqual({});
    expect(b.data.has(importQueueKey("tagA"))).toBe(false);
    expect(sent(b)).toEqual(["tab1:a"]);
  });

  it("forgets finished rows after a while; a later visit starts clean", async () => {
    const b = new FakeBrowser();
    const t1 = b.open();
    t1.sync.enqueue("a", "A");
    await flush();
    b.answer("a");
    await flush();
    b.close(t1);
    expect(statuses(b.open())).toEqual({ a: "done" });
    vi.setSystemTime(Date.now() + FINISHED_TTL_MS + 1000);
    expect(b.open().state.items).toEqual({});
  });

  it("signing out clears the stored queue and this tab's memory, and a late answer writes nothing back", async () => {
    const b = new FakeBrowser();
    const t1 = b.open();
    const t2 = b.open();
    t1.sync.enqueue("a", "A");
    await flush();
    expect(statuses(t2)).toEqual({ a: "importing" });
    t1.signOut();
    await flush();
    expect(t1.state.items).toEqual({});
    expect(b.data.has(importQueueKey("tagA"))).toBe(false);
    // The other tab saw it go.
    expect(t2.state.items).toEqual({});
    b.answer("a");
    await flush();
    expect(b.data.has(importQueueKey("tagA"))).toBe(false);
    expect(t1.state.items).toEqual({});
  });

  it("waits while offline and carries on when the device is back online", async () => {
    let offline = false;
    const b = new FakeBrowser();
    const t1 = b.open("tagA", { offline: () => offline });
    offline = true;
    t1.sync.enqueue("a", "A");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent(b)).toEqual([]);
    expect(statuses(t1)).toEqual({ a: "queued" });
    offline = false;
    t1.wake();
    await flush();
    expect(sent(b)).toEqual(["tab1:a"]);
  });
});

describe.each([
  ["Web Locks", true],
  ["a lease in storage (no Web Locks)", false],
])("one tab at a time, with %s", (_label, withLocks) => {
  it("a second tab shows the queue and sends nothing; a press there is run by the first tab", async () => {
    const b = new FakeBrowser(withLocks);
    const t1 = b.open();
    const t2 = b.open();
    t1.sync.enqueue("a", "A");
    t1.sync.enqueue("b", "B");
    await flush();
    expect(statuses(t2)).toEqual({ a: "importing", b: "queued" });
    t2.sync.enqueue("c", "C");
    await flush();
    expect(statuses(t1)).toEqual({ a: "importing", b: "queued", c: "queued" });
    expect(statuses(t2)).toEqual({ a: "importing", b: "queued", c: "queued" });
    for (const id of ["a", "b", "c"]) {
      b.answer(id);
      await flush();
    }
    expect(sent(b)).toEqual(["tab1:a", "tab1:b", "tab1:c"]);
    expect(statuses(t2)).toEqual({ a: "done", b: "done", c: "done" });
    expect(b.revalidations).toEqual(["tab1"]);
  });

  it("when the tab running the queue dies, another open tab carries it on with the same keys", async () => {
    const b = new FakeBrowser(withLocks);
    const t1 = b.open();
    b.open(); // a second tab, idle
    t1.sync.enqueue("a", "A");
    t1.sync.enqueue("b", "B");
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent(b)).toEqual(["tab1:a"]);
    b.close(t1);
    // A lease has to run out first; a Web Lock goes with the page.
    await vi.advanceTimersByTimeAsync(withLocks ? 0 : LEASE_MS + 3000);
    expect(sent(b)).toEqual(["tab1:a", "tab2:a"]);
    expect(b.calls[1]!.idempotencyKey).toBe(b.calls[0]!.idempotencyKey);
    b.answer("a");
    b.answer("a");
    await flush();
    expect(sent(b)).toEqual(["tab1:a", "tab2:a", "tab2:b"]);
  });

  it("an idle tab that gets a press takes the queue on itself when no other tab is running it", async () => {
    const b = new FakeBrowser(withLocks);
    const t1 = b.open();
    const t2 = b.open();
    t1.sync.enqueue("a", "A");
    await flush();
    b.answer("a");
    await flush();
    expect(t1.sync.isLeading()).toBe(false);
    t2.sync.enqueue("b", "B");
    await flush();
    expect(sent(b)).toEqual(["tab1:a", "tab2:b"]);
    expect(statuses(t1)).toEqual({ a: "done", b: "importing" });
  });
});
