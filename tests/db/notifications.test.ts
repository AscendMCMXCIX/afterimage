import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/server/db";
import { checkErrorSpike, ERROR_SPIKE_PER_HOUR, listNotifications, markAllNotificationsRead, markNotificationRead, notifyOwner, unreadNotificationCount } from "@/server/notifications";
import { claim, enqueue, fail } from "@/server/jobs/queue";
import { recordAutomationFailure } from "@/server/jobs/refresh";
import { createUser, savePlaylist, truncateAll } from "./helpers";

describe("owner notifications", () => {
  beforeEach(truncateAll);

  it("one open notice per problem: repeats raise its count", async () => {
    for (let i = 0; i < 5; i++) await notifyOwner({ kind: "dead_job", title: "x", dedupeKey: "dead_job:refresh" });
    const rows = await listNotifications();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.occurrences).toBe(5);
    expect(await unreadNotificationCount()).toBe(1);
  });

  it("parallel repeats still keep one open notice", async () => {
    await Promise.all(Array.from({ length: 12 }, () => notifyOwner({ kind: "error_spike", title: "x", dedupeKey: "error_spike" })));
    const rows = await listNotifications();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.occurrences).toBe(12);
  });

  it("once read, the next occurrence opens a new notice", async () => {
    await notifyOwner({ kind: "dead_job", title: "x", dedupeKey: "k" });
    const [first] = await listNotifications();
    expect(await markNotificationRead(first!.id)).toBe(true);
    expect(await markNotificationRead(first!.id)).toBe(false);
    await notifyOwner({ kind: "dead_job", title: "x", dedupeKey: "k" });
    expect(await listNotifications()).toHaveLength(2);
    expect(await unreadNotificationCount()).toBe(1);
    expect(await markAllNotificationsRead()).toBe(1);
    expect(await unreadNotificationCount()).toBe(0);
  });

  it("a job that uses up its retries notifies the owner", async () => {
    const { id } = await enqueue("refresh", { playlistId: "p" }, { maxAttempts: 1 });
    const [job] = await claim("w1", 1);
    expect(job!.id).toBe(id);
    expect(await fail(job!, "w1", "boom", { retryable: true })).toBe("dead");
    const [notice] = await listNotifications();
    expect(notice).toMatchObject({ kind: "dead_job", severity: "critical", href: "/admin/jobs" });
  });

  it("a retry that will run again does not notify", async () => {
    await enqueue("refresh", { playlistId: "p" }, { maxAttempts: 3 });
    const [job] = await claim("w1", 1);
    expect(await fail(job!, "w1", "boom", { retryable: true })).toBe("retry");
    expect(await listNotifications()).toHaveLength(0);
  });

  it("an automation pausing after repeated failures notifies the owner, without the listener's details", async () => {
    const u = await createUser({ displayName: "Private Person" });
    const p = await savePlaylist(u.id);
    await db().insert(schema.automations).values({ playlistId: p.id, userId: u.id });
    await recordAutomationFailure(p.id, "Spotify said no", false);
    expect(await listNotifications()).toHaveLength(0);
    await recordAutomationFailure(p.id, "Spotify said no", true);
    const [notice] = await listNotifications();
    expect(notice).toMatchObject({ kind: "automation_failing" });
    expect(`${notice!.title} ${notice!.body}`).not.toMatch(/Private Person|Spotify said no/);
  });

  it("an error spike opens a notice; a quiet hour doesn't", async () => {
    await db().insert(schema.appErrors).values(Array.from({ length: ERROR_SPIKE_PER_HOUR - 1 }, () => ({ source: "t", message: "m" })));
    await checkErrorSpike();
    expect(await listNotifications()).toHaveLength(0);
    await db().insert(schema.appErrors).values({ source: "t", message: "m" });
    await checkErrorSpike();
    expect((await listNotifications())[0]).toMatchObject({ kind: "error_spike", severity: "critical" });
  });
});
