import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import * as playlistActions from "@/server/actions/playlists";
import { resetUsageLimitOverrides } from "@/server/settings";
import { DEFAULT_LIMITS } from "@/lib/limits";
import { as, savePlaylist, seedDemoUser, truncateAll } from "./helpers";
import { localWorkOwner } from "@/server/crypto";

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

  it("an import sent from a queue kept for another account is refused and imports nothing (review regression)", async () => {
    const a = await seedDemoUser("queueowner");
    const b = await seedDemoUser("nextperson");
    const [remote] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, b.providerUserId)).limit(1);
    const out = await as(b.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote!.id, idempotencyKey: "owner-key-0001", owner: localWorkOwner(a.user.id) }));
    expect(out).toMatchObject({ ok: false, code: "session_changed" });
    expect(await db().select().from(schema.playlists).where(eq(schema.playlists.userId, b.user.id))).toHaveLength(0);
    const mine = await as(b.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote!.id, idempotencyKey: "owner-key-0002", owner: localWorkOwner(b.user.id) }));
    expect(mine.ok).toBe(true);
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

  it("an import refused because the account's allowance ran out says so, so the Import page's queue stops sending the rest", async () => {
    await resetUsageLimitOverrides(null);
    const account = await seedDemoUser("atlimit");
    for (let i = 0; i < DEFAULT_LIMITS.member.savedPlaylists; i++) await savePlaylist(account.user.id);
    const [remote] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, account.providerUserId)).limit(1);
    const out = await as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote!.id, idempotencyKey: "limit-key-0001" }));
    expect(out).toMatchObject({ ok: false, code: "limit", allowance: true });
    expect(out.ok ? "" : out.error).toMatch(/keep up to/);
  });

  it("a refusal about the playlist itself (it is empty) is not an allowance", async () => {
    await resetUsageLimitOverrides(null);
    const account = await seedDemoUser("emptyone");
    const [remote] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, account.providerUserId)).limit(1);
    await db().update(schema.demoRemotePlaylists).set({ trackIds: [] }).where(eq(schema.demoRemotePlaylists.id, remote!.id));
    const out = await as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote!.id }));
    expect(out).toMatchObject({ ok: false, code: "limit" });
    expect(out).not.toHaveProperty("allowance");
  });
});
