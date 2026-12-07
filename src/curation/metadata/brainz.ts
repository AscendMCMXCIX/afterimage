/*
  MetaBrainz provider (curation v2): ListenBrainz for candidates, recording metadata and
  popularity; MusicBrainz for artist search. Responses are validated before use: they are outside
  data. Licences (docs/research/CURATION_COMPLIANCE_RESEARCH.md): MusicBrainz and ListenBrainz core
  data CC0; tags CC BY-NC-SA 3.0, which AFTERIMAGE uses non-commercially with attribution.
*/

import { z } from "zod";
import type { ArtistCredit, Recording } from "../types";
import { hostClient, type HostClient, type HostClientOptions } from "./http";
import { ProviderUnavailableError, type CandidateRef, type MetadataProvider, type RawTag, type RecordingMetadata } from "./types";

const MBID = z.string().regex(/^[0-9a-f-]{36}$/);

const tagRadio = z.array(z.object({ recording_mbid: MBID }).passthrough());
const artistRadio = z.record(z.string(), z.array(z.object({ recording_mbid: MBID, similar_artist_mbid: MBID.optional() }).passthrough()));
const lbTag = z.object({ tag: z.string(), count: z.number().nullable().optional() }).passthrough();
const lbMeta = z.record(
  z.string(),
  z
    .object({
      artist: z.object({ name: z.string().optional(), artists: z.array(z.object({ artist_mbid: MBID, name: z.string() }).passthrough()).optional() }).passthrough().optional(),
      recording: z.object({ name: z.string(), length: z.number().nullable().optional(), first_release_date: z.string().nullable().optional(), isrcs: z.array(z.string()).nullable().optional() }).passthrough(),
      release: z.object({ year: z.number().nullable().optional() }).passthrough().nullable().optional(),
      tag: z.object({ artist: z.array(lbTag).optional(), recording: z.array(lbTag).optional(), release_group: z.array(lbTag).optional() }).passthrough().optional(),
    })
    .passthrough(),
);
const popularity = z.array(z.object({ recording_mbid: MBID, total_user_count: z.number().nullable() }).passthrough());
const mbArtists = z.object({ artists: z.array(z.object({ id: MBID, name: z.string(), score: z.number().optional(), disambiguation: z.string().optional() }).passthrough()) });

export const LB_SOURCE = "listenbrainz";

function yearOf(date: string | null | undefined, fallback: number | null | undefined): number | null {
  const y = date ? Number(date.slice(0, 4)) : NaN;
  if (Number.isInteger(y) && y > 1800 && y < 2100) return y;
  return fallback && fallback > 1800 && fallback < 2100 ? fallback : null;
}

export interface BrainzOptions {
  listenbrainz?: Partial<HostClientOptions>;
  musicbrainz?: Partial<HostClientOptions>;
  now?: () => Date;
}

export function brainzProvider(opts: BrainzOptions = {}): MetadataProvider {
  const lb: HostClient = hostClient({ baseUrl: "https://api.listenbrainz.org", ...opts.listenbrainz });
  const mb: HostClient = hostClient({ baseUrl: "https://musicbrainz.org", ...opts.musicbrainz });
  const now = opts.now ?? (() => new Date());

  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw new ProviderUnavailableError(LB_SOURCE, err);
    }
  };

  return {
    source: LB_SOURCE,

    async candidatesForTags(tags, { count, popularity: [lo, hi] }) {
      if (!tags.length) return [];
      return guard(async () => {
        const params: Record<string, string | number> = { pop_begin: lo, pop_end: hi, count: Math.min(100, count), operator: "or" };
        // The endpoint takes the tag parameter more than once; URLSearchParams.set keeps one, so join with the documented repeat.
        const raw = await lb.get(`/1/lb-radio/tags?${tags.slice(0, 5).map((t) => `tag=${encodeURIComponent(t)}`).join("&")}`, params);
        const tag = tags.slice(0, 5).join("|");
        return tagRadio.parse(raw).map((r) => ({ mbid: r.recording_mbid, via: `tag:${tag}` }));
      });
    },

    async candidatesNearArtist(artistMbid, { count, popularity: [lo, hi] }) {
      if (!MBID.safeParse(artistMbid).success) return [];
      return guard(async () => {
        const raw = await lb.get(`/1/lb-radio/artist/${artistMbid}`, { mode: "easy", max_similar_artists: 8, max_recordings_per_artist: Math.max(2, Math.ceil(count / 8)), pop_begin: lo, pop_end: hi });
        const out: CandidateRef[] = [];
        for (const [artist, recs] of Object.entries(artistRadio.parse(raw))) for (const r of recs) out.push({ mbid: r.recording_mbid, via: artist === artistMbid ? `artist:${artistMbid}` : `near-artist:${artistMbid}` });
        return out.slice(0, count);
      });
    },

    async recordings(mbids) {
      const ids = [...new Set(mbids.filter((m) => MBID.safeParse(m).success))];
      const out = new Map<string, RecordingMetadata>();
      if (!ids.length) return out;
      return guard(async () => {
        for (let i = 0; i < ids.length; i += 100) {
          const chunk = ids.slice(i, i + 100);
          const [metaRaw, popRaw] = [await lb.get("/1/metadata/recording/", { recording_mbids: chunk.join(","), inc: "artist tag release" }), await lb.post("/1/popularity/recording", { recording_mbids: chunk })];
          const meta = lbMeta.parse(metaRaw);
          const listeners = new Map(popularity.parse(popRaw).map((p) => [p.recording_mbid, p.total_user_count]));
          const fetchedAt = now().toISOString();
          for (const [mbid, m] of Object.entries(meta)) {
            const artists: ArtistCredit[] = (m.artist?.artists ?? []).map((a) => ({ mbid: a.artist_mbid, name: a.name }));
            const recording: Recording = {
              mbid,
              title: m.recording.name,
              artists,
              isrcs: (m.recording.isrcs ?? []).filter((x) => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(x)),
              lengthMs: m.recording.length ?? null,
              year: yearOf(m.recording.first_release_date, m.release?.year),
            };
            const tags: RawTag[] = [];
            const add = (list: z.infer<typeof lbTag>[] | undefined, level: RawTag["level"]) => {
              for (const t of list ?? []) tags.push({ name: t.tag.toLowerCase(), count: t.count ?? 1, level });
            };
            add(m.tag?.recording, "recording");
            add(m.tag?.release_group, "release-group");
            add(m.tag?.artist, "artist");
            out.set(mbid, { recording, tags, listeners: listeners.get(mbid) ?? null, source: LB_SOURCE, licence: "CC0-1.0", tagLicence: "CC-BY-NC-SA-3.0", fetchedAt });
          }
        }
        return out;
      });
    },

    async searchArtists(query, limit = 8) {
      const q = query.replace(/[\\+\-!(){}[\]^"~*?:/]|&&|\|\|/g, " ").trim().slice(0, 100);
      if (!q) return [];
      try {
        const raw = await mb.get("/ws/2/artist", { query: q, limit: Math.min(25, limit), fmt: "json" });
        return mbArtists.parse(raw).artists.map((a) => ({ mbid: a.id, name: a.name, ...(a.disambiguation ? { disambiguation: a.disambiguation } : {}) }));
      } catch (err) {
        throw new ProviderUnavailableError("musicbrainz", err);
      }
    },
  };
}
