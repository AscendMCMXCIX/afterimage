import type { Track } from "@/lib/playlist-types";
import type { AlbumInfo, ArtistInfo, PlaylistInfo } from "@/providers/types";
import { toGenreIds } from "@/engine/genres";

/* Mapping Spotify Web API objects to provider-neutral shapes. Only fields still served to new apps are read. */

type Img = { url: string; width?: number | null }[] | null | undefined;

export interface SpArtist { id: string; name: string; genres?: string[]; images?: Img; external_urls?: { spotify?: string } }
export interface SpAlbum { id: string; name: string; album_type?: string; release_date?: string; images?: Img; artists?: SpArtist[]; total_tracks?: number; external_urls?: { spotify?: string }; tracks?: { items: SpTrack[]; next?: string | null } }
export interface SpTrack { id: string | null; name: string; duration_ms: number; explicit: boolean; artists: SpArtist[]; album?: SpAlbum; external_ids?: { isrc?: string }; external_urls?: { spotify?: string }; is_local?: boolean; popularity?: number; type?: string }
export interface SpPlaylist { id: string; name: string; description?: string | null; owner?: { id: string; display_name?: string | null }; images?: Img; snapshot_id: string; collaborative?: boolean; external_urls?: { spotify?: string }; items?: { total?: number }; tracks?: { total?: number } }

export function image(imgs: Img, prefer = 300): string | null {
  if (!imgs || imgs.length === 0) return null;
  const sorted = imgs.slice().sort((a, b) => Math.abs((a.width ?? prefer) - prefer) - Math.abs((b.width ?? prefer) - prefer));
  return sorted[0]?.url ?? null;
}

export function year(date: string | undefined): number | null {
  if (!date) return null;
  const y = Number(date.slice(0, 4));
  return Number.isFinite(y) && y > 1900 ? y : null;
}

export function mapArtist(a: SpArtist): ArtistInfo {
  return { id: a.id, name: a.name, genres: toGenreIds(a.genres ?? []), imageUrl: image(a.images, 160), externalUrl: a.external_urls?.spotify ?? null };
}

export function mapAlbum(a: SpAlbum): AlbumInfo {
  const type = a.album_type === "single" ? "single" : a.album_type === "compilation" ? "compilation" : "album";
  return { id: a.id, name: a.name, artists: (a.artists ?? []).map((x) => ({ id: x.id, name: x.name })), releaseYear: year(a.release_date), type, imageUrl: image(a.images), totalTracks: a.total_tracks ?? 0, externalUrl: a.external_urls?.spotify ?? null };
}

export function mapTrack(t: SpTrack, albumFallback?: SpAlbum): Track | null {
  if (!t.id || t.is_local || (t.type && t.type !== "track")) return null;
  const album = t.album ?? albumFallback;
  return {
    id: t.id,
    provider: "spotify",
    title: t.name,
    artists: t.artists.map((a) => ({ id: a.id, name: a.name })),
    album: { id: album?.id ?? "", name: album?.name ?? "", releaseYear: year(album?.release_date), imageUrl: image(album?.images), type: album?.album_type === "single" ? "single" : album?.album_type === "compilation" ? "compilation" : "album" },
    durationMs: t.duration_ms,
    explicit: t.explicit,
    isrc: t.external_ids?.isrc ?? null,
    popularity: typeof t.popularity === "number" ? t.popularity : null,
    genres: [],
    genreSource: "none",
    externalUrl: t.external_urls?.spotify ?? null,
  };
}

export function mapPlaylist(p: SpPlaylist, userId: string | null): PlaylistInfo {
  const ownerId = p.owner?.id ?? "";
  return {
    id: p.id,
    name: p.name,
    description: stripHtml(p.description ?? ""),
    ownerName: p.owner?.display_name ?? ownerId,
    ownerId,
    imageUrl: image(p.images),
    trackCount: p.items?.total ?? p.tracks?.total ?? 0,
    snapshotId: p.snapshot_id,
    externalUrl: p.external_urls?.spotify ?? null,
    editable: !!userId && (ownerId === userId || !!p.collaborative),
  };
}

/** Spotify returns descriptions with HTML entities; display them as plain text only. */
export function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .slice(0, 300);
}
