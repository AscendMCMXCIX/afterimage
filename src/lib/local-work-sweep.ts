import { PENDING_GENERATION_KEY } from "./local-work";
import { IMPORT_QUEUE_PREFIX, decodeImportQueue, importQueueKey, importQueueOwnerOf } from "./import-queue-storage";

/*
  On every page load of the app (src/components/shell/app-shell.tsx), what this browser keeps in
  localStorage (src/lib/local-work.ts) is tidied, so that nothing outlives what the cookies page
  promises even when nobody opens the Import or Create page again:

  - signed out (a session that expired, or ended on another device): every import queue and the
    pending generation are removed;
  - signed in: another person's import queue or pending generation is removed, and this person's
    queue is removed once it is too old to be restored (QUEUE_TTL_MS).

  Session storage (an unsaved draft in this tab) is left alone: a guest's draft lives there.
  Browser-only, synchronous, never throws.
*/
export function sweepLocalWork(owner: string | null, now = Date.now(), storage: Storage | null = safeLocalStorage()): void {
  if (!storage) return;
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (!key?.startsWith(IMPORT_QUEUE_PREFIX)) continue;
      const of = importQueueOwnerOf(key);
      if (owner === null || of !== owner) storage.removeItem(key);
    }
    if (owner !== null) {
      const mine = importQueueKey(owner);
      const raw = storage.getItem(mine);
      if (raw !== null && decodeImportQueue(raw, now) === null) storage.removeItem(mine);
    }
    const pending = storage.getItem(PENDING_GENERATION_KEY);
    if (pending !== null && (owner === null || pendingOwner(pending) !== owner)) storage.removeItem(PENDING_GENERATION_KEY);
  } catch {
    // Storage unavailable or blocked: nothing to tidy.
  }
}

function pendingOwner(raw: string): string | null {
  try {
    const p = JSON.parse(raw) as { owner?: unknown } | null;
    return p && typeof p.owner === "string" ? p.owner : null;
  } catch {
    return null;
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
