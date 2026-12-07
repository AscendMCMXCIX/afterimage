import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { generateAction, importChatGptAnswerAction } from "@/server/actions/create";
import { applyProposalAction, proposeFromChatGptAction, saveDraftAction } from "@/server/actions/playlists";
import { trackKey } from "@/engine/track-text";
import type { PlaylistItem, Track } from "@/lib/playlist-types";
import { demoDb } from "@/providers/demo/catalog";
import { newJar, withJar } from "./next-mocks";
import { as, exportedPlaylist, reload, request, savePlaylist, seedDemoUser, setFlags, truncateAll, versionItems, type DemoAccount } from "./helpers";

/*
  The manual ChatGPT handoff through the real actions and database: who may call it, that its draft
  saves through the ordinary save action, and that a refresh keeps locked and pinned tracks, adds
  no duplicates and applies as a normal version. No AI is called: answers are written here.
*/

const answerOf = (tracks: Pick<Track, "title" | "artists">[]) => "```json\n" + JSON.stringify({ format: "afterimage-playlist-v1", tracks: tracks.map((t) => ({ artist: t.artists[0]!.name, title: t.title, why: "test" })) }) + "\n```";
const clean = [...demoDb().tracks.values()].filter((t) => !/remix|live|acoustic|edit|version/i.test(t.title));
/** One track per artist, so the per-artist cap doesn't decide the count. */
const variety = [...new Map(clean.map((t) => [t.artists[0]!.id, t])).values()];

let a: DemoAccount;

beforeAll(async () => {
  await truncateAll();
  a = await seedDemoUser("chatgpt");
});

describe("importChatGptAnswerAction", () => {
  it("refuses a caller who isn't signed in (guests off)", async () => {
    await setFlags({ guestMode: false });
    withJar(newJar());
    const res = await importChatGptAnswerAction({ request: { name: "x", targetDurationMs: 20 * 60_000, references: [] }, answer: answerOf(clean.slice(0, 3)) });
    expect(res.ok).toBe(false);
    expect(res.ok ? "" : res.code).toBe("unauthenticated");
  });

  it("makes a draft that saves through the ordinary save action", async () => {
    const res = await as(a.jar, () => importChatGptAnswerAction({ request: { name: "From ChatGPT", targetDurationMs: 20 * 60_000, references: [{ kind: "text", label: "calm evening" }], advanced: { maxPerArtist: 2 } }, answer: answerOf(variety.slice(0, 12)) }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const d = res.data;
    expect(d.items.length).toBeGreaterThan(2);
    expect(new Set(d.items.map((i) => trackKey(i.track))).size).toBe(d.items.length);
    const saved = await as(a.jar, () => saveDraftAction({ name: d.name, description: d.description, targetDurationMs: d.targetDurationMs, items: d.items, identity: d.identity, request: d.request }));
    expect(saved.ok).toBe(true);
  });

  it("refuses an oversized or unreadable answer before matching", async () => {
    const big = await as(a.jar, () => importChatGptAnswerAction({ request: { name: "x", targetDurationMs: 20 * 60_000, references: [] }, answer: "x".repeat(70_000) }));
    expect(big.ok ? "" : big.code).toBe("invalid");
    const none = await as(a.jar, () => importChatGptAnswerAction({ request: { name: "x", targetDurationMs: 20 * 60_000, references: [] }, answer: "no tracks in here" }));
    expect(none.ok ? "" : none.code).toBe("input");
  });
});

describe("proposeFromChatGptAction", () => {
  it("swaps only unlocked, unpinned tracks, adds no duplicates and applies as a new version", async () => {
    const playlist = await exportedPlaylist(a, (items: PlaylistItem[]) => items.map((it, i) => ({ ...it, locked: i === 0, pinned: i === 1 })));
    const before = await versionItems(playlist.id, 1);
    const inList = new Set(before.map((i) => trackKey(i.track)));
    const fresh = variety.filter((t) => !inList.has(trackKey(t))).slice(0, 10);
    // One suggestion already in the playlist, which must not be added twice.
    const res = await as(a.jar, () => proposeFromChatGptAction({ id: playlist.id, answer: answerOf([before[3]!.track, ...fresh]), rotationPercent: 30 }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const p = res.data;
    expect(p.mode).toBe("smart");
    expect(p.items).toHaveLength(before.length);
    expect(p.items[0]!.track.id).toBe(before[0]!.track.id);
    expect(p.items[1]!.track.id).toBe(before[1]!.track.id);
    expect(new Set(p.items.map((i) => trackKey(i.track))).size).toBe(p.items.length);
    expect(p.diff.added).toBeGreaterThan(0);
    expect(p.diff.added).toBeLessThanOrEqual(Math.round((before.length - 2) * 0.3));
    const applied = await as(a.jar, () => applyProposalAction({ id: playlist.id, baseVersion: p.baseVersion, mode: p.mode, items: p.items, target: "this" }));
    expect(applied.ok).toBe(true);
    expect((await reload(playlist.id)).currentVersion).toBe(2);
  });

  it("remembers the swapped-out recordings of a curation v2 playlist, so a later refresh doesn't bring them back", async () => {
    const value = { guestMode: true, newAccounts: true, automation: true, inactiveDeletion: true, maintenanceMessage: null, curationV2: true };
    await db().insert(schema.appSettings).values({ key: "feature_flags", value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
    try {
      const draft = await as(a.jar, () => generateAction(request("v2 chatgpt", 30, "rock")));
      if (!draft.ok) throw new Error(draft.error);
      const stored = draft.data.request?.curation;
      expect(stored?.version).toBe(2);
      const playlist = await savePlaylist(a.user.id, draft.data);
      const before = await versionItems(playlist.id, playlist.currentVersion);
      const inList = new Set(before.map((i) => trackKey(i.track)));
      const fresh = variety.filter((t) => !inList.has(trackKey(t))).slice(0, 10);
      const res = await as(a.jar, () => proposeFromChatGptAction({ id: playlist.id, answer: answerOf(fresh), rotationPercent: 30 }));
      if (!res.ok) throw new Error(res.error);
      const removed = res.data.removedItems.map((i) => stored!.recordings[i.track.id]).filter(Boolean);
      expect(removed.length).toBeGreaterThan(0);
      expect(res.data.curation?.recentlyRemoved).toEqual(removed);
      const p = res.data;
      const applied = await as(a.jar, () => applyProposalAction({ id: playlist.id, baseVersion: p.baseVersion, mode: p.mode, items: p.items, target: "this", curation: p.curation }));
      expect(applied.ok).toBe(true);
      const after = (await reload(playlist.id)).request?.curation;
      expect(after?.recentlyRemoved).toEqual(expect.arrayContaining(removed as string[]));
      // The recordings map now holds only tracks still in the list.
      for (const id of Object.keys(after?.recordings ?? {})) expect(p.items.some((i) => i.track.id === id)).toBe(true);
    } finally {
      await setFlags({});
    }
  });

  it("changes nothing when every track is locked", async () => {
    const playlist = await exportedPlaylist(a, (items: PlaylistItem[]) => items.map((it) => ({ ...it, locked: true })));
    const res = await as(a.jar, () => proposeFromChatGptAction({ id: playlist.id, answer: answerOf(clean.slice(0, 5)) }));
    expect(res.ok ? "" : res.code).toBe("input");
    const versions = await db().select().from(schema.playlistVersions).where(eq(schema.playlistVersions.playlistId, playlist.id));
    expect(versions).toHaveLength(1);
  });
});
