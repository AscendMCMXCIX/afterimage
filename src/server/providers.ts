import "server-only";
import { and, eq } from "drizzle-orm";
import { DemoCatalog } from "@/providers/demo/catalog";
import type { CatalogSource, UserLibrary } from "@/providers/types";
import { ProviderError } from "@/providers/types";
import type { ProviderId } from "@/lib/playlist-types";
import { db, schema } from "./db";
import { isDemoMode, spotifyConfigured } from "./env";
import { SpotifyCatalog } from "./spotify/catalog";
import { SpotifyLibrary } from "./spotify/library";
import { getAppToken, getUserToken } from "./spotify/tokens";
import { DemoLibrary } from "./demo/library";

/*
  Chooses the music provider for a request. Demo mode (loopback only) uses the fictional demo
  catalogue and the simulated demo service; otherwise Spotify — with the user's token when they have
  connected, or the app's client-credentials token for guests (catalogue reads only).
*/

export function activeProvider(): ProviderId | null {
  if (isDemoMode()) return "demo";
  if (spotifyConfigured()) return "spotify";
  return null;
}

export class ProviderUnavailableError extends Error {
  constructor() {
    super("No music service is configured on this server yet.");
  }
}

export async function connectionFor(userId: string) {
  const provider = activeProvider();
  if (!provider) return null;
  const rows = await db()
    .select()
    .from(schema.providerConnections)
    .where(and(eq(schema.providerConnections.userId, userId), eq(schema.providerConnections.provider, provider)))
    .limit(1);
  return rows[0] ?? null;
}

export async function catalogFor(userId: string | null): Promise<CatalogSource> {
  const provider = activeProvider();
  if (provider === "demo") return new DemoCatalog();
  if (provider !== "spotify") throw new ProviderUnavailableError();
  if (userId) {
    const conn = await connectionFor(userId);
    if (conn && conn.status === "active") return new SpotifyCatalog(() => getUserToken(userId), () => getUserToken(userId, true));
  }
  return new SpotifyCatalog(getAppToken);
}

/** The user's library on the active provider, or a ProviderError("auth") when not connected. */
export async function libraryFor(userId: string): Promise<UserLibrary> {
  const provider = activeProvider();
  if (!provider) throw new ProviderUnavailableError();
  const conn = await connectionFor(userId);
  if (!conn || conn.status !== "active") throw new ProviderError(provider === "spotify" ? "Connect Spotify to use your playlists." : "Connect the demo service first.", "auth");
  if (provider === "demo") return new DemoLibrary(conn.providerUserId);
  return new SpotifyLibrary(() => getUserToken(userId), () => getUserToken(userId, true), conn.providerUserId);
}
