import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, like, sql } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { JOB_LEASE_S, MAX_FUNCTION_S, processJobs, scheduleDue, tick } from "@/server/jobs/tick";
import { DemoLibrary } from "@/server/demo/library";
import { enqueue } from "@/server/jobs/queue";
import { nextRun } from "@/lib/schedule";
import { createUser, exportedPlaylist, savePlaylist, seedDemoUser, setFlags, truncateAll } from "./helpers";

type AutomationRow = typeof schema.automations.$inferSelect;

async function automationFor(opts: Partial<typeof schema.automations.$inferInsert> = {}): Promise<AutomationRow> {
  const user = await createUser();
  const playlist = await savePlaylist(user.id);
  const [a] = await db()
    .insert(schema.automations)
    .values({ playlistId: playlist.id, userId: user.id, frequency: "daily", daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: "07:00", timezone: "UTC", ...opts })
    .returning();
  return a!;
}

async function jobsFor(a: AutomationRow) {
  return db().select().from(schema.jobs).where(like(schema.jobs.idempotencyKey, `refresh:${a.id}:%`));
}

async function reloadAutomation(id: string) {
  const [a] = await db().select().from(schema.automations).where(eq(schema.automations.id, id));
  return a!;
}

describe("scheduleDue", () => {
  beforeEach(async () => {
    await truncateAll();
    await setFlags({ automation: true });
  });

  it("enqueues a due automation once for its slot and advances nextRunAt", async () => {
    const now = new Date("2026-12-07T09:00:00Z");
    const slot = new Date("2026-12-07T07:00:00Z");
    const a = await automationFor({ nextRunAt: slot });
    expect(await scheduleDue(now)).toBe(1);

    const jobs = await jobsFor(a);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.idempotencyKey).toBe(`refresh:${a.id}:${slot.toISOString()}`);
    expect(jobs[0]!.type).toBe("refresh");
    expect(jobs[0]!.payload).toEqual({ playlistId: a.playlistId, userId: a.userId, trigger: "schedule", scheduledFor: slot.toISOString() });

    const after = await reloadAutomation(a.id);
    expect(after.nextRunAt!.toISOString()).toBe("2026-12-08T07:00:00.000Z");

    // A second tick at the same time finds nothing due.
    expect(await scheduleDue(now)).toBe(0);
    expect(await jobsFor(a)).toHaveLength(1);
  });

  it("never duplicates a slot, even if the same slot is offered again", async () => {
    const now = new Date("2026-12-07T09:00:00Z");
    const slot = new Date("2026-12-07T07:00:00Z");
    const a = await automationFor({ nextRunAt: slot });
    await scheduleDue(now);
    await db().update(schema.automations).set({ nextRunAt: slot }).where(eq(schema.automations.id, a.id));
    expect(await scheduleDue(now)).toBe(1);
    expect(await jobsFor(a)).toHaveLength(1);
  });

  it("parallel ticks enqueue each slot once", async () => {
    const now = new Date("2026-12-07T09:00:00Z");
    const list = await Promise.all(Array.from({ length: 5 }, () => automationFor({ nextRunAt: new Date("2026-12-07T08:00:00Z") })));
    const counts = await Promise.all([scheduleDue(now), scheduleDue(now), scheduleDue(now)]);
    expect(counts.reduce((s, n) => s + n, 0)).toBeGreaterThanOrEqual(5);
    for (const a of list) expect(await jobsFor(a)).toHaveLength(1);
  });

  it("a missed slot runs once, then the schedule continues from now", async () => {
    const now = new Date("2026-12-07T09:00:00Z");
    const a = await automationFor({ nextRunAt: new Date("2026-11-10T07:00:00Z") });
    expect(await scheduleDue(now)).toBe(1);
    expect(await jobsFor(a)).toHaveLength(1);
    const after = await reloadAutomation(a.id);
    expect(after.nextRunAt!.getTime()).toBeGreaterThan(now.getTime());
    expect(after.nextRunAt!.toISOString()).toBe(nextRun({ frequency: "daily", daysOfWeek: a.daysOfWeek, timeOfDay: "07:00", timezone: "UTC" }, now).toISOString());
  });

  it("weekly schedules advance to the next chosen weekday", async () => {
    const now = new Date("2026-12-07T09:00:00Z"); // a Monday
    const a = await automationFor({ frequency: "weekly", daysOfWeek: [1], nextRunAt: new Date("2026-12-07T07:00:00Z") });
    await scheduleDue(now);
    expect((await reloadAutomation(a.id)).nextRunAt!.toISOString()).toBe("2026-12-14T07:00:00.000Z");
  });

  it("skips paused, disabled, unscheduled and future automations", async () => {
    const now = new Date("2026-12-07T09:00:00Z");
    const past = new Date("2026-12-07T07:00:00Z");
    const paused = await automationFor({ nextRunAt: past, paused: true });
    const disabled = await automationFor({ nextRunAt: past, enabled: false });
    const unscheduled = await automationFor({ nextRunAt: null });
    const future = await automationFor({ nextRunAt: new Date("2026-12-07T10:00:00Z") });
    expect(await scheduleDue(now)).toBe(0);
    for (const a of [paused, disabled, unscheduled, future]) {
      expect(await jobsFor(a)).toHaveLength(0);
      expect((await reloadAutomation(a.id)).nextRunAt?.toISOString()).toBe(a.nextRunAt?.toISOString());
    }
  });

  it("returns 0 and leaves slots due while the automation feature flag is off", async () => {
    await setFlags({ automation: false });
    const now = new Date("2026-12-07T09:00:00Z");
    const slot = new Date("2026-12-07T07:00:00Z");
    const a = await automationFor({ nextRunAt: slot });
    expect(await scheduleDue(now)).toBe(0);
    expect(await jobsFor(a)).toHaveLength(0);
    expect((await reloadAutomation(a.id)).nextRunAt!.toISOString()).toBe(slot.toISOString());
    // Turned back on, the slot is picked up.
    await setFlags({ automation: true });
    expect(await scheduleDue(now)).toBe(1);
  });
});

describe("tick and processJobs", () => {
  beforeEach(async () => {
    await truncateAll();
  });

  it("marks refreshes stuck running for over 7 minutes (longer than any function runs) as failed", async () => {
    const user = await createUser();
    const playlist = await savePlaylist(user.id);
    const fresh = await savePlaylist(user.id);
    // Before, a refresh cut off with its function kept its playlist blocked for 20 minutes.
    await db().insert(schema.refreshRuns).values({ playlistId: playlist.id, userId: user.id, trigger: "schedule", status: "running", startedAt: new Date(Date.now() - 8 * 60_000) });
    await db().insert(schema.refreshRuns).values({ playlistId: fresh.id, userId: user.id, trigger: "schedule", status: "running", startedAt: new Date(Date.now() - 60_000) });
    await tick({ budgetMs: 1000 });
    const [stuck] = await db().select().from(schema.refreshRuns).where(eq(schema.refreshRuns.playlistId, playlist.id));
    const [running] = await db().select().from(schema.refreshRuns).where(eq(schema.refreshRuns.playlistId, fresh.id));
    expect(stuck!.status).toBe("failed");
    expect(stuck!.finishedAt).not.toBeNull();
    expect(running!.status).toBe("running");
  });

  it("keeps a job leased for longer than its function can run, whatever the budget", async () => {
    // "Refresh now" processes its job with a 25 s budget. Before, that leased the job for 145 s, so
    // a refresh still running then could be claimed again by the cron tick and run a second time.
    await setFlags({ automation: true });
    const account = await seedDemoUser();
    const playlist = await exportedPlaylist(account);
    const { id } = await enqueue("refresh", { playlistId: playlist.id, userId: account.user.id, trigger: "manual" }, { runAt: new Date(Date.now() - 1000) });
    let leased = -1;
    const original = DemoLibrary.prototype.getPlaylist;
    const spy = vi.spyOn(DemoLibrary.prototype, "getPlaylist").mockImplementation(async function (this: DemoLibrary, pid: string) {
      if (leased < 0) {
        const [r] = await db().execute<{ secs: number }>(sql`select extract(epoch from (locked_until - now()))::int as secs from jobs where id = ${id}`);
        leased = r!.secs;
      }
      return original.call(this, pid);
    });
    await processJobs(25_000, "w-now", { onlyJobId: id });
    spy.mockRestore();
    expect(leased).toBeGreaterThanOrEqual(MAX_FUNCTION_S);
    expect(JOB_LEASE_S).toBeGreaterThan(MAX_FUNCTION_S);
  });

  it("fails jobs of an unknown type without retrying", async () => {
    const { id } = await enqueue("mystery", {}, { runAt: new Date(Date.now() - 1000) });
    const res = await processJobs(5000, "w-unknown");
    expect(res).toMatchObject({ processed: 1, failed: 1 });
    const [row] = await db().select().from(schema.jobs).where(eq(schema.jobs.id, id));
    expect(row!.status).toBe("failed");
    expect(row!.lastError).toMatch(/Unknown job type/);
  });
});
