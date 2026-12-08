import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import * as playlistActions from "@/server/actions/playlists";
import * as createActions from "@/server/actions/create";
import { toItemRefs } from "@/lib/item-refs";
import * as automationActions from "@/server/actions/automation";
import * as accountActions from "@/server/actions/account";
import { getOwnedPlaylist, listPlaylists, NotFoundError, type PlaylistRow } from "@/server/playlists";
import type { PlaylistItem } from "@/lib/playlist-types";
import { newJar } from "./next-mocks";
import { as, exportedPlaylist, reload, seedDemoUser, truncateAll, versionItems, type DemoAccount } from "./helpers";

/*
  Insecure direct object references: user B (signed in, with their own demo connection) tries every
  playlist action against user A's playlist id. Each must answer "not found" and change nothing.
*/

type Result = { ok: boolean; code?: string };
const refsTo = (list: PlaylistItem[]) => toItemRefs(list, items);

let a: DemoAccount;
let b: DemoAccount;
let playlist: PlaylistRow;
let items: PlaylistItem[];
let feedbackId: string;

async function snapshot() {
  const p = await reload(playlist.id);
  const versions = await db().select().from(schema.playlistVersions).where(eq(schema.playlistVersions.playlistId, playlist.id));
  const remote = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.id, playlist.providerPlaylistId!));
  const automations = await db().select().from(schema.automations).where(eq(schema.automations.playlistId, playlist.id));
  const bRemote = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.ownerProviderUserId, b.providerUserId));
  const bPlaylists = await db().select().from(schema.playlists).where(eq(schema.playlists.userId, b.user.id));
  const jobs = await db().select().from(schema.jobs);
  const feedback = await db().select().from(schema.feedback);
  return JSON.stringify({ p, versions, remote, automations, bRemote, bPlaylists, jobs, feedback });
}

const attempts: Record<string, () => Promise<Result>> = {
  updatePlaylistAction: () => playlistActions.updatePlaylistAction({ id: playlist.id, expectedVersion: 1, name: "Hijacked", description: "", targetDurationMs: playlist.targetDurationMs, items: items.slice(1), reason: "edited" }),
  // The same writes with A's tracks sent as references to A's stored version (src/lib/item-refs.ts).
  updateWithReferences: () => playlistActions.updatePlaylistAction({ id: playlist.id, expectedVersion: 1, name: "Hijacked", description: "", targetDurationMs: playlist.targetDurationMs, items: refsTo(items.slice(1)), reason: "edited" }),
  applyWithReferences: () => playlistActions.applyProposalAction({ id: playlist.id, baseVersion: 1, mode: "preserve", items: refsTo(items), target: "new", name: "Copied" }),
  replaceWithReferences: () => createActions.suggestReplacementsAction({ items: refsTo(items), index: 0, identity: playlist.identity, targetDurationMs: playlist.targetDurationMs, playlistId: playlist.id, baseVersion: 1 }),
  restoreVersionAction: () => playlistActions.restoreVersionAction({ id: playlist.id, version: 1 }),
  deletePlaylistAction: () => playlistActions.deletePlaylistAction({ id: playlist.id }),
  exportNew: () => playlistActions.exportPlaylistAction({ id: playlist.id, target: "new" }),
  exportLinked: () => playlistActions.exportPlaylistAction({ id: playlist.id, target: "linked", overwrite: true }),
  proposeSmart: () => playlistActions.proposeChangeAction({ id: playlist.id, mode: "smart" }),
  proposePreserve: () => playlistActions.proposeChangeAction({ id: playlist.id, mode: "preserve" }),
  proposeChatGpt: () => playlistActions.proposeFromChatGptAction({ id: playlist.id, answer: "1. Some Artist – Some Title" }),
  applyThis: () => playlistActions.applyProposalAction({ id: playlist.id, baseVersion: 1, mode: "smart", items: items.slice(2), target: "this" }),
  applyNew: () => playlistActions.applyProposalAction({ id: playlist.id, baseVersion: 1, mode: "rebuild", items, target: "new", name: "Copied" }),
  feedbackOnPlaylist: () => playlistActions.feedbackAction({ kind: "dislike_track", subjectKey: "x", label: "x", playlistId: playlist.id }),
  saveAutomationAction: () => automationActions.saveAutomationAction({ playlistId: playlist.id, settings: { enabled: true, frequency: "weekly", daysOfWeek: [2], timeOfDay: "08:00", timezone: "UTC", rotationPercent: 40, onExternalChange: "adopt" } }),
  setAutomationPausedAction: () => automationActions.setAutomationPausedAction({ playlistId: playlist.id, paused: true }),
  refreshNowAction: () => automationActions.refreshNowAction({ playlistId: playlist.id }),
};

beforeAll(async () => {
  await truncateAll();
  a = await seedDemoUser("alice");
  b = await seedDemoUser("bob");
  playlist = await exportedPlaylist(a);
  items = await versionItems(playlist.id, 1);
  const res = await as(a.jar, () => automationActions.saveAutomationAction({ playlistId: playlist.id, settings: { enabled: true, frequency: "weekly", daysOfWeek: [1], timeOfDay: "07:00", timezone: "UTC", rotationPercent: 15, onExternalChange: "adopt" } }));
  expect(res.ok).toBe(true);
  await as(a.jar, () => playlistActions.feedbackAction({ kind: "dislike_artist", subjectKey: "dart_x", label: "Someone", playlistId: playlist.id }));
  const [f] = await db().select().from(schema.feedback).where(eq(schema.feedback.userId, a.user.id));
  feedbackId = f!.id;
  await db().insert(schema.refreshRuns).values({ playlistId: playlist.id, userId: a.user.id, trigger: "manual", status: "succeeded" });
});

describe("user B cannot touch user A's playlist", () => {
  for (const [name, attempt] of Object.entries(attempts)) {
    it(`${name}: not found, nothing changes`, async () => {
      const before = await snapshot();
      const res = await as(b.jar, attempt);
      expect(res.ok).toBe(false);
      expect(res.code).toBe("not_found");
      expect(await snapshot()).toBe(before);
    });
  }

  it("reads are scoped to the owner", async () => {
    await expect(getOwnedPlaylist(b.user.id, playlist.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await listPlaylists(b.user.id)).map((p) => p.id)).not.toContain(playlist.id);
    expect((await listPlaylists(a.user.id)).map((p) => p.id)).toContain(playlist.id);
  });

  it("feedback and run removal only ever touch the caller's own rows", async () => {
    const before = await snapshot();
    expect((await as(b.jar, () => playlistActions.removeFeedbackAction({ id: feedbackId }))).ok).toBe(true);
    expect((await as(b.jar, () => accountActions.dismissFeedbackForPlaylist({ playlistId: playlist.id }))).ok).toBe(true);
    expect((await as(b.jar, () => automationActions.markRunsSeenAction({ playlistId: playlist.id }))).ok).toBe(true);
    expect(await snapshot()).toBe(before);
    const [run] = await db().select().from(schema.refreshRuns).where(eq(schema.refreshRuns.userId, a.user.id));
    expect(run!.seenAt).toBeNull();
  });

  it("B cannot import A's demo playlist by its provider id", async () => {
    const remoteId = playlist.providerPlaylistId!;
    const res = await as(b.jar, () => playlistActions.importPlaylistAction({ providerPlaylistId: remoteId }));
    expect(res.ok).toBe(false);
    expect(await db().select().from(schema.playlists).where(eq(schema.playlists.userId, b.user.id))).toHaveLength(0);
  });

  it("the same actions work for the owner (the inputs above are valid)", async () => {
    const update = await as(a.jar, () => playlistActions.updatePlaylistAction({ id: playlist.id, expectedVersion: 1, name: "Mine", description: "", targetDurationMs: playlist.targetDurationMs, items: items.slice(1), reason: "edited" }));
    expect(update).toEqual({ ok: true, data: { version: 2 } });
    expect((await as(a.jar, () => playlistActions.restoreVersionAction({ id: playlist.id, version: 1 }))).ok).toBe(true);
    expect((await as(a.jar, () => playlistActions.proposeChangeAction({ id: playlist.id, mode: "preserve" }))).ok).toBe(true);
    expect((await as(a.jar, () => playlistActions.exportPlaylistAction({ id: playlist.id, target: "linked", overwrite: true }))).ok).toBe(true);
    expect((await as(a.jar, () => automationActions.setAutomationPausedAction({ playlistId: playlist.id, paused: true }))).ok).toBe(true);
    expect((await as(a.jar, () => playlistActions.removeFeedbackAction({ id: feedbackId }))).ok).toBe(true);
    expect(await db().select().from(schema.feedback).where(eq(schema.feedback.id, feedbackId))).toHaveLength(0);
    expect((await as(a.jar, () => playlistActions.deletePlaylistAction({ id: playlist.id }))).ok).toBe(true);
    expect(await db().select().from(schema.playlists).where(eq(schema.playlists.id, playlist.id))).toHaveLength(0);
  });
});

describe("signed-out callers", () => {
  it("every member action refuses with unauthenticated and writes nothing", async () => {
    const owner = await seedDemoUser("carol");
    const p = await exportedPlaylist(owner);
    playlist = p;
    items = await versionItems(p.id, 1);
    const jar = newJar();
    // Replace also serves guests (for drafts); references are refused for anyone without the playlist.
    const { replaceWithReferences, ...memberAttempts } = attempts;
    expect(await as(jar, replaceWithReferences!)).toMatchObject({ ok: false, code: "invalid" });
    const memberOnly: Record<string, () => Promise<Result>> = {
      ...memberAttempts,
      saveDraftAction: () => playlistActions.saveDraftAction({ name: "x", description: "", targetDurationMs: 600_000, items, identity: p.identity }),
      importPlaylistAction: () => playlistActions.importPlaylistAction({ providerPlaylistId: p.providerPlaylistId }),
      removeFeedbackAction: () => playlistActions.removeFeedbackAction({ id: feedbackId }),
      markRunsSeenAction: () => automationActions.markRunsSeenAction({ playlistId: p.id }),
      updatePreferencesAction: () => accountActions.updatePreferencesAction({ explicit: "avoid", defaultDurationMin: 60, defaultRotationPercent: 20 }),
      disconnectProviderAction: () => accountActions.disconnectProviderAction(),
      deleteAccountAction: () => accountActions.deleteAccountAction({ confirm: "DELETE" }),
      signOutEverywhereAction: () => accountActions.signOutEverywhereAction(),
      dismissFeedbackForPlaylist: () => accountActions.dismissFeedbackForPlaylist({ playlistId: p.id }),
    };
    const counts = async () => JSON.stringify(await Promise.all([schema.users, schema.playlists, schema.playlistVersions, schema.automations, schema.feedback, schema.sessions, schema.providerConnections, schema.jobs, schema.demoRemotePlaylists].map((t) => db().select().from(t))));
    const before = await counts();
    for (const [name, attempt] of Object.entries(memberOnly)) {
      const res = await as(jar, attempt);
      expect(res, name).toMatchObject({ ok: false, code: "unauthenticated" });
    }
    expect(await counts()).toBe(before);
  });
});
