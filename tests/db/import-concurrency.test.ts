import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import * as playlistActions from "@/server/actions/playlists";
import { resetUsageLimitOverrides } from "@/server/settings";
import { DEFAULT_LIMITS } from "@/lib/limits";
import { as, savePlaylist, seedDemoUser, truncateAll } from "./helpers";

/* Importing the same music-service playlist several times at once keeps one copy (regression). */
describe("concurrent imports", () => {
  beforeEach(truncateAll);

  it("parallel imports of one playlist create one copy and use one import", async () => {
    const account = await seedDemoUser("importer");
    const [remote] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, account.providerUserId)).limit(1);
    expect(remote, "the demo library seeds playlists").toBeTruthy();
    const results = await Promise.all(Array.from({ length: 6 }, () => as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote!.id }))));
    expect(results.every((r) => r.ok)).toBe(true);
    const ids = new Set(results.map((r) => (r.ok ? r.data.id : null)));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.ok && !r.data.existing).length).toBe(1);
    expect(await db().select().from(schema.playlists).where(eq(schema.playlists.userId, account.user.id))).toHaveLength(1);
    const imports = await db().select().from(schema.usageEvents).where(and(eq(schema.usageEvents.userId, account.user.id), eq(schema.usageEvents.kind, "import")));
    expect(imports).toHaveLength(1);
  });

  it("importing again later returns the existing copy without using an import", async () => {
    const account = await seedDemoUser("again");
    const [remote] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, account.providerUserId)).limit(1);
    const first = await as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote!.id }));
    const second = await as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote!.id }));
    expect(first.ok && second.ok && first.data.id === second.data.id && second.data.existing).toBe(true);
    const imports = await db().select().from(schema.usageEvents).where(and(eq(schema.usageEvents.userId, account.user.id), eq(schema.usageEvents.kind, "import")));
    expect(imports).toHaveLength(1);
  });

  it("one slot below the saved-playlist limit, parallel imports of one playlist all get the one copy", async () => {
    await resetUsageLimitOverrides(null);
    const account = await seedDemoUser("nearlimit");
    for (let i = 0; i < DEFAULT_LIMITS.member.savedPlaylists - 1; i++) await savePlaylist(account.user.id);
    const [remote] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, account.providerUserId)).limit(1);
    const results = await Promise.all(Array.from({ length: 4 }, () => as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote!.id }))));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(new Set(results.map((r) => (r.ok ? r.data.id : null))).size).toBe(1);
    expect(await db().select().from(schema.playlists).where(eq(schema.playlists.userId, account.user.id))).toHaveLength(DEFAULT_LIMITS.member.savedPlaylists);
  });
});
