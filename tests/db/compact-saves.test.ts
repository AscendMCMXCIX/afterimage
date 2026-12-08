import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import * as playlistActions from "@/server/actions/playlists";
import * as createActions from "@/server/actions/create";
import { demoDb } from "@/providers/demo/catalog";
import { MAX_ITEMS } from "@/lib/validation";
import { isItemRef, toItemRefs, withBaseRefs, type ItemOrRef } from "@/lib/item-refs";
import { insertAt, moveItem, removeAt, toggleFlag } from "@/lib/editor-ops";
import type { PlaylistItem } from "@/lib/playlist-types";
import { getVersionItems } from "@/server/playlists";
import { as, exportedPlaylist, reload, seedDemoUser, truncateAll, versionItems, type DemoAccount } from "./helpers";

/*
  Writes to a saved playlist send the tracks it already holds as references to the version the
  editor loaded (src/lib/item-refs.ts), so a 1,000-track save is tens of kilobytes, not most of the
  server-action body limit. The server rebuilds the list from its own stored copy. These check that
  the result is exactly what a whole-list save stores (repeated tracks, order, locks and pins,
  durations, target checks), that idempotency and the version check still hold, and that a
  reference to anything but the caller's own stored version is refused with nothing written.
*/

async function longImport(account: DemoAccount, trackCount: number): Promise<{ id: string; version: number; items: PlaylistItem[]; target: number; name: string }> {
  const ids = [...demoDb().tracks.keys()];
  // Every 40th track repeats the first, so the list holds repeated tracks (as an import can).
  const trackIds = Array.from({ length: trackCount }, (_, i) => (i % 40 === 39 ? ids[0]! : ids[i % ids.length]!));
  const remote = `dpl_compact${trackCount}${account.providerUserId.length}`;
  await db().insert(schema.demoRemotePlaylists).values({ id: remote, ownerProviderUserId: account.providerUserId, name: `Long ${trackCount}`, trackIds });
  const imported = await as(account.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remote }));
  if (!imported.ok) throw new Error(imported.error);
  const row = await reload(imported.data.id);
  return { id: row.id, version: row.currentVersion, items: (await getVersionItems(row.id, row.currentVersion))!, target: row.targetDurationMs, name: row.name };
}

/** A typical edit: one removed, one moved from the end to the top, a lock, a pin, and a track added. */
function edit(stored: PlaylistItem[]): PlaylistItem[] {
  let next = removeAt(stored, 5);
  next = moveItem(next, next.length - 3, 0);
  next = toggleFlag(next, 10, "locked");
  next = toggleFlag(next, 20, "pinned");
  const fresh = { ...stored[7]!, track: { ...stored[7]!.track, id: "dtrk_compact_new", title: "Added by search" }, reason: "You added it" };
  return insertAt(next, 30, fresh);
}

const bytes = (x: unknown) => Buffer.byteLength(JSON.stringify(x));

describe("compact saves of long playlists", () => {
  beforeEach(truncateAll);

  it("a 1,000-track save sent as references stores exactly what the whole list stores, in a fraction of the bytes", async () => {
    const account = await seedDemoUser("compact1000");
    const p = await longImport(account, MAX_ITEMS);
    expect(p.items).toHaveLength(MAX_ITEMS);
    expect(new Set(p.items.map((i) => i.track.id)).size).toBeLessThan(MAX_ITEMS); // repeated tracks
    const edited = edit(p.items).slice(0, MAX_ITEMS);
    const sent = toItemRefs(edited, p.items);
    expect(sent.filter((x) => !isItemRef(x))).toHaveLength(1);
    const input = { id: p.id, expectedVersion: p.version, name: p.name, description: "", targetDurationMs: p.target, items: sent, reason: "edited" };
    // The whole list is about 500 bytes a demo track (more for Spotify's); references about 60.
    expect(bytes(input)).toBeLessThan(80_000);
    expect(bytes({ ...input, items: edited })).toBeGreaterThan(5 * bytes(input));

    const saved = await as(account.jar, () => playlistActions.updatePlaylistAction(input));
    expect(saved).toEqual({ ok: true, data: { version: p.version + 1 } });
    const stored = await versionItems(p.id, p.version + 1);
    expect(stored).toEqual(edited);

    // The same edit sent whole (an older page) stores the same list.
    const whole = await as(account.jar, () => playlistActions.updatePlaylistAction({ ...input, expectedVersion: p.version + 1, items: edited }));
    expect(whole.ok, whole.ok ? "" : whole.error).toBe(true);
    expect(await versionItems(p.id, p.version + 2)).toEqual(stored);
  });

  it("references are resolved against the version saved, so locks, pins and repeated copies come out as sent", async () => {
    const account = await seedDemoUser("compactrepeat");
    const p = await longImport(account, 400);
    const firstId = p.items[0]!.track.id;
    const copies = p.items.map((it, i) => (it.track.id === firstId ? i : -1)).filter((i) => i >= 0);
    expect(copies.length).toBeGreaterThan(1);
    // Only the copies of the repeated track, the second one locked, in reverse order.
    const edited = toggleFlag(copies.map((i) => p.items[i]!).reverse(), 1, "locked");
    const res = await as(account.jar, () => playlistActions.updatePlaylistAction({ id: p.id, expectedVersion: p.version, name: p.name, description: "", targetDurationMs: p.target, items: toItemRefs(edited, p.items), reason: "edited" }));
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
    const stored = await versionItems(p.id, p.version + 1);
    expect(stored).toEqual(edited);
    expect(stored.map((i) => i.locked)).toEqual(edited.map((i) => i.locked));
  });

  it("a retry with the same key gets the first answer; a stale version is still a conflict", async () => {
    const account = await seedDemoUser("compactidem");
    const p = await longImport(account, 400);
    const input = { idempotencyKey: "compact-save-key-1", id: p.id, expectedVersion: p.version, name: p.name, description: "", targetDurationMs: p.target, items: toItemRefs(edit(p.items), p.items), reason: "edited" };
    const first = await as(account.jar, () => playlistActions.updatePlaylistAction(input));
    const again = await as(account.jar, () => playlistActions.updatePlaylistAction(input));
    expect(again).toEqual(first);
    expect((await reload(p.id)).currentVersion).toBe(p.version + 1);
    const different = await as(account.jar, () => playlistActions.updatePlaylistAction({ ...input, description: "changed" }));
    expect(different).toMatchObject({ ok: false, code: "conflict" });
    // Without a key, the version the references were made from is no longer current: refused.
    const stale = await as(account.jar, () => playlistActions.updatePlaylistAction({ ...input, idempotencyKey: undefined }));
    expect(stale).toMatchObject({ ok: false, code: "conflict" });
    expect((await reload(p.id)).currentVersion).toBe(p.version + 1);
  });

  it("the target check sees the referenced tracks' durations", async () => {
    const account = await seedDemoUser("compacttarget");
    const p = await longImport(account, 400);
    const filled = p.items.reduce((s, i) => s + i.track.durationMs, 0);
    const base = { id: p.id, expectedVersion: p.version, name: p.name, description: "", items: toItemRefs(p.items, p.items), reason: "edited" };
    // A target the referenced tracks fill (over the 10-hour allowance) is allowed...
    expect(await as(account.jar, () => playlistActions.updatePlaylistAction({ ...base, targetDurationMs: Math.floor(filled / 60_000) * 60_000 }))).toMatchObject({ ok: true });
    // ...one far beyond it is refused.
    const raised = await as(account.jar, () => playlistActions.updatePlaylistAction({ ...base, expectedVersion: p.version + 1, targetDurationMs: 150 * 60 * 60_000 }));
    expect(raised).toMatchObject({ ok: false, code: "limit" });
  });

  it("refuses references that don't point at the caller's own stored version, and writes nothing", async () => {
    const account = await seedDemoUser("compactbad");
    const other = await seedDemoUser("compactother");
    const p = await longImport(account, 400);
    const theirs = await exportedPlaylist(other);
    const theirTrack = (await versionItems(theirs.id, theirs.currentVersion))[0]!.track;
    const ok = toItemRefs(p.items.slice(0, 10), p.items) as ItemOrRef[];
    const attempts: [string, ItemOrRef[]][] = [
      ["past the end of the stored version", [...ok, { ref: 400, id: p.items[0]!.track.id, locked: false, pinned: false }]],
      ["at a position holding another track", [...ok, { ref: 3, id: p.items[200]!.track.id === p.items[3]!.track.id ? "dtrk_nope" : p.items[200]!.track.id, locked: false, pinned: false }]],
      ["a track only in another member's playlist", [...ok, { ref: 0, id: theirTrack.id === p.items[0]!.track.id ? "dtrk_nope" : theirTrack.id, locked: false, pinned: false }]],
      ["an id that exists nowhere", [{ ref: 0, id: "dtrk_does_not_exist", locked: false, pinned: false }]],
    ];
    for (const [what, items] of attempts) {
      const res = await as(account.jar, () => playlistActions.updatePlaylistAction({ id: p.id, expectedVersion: p.version, name: p.name, description: "", targetDurationMs: p.target, items, reason: "edited" }));
      expect(res, what).toMatchObject({ ok: false, code: "conflict" });
    }
    // Malformed references never reach the database.
    for (const items of [[{ ref: -1, id: "x", locked: false, pinned: false }], [{ ref: 1.5, id: "x", locked: false, pinned: false }], [{ ref: 0, id: "x" }], [{ ref: 0, id: "bad id!", locked: false, pinned: false }]]) {
      const res = await as(account.jar, () => playlistActions.updatePlaylistAction({ id: p.id, expectedVersion: p.version, name: p.name, description: "", targetDurationMs: p.target, items, reason: "edited" }));
      expect(res).toMatchObject({ ok: false, code: "invalid" });
    }
    // References into another member's playlist: that playlist isn't found, as with every action.
    const intoTheirs = await as(account.jar, () => playlistActions.updatePlaylistAction({ id: theirs.id, expectedVersion: theirs.currentVersion, name: "x", description: "", targetDurationMs: theirs.targetDurationMs, items: [{ ref: 0, id: theirTrack.id, locked: false, pinned: false }], reason: "edited" }));
    expect(intoTheirs).toMatchObject({ ok: false, code: "not_found" });
    const replaceTheirs = await as(account.jar, () => createActions.suggestReplacementsAction({ items: [{ ref: 0, id: theirTrack.id, locked: false, pinned: false }], index: 0, identity: theirs.identity, targetDurationMs: theirs.targetDurationMs, playlistId: theirs.id, baseVersion: theirs.currentVersion }));
    expect(replaceTheirs).toMatchObject({ ok: false, code: "not_found" });
    const applyTheirs = await as(account.jar, () => playlistActions.applyProposalAction({ id: theirs.id, baseVersion: theirs.currentVersion, mode: "preserve", items: [{ ref: 0, id: theirTrack.id, locked: false, pinned: false }], target: "new", name: "Copied" }));
    expect(applyTheirs).toMatchObject({ ok: false, code: "not_found" });
    // A draft has no stored version: a reference there is invalid, as is one without a playlist and version.
    const identity = (await reload(p.id)).identity;
    const draft = await as(account.jar, () => playlistActions.saveDraftAction({ name: "x", description: "", targetDurationMs: 60 * 60_000, items: [{ ref: 0, id: p.items[0]!.track.id, locked: false, pinned: false }], identity }));
    expect(draft).toMatchObject({ ok: false, code: "invalid" });
    const noBase = await as(account.jar, () => createActions.suggestReplacementsAction({ items: [{ ref: 0, id: p.items[0]!.track.id, locked: false, pinned: false }], index: 0, identity: (theirs.identity), targetDurationMs: p.target, playlistId: p.id }));
    expect(noBase).toMatchObject({ ok: false, code: "invalid" });
    // A version that is no longer kept.
    const gone = await as(account.jar, () => createActions.suggestReplacementsAction({ items: ok, index: 0, identity: theirs.identity, targetDurationMs: p.target, playlistId: p.id, baseVersion: p.version + 5 }));
    expect(gone).toMatchObject({ ok: false, code: "conflict" });

    expect((await reload(p.id)).currentVersion).toBe(p.version);
    expect(await db().select().from(schema.playlists).where(eq(schema.playlists.userId, account.user.id))).toHaveLength(1);
    expect((await reload(theirs.id)).currentVersion).toBe(theirs.currentVersion);
  });

  it("Replace and Fill on a 1,000-track playlist send references and find suggestions", async () => {
    const account = await seedDemoUser("compactreplace");
    const p = await longImport(account, MAX_ITEMS);
    const row = await reload(p.id);
    const items = toItemRefs(p.items.slice(1), p.items);
    expect(bytes(items)).toBeLessThan(70_000);
    const res = await as(account.jar, () => createActions.suggestReplacementsAction({ items, index: 500, identity: row.identity, targetDurationMs: row.targetDurationMs, playlistId: p.id, baseVersion: p.version }));
    expect(res.ok, res.ok ? "" : res.error).toBe(true);
  });

  it("applying a refresh sends the tracks it keeps as references and stores the proposal exactly", async () => {
    const account = await seedDemoUser("compactapply");
    const p = await longImport(account, 400);
    for (const mode of ["preserve", "smart"] as const) {
      const proposal = await as(account.jar, () => playlistActions.proposeChangeAction({ id: p.id, mode }));
      expect(proposal.ok, proposal.ok ? "" : proposal.error).toBe(true);
      if (!proposal.ok) return;
      const { baseVersion, items, baseRefs } = proposal.data;
      expect(baseRefs).toHaveLength(items.length);
      if (mode === "preserve") expect(baseRefs.every((r) => r !== null)).toBe(true);
      const sent = withBaseRefs(items, baseRefs);
      expect(bytes(sent)).toBeLessThan(bytes(items));
      const applied = await as(account.jar, () => playlistActions.applyProposalAction({ id: p.id, baseVersion, mode, items: sent, target: "this" }));
      expect(applied.ok, applied.ok ? "" : applied.error).toBe(true);
      if (applied.ok) expect(await versionItems(p.id, applied.data.version)).toEqual(items);
    }
  });
});
