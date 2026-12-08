import { newIdempotencyKey } from "./call-action";
import type { ImportQueue, ImportQueueSnapshot } from "./import-queue";
import { decodeImportQueue, encodeImportQueue, hasPendingWork, importQueueKey, importQueueOwnerOf } from "./import-queue-storage";

/*
  Keeps the Import page's queue (src/lib/import-queue.ts) going across reloads, navigation, iOS
  suspending the page or closing a Home Screen app, and several open tabs. Browser-only; the
  browser's parts come in through SyncEnv, so the tests can run several "tabs" side by side.

  - Stored in localStorage for the signed-in person (src/lib/import-queue-storage.ts) after every
    change made by the tab running it. A page that opens with unfinished work stored carries it on
    with the same keys: an import that was under way is sent again first and the server answers
    with its result, or that it is still running (src/server/idempotency.ts).
  - One tab runs the queue at a time: the one holding the queue's Web Lock (navigator.locks), or,
    where there are none, a lease in localStorage it renews every few seconds. It holds the lead
    only while there is work, then lets go. Other tabs show the stored state (storage events) and
    wait for the lock, so the next one carries on if the running tab closes. A press in a tab that
    isn't running the queue is sent to the one that is (BroadcastChannel); if none is, that tab
    takes the lead itself. The idempotency keys would stop a double import anyway; this stops the
    double request.
  - Carries on when the page is shown again (pageshow, from the back/forward cache), comes back
    into view (visibilitychange) or the device comes back online.
  - Signing out (src/lib/local-work.ts) detaches it: memory and storage are cleared in every tab.
*/

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface LocksLike {
  request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, callback: (lock: unknown) => unknown): Promise<unknown>;
}

export interface ChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface SyncEnv {
  storage: StorageLike;
  /** navigator.locks, or null where there are none (a lease in storage instead). */
  locks: LocksLike | null;
  openChannel: (() => ChannelLike) | null;
  /** Another tab changed this storage (key null: cleared). */
  onStorage(fn: (key: string | null, newValue: string | null) => void): () => void;
  /** Shown again (pageshow), back in view, or back online. */
  onWake(fn: () => void): () => void;
  /** The page is leaving: unloading, or going into the back/forward cache (`persisted`). */
  onHide(fn: (persisted: boolean) => void): () => void;
  now(): number;
  /** This page load's own id (for the lease and messages). */
  tabId: string;
}

/** How long a lease lasts without being renewed, and how often it is renewed or tried for. */
export const LEASE_MS = 10_000;
export const LEASE_RENEW_MS = 3000;
/** How long a press sent to the running tab waits to hear it was done. */
export const ACK_MS = 1500;

type Command = { name: "enqueue"; args: [string, string] } | { name: "retry" | "remove" | "stop"; args: [string] } | { name: "resume" | "cancelQueued"; args: [] };

interface Leadership {
  tryAcquire(): Promise<void>;
  /** Waits for the lead (once; again while waiting does nothing). */
  acquire(): void;
  release(): void;
  /** Checks a lease is still this tab's (after the page was suspended). */
  check(): void;
  dispose(): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function webLocksLeadership(locks: LocksLike, name: string, onGranted: () => void): Leadership {
  let release: (() => void) | null = null;
  let waiting: AbortController | null = null;
  let disposed = false;
  // Called inside the lock's callback: holds the lock until released.
  const grant = (): Promise<void> => {
    const held = new Promise<void>((r) => (release = () => ((release = null), r())));
    onGranted();
    return held;
  };
  return {
    tryAcquire() {
      if (release || disposed) return Promise.resolve();
      return new Promise<void>((resolve) => {
        locks
          .request(name, { ifAvailable: true }, (lock) => {
            if (!lock || disposed || release) return resolve();
            const held = grant();
            resolve();
            return held;
          })
          .catch(() => resolve());
      });
    },
    acquire() {
      if (release || waiting || disposed) return;
      const ctrl = new AbortController();
      waiting = ctrl;
      locks
        .request(name, { signal: ctrl.signal }, () => {
          if (waiting === ctrl) waiting = null;
          if (disposed || release) return;
          return grant();
        })
        .catch(() => {
          if (waiting === ctrl) waiting = null;
        });
    },
    release: () => release?.(),
    check: () => {},
    dispose() {
      disposed = true;
      waiting?.abort();
      waiting = null;
      release?.();
    },
  };
}

function leaseLeadership(env: SyncEnv, key: string, onGranted: () => void, onLost: () => void): Leadership {
  let held = false;
  let renewTimer: ReturnType<typeof setInterval> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  const read = (): { tab: string; until: number } | null => {
    try {
      const v: unknown = JSON.parse(env.storage.getItem(key) ?? "null");
      return isObject(v) && typeof v.tab === "string" && typeof v.until === "number" ? { tab: v.tab, until: v.until } : null;
    } catch {
      return null;
    }
  };
  const write = () => env.storage.setItem(key, JSON.stringify({ tab: env.tabId, until: env.now() + LEASE_MS }));
  const stopPoll = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };
  const stopRenew = () => {
    if (renewTimer) clearInterval(renewTimer);
    renewTimer = null;
  };
  function take(): boolean {
    if (held) return true;
    if (disposed) return false;
    const current = read();
    if (current && current.tab !== env.tabId && current.until > env.now()) return false;
    try {
      write();
    } catch {
      return false;
    }
    if (read()?.tab !== env.tabId) return false;
    held = true;
    stopPoll();
    renewTimer = setInterval(renew, LEASE_RENEW_MS);
    onGranted();
    return true;
  }
  function renew() {
    if (!held) return;
    if (read()?.tab !== env.tabId) {
      held = false;
      stopRenew();
      onLost();
      return;
    }
    try {
      write();
    } catch {
      // Storage full: the lease runs out and another tab may carry on.
    }
  }
  function release() {
    if (!held) return;
    held = false;
    stopRenew();
    try {
      if (read()?.tab === env.tabId) env.storage.removeItem(key);
    } catch {
      // Nothing to give back.
    }
  }
  return {
    async tryAcquire() {
      take();
    },
    acquire() {
      if (held || pollTimer || disposed || take()) return;
      pollTimer = setInterval(take, LEASE_RENEW_MS);
    },
    release,
    check: renew,
    dispose() {
      disposed = true;
      stopPoll();
      release();
    },
  };
}

function isCommand(v: unknown): v is Command {
  if (!isObject(v) || !Array.isArray(v.args) || !v.args.every((a) => typeof a === "string" && a.length <= 500)) return false;
  const n = v.args.length;
  switch (v.name) {
    case "enqueue":
      return n === 2;
    case "retry":
    case "remove":
    case "stop":
      return n === 1;
    case "resume":
    case "cancelQueued":
      return n === 0;
    default:
      return false;
  }
}

export function createImportQueueSync(queue: ImportQueue, env: SyncEnv | null) {
  let owner: string | null = null;
  let leading = false;
  let leadership: Leadership | null = null;
  let channel: ChannelLike | null = null;
  let cleanups: (() => void)[] = [];
  let chain: Promise<void> = Promise.resolve();
  let pendingCommands = 0;
  let releaseQueued = false;
  // Work pressed before attach is kept when this tab takes the lead, instead of the stored queue.
  let keepLocal = false;
  let seq = 0;
  const leaderWaiters: (() => void)[] = [];
  const acks = new Map<string, () => void>();

  const key = () => importQueueKey(owner!);

  function load(): ImportQueueSnapshot | null {
    if (!env || !owner) return null;
    try {
      return decodeImportQueue(env.storage.getItem(key()), env.now());
    } catch {
      return null;
    }
  }

  function persist() {
    if (!env || !owner || !leading) return;
    try {
      const snap = queue.snapshot();
      if (Object.keys(snap.items).length === 0 && !hasPendingWork(snap)) env.storage.removeItem(key());
      else env.storage.setItem(key(), encodeImportQueue(snap, env.now()));
    } catch {
      // Storage full or blocked: the queue carries on in this page.
    }
  }

  function stepDown() {
    if (!leading) return;
    persist();
    leading = false;
    queue.setLeading(false);
    leadership?.release();
  }

  if (env) {
    queue.subscribe(() => {
      if (!leading) return;
      persist();
      if (!queue.busy() && !releaseQueued) {
        releaseQueued = true;
        queueMicrotask(() => {
          releaseQueued = false;
          if (leading && !queue.busy() && pendingCommands === 0) stepDown();
        });
      }
    });
  }

  function becomeLeader() {
    if (!owner) return leadership?.release();
    leading = true;
    queue.setLeading(true);
    if (keepLocal) {
      keepLocal = false;
      queue.wake();
    } else queue.adopt(load(), "lead");
    persist();
    for (const w of leaderWaiters.splice(0)) w();
    if (!queue.busy() && pendingCommands === 0) queueMicrotask(() => leading && !queue.busy() && pendingCommands === 0 && stepDown());
  }

  function lostLead() {
    leading = false;
    queue.setLeading(false);
    mirror();
  }

  /** Shows the stored state, and waits to carry it on if there is work in it. */
  function mirror() {
    if (keepLocal) return;
    const snap = load();
    queue.adopt(snap, "mirror");
    if (snap && hasPendingWork(snap)) leadership?.acquire();
  }

  function onStorage(changed: string | null, value: string | null) {
    if (!env || !owner || (changed !== null && changed !== key())) return;
    if (leading) {
      // Removed by another tab: signed out there, or someone else's queue opened in this browser.
      if (value === null) {
        leading = false;
        queue.setLeading(false);
        leadership?.release();
        queue.reset();
      }
      return;
    }
    if (keepLocal) return;
    const snap = changed === null ? null : decodeImportQueue(value, env.now());
    queue.adopt(snap, "mirror");
    if (snap && hasPendingWork(snap)) leadership?.acquire();
  }

  function wake() {
    if (!owner) return;
    leadership?.check();
    if (leading) queue.wake();
    else mirror();
  }

  function onHide(persisted: boolean) {
    if (!leading) return;
    persist();
    // Into the back/forward cache, or a lease about to go stale: let another tab carry on now
    // (this one takes the lead again when it's shown, `wake`).
    if (persisted || !env?.locks) stepDown();
  }

  function apply(c: Command) {
    switch (c.name) {
      case "enqueue":
        return queue.enqueue(c.args[0], c.args[1]);
      case "retry":
        return queue.retry(c.args[0]);
      case "remove":
        return queue.remove(c.args[0]);
      case "stop":
        return queue.stop(c.args[0]);
      case "resume":
        return queue.resume();
      case "cancelQueued":
        return queue.cancelQueued();
    }
  }

  function forward(c: Command): Promise<boolean> {
    if (!channel || !env) return Promise.resolve(false);
    const id = `${env.tabId}:${++seq}`;
    const ch = channel;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        acks.delete(id);
        resolve(false);
      }, ACK_MS);
      acks.set(id, () => {
        clearTimeout(timer);
        acks.delete(id);
        resolve(true);
      });
      try {
        ch.postMessage({ t: "import-queue", kind: "command", owner, id, command: c });
      } catch {
        clearTimeout(timer);
        acks.delete(id);
        resolve(false);
      }
    });
  }

  async function runCommand(c: Command) {
    if (!owner || leading) return apply(c);
    await leadership?.tryAcquire();
    if (!owner || leading) return apply(c);
    if (await forward(c)) return;
    if (!owner || leading) return apply(c);
    // Nobody answered: wait for the lead, then do it here (a repeat is harmless: each press is idempotent).
    const mine = owner;
    await new Promise<void>((resolve) => {
      leaderWaiters.push(resolve);
      leadership?.acquire();
    });
    if (owner === mine && leading) apply(c);
  }

  function command(c: Command) {
    if (!env || !owner || (leading && pendingCommands === 0)) return apply(c);
    pendingCommands++;
    chain = chain
      .then(() => runCommand(c))
      .catch(() => {})
      .finally(() => {
        pendingCommands--;
        if (leading && !queue.busy() && pendingCommands === 0) stepDown();
      });
  }

  function onMessage(data: unknown) {
    if (!isObject(data) || data.t !== "import-queue" || !owner || data.owner !== owner || typeof data.id !== "string") return;
    const id = data.id;
    if (data.kind === "ack") return acks.get(id)?.();
    if (data.kind !== "command" || !isCommand(data.command)) return;
    const c = data.command;
    const done = () => {
      apply(c);
      try {
        channel?.postMessage({ t: "import-queue", kind: "ack", owner, id });
      } catch {
        // The sender carries on by itself when no answer comes.
      }
    };
    if (leading) return done();
    const mine = owner;
    void leadership?.tryAcquire().then(() => {
      if (leading && owner === mine) done();
    });
  }

  /** Ties the queue to the signed-in person (the tag from src/server/crypto.ts → localWorkOwner) and restores what is stored for them. */
  function attach(next: string) {
    if (!env || !next) return;
    if (owner === next) return wake();
    if (owner) detach();
    owner = next;
    // Another person's queue in this browser is removed, never shown.
    try {
      for (let i = env.storage.length - 1; i >= 0; i--) {
        const k = env.storage.key(i);
        const of = k ? importQueueOwnerOf(k) : null;
        if (k && of !== null && of !== next) env.storage.removeItem(k);
      }
    } catch {
      // Storage unavailable: nothing of anyone's is restored.
    }
    const lockName = importQueueKey(next);
    leadership = env.locks ? webLocksLeadership(env.locks, lockName, becomeLeader) : leaseLeadership(env, `${lockName}:lease`, becomeLeader, lostLead);
    try {
      channel = env.openChannel?.() ?? null;
      if (channel) channel.onmessage = (e) => onMessage(e.data);
    } catch {
      channel = null;
    }
    cleanups = [env.onStorage(onStorage), env.onWake(wake), env.onHide(onHide)];
    const local = queue.busy();
    queue.setLeading(false);
    if (local) {
      keepLocal = true;
      leadership.acquire();
    } else mirror();
  }

  /** Forgets the person's queue in this tab (signed out): nothing more is sent or stored. */
  function detach() {
    if (!owner) return;
    owner = null;
    leading = false;
    keepLocal = false;
    for (const c of cleanups.splice(0)) c();
    try {
      channel?.close();
    } catch {
      // Already closed.
    }
    channel = null;
    leadership?.dispose();
    leadership = null;
    for (const w of leaderWaiters.splice(0)) w();
    queue.setLeading(false);
    queue.reset();
    queue.setLeading(true);
  }

  return {
    getState: queue.getState,
    subscribe: queue.subscribe,
    enqueue: (providerPlaylistId: string, name: string) => command({ name: "enqueue", args: [providerPlaylistId, name] }),
    retry: (providerPlaylistId: string) => command({ name: "retry", args: [providerPlaylistId] }),
    remove: (providerPlaylistId: string) => command({ name: "remove", args: [providerPlaylistId] }),
    stop: (providerPlaylistId: string) => command({ name: "stop", args: [providerPlaylistId] }),
    resume: () => command({ name: "resume", args: [] }),
    cancelQueued: () => command({ name: "cancelQueued", args: [] }),
    attach,
    detach,
    /** The owner tag the queue is kept under in this tab, or null. */
    currentOwner: () => owner,
    /** This tab is the one running the queue. */
    isLeading: () => leading,
  };
}

export type SyncedImportQueue = ReturnType<typeof createImportQueueSync>;

/** The real browser's parts, or null on the server or where localStorage can't be used. */
export function browserSyncEnv(): SyncEnv | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  let storage: Storage;
  try {
    storage = window.localStorage;
    storage.setItem("afterimage:probe", "1");
    storage.removeItem("afterimage:probe");
  } catch {
    return null;
  }
  const locks = typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function" ? (navigator.locks as unknown as LocksLike) : null;
  return {
    storage,
    locks,
    openChannel: typeof BroadcastChannel === "undefined" ? null : () => new BroadcastChannel("afterimage-import-queue") as unknown as ChannelLike,
    onStorage(fn) {
      const handler = (e: StorageEvent) => {
        if (e.storageArea === storage) fn(e.key, e.newValue);
      };
      window.addEventListener("storage", handler);
      return () => window.removeEventListener("storage", handler);
    },
    onWake(fn) {
      const visible = () => {
        if (document.visibilityState === "visible") fn();
      };
      window.addEventListener("pageshow", fn);
      window.addEventListener("online", fn);
      document.addEventListener("visibilitychange", visible);
      return () => {
        window.removeEventListener("pageshow", fn);
        window.removeEventListener("online", fn);
        document.removeEventListener("visibilitychange", visible);
      };
    },
    onHide(fn) {
      const handler = (e: PageTransitionEvent) => fn(e.persisted);
      window.addEventListener("pagehide", handler);
      return () => window.removeEventListener("pagehide", handler);
    },
    now: Date.now,
    tabId: newIdempotencyKey(),
  };
}
