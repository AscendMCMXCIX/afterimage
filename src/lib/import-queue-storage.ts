import { LOCAL_WORK_PREFIX } from "./local-work";
import type { ImportItem, ImportQueueSnapshot, ImportStatus } from "./import-queue";

/*
  How the Import page's queue is kept in this browser's localStorage between page loads, so a
  reload, a Home Screen app that iOS closed in the background, or a tab restored later carries on
  with the same imports and the same idempotency keys (src/lib/import-queue-sync.ts).

  - localStorage, not sessionStorage: iOS drops a Home Screen app's sessionStorage when it closes it.
  - One entry per signed-in person, under a tag the server derives from the account (an HMAC, not
    reversible to the account id; src/server/crypto.ts → localWorkOwner). Another person's entry
    is never read, and is removed when someone else's queue is opened in this browser.
  - Holds the playlists' Spotify ids and names, each row's key, status and outcome, the order, and
    a pause's end. No tokens, nothing about the account.
  - Signing out clears it, in every open tab (src/lib/local-work.ts).
  - Old state goes: the whole queue after QUEUE_TTL_MS without a change (inside the server's day
    of idempotency keys, src/server/retention.ts), a finished row FINISHED_TTL_MS after it ended.
    Every page load removes a queue that is too old, another person's, or any at all when signed
    out (src/lib/local-work-sweep.ts).

  Anything that doesn't read as a queue this version wrote is ignored. Browser-safe, no imports
  beyond types and the shared prefix (it is read on every page, src/components/playlist/import-queue-resume.tsx).
*/

export const IMPORT_QUEUE_PREFIX = `${LOCAL_WORK_PREFIX}import-queue:`;
export const QUEUE_TTL_MS = 12 * 60 * 60_000;
export const FINISHED_TTL_MS = 30 * 60_000;

export const importQueueKey = (owner: string) => `${IMPORT_QUEUE_PREFIX}${owner}`;

/** Something is still to do: an import under way or waiting, a pause, or the revalidation after a run. */
export function hasPendingWork(s: Pick<ImportQueueSnapshot, "active" | "queue" | "paused" | "libraryDirty">): boolean {
  return s.active !== null || s.queue.length > 0 || s.paused !== null || s.libraryDirty;
}

/** The owner tag an entry belongs to (its own key or its lease's), or null for other keys. */
export function importQueueOwnerOf(key: string): string | null {
  if (!key.startsWith(IMPORT_QUEUE_PREFIX)) return null;
  return key.slice(IMPORT_QUEUE_PREFIX.length).split(":")[0] || null;
}

interface Stored extends ImportQueueSnapshot {
  v: 1;
  savedAt: number;
}

export function encodeImportQueue(snap: ImportQueueSnapshot, now: number): string {
  const stored: Stored = { v: 1, savedAt: now, ...snap };
  return JSON.stringify(stored);
}

const STATUSES: ReadonlySet<ImportStatus> = new Set(["queued", "importing", "stopped", "done", "failed"]);
const FINISHED: ReadonlySet<ImportStatus> = new Set(["stopped", "done", "failed"]);
const KEY = /^[A-Za-z0-9-]{8,64}$/;
const ID = /^[A-Za-z0-9_-]{1,80}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isStr = (v: unknown, max = 2000): v is string => typeof v === "string" && v.length <= max;

/**
 * A path on this site: starts with one "/", and has no backslash, whitespace or control
 * character, since browsers read "/\\host" or "/<tab>/host" as "//host", another site.
 */
export function isSitePath(href: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /^\/(?![/\\])/.test(href) && !/[\\\s\u0000-\u001f\u007f]/.test(href);
}

function readError(v: unknown): ImportItem["error"] | undefined {
  if (v === null) return null;
  if (!isObject(v) || !isStr(v.kind, 40) || !isStr(v.code, 80) || !isStr(v.title) || !isStr(v.message) || typeof v.retryable !== "boolean") return undefined;
  let fix: { label: string; href: string; reload?: boolean } | undefined;
  if (v.fix !== undefined) {
    // Only a link within this site (never javascript: or another origin).
    if (!isObject(v.fix) || !isStr(v.fix.label, 200) || !isStr(v.fix.href) || !isSitePath(v.fix.href)) return undefined;
    fix = { label: v.fix.label, href: v.fix.href, ...(v.fix.reload === true ? { reload: true } : {}) };
  }
  return {
    kind: v.kind as NonNullable<ImportItem["error"]>["kind"],
    code: v.code,
    title: v.title,
    message: v.message,
    retryable: v.retryable,
    ...(fix ? { fix } : {}),
    ...(isStr(v.reference, 80) ? { reference: v.reference } : {}),
    ...(isTime(v.retryAfterSeconds) ? { retryAfterSeconds: v.retryAfterSeconds } : {}),
  };
}

function readItem(id: string, v: unknown): ImportItem | null {
  if (!isObject(v) || v.providerPlaylistId !== id || !ID.test(id) || !isStr(v.name, 500) || !isStr(v.key) || !KEY.test(v.key)) return null;
  if (!STATUSES.has(v.status as ImportStatus) || !isTime(v.updatedAt)) return null;
  const result = v.result === null ? null : isObject(v.result) && isStr(v.result.id, 80) && typeof v.result.existing === "boolean" ? { id: v.result.id, existing: v.result.existing } : undefined;
  const error = readError(v.error);
  if (result === undefined || error === undefined) return null;
  return { providerPlaylistId: id, name: v.name, key: v.key, status: v.status as ImportStatus, slow: false, retries: 0, result, error, updatedAt: v.updatedAt };
}

/**
 * Reads a stored queue, or null when there's none worth restoring: missing, unreadable, from
 * another version, or older than QUEUE_TTL_MS. Finished rows older than FINISHED_TTL_MS are left out.
 */
export function decodeImportQueue(raw: string | null, now: number): ImportQueueSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(parsed) || parsed.v !== 1 || !isTime(parsed.savedAt) || now - parsed.savedAt > QUEUE_TTL_MS || parsed.savedAt - now > 60_000) return null;
  if (!isObject(parsed.items) || !Array.isArray(parsed.queue) || !Array.isArray(parsed.batch)) return null;
  const active = typeof parsed.active === "string" ? parsed.active : null;
  const items: Record<string, ImportItem> = {};
  for (const [id, value] of Object.entries(parsed.items)) {
    const item = readItem(id, value);
    if (!item) return null;
    // A row that ended a while ago has done its job (the page itself shows what's in the library).
    if (FINISHED.has(item.status) && id !== active && now - item.updatedAt > FINISHED_TTL_MS) continue;
    items[id] = item;
  }
  const ids = (list: unknown[]) => [...new Set(list.filter((id): id is string => typeof id === "string" && id in items))];
  const listed = ids(parsed.queue).filter((id) => items[id]!.status === "queued");
  // A queued row is always in the queue (it would otherwise wait forever).
  const queue = [...listed, ...Object.keys(items).filter((id) => items[id]!.status === "queued" && !listed.includes(id))];
  const batch = ids(parsed.batch);
  const pausedRaw = parsed.paused;
  const paused = isObject(pausedRaw) && isTime(pausedRaw.at) && isTime(pausedRaw.until) && pausedRaw.until >= pausedRaw.at && pausedRaw.until - pausedRaw.at <= 600_000 ? { at: pausedRaw.at, until: pausedRaw.until } : null;
  const snap: ImportQueueSnapshot = { items, queue, batch, active: active !== null && active in items ? active : null, paused, libraryDirty: parsed.libraryDirty === true };
  if (Object.keys(items).length === 0 && !snap.libraryDirty) return null;
  return snap;
}
