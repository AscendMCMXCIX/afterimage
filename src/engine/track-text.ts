/*
  Title analysis: which version a recording is (remix, live, acoustic, …) and a normalised "song
  key" used to detect duplicates and alternate versions of the same song.
*/

export type VersionKind = "original" | "remix" | "live" | "acoustic" | "instrumental" | "edit" | "extended" | "remaster" | "slowed" | "sped-up" | "cover" | "demo" | "orchestral" | "vip";

const PATTERNS: [VersionKind, RegExp][] = [
  ["sped-up", /\b(sped[\s-]?up|speed up|nightcore)\b/i],
  ["slowed", /\b(slowed|reverb)\b/i],
  ["vip", /\bvip\b/i],
  ["remix", /\b(remix|rmx|flip|bootleg|rework|re-?edit|mix\))\b/i],
  ["live", /\b(live|en vivo|unplugged|session)\b/i],
  ["acoustic", /\b(acoustic|stripped|piano version)\b/i],
  ["instrumental", /\b(instrumental|inst\.?)\b/i],
  ["orchestral", /\b(orchestral|symphonic version)\b/i],
  ["extended", /\b(extended|club mix|original mix)\b/i],
  ["edit", /\b(radio edit|edit|single version|clean|explicit)\b/i],
  ["remaster", /\b(remaster(ed)?|\d{4} version|deluxe)\b/i],
  ["demo", /\bdemo\b/i],
  ["cover", /\bcover\b/i],
];

/** Parts in brackets or after a dash that describe a version: "(Live at X)", "- 2011 Remaster". */
const DECORATION = /\s*[([][^)\]]*[)\]]|\s+-\s+.*$/g;

export function versionOf(title: string): VersionKind {
  const decorations = title.match(DECORATION)?.join(" ") ?? "";
  for (const [kind, re] of PATTERNS) if (re.test(decorations)) return kind;
  return "original";
}

/** Versions that are the same recording for a listener's purposes (a remaster or radio edit is not a different song). */
export function isSameRecordingVersion(kind: VersionKind): boolean {
  return kind === "original" || kind === "remaster" || kind === "edit" || kind === "extended";
}

export function normaliseText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function baseTitle(title: string): string {
  const stripped = title.replace(DECORATION, "").replace(/\b(feat|ft|featuring|with)\.?\s.+$/i, "");
  return normaliseText(stripped || title);
}

/** One key per song regardless of version: base title + primary artist. */
export function songKey(title: string, primaryArtistName: string): string {
  return `${baseTitle(title)}::${normaliseText(primaryArtistName)}`;
}

/** One key per listener-distinct recording: alternate versions (remix, live …) get their own key. */
export function trackKey(t: { title: string; artists: { name: string }[]; isrc?: string | null }): string {
  const kind = versionOf(t.title);
  const base = songKey(t.title, t.artists[0]?.name ?? "");
  return isSameRecordingVersion(kind) ? base : `${base}::${kind}`;
}

const FILLER = /^(intro|outro|interlude|skit|prelude|reprise|untitled|bonus track|transition)\b/i;

/** Intros, skits and interludes rarely belong in a curated playlist. */
export function looksLikeFiller(title: string, durationMs: number): boolean {
  return FILLER.test(baseTitle(title)) || durationMs < 70_000;
}
