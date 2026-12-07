import { beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { enqueue } from "@/server/jobs/queue";
import { TICK_GATE, TICK_WORK } from "../../scripts/deploy-setup";
import { createUser, savePlaylist, truncateAll } from "./helpers";

/* The scheduler's "is there work?" check (scripts/deploy-setup.ts), held to the real schema. */

async function hasWork(): Promise<boolean> {
  const rows = await db().execute<{ work: boolean }>(sql.raw(`select (${TICK_WORK.join(" or ")}) as work`));
  return rows[0]!.work;
}

describe("tick gate", () => {
  beforeEach(async () => {
    await truncateAll();
  });

  it("parses against the schema, housekeeping window included", async () => {
    const rows = await db().execute<{ ok: number }>(sql.raw(`select 1 as ok where true or ${TICK_GATE}`));
    expect(rows).toHaveLength(1);
  });

  it("is idle with nothing due", async () => {
    const user = await createUser();
    const playlist = await savePlaylist(user.id);
    await db().insert(schema.automations).values({ playlistId: playlist.id, userId: user.id, frequency: "daily", daysOfWeek: [1], timeOfDay: "07:00", timezone: "UTC", nextRunAt: new Date(Date.now() + 3_600_000) });
    await enqueue("refresh", { playlistId: playlist.id, userId: user.id }, { runAt: new Date(Date.now() + 3_600_000) });
    expect(await hasWork()).toBe(false);
  });

  it("sees a due automation", async () => {
    const user = await createUser();
    const playlist = await savePlaylist(user.id);
    await db().insert(schema.automations).values({ playlistId: playlist.id, userId: user.id, frequency: "daily", daysOfWeek: [1], timeOfDay: "07:00", timezone: "UTC", nextRunAt: new Date(Date.now() - 60_000) });
    expect(await hasWork()).toBe(true);
  });

  it("ignores a paused automation", async () => {
    const user = await createUser();
    const playlist = await savePlaylist(user.id);
    await db().insert(schema.automations).values({ playlistId: playlist.id, userId: user.id, frequency: "daily", daysOfWeek: [1], timeOfDay: "07:00", timezone: "UTC", paused: true, nextRunAt: new Date(Date.now() - 60_000) });
    expect(await hasWork()).toBe(false);
  });

  it("sees a ready job and an abandoned lease", async () => {
    const user = await createUser();
    const playlist = await savePlaylist(user.id);
    const job = await enqueue("refresh", { playlistId: playlist.id, userId: user.id });
    expect(await hasWork()).toBe(true);
    await db().update(schema.jobs).set({ status: "running", lockedUntil: new Date(Date.now() + 60_000) }).where(eq(schema.jobs.id, job.id));
    expect(await hasWork()).toBe(false);
    await db().update(schema.jobs).set({ lockedUntil: new Date(Date.now() - 60_000) }).where(eq(schema.jobs.id, job.id));
    expect(await hasWork()).toBe(true);
  });

  it("sees a refresh stuck running", async () => {
    const user = await createUser();
    const playlist = await savePlaylist(user.id);
    await db().insert(schema.refreshRuns).values({ playlistId: playlist.id, userId: user.id, trigger: "schedule", startedAt: new Date(Date.now() - 25 * 60_000) });
    expect(await hasWork()).toBe(true);
  });
});
