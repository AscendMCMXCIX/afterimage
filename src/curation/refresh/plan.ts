/*
  Refresh v2 (curation v2). A scheduled refresh keeps the playlist's identity: it uses the intent
  stored when the playlist was made (the person's controls included: years, exclusions, artist cap,
  explicit rule), so a refresh can never drift outside what was asked. Fixes from the v1 audit:
  stored exclusions and caps apply again; surviving tracks keep their order; new tracks take the
  removed tracks' places; nothing changes when there is nothing good to change to.
*/

import type { IntentProfile } from "../types";
import type { Scored } from "../rank/score";
import { applyConstraints, selectDiverse } from "../rank/select";

export interface CurrentItem {
  mbid: string;
  artistMbids: string[];
  locked: boolean;
  pinned: boolean;
}

export interface RefreshChange {
  kind: "removed" | "added";
  mbid: string;
  reason: string;
}

export interface RefreshPlan {
  /** New order of mbids. */
  order: string[];
  changes: RefreshChange[];
  /** True when nothing changed, with the reason in `explanation`. */
  unchanged: boolean;
  explanation: string[];
}

export interface RefreshOptions {
  /** Share of unlocked tracks to rotate each refresh (0..1). */
  rotation: number;
  /** Recordings used in this playlist recently, kept out for a while so refreshes feel fresh. */
  recentlyUsed: string[];
  targetMs: number;
  lengthOf: (mbid: string) => number;
}

const REASON: Record<string, string> = {
  "excluded-recording": "you removed or blocked it",
  "excluded-artist": "you excluded its artist",
  "avoided-genre": "it is in a genre this playlist avoids",
  "outside-years": "it is outside the years this playlist asks for",
  "unknown-year": "its release year is unknown and this playlist asks for specific years",
  vocals: "it has vocals and this playlist asks for instrumentals",
  "not-a-song": "it is an intro, interlude or skit rather than a song",
};

export function planRefresh(intent: IntentProfile, current: CurrentItem[], scoredCurrent: Map<string, Scored>, pool: Scored[], opts: RefreshOptions): RefreshPlan {
  const explanation: string[] = [];
  const changes: RefreshChange[] = [];
  const removed = new Set<string>();

  // 1. Tracks that no longer meet the stored request (locked tracks are the person's choice and stay).
  const known = current.map((c) => scoredCurrent.get(c.mbid)).filter((s): s is Scored => !!s);
  const { rejected } = applyConstraints(known, intent);
  for (const r of rejected) {
    const item = current.find((c) => c.mbid === r.mbid);
    if (!item || item.locked || item.pinned) continue;
    removed.add(r.mbid);
    changes.push({ kind: "removed", mbid: r.mbid, reason: `Removed because ${REASON[r.reason] ?? "it no longer fits"}.` });
  }
  // The artist cap from the stored request.
  const perArtist = new Map<string, number>();
  for (const c of current) {
    if (removed.has(c.mbid)) continue;
    const over = c.artistMbids.some((a) => (perArtist.get(a) ?? 0) >= intent.maxPerArtist);
    if (over && !c.locked && !c.pinned) {
      removed.add(c.mbid);
      changes.push({ kind: "removed", mbid: c.mbid, reason: "Removed to keep within the most tracks allowed per artist." });
      continue;
    }
    for (const a of c.artistMbids) perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
  }

  // 2. Fresh candidates: not already in the playlist, not used recently, within the stored constraints.
  const inPlaylist = new Set(current.map((c) => c.mbid));
  const recent = new Set(opts.recentlyUsed);
  const fresh = pool.filter((s) => !inPlaylist.has(s.candidate.recording.mbid) && !recent.has(s.candidate.recording.mbid));
  const rotatable = current.filter((c) => !c.locked && !c.pinned && !removed.has(c.mbid));
  const rotateCount = Math.round(rotatable.length * Math.min(1, Math.max(0, opts.rotation)));
  const minUseful = Math.max(2, Math.ceil(current.length * 0.1));
  // Only fresh tracks that could actually go in count: an artist already at the cap can't add more
  // (counting recordings alone let a refresh remove tracks it then could not replace).
  const usableFresh = usableUnderCap(fresh, perArtist, intent.maxPerArtist);

  if (usableFresh < minUseful && rotateCount > 0) {
    explanation.push("No change this time: there were not enough good new tracks that fit this playlist, so it was left as it is rather than filled with weaker picks.");
    if (!removed.size) return { order: current.map((c) => c.mbid), changes: [], unchanged: true, explanation };
  }

  // 3. Rotate the weakest unlocked tracks (lowest score under the stored intent).
  const rotated: { mbid: string; score: number }[] = [];
  if (usableFresh >= minUseful) {
    const weakest = rotatable
      .map((c) => ({ c, score: scoredCurrent.get(c.mbid)?.score ?? 0 }))
      .sort((a, b) => a.score - b.score)
      .slice(0, Math.min(rotateCount, usableFresh));
    for (const { c, score } of weakest) {
      removed.add(c.mbid);
      rotated.push({ mbid: c.mbid, score });
    }
  }

  // 4. Fill the freed time from the fresh pool, keeping the artist cap across the whole playlist.
  const keptItems = current.filter((c) => !removed.has(c.mbid));
  const keptMs = keptItems.reduce((s, c) => s + opts.lengthOf(c.mbid), 0);
  const capIntent: IntentProfile = { ...intent };
  const keptScored = keptItems.map((c) => scoredCurrent.get(c.mbid)).filter((s): s is Scored => !!s);
  const { picked } = selectDiverse(fresh, capIntent, { targetMs: Math.max(keptMs, opts.targetMs), diversity: 0.6, required: keptScored });
  const keptIds = new Set(keptItems.map((c) => c.mbid));
  const added = picked.filter((p) => !keptIds.has(p.candidate.recording.mbid));
  // A rotation must not shrink the playlist: if the new picks fall short of the target length,
  // the strongest of the rotated-out tracks go back in their places.
  let totalMs = keptMs + added.reduce((t, a) => t + (a.candidate.recording.lengthMs ?? opts.lengthOf(a.candidate.recording.mbid)), 0);
  const capCount = new Map<string, number>();
  for (const c of keptItems) for (const a of c.artistMbids) capCount.set(a, (capCount.get(a) ?? 0) + 1);
  for (const a of added) for (const ar of a.candidate.recording.artists) capCount.set(ar.mbid, (capCount.get(ar.mbid) ?? 0) + 1);
  for (const r of rotated.slice().sort((a, b) => b.score - a.score)) {
    const artists = current.find((c) => c.mbid === r.mbid)?.artistMbids ?? [];
    // Never put one back if a new pick by the same artist has taken its place under the cap.
    if (totalMs >= opts.targetMs * 0.97 || artists.some((a) => (capCount.get(a) ?? 0) >= intent.maxPerArtist)) {
      changes.push({ kind: "removed", mbid: r.mbid, reason: "Rotated out to make room for something new." });
      continue;
    }
    removed.delete(r.mbid);
    for (const a of artists) capCount.set(a, (capCount.get(a) ?? 0) + 1);
    totalMs += opts.lengthOf(r.mbid);
  }
  for (const a of added) changes.push({ kind: "added", mbid: a.candidate.recording.mbid, reason: a.reasons[0] ? `Added: ${a.reasons[0]}.` : "Added: fits this playlist." });

  // 5. Order: survivors keep their places; new tracks fill the removed places, then the end.
  const queue = added.map((a) => a.candidate.recording.mbid);
  const order: string[] = [];
  for (const c of current) {
    if (!removed.has(c.mbid)) order.push(c.mbid);
    else if (queue.length) order.push(queue.shift()!);
  }
  order.push(...queue);

  if (!changes.length) {
    explanation.push("No change this time: every track still fits and nothing better was found.");
    return { order: current.map((c) => c.mbid), changes: [], unchanged: true, explanation };
  }
  const nRemoved = changes.filter((c) => c.kind === "removed").length;
  explanation.push(`Refreshed: ${nRemoved} out, ${added.length} in. Tracks that stayed kept their places.`);
  return { order, changes, unchanged: false, explanation };
}

/** How many fresh recordings could join, given the per-artist counts already in the playlist. */
function usableUnderCap(fresh: Scored[], already: Map<string, number>, cap: number): number {
  const per = new Map(already);
  let n = 0;
  for (const s of fresh) {
    const artists = s.candidate.recording.artists.map((a) => a.mbid);
    if (artists.some((a) => (per.get(a) ?? 0) >= cap)) continue;
    for (const a of artists) per.set(a, (per.get(a) ?? 0) + 1);
    n++;
  }
  return n;
}
