import type { GenerationSummary, IdentityProfile, PlaylistItem, Track } from "@/lib/playlist-types";
import { genreById, profileSimilarity } from "./genres";
import { features } from "./features";
import { type Intent, normaliseWeights, stdDev } from "./intent";
import { type Candidate, type Feedback, type ScoredCandidate, NO_FEEDBACK, dedupe, isExcluded, scoreCandidate, selectTracks } from "./select";
import { sequence, sequenceMetrics, transitionCost } from "./sequence";
import { rng } from "./random";
import { songKey, trackKey } from "./track-text";

/* ---------------------------------------------------------------- identity ---- */

export function buildIdentity(items: PlaylistItem[], intent: Intent | null): IdentityProfile {
  const genreCount: Record<string, number> = {};
  for (const i of items) for (const g of i.track.genres) genreCount[g] = (genreCount[g] ?? 0) + 1 / i.track.genres.length;
  // Blend the intent's own genres in, so the identity is what was asked for, not only what was found.
  if (intent) for (const [g, w] of Object.entries(intent.genres)) genreCount[g] = (genreCount[g] ?? 0) + w * Math.max(4, items.length * 0.4);
  const energies = items.map((i) => features(i.track).energy);
  const years = items.map((i) => i.track.album.releaseYear).filter((y): y is number => y !== null).sort((a, b) => a - b);
  const artistFreq = new Map<string, { id: string; name: string; n: number }>();
  for (const i of items) {
    const a = i.track.artists[0];
    if (!a) continue;
    const e = artistFreq.get(a.id) ?? { id: a.id, name: a.name, n: 0 };
    e.n++;
    artistFreq.set(a.id, e);
  }
  const anchors = [...(intent?.anchorArtists ?? [])];
  for (const a of [...artistFreq.values()].sort((x, y) => y.n - x.n)) if (anchors.length < 12 && !anchors.some((b) => b.id === a.id)) anchors.push({ id: a.id, name: a.name });
  const vocalAvg = items.length ? items.reduce((s, i) => s + features(i.track).vocal, 0) / items.length : 0.6;
  return {
    genres: normaliseWeights(genreCount, 8),
    anchorArtists: anchors.slice(0, 12),
    energy: { mean: energies.length ? energies.reduce((s, e) => s + e, 0) / energies.length : 3, spread: Math.max(0.5, stdDev(energies)) },
    years: { median: years.length ? years[Math.floor(years.length / 2)]! : null, from: intent?.years.from ?? null, to: intent?.years.to ?? null },
    explicitShare: items.length ? items.filter((i) => i.track.explicit).length / items.length : 0,
    vocals: intent?.vocals ?? (vocalAvg < 0.25 ? "instrumental" : "any"),
    avgDurationMs: items.length ? Math.round(items.reduce((s, i) => s + i.track.durationMs, 0) / items.length) : 210_000,
    createdAt: new Date().toISOString(),
    version: 1,
  };
}

/** How closely a set of tracks matches an identity's genre mix, 0..1 (drift guard). */
export function identityFit(items: PlaylistItem[], identity: IdentityProfile): number {
  const withGenres = items.filter((i) => i.track.genres.length);
  if (withGenres.length === 0) return 1;
  return withGenres.reduce((s, i) => s + profileSimilarity(i.track.genres, identity.genres), 0) / withGenres.length;
}

/* ---------------------------------------------------------------- generation ---- */

export interface GenerateInput {
  intent: Intent;
  candidates: Candidate[];
  targetDurationMs: number;
  seed: number;
  feedback?: Feedback;
}

export interface GenerateOutput {
  items: PlaylistItem[];
  pool: ScoredCandidate[];
  summary: GenerationSummary;
  identity: IdentityProfile;
}

export function generate(input: GenerateInput): GenerateOutput {
  const { intent, targetDurationMs, seed } = input;
  const required: PlaylistItem[] = [];
  const seen = new Set<string>();
  for (const t of intent.requiredTracks) {
    const k = songKey(t.title, t.artists[0]?.name ?? "");
    if (seen.has(k)) continue;
    seen.add(k);
    required.push({ track: t, locked: true, pinned: false, reason: "You chose this track." });
  }
  const sel = selectTracks(input.candidates, intent, { targetDurationMs, seed, feedback: input.feedback, keep: required });
  const items: PlaylistItem[] = [...required, ...sel.chosen.map((c) => ({ track: c.track, locked: false, pinned: false, reason: c.reason }))];
  const ordered = sequence(items, { seed });
  const identity = buildIdentity(ordered, intent);
  const notes = [...intent.notes, ...sel.notes];
  if (required.length > 0) notes.push(`${required.length} reference track${required.length === 1 ? " is" : "s are"} included and locked.`);
  return { items: ordered, pool: sel.pool, identity, summary: summarise(ordered, targetDurationMs, notes) };
}

export const STANDARD_LIMITATIONS: readonly string[] = [
  "Energy and mood are estimated from genres and track titles. AFTERIMAGE does not analyse audio.",
  "AFTERIMAGE does not use your listening history, so it cannot tell which songs you already know.",
];

export function summarise(items: PlaylistItem[], targetDurationMs: number, notes: string[] = []): GenerationSummary {
  const genreCount: Record<string, number> = {};
  for (const i of items) for (const g of i.track.genres) genreCount[g] = (genreCount[g] ?? 0) + 1;
  const top = Object.entries(genreCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([g]) => genreById(g)?.label ?? g);
  const m = sequenceMetrics(items);
  return {
    trackCount: items.length,
    durationMs: items.reduce((s, i) => s + i.track.durationMs, 0),
    targetDurationMs,
    uniqueArtists: new Set(items.map((i) => i.track.artists[0]?.id)).size,
    topGenres: top,
    energyArc: m.energyArc,
    notes,
    limitations: [...STANDARD_LIMITATIONS], // a copy: callers add their own lines
  };
}

/* ---------------------------------------------------------------- replacement ---- */

export interface ReplaceInput {
  items: PlaylistItem[];
  index: number;
  intent: Intent;
  candidates: Candidate[];
  seed: number;
  feedback?: Feedback;
  /** How many alternatives to return. */
  count?: number;
}

/**
 * Suggests replacements for one track: candidates are scored against the playlist's identity and
 * against the two neighbours (smooth transitions), excluding tracks already present and artists the
 * playlist has reached its cap for. The rest of the playlist is untouched.
 */
export function suggestReplacements(input: ReplaceInput): ScoredCandidate[] {
  const { items, index, intent } = input;
  const target = items[index];
  if (!target) return [];
  const present = new Set(items.map((i) => trackKey(i.track)));
  const presentSongs = new Set(items.map((i) => songKey(i.track.title, i.track.artists[0]?.name ?? "")));
  const artistCount = new Map<string, number>();
  items.forEach((i, k) => {
    if (k === index) return;
    const a = i.track.artists[0]?.id ?? "";
    artistCount.set(a, (artistCount.get(a) ?? 0) + 1);
  });
  const prev = items[index - 1];
  const next = items[index + 1];
  const opts = { seed: input.seed, feedback: input.feedback ?? NO_FEEDBACK, exclude: present };
  const scored = dedupe(input.candidates.filter((c) => !isExcluded(c, intent, opts)).map((c) => scoreCandidate(c, intent, opts))).filter((c) => !presentSongs.has(c.song));
  const node = (t: Track) => ({ item: { track: t, locked: false, pinned: false }, energy: features(t).energy, vocal: features(t).vocal, genres: t.genres, artist: t.artists[0]?.id ?? t.id, year: t.album.releaseYear });
  const ranked = scored
    .filter((c) => (artistCount.get(c.track.artists[0]?.id ?? "") ?? 0) < intent.maxPerArtist)
    .map((c) => {
      let adj = c.score;
      const x = node(c.track);
      if (prev) adj -= transitionCost(node(prev.track), x) * 0.35 + (prev.track.artists[0]?.id === x.artist ? 1 : 0);
      if (next) adj -= transitionCost(x, node(next.track)) * 0.35 + (next.track.artists[0]?.id === x.artist ? 1 : 0);
      // Similar length keeps the playlist's duration steady.
      adj -= (Math.abs(c.track.durationMs - target.track.durationMs) / 60_000) * 0.04;
      if (c.track.artists[0]?.id === target.track.artists[0]?.id) adj -= 0.1;
      return { ...c, score: adj };
    })
    .sort((a, b) => b.score - a.score);
  return ranked.slice(0, input.count ?? 6);
}

/* ---------------------------------------------------------------- refresh ---- */

export interface RotationMemory {
  /** Track keys removed recently (not re-added during the cool-down). */
  recentlyRemoved: Set<string>;
  /** When each current track was added (ISO), for staleness. */
  addedAt: Map<string, string>;
  /** Track keys removed more than once ever (never brought back automatically). */
  churned: Set<string>;
}

export interface RefreshInput {
  items: PlaylistItem[];
  identity: IdentityProfile;
  intent: Intent;
  candidates: Candidate[];
  rotationPercent: number;
  targetDurationMs: number;
  memory: RotationMemory;
  seed: number;
  now?: Date;
  feedback?: Feedback;
}

export interface RefreshOutput {
  items: PlaylistItem[];
  added: PlaylistItem[];
  removed: PlaylistItem[];
  notes: string[];
  fitBefore: number;
  fitAfter: number;
}

/**
 * Smart Refresh: replaces about rotationPercent of the unlocked tracks while keeping the playlist's
 * identity, duration, artist diversity and order. Removal favours tracks that fit the identity
 * least (counteracting drift), disliked tracks and the longest-serving ones. Replacements are scored
 * against the stored identity, never the current contents, so repeated refreshes don't drift.
 */
export function smartRefresh(input: RefreshInput): RefreshOutput {
  const { items, identity, intent, memory, seed } = input;
  const now = input.now ?? new Date();
  const notes: string[] = [];
  const fitBefore = identityFit(items, identity);
  const removable = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.locked && !item.pinned);
  const n = items.length;
  let count = Math.round((n * Math.max(0, Math.min(100, input.rotationPercent))) / 100);
  if (input.rotationPercent > 0 && count === 0 && removable.length > 0) count = 1;
  count = Math.min(count, removable.length);
  if (count === 0) {
    return { items: items.slice(), added: [], removed: [], notes: ["Nothing could be rotated: every track is locked or pinned."], fitBefore, fitAfter: fitBefore };
  }
  const random = rng(seed);
  const artistCount = new Map<string, number>();
  for (const i of items) {
    const a = i.track.artists[0]?.id ?? "";
    artistCount.set(a, (artistCount.get(a) ?? 0) + 1);
  }
  const ranked = removable
    .map(({ item, index }) => {
      const key = trackKey(item.track);
      const fit = item.track.genres.length ? profileSimilarity(item.track.genres, identity.genres) : 0.6;
      const added = memory.addedAt.get(key);
      const ageDays = added ? (now.getTime() - new Date(added).getTime()) / 86_400_000 : 60;
      let staleness = (1 - fit) * 1.2 + Math.min(1, ageDays / 120) * 0.8 + random() * 0.25;
      if (input.feedback?.dislikedTrackKeys.has(key)) staleness += 5;
      const a = item.track.artists[0]?.id ?? "";
      if ((artistCount.get(a) ?? 0) > intent.maxPerArtist) staleness += 1;
      return { item, index, staleness };
    })
    .sort((x, y) => y.staleness - x.staleness);
  const toRemove = ranked.slice(0, count);
  const removedIdx = new Set(toRemove.map((r) => r.index));
  const kept = items.filter((_, i) => !removedIdx.has(i));
  const removedDuration = toRemove.reduce((s, r) => s + r.item.track.durationMs, 0);

  const exclude = new Set<string>([...items.map((i) => trackKey(i.track)), ...memory.recentlyRemoved, ...memory.churned]);
  const sel = selectTracks(input.candidates, intent, {
    seed,
    feedback: input.feedback,
    exclude,
    keep: kept,
    targetDurationMs: Math.max(input.targetDurationMs, kept.reduce((s, i) => s + i.track.durationMs, 0) + removedDuration * 0.6),
    maxTracks: n + Math.max(2, Math.ceil(count * 0.3)),
  });
  // Drift guard: only accept replacements that fit the identity at least moderately.
  const accepted = sel.chosen.filter((c) => c.track.genres.length === 0 || profileSimilarity(c.track.genres, identity.genres) >= 0.45);
  if (accepted.length < sel.chosen.length) notes.push(`${sel.chosen.length - accepted.length} candidate${sel.chosen.length - accepted.length === 1 ? "" : "s"} rejected for drifting from the playlist's identity.`);

  // Recent releases: prefer a share of new music when it fits.
  const year = now.getUTCFullYear();
  const replacements = accepted.slice(0, Math.max(count + 2, 0));
  if (replacements.length < toRemove.length) {
    // Keep removed tracks we couldn't replace well, rather than shrinking the playlist with poor substitutes.
    const shortfall = toRemove.length - replacements.length;
    const putBack = toRemove.slice(toRemove.length - shortfall);
    for (const r of putBack) removedIdx.delete(r.index);
    notes.push(`Only ${replacements.length} suitable replacement${replacements.length === 1 ? " was" : "s were"} found; ${shortfall} track${shortfall === 1 ? " was" : "s were"} kept.`);
  }
  const removed = items.filter((_, i) => removedIdx.has(i));

  // Place replacements into the removed slots (keeping pinned positions and the overall shape), then smooth.
  const result: (PlaylistItem | null)[] = items.map((it, i) => (removedIdx.has(i) ? null : it));
  const fresh = replacements.map<PlaylistItem>((c) => ({ track: c.track, locked: false, pinned: false, reason: c.reason }));
  let fi = 0;
  for (let i = 0; i < result.length && fi < fresh.length; i++) if (result[i] === null) result[i] = fresh[fi++]!;
  const placed = result.filter((x): x is PlaylistItem => x !== null);
  // Duration: add any further fresh tracks only while under target; trim if far over.
  let duration = placed.reduce((s, i) => s + i.track.durationMs, 0);
  while (fi < fresh.length && duration < input.targetDurationMs - 60_000) {
    placed.push(fresh[fi]!);
    duration += fresh[fi]!.track.durationMs;
    fi++;
  }
  const added = placed.filter((p) => fresh.includes(p));
  const recent = added.filter((a) => (a.track.album.releaseYear ?? 0) >= year - 1).length;
  if (added.length) notes.push(`${added.length} track${added.length === 1 ? "" : "s"} rotated in${recent ? `, ${recent} of them released in the last year` : ""}.`);

  const ordered = resequencePreservingPins(placed, seed);
  return { items: ordered, added, removed, notes, fitBefore, fitAfter: identityFit(ordered, identity) };
}

/** Re-sequences while pinned items stay at the index they held. */
export function resequencePreservingPins(items: PlaylistItem[], seed: number): PlaylistItem[] {
  return sequence(items, { seed, iterations: Math.min(3000, 40 * items.length) });
}

/* ---------------------------------------------------------------- rebuild ---- */

/**
 * Full Rebuild: a substantially new playlist in the same direction. Locked tracks stay; at most
 * maxOverlap of the remaining tracks may be carried over from the old version.
 */
export function fullRebuild(input: { items: PlaylistItem[]; intent: Intent; identity: IdentityProfile; candidates: Candidate[]; targetDurationMs: number; seed: number; feedback?: Feedback; maxOverlap?: number }): GenerateOutput {
  const locked = input.items.filter((i) => i.locked);
  const old = new Set(input.items.filter((i) => !i.locked).map((i) => trackKey(i.track)));
  const allowedOld = Math.floor(old.size * (input.maxOverlap ?? 0.25));
  const random = rng(input.seed);
  const oldAllowed = new Set([...old].filter(() => random() < allowedOld / Math.max(1, old.size)));
  const exclude = new Set([...old].filter((k) => !oldAllowed.has(k)));
  const sel = selectTracks(input.candidates, input.intent, { targetDurationMs: input.targetDurationMs, seed: input.seed, feedback: input.feedback, keep: locked, exclude });
  const items = [...locked, ...sel.chosen.map((c) => ({ track: c.track, locked: false, pinned: false, reason: c.reason }))];
  const ordered = sequence(items, { seed: input.seed });
  return { items: ordered, pool: sel.pool, identity: input.identity, summary: summarise(ordered, input.targetDurationMs, sel.notes) };
}

/* ---------------------------------------------------------------- diff ---- */

export interface PlaylistDiff {
  kept: Track[];
  added: Track[];
  removed: Track[];
  moved: number;
}

export function diffPlaylists(before: PlaylistItem[], after: PlaylistItem[]): PlaylistDiff {
  const bKeys = before.map((i) => trackKey(i.track));
  const aKeys = after.map((i) => trackKey(i.track));
  const bSet = new Set(bKeys);
  const aSet = new Set(aKeys);
  const keptKeys = aKeys.filter((k) => bSet.has(k));
  const beforeOrder = bKeys.filter((k) => aSet.has(k));
  // Moved = kept tracks not on the longest common subsequence of the two orders.
  const lcs = lcsLength(beforeOrder, keptKeys);
  return {
    kept: after.filter((i) => bSet.has(trackKey(i.track))).map((i) => i.track),
    added: after.filter((i) => !bSet.has(trackKey(i.track))).map((i) => i.track),
    removed: before.filter((i) => !aSet.has(trackKey(i.track))).map((i) => i.track),
    moved: keptKeys.length - lcs,
  };
}

function lcsLength(a: string[], b: string[]): number {
  const dp = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[b.length];
}
