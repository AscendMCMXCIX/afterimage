import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/server/db";
import { ABANDONED_MS, once, purgeIdempotencyKeys, StillRunningError } from "@/server/idempotency";
import { opSummary, recordOp } from "@/server/metrics";
import { run } from "@/server/actions/result";
import { POST as clientEvents } from "@/app/api/client-events/route";
import { createUser, truncateAll } from "./helpers";
import { ConflictError } from "@/server/playlists";
import { ProviderError } from "@/providers/types";
import { eq } from "drizzle-orm";

/*
  Reliability plumbing: one-press writes (idempotency keys), anonymous operation metrics, the
  browser's anonymous failure reports, and the references that tie a failure message to its log.
*/

beforeEach(async () => {
  await truncateAll();
});

const KEY = "0b2e8f4c-1d2e-4f5a-9b8c-7d6e5f4a3b2c";
const settle = () => new Promise((r) => setTimeout(r, 150));

describe("once (idempotent writes)", () => {
  it("runs the work once for one key and returns the first result to a repeat", async () => {
    const u = await createUser();
    let runs = 0;
    const work = async () => ({ id: `p${++runs}` });
    expect(await once(u.id, KEY, "save", work)).toEqual({ id: "p1" });
    expect(await once(u.id, KEY, "save", work)).toEqual({ id: "p1" });
    expect(runs).toBe(1);
  });

  it("two requests with the same key at the same moment do the work once", async () => {
    const u = await createUser();
    let runs = 0;
    const work = async () => {
      runs++;
      await new Promise((r) => setTimeout(r, 300));
      return { id: "only" };
    };
    const [a, b] = await Promise.all([once(u.id, KEY, "save", work), once(u.id, KEY, "save", work)]);
    expect(a).toEqual({ id: "only" });
    expect(b).toEqual({ id: "only" });
    expect(runs).toBe(1);
  });

  it("a failed first attempt releases the key, so trying again really tries again", async () => {
    const u = await createUser();
    await expect(once(u.id, KEY, "save", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await once(u.id, KEY, "save", async () => "second")).toBe("second");
  });

  it("answers 'still working' instead of running twice when the first is slow", async () => {
    const u = await createUser();
    const slow = once(u.id, KEY, "save", () => new Promise((r) => setTimeout(() => r("done"), 1500)));
    await settle();
    await expect(once(u.id, KEY, "save", async () => "duplicate", { waitMs: 200 })).rejects.toBeInstanceOf(StillRunningError);
    expect(await slow).toBe("done");
  });

  it("treats a key whose first attempt never finished as abandoned", async () => {
    const u = await createUser();
    await db().insert(schema.idempotencyKeys).values({ userId: u.id, key: KEY, operation: "save", createdAt: new Date(Date.now() - ABANDONED_MS - 1000) });
    expect(await once(u.id, KEY, "save", async () => "fresh")).toBe("fresh");
  });

  it("keys belong to one user: another user's same key runs separately", async () => {
    const a = await createUser();
    const b = await createUser();
    expect(await once(a.id, KEY, "save", async () => "a")).toBe("a");
    expect(await once(b.id, KEY, "save", async () => "b")).toBe("b");
  });

  it("a key sent again with different details is refused, not answered with the first result", async () => {
    const u = await createUser();
    let runs = 0;
    const work = async () => ({ id: `p${++runs}` });
    expect(await once(u.id, KEY, "save", work, { request: { name: "A", items: [1, 2] } })).toEqual({ id: "p1" });
    // The same request (keys in another order) is a retry: the first answer.
    expect(await once(u.id, KEY, "save", work, { request: { items: [1, 2], name: "A" } })).toEqual({ id: "p1" });
    await expect(once(u.id, KEY, "save", work, { request: { name: "A", items: [1, 2, 3] } })).rejects.toBeInstanceOf(ConflictError);
    await expect(once(u.id, KEY, "export", work, { request: { name: "A", items: [1, 2] } })).rejects.toBeInstanceOf(ConflictError);
    expect(runs).toBe(1);
  });

  it("a Spotify write whose outcome is unknown is kept: a retry says so instead of doing it again", async () => {
    const u = await createUser();
    let runs = 0;
    const work = async () => {
      runs++;
      throw new ProviderError("Spotify didn't answer in time, so this may or may not have gone through.", "uncertain");
    };
    await expect(once(u.id, KEY, "export", work)).rejects.toMatchObject({ kind: "uncertain" });
    await expect(once(u.id, KEY, "export", work)).rejects.toMatchObject({ kind: "uncertain" });
    expect(runs).toBe(1);
  });

  it("without a valid key, just runs", async () => {
    const u = await createUser();
    expect(await once(u.id, "x", "save", async () => 1)).toBe(1);
    expect(await once(u.id, undefined, "save", async () => 2)).toBe(2);
    expect(await db().select().from(schema.idempotencyKeys)).toHaveLength(0);
  });

  it("old keys are purged", async () => {
    const u = await createUser();
    await db().insert(schema.idempotencyKeys).values({ userId: u.id, key: KEY, operation: "save", result: { value: 1 }, createdAt: new Date(Date.now() - 2 * 86_400_000) });
    expect(await purgeIdempotencyKeys()).toBe(1);
  });
});

describe("operation metrics", () => {
  it("counts each outcome with its timing, and nothing else", async () => {
    recordOp("action.save", "ok", 120);
    recordOp("action.save", "ok", 6000);
    recordOp("action.save", "internal", 50);
    recordOp("bad name with spaces", "ok", 1);
    await settle();
    const rows = await opSummary(1);
    const ok = rows.find((r) => r.operation === "action.save" && r.outcome === "ok");
    expect(ok).toMatchObject({ count: 2, avgMs: 3060, maxMs: 6000, slow: 1 });
    expect(rows.find((r) => r.outcome === "internal")?.count).toBe(1);
    expect(rows.some((r) => r.operation.includes(" "))).toBe(false);
  });

  it("every action records its outcome; an internal failure carries a reference that is logged with it", async () => {
    const res = await run("action.test_fail", async () => {
      throw new Error("database exploded");
    });
    expect(res).toMatchObject({ ok: false, code: "internal" });
    const ref = !res.ok ? res.ref : undefined;
    expect(ref).toMatch(/^[0-9a-f]{10}$/);
    expect(res.ok ? "" : res.error).not.toContain("exploded");
    const [logged] = await db().select().from(schema.appErrors).where(eq(schema.appErrors.source, "action.test_fail"));
    expect((logged?.context as { ref?: string }).ref).toBe(ref);
    await settle();
    expect((await opSummary(1)).find((r) => r.operation === "action.test_fail")?.outcome).toBe("internal");
  });
});

describe("browser failure reports", () => {
  const post = (body: unknown, origin = "http://127.0.0.1:3000") => clientEvents(new Request("http://127.0.0.1:3000/api/client-events", { method: "POST", body: JSON.stringify(body), headers: { Origin: origin } }));

  it("accepts a fixed kind and route template, and counts it", async () => {
    expect((await post({ kind: "render_error", route: "/playlists/:id" })).status).toBe(204);
    await settle();
    expect((await opSummary(1)).find((r) => r.operation === "client.render_error:/playlists/:id")?.count).toBe(1);
  });

  it("refuses anything else: other sites, other kinds, unknown codes, long text", async () => {
    expect((await post({ kind: "render_error", route: "/" }, "https://elsewhere.example")).status).toBe(403);
    expect((await post({ kind: "keystrokes", route: "/" })).status).toBe(400);
    expect((await post({ kind: "render_error", route: "/", code: "made_up" })).status).toBe(400);
    expect((await post({ kind: "render_error", route: "x".repeat(300) })).status).toBe(400);
  });

  it("counts a route that isn't one of the app's pages as 'other', never as the text sent", async () => {
    expect((await post({ kind: "action_timeout", route: "/search?q=my secret", code: "timeout" })).status).toBe(204);
    await settle();
    const ops = (await opSummary(1)).map((r) => r.operation);
    expect(ops).toContain("client.action_timeout:other");
    expect(ops.some((o) => o.includes("secret"))).toBe(false);
  });
});

describe("one press, one write (actions with idempotency keys)", () => {
  it("Save sent twice with the same key creates one playlist and answers the same id", async () => {
    const { saveDraftAction } = await import("@/server/actions/playlists");
    const { seedDemoUser, makeDraft, as, rowCount } = await import("./helpers");
    const account = await seedDemoUser();
    const d = await makeDraft();
    const input = { idempotencyKey: KEY, name: d.name, description: d.description, targetDurationMs: d.targetDurationMs, items: d.items, identity: d.identity };
    const [a, b] = await Promise.all([as(account.jar, () => saveDraftAction(input)), as(account.jar, () => saveDraftAction(input))]);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.data.id).toBe(b.data.id);
    expect(await rowCount(schema.playlists)).toBe(1);
  });

  it("Sync to a new Spotify playlist, retried with the same key, creates one remote playlist", async () => {
    const { exportPlaylistAction } = await import("@/server/actions/playlists");
    const { seedDemoUser, savePlaylist, as, rowCount } = await import("./helpers");
    const account = await seedDemoUser();
    const p = await savePlaylist(account.user.id);
    const remoteBefore = await rowCount(schema.demoRemotePlaylists);
    const first = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: KEY, id: p.id, target: "new" }));
    const again = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: KEY, id: p.id, target: "new" }));
    expect(first.ok && again.ok).toBe(true);
    if (first.ok && again.ok) expect(again.data.providerPlaylistId).toBe(first.data.providerPlaylistId);
    expect(await rowCount(schema.demoRemotePlaylists)).toBe(remoteBefore + 1);
  });

  it("Sync to a new playlist that fails after the playlist was created: a retry never creates a second one", async () => {
    const { vi } = await import("vitest");
    const { DemoLibrary } = await import("@/server/demo/library");
    const { exportPlaylistAction } = await import("@/server/actions/playlists");
    const { seedDemoUser, savePlaylist, as, rowCount } = await import("./helpers");
    const account = await seedDemoUser();
    const p = await savePlaylist(account.user.id);
    const remoteBefore = await rowCount(schema.demoRemotePlaylists);
    const failing = vi.spyOn(DemoLibrary.prototype, "replaceItems").mockRejectedValueOnce(new Error("lost"));
    const first = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: KEY, id: p.id, target: "new" }));
    expect(first).toMatchObject({ ok: false, code: "provider_uncertain" });
    const again = await as(account.jar, () => exportPlaylistAction({ idempotencyKey: KEY, id: p.id, target: "new" }));
    expect(again).toMatchObject({ ok: false, code: "provider_uncertain" });
    failing.mockRestore();
    expect(await rowCount(schema.demoRemotePlaylists)).toBe(remoteBefore + 1);
    // The playlist is linked, so the next Sync (a new intent) updates it.
    const [row] = await db().select({ link: schema.playlists.providerPlaylistId }).from(schema.playlists).where(eq(schema.playlists.id, p.id));
    expect(row?.link).toBeTruthy();
  });

  it("a saved edit retried with the same key gets its first answer, not a version conflict", async () => {
    const { updatePlaylistAction } = await import("@/server/actions/playlists");
    const { seedDemoUser, savePlaylist, as, versionItems } = await import("./helpers");
    const account = await seedDemoUser();
    const p = await savePlaylist(account.user.id);
    const items = await versionItems(p.id, 1);
    const input = { idempotencyKey: KEY, id: p.id, expectedVersion: 1, name: "Renamed", description: "", targetDurationMs: p.targetDurationMs, items: items.slice(1), reason: "edited" };
    const first = await as(account.jar, () => updatePlaylistAction(input));
    const again = await as(account.jar, () => updatePlaylistAction(input));
    expect(first).toEqual({ ok: true, data: { version: 2 } });
    expect(again).toEqual({ ok: true, data: { version: 2 } });
    // A different press on the same stale version is still a conflict.
    const other = await as(account.jar, () => updatePlaylistAction({ ...input, idempotencyKey: "1b2e8f4c-1d2e-4f5a-9b8c-7d6e5f4a3b2c" }));
    expect(other.ok ? null : other.code).toBe("conflict");
  });
});

describe("refresh runs marked seen", () => {
  it("opening one playlist's history marks only that playlist's runs", async () => {
    const { markRunsSeenAction } = await import("@/server/actions/automation");
    const { seedDemoUser, savePlaylist, as } = await import("./helpers");
    const account = await seedDemoUser();
    const [one, two] = [await savePlaylist(account.user.id), await savePlaylist(account.user.id)];
    for (const p of [one, two]) await db().insert(schema.refreshRuns).values({ playlistId: p.id, userId: account.user.id, trigger: "schedule", status: "succeeded", finishedAt: new Date() });
    expect((await as(account.jar, () => markRunsSeenAction({ playlistId: one.id }))).ok).toBe(true);
    const runs = await db().select().from(schema.refreshRuns);
    expect(runs.find((r) => r.playlistId === one.id)!.seenAt).not.toBeNull();
    expect(runs.find((r) => r.playlistId === two.id)!.seenAt).toBeNull();
  });
});

describe("sync refuses to overwrite edits made on the music service", () => {
  it("answers with the conflict code (so the page can offer Review or Overwrite), and overwrites only when asked", async () => {
    const { exportPlaylistAction } = await import("@/server/actions/playlists");
    const { seedDemoUser, exportedPlaylist, as } = await import("./helpers");
    const account = await seedDemoUser();
    const p = await exportedPlaylist(account);
    const [r] = await db().select().from(schema.demoRemotePlaylists).where(eq(schema.demoRemotePlaylists.id, p.providerPlaylistId!));
    await db().update(schema.demoRemotePlaylists).set({ trackIds: r!.trackIds.slice(1), snapshot: r!.snapshot + 1 }).where(eq(schema.demoRemotePlaylists.id, r!.id));
    const refused = await as(account.jar, () => exportPlaylistAction({ id: p.id, target: "linked" }));
    expect(refused.ok ? null : refused.code).toBe("conflict");
    expect((await as(account.jar, () => exportPlaylistAction({ id: p.id, target: "linked", overwrite: true }))).ok).toBe(true);
  });
});

describe("admin diagnostics", () => {
  it("groups operations, separates browser reports, pings the database and finds a reference", async () => {
    const { diagnostics, findReference } = await import("@/server/admin/diagnostics");
    recordOp("action.save", "ok", 100);
    recordOp("action.save", "ok", 300);
    recordOp("action.save", "timeout", 9000);
    recordOp("client.action_timeout:/create", "timeout", 0);
    await settle();
    const d = await diagnostics(7);
    const save = d.server.find((h) => h.operation === "action.save")!;
    expect(save).toMatchObject({ total: 3, failures: 1, slow: 1, maxMs: 9000, codes: [{ code: "timeout", count: 1 }] });
    expect(save.avgMs).toBe(3133);
    expect(d.browser.map((h) => h.operation)).toEqual(["client.action_timeout:/create"]);
    expect(d.db.ok).toBe(true);
    await db().insert(schema.appErrors).values({ source: "action.save", message: "boom", context: { ref: "3fa9c01b2d" } });
    expect((await findReference("3FA9C01B2D")).map((e) => e.message)).toEqual(["boom"]);
    expect(await findReference("not-a-ref'; drop")).toEqual([]);
  });
});
