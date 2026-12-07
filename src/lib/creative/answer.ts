import { z } from "zod";
import { HANDOFF_FORMAT, MAX_ASKED_TRACKS } from "./brief";

/*
  Reads an answer pasted back from ChatGPT (docs/CHATGPT.md). Everything in it is untrusted text:
  it is checked against a strict shape, stripped of control characters and capped, and it is only
  ever used as search words for matching on the music service and as plain text shown to the
  person. Nothing in it is run, followed as an instruction or turned into markup.

  Accepted, in order: the JSON block the request asks for (in a ```json fence or bare), then, as a
  fallback for an answer that ignored the format, one "Artist – Title" per line.
*/

export const MAX_ANSWER_CHARS = 60_000;
/** Some slack over what the request asks for, for answers that add a few. */
export const MAX_SUGGESTIONS = MAX_ASKED_TRACKS + 20;

export interface Suggestion {
  artist: string;
  title: string;
  why?: string;
}

export interface ParsedAnswer {
  format: "json" | "lines";
  title?: string;
  description?: string;
  tracks: Suggestion[];
  /** Entries that were dropped (empty, too long, repeated), for the notes. */
  skipped: number;
}

export type ParseResult = { ok: true; answer: ParsedAnswer } | { ok: false; error: string };

const clean = (s: string, max: number) =>
  s
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+/g, " ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const trackShape = z.object({ artist: z.unknown(), title: z.unknown(), why: z.unknown().optional() }).passthrough();

const answerShape = z.object({
  format: z.string().optional(),
  title: z.unknown().optional(),
  name: z.unknown().optional(),
  description: z.unknown().optional(),
  tracks: z.array(z.unknown()).max(500),
});

function str(v: unknown, max: number): string {
  return typeof v === "string" ? clean(v, max) : "";
}

function finish(format: ParsedAnswer["format"], raw: Suggestion[], meta: { title?: string; description?: string }, skippedBefore = 0): ParseResult {
  const seen = new Set<string>();
  const tracks: Suggestion[] = [];
  let skipped = skippedBefore;
  for (const t of raw) {
    if (!t.artist || !t.title) {
      skipped++;
      continue;
    }
    const key = `${t.artist.toLowerCase()}\u0000${t.title.toLowerCase()}`;
    if (seen.has(key) || tracks.length >= MAX_SUGGESTIONS) {
      skipped++;
      continue;
    }
    seen.add(key);
    tracks.push(t.why ? t : { artist: t.artist, title: t.title });
  }
  if (!tracks.length) return { ok: false, error: "No tracks were found in that answer. Paste ChatGPT's whole answer, including the part in the code block." };
  return { ok: true, answer: { format, ...(meta.title ? { title: meta.title } : {}), ...(meta.description ? { description: meta.description } : {}), tracks, skipped } };
}

function jsonCandidates(input: string): string[] {
  const out: string[] = [];
  for (const m of input.matchAll(/```(?:json|JSON)?\s*\n?([\s\S]*?)```/g)) if (m[1]) out.push(m[1]);
  const first = input.indexOf("{");
  const last = input.lastIndexOf("}");
  if (first >= 0 && last > first) out.push(input.slice(first, last + 1));
  return out;
}

function fromJson(input: string): ParseResult | null {
  for (const candidate of jsonCandidates(input)) {
    let value: unknown;
    try {
      value = JSON.parse(candidate.trim());
    } catch {
      continue;
    }
    const shaped = answerShape.safeParse(value);
    if (!shaped.success) continue;
    if (shaped.data.format !== undefined && shaped.data.format !== HANDOFF_FORMAT) return { ok: false, error: "That answer uses a different format. Copy AFTERIMAGE's request again and paste the new answer." };
    let skipped = 0;
    const raw: Suggestion[] = [];
    for (const t of shaped.data.tracks) {
      const tr = trackShape.safeParse(t);
      if (!tr.success) {
        skipped++;
        continue;
      }
      const why = str(tr.data.why, 200);
      raw.push({ artist: str(tr.data.artist, 120), title: str(tr.data.title, 200), ...(why ? { why } : {}) });
    }
    return finish("json", raw, { title: str(shaped.data.title ?? shaped.data.name, 100) || undefined, description: str(shaped.data.description, 300) || undefined }, skipped);
  }
  return null;
}

/** "1. Artist – Title", "Artist - Title", "• Artist — Title (why)". */
const LINE = /^\s*(?:\d{1,3}[.)]\s*|[-*•]\s+)?(.+?)\s+[–—-]\s+(.+?)\s*$/;
/** '1. "Title" by Artist' (a quoted title, then "by"). */
const BY_LINE = /^\s*(?:\d{1,3}[.)]\s*|[-*•]\s+)?["“]([^"”]+)["”]\s+by\s+(.+?)\s*$/i;

function fromLines(input: string): ParseResult {
  const raw: Suggestion[] = [];
  for (const line of input.split(/\r?\n/).slice(0, 400)) {
    const by = BY_LINE.exec(line);
    if (by) {
      raw.push({ artist: clean(by[2]!.replace(/\s+[–—-]\s+.*$/, ""), 120), title: clean(by[1]!, 200) });
      continue;
    }
    const m = LINE.exec(line);
    if (!m) continue;
    const artist = clean(m[1]!.replace(/^["'“]|["'”]$/g, ""), 120);
    const title = clean(m[2]!.replace(/^["'“]|["'”]$/g, ""), 200);
    raw.push({ artist, title });
  }
  return finish("lines", raw, {});
}

export function parseAnswer(input: unknown): ParseResult {
  if (typeof input !== "string") return { ok: false, error: "Paste ChatGPT's answer as text." };
  if (input.length > MAX_ANSWER_CHARS) return { ok: false, error: "That answer is too long. Ask ChatGPT for fewer tracks." };
  const raw = input;
  if (raw.trim().length < 5) return { ok: false, error: "Paste ChatGPT's answer first." };
  return fromJson(raw) ?? fromLines(raw);
}
