import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import * as playlistActions from "@/server/actions/playlists";
import * as createActions from "@/server/actions/create";
import { demoDb } from "@/providers/demo/catalog";
import { MAX_ITEMS } from "@/lib/validation";
import { getVersionItems } from "@/server/playlists";
import { as, seedDemoUser, truncateAll } from "./helpers";

/*
  Regression: an imported playlist keeps its own length as its target. Saves, Replace and Fill
  allowed at most 10 hours, so any import over about 160 tracks (production holds one of 22 hours)
  showed "Check the details" on every save, with zod's raw wording on Replace.
*/
async function remoteOf(providerUserId: string, trackCount: number) {
  const ids = [...demoDb().tracks.keys()];
  const trackIds = Array.from({ length: trackCount }, (_, i) => ids[i % ids.length]!);
  const id = `dpl_long${trackCount}`;
  await db().insert(schema.demoRemotePlaylists).values({ id, ownerProviderUserId: providerUserId, name: `Long ${trackCount}`, trackIds });
  return id;
}

describe("long imported playlists", () => {
  beforeEach(truncateAll);

  it("a 400-track import over 10 hours saves edits and finds replacements", async () => {
    const account = await seedDemoUser("long");
    const remote = await remoteOf(account.providerUserId, 400);
    const imported = await as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote }));
    expect(imported.ok).toBe(true);
    const id = imported.ok ? imported.data.id : "";
    const [row] = await db().select().from(schema.playlists).where(eq(schema.playlists.id, id));
    expect(row!.targetDurationMs).toBeGreaterThan(10 * 60 * 60_000);
    const items = (await getVersionItems(id, row!.currentVersion))!;
    expect(items).toHaveLength(400);

    const saved = await as(account.jar, () =>
      playlistActions.updatePlaylistAction({ id, expectedVersion: row!.currentVersion, name: row!.name, description: "edited", targetDurationMs: row!.targetDurationMs, items: items.slice(1), reason: "edited" }),
    );
    expect(saved).toMatchObject({ ok: true });

    const replace = await as(account.jar, () => createActions.suggestReplacementsAction({ items: items.slice(1), index: 398, identity: row!.identity, targetDurationMs: row!.targetDurationMs, playlistId: id }));
    expect(replace.ok, replace.ok ? "" : replace.error).toBe(true);
  });

  it("refuses a playlist longer than AFTERIMAGE can hold rather than importing part of it", async () => {
    const account = await seedDemoUser("toolong");
    const remote = await remoteOf(account.providerUserId, MAX_ITEMS + 5);
    const out = await as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote }));
    expect(out).toMatchObject({ ok: false, code: "limit" });
    expect(out.ok ? "" : out.error).toMatch(/up to 1,000 tracks/);
    expect(await db().select().from(schema.playlists).where(eq(schema.playlists.userId, account.user.id))).toHaveLength(0);
  });

  it("a value outside a schema's limits reads as plain words, not zod's wording", async () => {
    const account = await seedDemoUser("words");
    const out = await as(account.jar, () => createActions.suggestReplacementsAction({ items: [], index: 0, identity: {}, targetDurationMs: 10 ** 12 }));
    expect(out.ok).toBe(false);
    expect(out.ok ? "" : out.error).not.toMatch(/expected|<=|Too big/);
  });
});
