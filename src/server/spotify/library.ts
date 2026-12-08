import "server-only";
import type { Track } from "@/lib/playlist-types";
import type { PlaylistInfo, UserLibrary, WriteResult } from "@/providers/types";
import { ProviderError } from "@/providers/types";
import { MAX_ITEMS } from "@/lib/validation";
import { spotifyFetch } from "./http";
import { TtlCache } from "./cache";
import { mapPlaylist, mapTrack, type SpPlaylist, type SpTrack } from "./map";

/*
  A signed-in user's Spotify library, using the paths current since February 2026:
  POST /me/playlists, GET/PUT/POST /playlists/{id}/items (playlist item field "item"; "track" is
  read as a fallback), PUT /playlists/{id}. A development-mode app can read items only of playlists
  the user owns or collaborates on.
*/
// One more than AFTERIMAGE can hold, so a longer playlist is recognised and refused, not cut.
const MAX_PLAYLIST_ITEMS = MAX_ITEMS + 1;
const PLAYLIST_LIST_TTL_MS = 60_000;
const playlistListCache = new TtlCache<Promise<{ items: PlaylistInfo[]; total: number }>>(200);

export class SpotifyLibrary implements UserLibrary {
  readonly id = "spotify" as const;
  /** Spotify takes at most 100 tracks per request. */
  readonly writeChunk = 100;
  constructor(private readonly token: () => Promise<string>, private readonly onUnauthorized: () => Promise<string>, private readonly spotifyUserId: string) {}

  private async call<T>(path: string, operation: string, method: "GET" | "POST" | "PUT" = "GET", body?: unknown): Promise<T> {
    return spotifyFetch<T>(path, { token: await this.token(), operation, method, body, onUnauthorized: this.onUnauthorized });
  }

  async listPlaylists(opts: { limit?: number; offset?: number } = {}) {
    const params = new URLSearchParams({ limit: String(Math.min(50, opts.limit ?? 50)), offset: String(opts.offset ?? 0) });
    // The Import page asks for this on every visit and again after each import (the action's
    // revalidation re-renders it). A short cache, shared by calls already in flight, keeps several
    // imports in a row from reading the same list from Spotify each time.
    const key = `${this.spotifyUserId}|${params}`;
    const hit = playlistListCache.get(key);
    if (hit) return hit;
    const load = (async () => {
      const json = await this.call<{ items: SpPlaylist[]; total: number }>(`/me/playlists?${params}`, "me_playlists");
      return { items: json.items.filter(Boolean).map((p) => mapPlaylist(p, this.spotifyUserId)), total: json.total };
    })();
    playlistListCache.set(key, load, PLAYLIST_LIST_TTL_MS);
    load.catch(() => playlistListCache.delete(key));
    return load;
  }

  async getPlaylist(id: string): Promise<PlaylistInfo | null> {
    const params = new URLSearchParams({ fields: "id,name,description,owner(id,display_name),images,snapshot_id,collaborative,external_urls,items(total),tracks(total)" });
    try {
      return mapPlaylist(await this.call<SpPlaylist>(`/playlists/${encodeURIComponent(id)}?${params}`, "playlist"), this.spotifyUserId);
    } catch (err) {
      if (err instanceof ProviderError && err.kind === "not_found") return null;
      throw err;
    }
  }

  async getPlaylistTracks(id: string): Promise<Track[]> {
    const out: Track[] = [];
    let url: string | null = `/playlists/${encodeURIComponent(id)}/items?limit=50&offset=0`;
    while (url && out.length < MAX_PLAYLIST_ITEMS) {
      const json: { items: { item?: SpTrack | null; track?: SpTrack | null }[]; next: string | null } = await this.call(url, "playlist_items");
      for (const entry of json.items) {
        const t = entry.item ?? entry.track;
        const mapped = t ? mapTrack(t) : null;
        if (mapped) out.push(mapped);
      }
      url = json.next;
    }
    return out;
  }

  async createPlaylist(input: { name: string; description: string; isPublic: boolean }): Promise<PlaylistInfo> {
    const p = await this.call<SpPlaylist>("/me/playlists", "create_playlist", "POST", { name: input.name.slice(0, 100), description: input.description.slice(0, 300), public: input.isPublic });
    return mapPlaylist(p, this.spotifyUserId);
  }

  async replaceItems(playlistId: string, trackIds: string[]): Promise<WriteResult> {
    const uris = trackIds.map((id) => `spotify:track:${id}`);
    const n = this.writeChunk;
    const first = uris.slice(0, n);
    let res = await this.call<{ snapshot_id: string }>(`/playlists/${encodeURIComponent(playlistId)}/items`, "replace_items", "PUT", { uris: first });
    for (let i = n; i < uris.length; i += n) {
      res = await this.call<{ snapshot_id: string }>(`/playlists/${encodeURIComponent(playlistId)}/items`, "add_items", "POST", { uris: uris.slice(i, i + n) });
    }
    return { snapshotId: res.snapshot_id };
  }

  async updateDetails(playlistId: string, input: { name?: string; description?: string }): Promise<void> {
    const body: Record<string, string> = {};
    if (input.name) body.name = input.name.slice(0, 100);
    if (input.description !== undefined) body.description = input.description.slice(0, 300);
    await this.call(`/playlists/${encodeURIComponent(playlistId)}`, "update_playlist", "PUT", body);
  }
}
