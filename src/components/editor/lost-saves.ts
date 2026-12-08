/*
  Bookkeeping for saves whose answer was lost (LostSave in editor.tsx).

  A lost save may or may not have gone through. Asking it again with the same key and request
  returns the server's first answer without saving twice, so it tells:
  - "went-through": the stored answer, with the version it made;
  - "refused": a definite no (the playlist had moved on, or it isn't there any more), so this save
    never applied;
  - "unknown": anything else (no answer, busy, a server error, rate limited, still running), which
    says nothing about the save: it stays a lost save, to be asked again later.
*/

export const LOST_ANSWER_CODES: ReadonlySet<string> = new Set(["network", "timeout", "in_progress", "offline"]);
/** Lost saves kept at most (all from the same version; only one of them can have gone through). */
export const MAX_LOST_SAVES = 4;

const REFUSED = new Set(["conflict", "not_found"]);

export type ReaskOutcome = "went-through" | "refused" | "unknown";

export function reaskOutcome(res: { ok: true; data: { version?: number } } | { ok: false; code?: string }): ReaskOutcome {
  if (res.ok) return res.data.version === undefined ? "unknown" : "went-through";
  return REFUSED.has(res.code ?? "") ? "refused" : "unknown";
}

/**
 * Adds a lost save. A retry of the same request has the same key: it replaces its earlier entry
 * instead of taking another slot, so it can't push out a different save that may have gone through.
 */
export function addLostSave<T extends { key: string }>(prev: readonly T[], entry: T): T[] {
  return [...prev.filter((l) => l.key !== entry.key), entry].slice(-MAX_LOST_SAVES);
}
