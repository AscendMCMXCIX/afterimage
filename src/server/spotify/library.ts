import "server-only";
import type { Track } from "@/lib/playlist-types";
import type { PlaylistInfo, UserLibrary, WriteResult } from "@/providers/types";
import { ProviderError } from "@/providers/types";
import { spotifyFetch } from "./http";
import { mapPlaylist, mapTrack, type SpPlaylist, type SpTrack } from "./map";

/*
  A signed-in user's Spotify library, using the paths current since February 2026:
  POST /me/playlists, GET/PUT/POST /playlists/{id}/items (playlist item field "item"; "track" is
  read as a fallback), PUT /playlists/{id}. A development-mode app can read items only of playlists
  the user owns or collaborates on.
*/
const MAX_PLAYLIST_ITEMS = 2000;

export class SpotifyLibrary implements UserLibrary {
  readonly id = "spotify" as const;
  constructor(private readonly token: () => Promise<string>, private readonly onUnauthorized: () => Promise<string>, private readonly spotifyUserId: string) {}

  private async call<T>(path: string, operation: string, method: "GET" | "POST" | "PUT" = "GET", body?: unknown): Promise<T> {
    return spotifyFetch<T>(path, { token: await this.token(), operation, method, body, onUnauthorized: this.onUnauthorized });
  }

  async listPlaylists(opts: { limit?: number; offset?: number } = {}) {
    const params = new URLSearchParams({ limit: String(Math.min(50, opts.limit ?? 50)), offset: String(opts.offset ?? 0) });
    const json = await this.call<{ items: SpPlaylist[]; total: number }>(`/me/playlists?${params}`, "me_playlists");
    return { items: json.items.filter(Boolean).map((p) => mapPlaylist(p, this.spotifyUserId)), total: json.total };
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
    const first = uris.slice(0, 100);
    let res = await this.call<{ snapshot_id: string }>(`/playlists/${encodeURIComponent(playlistId)}/items`, "replace_items", "PUT", { uris: first });
    for (let i = 100; i < uris.length; i += 100) {
      res = await this.call<{ snapshot_id: string }>(`/playlists/${encodeURIComponent(playlistId)}/items`, "add_items", "POST", { uris: uris.slice(i, i + 100) });
    }
    return { snapshotId: res.snapshot_id };
  }

  async updateDetails(playlistId: string, input: { name?: string; description?: string }): Promise<void> {
    const body: Record<string, string> = {};
    if (input.name) body.name = input.name.slice(0, 100);
    if (input.description !== undefined) body.description = input.description.slice(0, 300);
    await this.call(`/playlists/${encodeURIComponent(playlistId)}`, "update_playlist", "PUT", body);
  }

  async familiarTrackIds(): Promise<Set<string>> {
    const ids = new Set<string>();
    const collect = async (path: string, op: string, pick: (x: Record<string, unknown>) => SpTrack | undefined) => {
      try {
        const json = await this.call<{ items: Record<string, unknown>[] }>(path, op);
        for (const it of json.items) {
          const t = pick(it);
          if (t?.id) ids.add(t.id);
        }
      } catch (err) {
        if (!(err instanceof ProviderError && err.kind === "forbidden")) throw err;
      }
    };
    await collect("/me/top/tracks?limit=50&time_range=medium_term", "top_tracks", (x) => x as unknown as SpTrack);
    await collect("/me/player/recently-played?limit=50", "recently_played", (x) => x.track as SpTrack);
    await collect("/me/tracks?limit=50", "saved_tracks", (x) => x.track as SpTrack);
    return ids;
  }
}
