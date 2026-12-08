import "server-only";
import { and, eq } from "drizzle-orm";
import type { Track } from "@/lib/playlist-types";
import { demoDb } from "@/providers/demo/catalog";
import type { PlaylistInfo, UserLibrary, WriteResult } from "@/providers/types";
import { ProviderError } from "@/providers/types";
import { db, schema } from "../db";
import { randomToken } from "../crypto";

/*
  The demo music service: a simulated remote library (demo mode only, never with Spotify) so that
  saving, importing, external-change detection and automated refreshes can be exercised end to end
  without a real provider. Labelled "Demo service" everywhere it appears.
*/
export class DemoLibrary implements UserLibrary {
  readonly id = "demo" as const;
  /** As Spotify, so a cut-off write looks the same (the demo writes all at once). */
  readonly writeChunk = 100;
  constructor(private readonly demoUserId: string) {}

  private info(p: typeof schema.demoRemotePlaylists.$inferSelect): PlaylistInfo {
    return { id: p.id, name: p.name, description: p.description, ownerName: "You (demo)", ownerId: p.ownerProviderUserId, imageUrl: null, trackCount: p.trackIds.length, snapshotId: String(p.snapshot), externalUrl: null, editable: true };
  }

  async listPlaylists() {
    const rows = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, this.demoUserId));
    return { items: rows.map((r) => this.info(r)), total: rows.length };
  }

  private async row(id: string) {
    const rows = await db()
      .select()
      .from(schema.demoRemotePlaylists)
      .where(and(eq(schema.demoRemotePlaylists.id, id), eq(schema.demoRemotePlaylists.ownerProviderUserId, this.demoUserId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async getPlaylist(id: string) {
    const r = await this.row(id);
    return r ? this.info(r) : null;
  }

  async getPlaylistTracks(id: string): Promise<Track[]> {
    const r = await this.row(id);
    if (!r) throw new ProviderError("Playlist not found.", "not_found");
    const tracks = demoDb().tracks;
    return r.trackIds.map((t) => tracks.get(t)).filter((t): t is Track => !!t);
  }

  async createPlaylist(input: { name: string; description: string }) {
    const id = `dpl_${randomToken(9)}`;
    const [r] = await db().insert(schema.demoRemotePlaylists).values({ id, ownerProviderUserId: this.demoUserId, name: input.name, description: input.description, trackIds: [] }).returning();
    return this.info(r!);
  }

  async replaceItems(playlistId: string, trackIds: string[]): Promise<WriteResult> {
    const r = await this.row(playlistId);
    if (!r) throw new ProviderError("Playlist not found.", "not_found");
    const [u] = await db().update(schema.demoRemotePlaylists).set({ trackIds, snapshot: r.snapshot + 1, updatedAt: new Date() }).where(eq(schema.demoRemotePlaylists.id, playlistId)).returning();
    return { snapshotId: String(u!.snapshot) };
  }

  async updateDetails(playlistId: string, input: { name?: string; description?: string }) {
    const r = await this.row(playlistId);
    if (!r) throw new ProviderError("Playlist not found.", "not_found");
    await db()
      .update(schema.demoRemotePlaylists)
      .set({ name: input.name ?? r.name, description: input.description ?? r.description, snapshot: r.snapshot + 1, updatedAt: new Date() })
      .where(eq(schema.demoRemotePlaylists.id, playlistId));
  }
}

/** Seeds a few demo playlists the first time a demo account signs in (to try importing, several at once). */
export async function seedDemoLibrary(demoUserId: string): Promise<void> {
  const existing = await db().select({ id: schema.demoRemotePlaylists.id }).from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, demoUserId)).limit(1);
  if (existing.length) return;
  const all = [...demoDb().tracks.values()];
  const pick = (genre: string, n: number) => all.filter((t) => t.genres[0] === genre && t.durationMs > 100_000).filter((_, i) => i % 3 === 0).slice(0, n).map((t) => t.id);
  await db().insert(schema.demoRemotePlaylists).values([
    { id: `dpl_${randomToken(9)}`, ownerProviderUserId: demoUserId, name: "Late night bass", description: "Demo playlist", trackIds: [...pick("melodic bass", 9), ...pick("future bass", 6)] },
    { id: `dpl_${randomToken(9)}`, ownerProviderUserId: demoUserId, name: "Desk focus", description: "Demo playlist", trackIds: [...pick("lo-fi", 8), ...pick("chillhop", 6)] },
    { id: `dpl_${randomToken(9)}`, ownerProviderUserId: demoUserId, name: "Sunday house", description: "Demo playlist", trackIds: [...pick("deep house", 7), ...pick("melodic house", 5)] },
  ]);
}
