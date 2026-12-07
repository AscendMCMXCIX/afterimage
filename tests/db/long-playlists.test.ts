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

  it("a target beyond the allowance is refused unless the playlist already has it or its tracks fill it", async () => {
    const account = await seedDemoUser("target");
    const remote = await remoteOf(account.providerUserId, 400);
    const imported = await as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote }));
    const id = imported.ok ? imported.data.id : "";
    const [row] = await db().select().from(schema.playlists).where(eq(schema.playlists.id, id));
    const items = (await getVersionItems(id, row!.currentVersion))!;
    const base = { id, expectedVersion: row!.currentVersion, name: row!.name, description: "", items, reason: "edited" };
    // Raised far past both the allowance and what the tracks fill: refused, nothing changes.
    const raised = await as(account.jar, () => playlistActions.updatePlaylistAction({ ...base, targetDurationMs: 150 * 60 * 60_000 }));
    expect(raised).toMatchObject({ ok: false, code: "limit" });
    expect(raised.ok ? "" : raised.error).toMatch(/up to 10 hours/);
    // Within what the tracks fill (an imported playlist's own length): allowed.
    const filled = items.reduce((sum, i) => sum + i.track.durationMs, 0);
    expect(await as(account.jar, () => playlistActions.updatePlaylistAction({ ...base, targetDurationMs: Math.floor(filled / 60_000) * 60_000 }))).toMatchObject({ ok: true });

    // A generated draft can't be saved with a target beyond the allowance either.
    const few = items.slice(0, 5);
    const draft = await as(account.jar, () => playlistActions.saveDraftAction({ name: "x", description: "", targetDurationMs: 50 * 60 * 60_000, items: few, identity: row!.identity }));
    expect(draft).toMatchObject({ ok: false, code: "limit" });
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
