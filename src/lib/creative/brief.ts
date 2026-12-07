import type { AdvancedControls, Reference } from "@/lib/playlist-types";
import { findGenre } from "@/engine/genres";

/*
  The request a person copies into ChatGPT (the manual handoff, docs/CHATGPT.md). Browser-safe and
  pure, so the person sees exactly the text that leaves AFTERIMAGE before they copy it.

  Only what the person typed or picked from AFTERIMAGE's own lists, and artists found in
  MusicBrainz (an open music database), may go into it. Anything that came from Spotify (tracks,
  albums, playlists and artists picked from Spotify search, and Spotify artists excluded in the
  advanced controls) is left out and listed as withheld, so Spotify content and metadata never
  reach an AI model (Spotify Developer Policy). Those choices are still honoured locally when the
  answer is matched: excluded artists stay excluded and picked tracks can be kept.

  AFTERIMAGE never sends this anywhere by itself: the person copies or shares it.
*/

export const HANDOFF_FORMAT = "afterimage-playlist-v1";

/** Average track length used to turn a duration into a number of tracks to ask for. */
const AVG_TRACK_MS = 210_000;
export const MAX_ASKED_TRACKS = 100;

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface BriefInput {
  mode: "create" | "refresh";
  name: string;
  targetDurationMs: number;
  references: Reference[];
  advanced?: AdvancedControls;
  /** Refresh only: the person's own words about the playlist, typed for this request. */
  notes?: string;
  /** Refresh only: how many new tracks are wanted. */
  replaceCount?: number;
  /**
   * Demo mode: the fictional demo catalogue stands in for the open database (as the curation
   * engine treats it), so its artists may be named. Never true on the live site.
   */
  demo?: boolean;
}

export interface Withheld {
  label: string;
  reason: string;
}

export interface Brief {
  /** The full text to copy into ChatGPT. */
  text: string;
  /** Plain lines describing what the text contains, for the preview. */
  included: string[];
  /** What was left out, and why. */
  withheld: Withheld[];
  /** How many tracks the text asks for. */
  askedTracks: number;
}

const FROM_SPOTIFY = "Picked from Spotify, so it stays out of the request.";
const MOOD_LABEL: Record<string, string> = { nocturnal: "late night" };

/** Removes line breaks and quotes that could break the request's structure, and caps the length. */
export function cleanLine(s: string, max = 160): string {
  return s
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/[`"]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function fromOpenData(r: Reference, demo: boolean): boolean {
  if (r.kind !== "artist") return false;
  if (r.source === "musicbrainz" && !!r.id && MBID.test(r.id)) return true;
  return demo && !!r.id && r.id.startsWith("dart_");
}

/** How many tracks to ask for: enough to fill the length after some fail to match. */
export function tracksToAsk(input: Pick<BriefInput, "mode" | "targetDurationMs" | "replaceCount">): number {
  if (input.mode === "refresh") return Math.min(MAX_ASKED_TRACKS, Math.max(3, Math.ceil((input.replaceCount ?? 5) * 1.5) + 2));
  return Math.min(MAX_ASKED_TRACKS, Math.max(5, Math.ceil((input.targetDurationMs / AVG_TRACK_MS) * 1.35)));
}

function minutes(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m} minutes`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} hour${h === 1 ? "" : "s"}`;
}

export function buildBrief(input: BriefInput): Brief {
  const demo = !!input.demo;
  const a = input.advanced ?? {};
  const included: string[] = [];
  const withheld: Withheld[] = [];
  const lines: string[] = [];

  const words = [...input.references.filter((r) => r.kind === "text").map((r) => r.label), ...(input.notes ? [input.notes] : [])].map((w) => cleanLine(w, 300)).filter(Boolean);
  const genres = [
    ...input.references.filter((r) => r.kind === "genre").map((r) => r.label),
    ...(a.genres ?? []),
  ]
    .map((g) => cleanLine(findGenre(g)?.label ?? g, 60))
    .filter(Boolean);
  const moods = [...input.references.filter((r) => r.kind === "mood").map((r) => r.label), ...(a.moods ?? [])].map((m) => cleanLine(MOOD_LABEL[m] ?? m, 40)).filter(Boolean);
  const artists: string[] = [];
  for (const r of input.references) {
    if (r.kind === "text" || r.kind === "genre" || r.kind === "mood") continue;
    if (fromOpenData(r, demo)) artists.push(cleanLine(r.label, 100));
    else withheld.push({ label: `${r.kind[0]!.toUpperCase()}${r.kind.slice(1)}: ${cleanLine(r.label, 100)}`, reason: FROM_SPOTIFY });
  }
  const avoid: string[] = [];
  for (const x of a.excludedArtists ?? []) {
    if (MBID.test(x.id) || (demo && x.id.startsWith("dart_"))) avoid.push(cleanLine(x.name, 100));
    else withheld.push({ label: `Excluded artist: ${cleanLine(x.name, 100)}`, reason: "Picked from Spotify, so it stays out of the request. It is still kept out of the playlist when AFTERIMAGE matches the answer." });
  }

  const uniq = (xs: string[]) => [...new Map(xs.map((x) => [x.toLowerCase(), x])).values()];
  const g = uniq(genres);
  const m = uniq(moods);
  const ar = uniq(artists);
  const av = uniq(avoid);

  if (words.length) {
    lines.push(`Description: ${words.join(" ")}`);
    included.push("Your description");
  }
  if (g.length) {
    lines.push(`Genres: ${g.join(", ")}`);
    included.push(`Genres: ${g.join(", ")}`);
  }
  if (m.length) {
    lines.push(`Moods: ${m.join(", ")}`);
    included.push(`Moods: ${m.join(", ")}`);
  }
  if (ar.length) {
    lines.push(`Artists to build around: ${ar.join(", ")}`);
    included.push(`Artists from MusicBrainz: ${ar.join(", ")}`);
  }
  if (av.length) {
    lines.push(`Artists to leave out: ${av.join(", ")}`);
    included.push(`Artists to leave out: ${av.join(", ")}`);
  }
  if (typeof a.energy === "number") {
    const e = Math.max(1, Math.min(5, Math.round(a.energy)));
    lines.push(`Energy: ${e} on a scale from 1 (calm) to 5 (intense)`);
    included.push(`Energy ${e} of 5`);
  }
  if (a.vocals === "instrumental" || a.vocals === "vocal") {
    lines.push(a.vocals === "instrumental" ? "Instrumental tracks only" : "Tracks with vocals");
    included.push(a.vocals === "instrumental" ? "Instrumental only" : "With vocals");
  }
  if (a.yearFrom || a.yearTo) {
    const era = a.yearFrom && a.yearTo ? `${a.yearFrom}–${a.yearTo}` : a.yearFrom ? `from ${a.yearFrom}` : `up to ${a.yearTo}`;
    lines.push(`Release years: ${era}`);
    included.push(`Years ${era}`);
  }
  if (a.explicit === "avoid") {
    lines.push("No explicit tracks");
    included.push("No explicit tracks");
  }
  if (typeof a.maxPerArtist === "number") {
    lines.push(`At most ${a.maxPerArtist} track${a.maxPerArtist === 1 ? "" : "s"} per artist`);
    included.push(`At most ${a.maxPerArtist} per artist`);
  }

  const askedTracks = tracksToAsk(input);
  // A name made from a Spotify pick ("… and beyond", "Inspired by …") would carry it into the request.
  const spotifyLabels = input.references.filter((r) => r.kind !== "text" && r.kind !== "genre" && r.kind !== "mood" && !fromOpenData(r, demo)).map((r) => cleanLine(r.label, 100).toLowerCase()).filter((l) => l.length >= 2);
  const spotifyExcluded = (a.excludedArtists ?? []).filter((x) => !(MBID.test(x.id) || (demo && x.id.startsWith("dart_")))).map((x) => cleanLine(x.name, 100).toLowerCase()).filter((l) => l.length >= 2);
  // A refresh never names the playlist: its name may have come from Spotify (an import, or a copy of one).
  let name = input.mode === "refresh" ? "" : cleanLine(input.name, 100);
  if (name && [...spotifyLabels, ...spotifyExcluded].some((l) => name.toLowerCase().includes(l))) {
    withheld.push({ label: `Playlist name: ${name}`, reason: "It contains something picked from Spotify, so it stays out of the request." });
    name = "";
  }
  const intro =
    input.mode === "create"
      ? `Suggest a playlist of about ${minutes(input.targetDurationMs)} (${askedTracks} tracks)${name ? ` called '${name}'` : ""}. Order the tracks so the playlist flows well.`
      : `Suggest ${askedTracks} new tracks to refresh my playlist${name ? ` '${name}'` : ""}. They should fit the same direction and be different from tracks you suggested before in this conversation.`;
  included.unshift(input.mode === "create" ? `${askedTracks} tracks, about ${minutes(input.targetDurationMs)}` : `${askedTracks} new tracks`);

  const text = [
    intro,
    "",
    ...(lines.length ? ["What I want:", ...lines.map((l) => `- ${l}`), ""] : []),
    "Only suggest real, released recordings, and use each track's official title and main artist.",
    "Answer with only this JSON in a code block, nothing else:",
    "```json",
    `{"format":"${HANDOFF_FORMAT}","title":"Playlist title","description":"One sentence","tracks":[{"artist":"Artist name","title":"Track title","why":"A few words"}]}`,
    "```",
  ].join("\n");

  return { text, included, withheld, askedTracks };
}
