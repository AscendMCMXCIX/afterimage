/*
  Preferences (curation v2): an optional profile built ONLY from what the person tells AFTERIMAGE:
  settings they choose and feedback they give inside AFTERIMAGE ("not for me", "more like this").
  Never from Spotify listening activity, playlists or library, which AFTERIMAGE does not read.

  - Permanent preferences apply everywhere; context preferences ("focus", "workout") apply only to
    requests in that context and override the permanent ones for it.
  - A request always wins: a preference never overrides something the person asked for in this
    request (an artist they named, a genre they chose).
  - The person can inspect every entry, correct or remove it, switch the profile off, reset it, or
    delete it (Settings → Preferences). Off means not used at all.
*/

import { genreById } from "@/engine/genres";
import type { ArtistCredit, IntentProfile } from "../types";

export interface PreferenceSet {
  favourGenres: string[];
  avoidGenres: string[];
  avoidArtists: ArtistCredit[];
  /** Recording mbids marked "not for me". */
  avoidRecordings: string[];
  discovery: number | null;
  maxPerArtist: number | null;
  explicit: "allow" | "avoid" | null;
}

export interface PreferenceProfile {
  enabled: boolean;
  permanent: PreferenceSet;
  contexts: Record<string, PreferenceSet>;
  version: 1;
}

export const CONTEXT_KEYS = ["focus", "sleep", "relax", "workout", "run", "party", "dinner", "morning", "drive", "night"] as const;

export function emptySet(): PreferenceSet {
  return { favourGenres: [], avoidGenres: [], avoidArtists: [], avoidRecordings: [], discovery: null, maxPerArtist: null, explicit: null };
}

export function emptyProfile(): PreferenceProfile {
  return { enabled: true, permanent: emptySet(), contexts: {}, version: 1 };
}

/** A MusicBrainz id, or a demo-catalogue id (demo mode only; matches nothing on the live site). */
const ID = /^(?:[0-9a-f-]{36}|demo:[A-Za-z0-9_.:-]{1,80})$/;

const uniq = <T>(xs: T[], key: (x: T) => string = String) => [...new Map(xs.map((x) => [key(x), x])).values()];

/** Cleans a stored or submitted profile: unknown genres dropped, sizes capped, numbers clamped. */
export function sanitiseProfile(raw: unknown): PreferenceProfile {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<PreferenceProfile>;
  const set = (s: unknown): PreferenceSet => {
    const v = (s && typeof s === "object" ? s : {}) as Partial<PreferenceSet>;
    const genres = (x: unknown) => uniq((Array.isArray(x) ? x : []).filter((g): g is string => typeof g === "string" && !!genreById(g))).slice(0, 30);
    const artists = (Array.isArray(v.avoidArtists) ? v.avoidArtists : [])
      .filter((a): a is ArtistCredit => !!a && typeof a.mbid === "string" && ID.test(a.mbid) && typeof a.name === "string")
      .map((a) => ({ mbid: a.mbid, name: a.name.slice(0, 200) }));
    const num = (x: unknown, lo: number, hi: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : null);
    return {
      favourGenres: genres(v.favourGenres),
      avoidGenres: genres(v.avoidGenres),
      avoidArtists: uniq(artists, (a) => a.mbid).slice(0, 100),
      avoidRecordings: uniq((Array.isArray(v.avoidRecordings) ? v.avoidRecordings : []).filter((m): m is string => typeof m === "string" && ID.test(m))).slice(0, 500),
      discovery: num(v.discovery, 0, 1),
      maxPerArtist: num(v.maxPerArtist, 1, 10),
      explicit: v.explicit === "allow" || v.explicit === "avoid" ? v.explicit : null,
    };
  };
  const contexts: Record<string, PreferenceSet> = {};
  const rawContexts = (p.contexts && typeof p.contexts === "object" ? p.contexts : {}) as Record<string, unknown>;
  for (const k of CONTEXT_KEYS) if (rawContexts[k]) contexts[k] = set(rawContexts[k]);
  return { enabled: p.enabled !== false, permanent: set(p.permanent), contexts, version: 1 };
}

/** The set that applies to a context: the context's entries override the permanent ones. */
export function effectiveSet(profile: PreferenceProfile, context: string | null): PreferenceSet {
  const base = profile.permanent;
  const ctx = context ? profile.contexts[context] : undefined;
  if (!ctx) return base;
  return {
    favourGenres: uniq([...ctx.favourGenres, ...base.favourGenres.filter((g) => !ctx.avoidGenres.includes(g))]),
    avoidGenres: uniq([...ctx.avoidGenres, ...base.avoidGenres.filter((g) => !ctx.favourGenres.includes(g))]),
    avoidArtists: uniq([...ctx.avoidArtists, ...base.avoidArtists], (a) => a.mbid),
    avoidRecordings: uniq([...ctx.avoidRecordings, ...base.avoidRecordings]),
    discovery: ctx.discovery ?? base.discovery,
    maxPerArtist: ctx.maxPerArtist ?? base.maxPerArtist,
    explicit: ctx.explicit ?? base.explicit,
  };
}

/** Applies preferences as defaults underneath the request. The request always wins. */
export function applyPreferences(intent: IntentProfile, profile: PreferenceProfile, context: string | null): IntentProfile {
  if (!profile.enabled) return intent;
  const ctx = context ?? intent.contexts.find((c) => (CONTEXT_KEYS as readonly string[]).includes(c)) ?? null;
  const p = effectiveSet(profile, ctx);
  const out: IntentProfile = { ...intent, genres: { ...intent.genres }, avoidGenres: { ...intent.avoidGenres }, notes: [...intent.notes] };
  const requested = new Set(Object.entries(intent.genres).filter(([, w]) => w.origin === "explicit" || w.origin === "parsed").map(([g]) => g));
  const anchors = new Set(intent.anchorArtists.map((a) => a.mbid));
  let used = false;

  for (const g of p.avoidGenres) if (!requested.has(g) && !(g in out.avoidGenres)) {
    out.avoidGenres[g] = "preference";
    delete out.genres[g];
    used = true;
  }
  // Favoured genres season a request; they never start one on their own when the request named styles.
  for (const g of p.favourGenres) if (!(g in out.avoidGenres) && !(g in out.genres) && requested.size === 0) {
    out.genres[g] = { value: 0.25, origin: "preference" };
    used = true;
  }
  const avoidArtists = p.avoidArtists.filter((a) => !anchors.has(a.mbid) && !out.excludedArtists.some((x) => x.mbid === a.mbid));
  if (avoidArtists.length) {
    out.excludedArtists = [...out.excludedArtists, ...avoidArtists];
    used = true;
  }
  const avoidRecs = p.avoidRecordings.filter((m) => !intent.anchorRecordings.some((r) => r.mbid === m));
  if (avoidRecs.length) {
    out.excludedRecordings = [...new Set([...out.excludedRecordings, ...avoidRecs])];
    used = true;
  }
  if (p.discovery !== null && intent.discovery.origin === "default") {
    out.discovery = { value: p.discovery, origin: "preference" };
    used = true;
  }
  if (p.maxPerArtist !== null && intent.maxPerArtistOrigin === "default") {
    out.maxPerArtist = p.maxPerArtist;
    out.maxPerArtistOrigin = "preference";
    used = true;
  }
  if (p.explicit === "avoid" && intent.explicitOrigin === "default") {
    out.explicit = "avoid";
    out.explicitOrigin = "preference";
    used = true;
  }
  if (used) out.notes.push(`Your saved preferences${ctx ? ` for ${ctx}` : ""} were applied where this request did not say otherwise.`);
  return out;
}

/** "Not for me" in AFTERIMAGE: adds the recording to the right set. Returns a new profile. */
export function recordNotForMe(profile: PreferenceProfile, mbid: string, context: string | null): PreferenceProfile {
  const next = sanitiseProfile(profile);
  const target = context && (CONTEXT_KEYS as readonly string[]).includes(context) ? (next.contexts[context] ??= emptySet()) : next.permanent;
  if (!target.avoidRecordings.includes(mbid)) target.avoidRecordings.push(mbid);
  return sanitiseProfile(next);
}
