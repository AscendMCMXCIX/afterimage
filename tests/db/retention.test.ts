import { beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "@/server/db";
import { purgeExpiredRecords, RETENTION_DAYS } from "@/server/retention";
import { createUser, savePlaylist, truncateAll } from "./helpers";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const dayString = (days: number) => ago(days).toISOString().slice(0, 10);

describe("purgeExpiredRecords", () => {
  let result: Record<string, number>;
  let kept: Record<"security" | "errors" | "audit" | "jobs" | "usage" | "api" | "history" | "historyAll" | "users" | "playlists" | "metadata", string[]>;

  beforeAll(async () => {
    await truncateAll();
    const r = RETENTION_DAYS;
    const user = await createUser();
    const playlist = await savePlaylist(user.id);
    // The playlist's own track history (just created) must survive.
    const baseHistory = (await db().select().from(schema.trackHistory)).length;
    expect(baseHistory).toBeGreaterThan(0);

    await db().insert(schema.securityEvents).values([
      { kind: "old", createdAt: ago(r.securityEvents + 1) },
      { kind: "keep", createdAt: ago(r.securityEvents - 1) },
    ]);
    await db().insert(schema.appErrors).values([
      { source: "old", message: "x", createdAt: ago(r.appErrors + 1) },
      { source: "keep", message: "x", createdAt: ago(r.appErrors - 1) },
    ]);
    await db().insert(schema.auditLog).values([
      { action: "old", createdAt: ago(r.auditLog + 1) },
      { action: "keep", createdAt: ago(r.auditLog - 1) },
    ]);
    await db().insert(schema.jobs).values([
      { type: "old-failed", payload: {}, status: "failed", updatedAt: ago(r.failedJobs + 1) },
      { type: "old-dead", payload: {}, status: "dead", updatedAt: ago(r.failedJobs + 1) },
      { type: "keep-failed", payload: {}, status: "failed", updatedAt: ago(r.failedJobs - 1) },
      { type: "old-succeeded", payload: {}, status: "succeeded", finishedAt: ago(r.succeededJobs + 1), updatedAt: ago(r.succeededJobs + 1) },
      { type: "keep-succeeded", payload: {}, status: "succeeded", finishedAt: ago(r.succeededJobs - 1), createdAt: ago(500), updatedAt: ago(r.succeededJobs - 1) },
      { type: "keep-queued", payload: {}, status: "queued", createdAt: ago(500), updatedAt: ago(500), runAt: ago(500) },
      { type: "keep-running", payload: {}, status: "running", createdAt: ago(500), updatedAt: ago(500) },
    ]);
    await db().insert(schema.usageEvents).values([
      { userId: user.id, kind: "generate", createdAt: ago(r.usageEvents + 1) },
      { userId: user.id, kind: "import", createdAt: ago(r.usageEvents - 1) },
    ]);
    await db().insert(schema.opMetrics).values([
      { day: dayString(r.opMetrics + 2), operation: "old", outcome: "ok", count: 1 },
      { day: dayString(r.opMetrics - 2), operation: "keep", outcome: "ok", count: 1 },
    ]);
    await db().insert(schema.apiUsage).values([
      { provider: "spotify", operation: "old", day: dayString(r.apiUsage + 2), calls: 1 },
      { provider: "spotify", operation: "keep", day: dayString(r.apiUsage - 2), calls: 1 },
    ]);
    await db().insert(schema.trackHistory).values([
      { playlistId: playlist.id, trackKey: "old", event: "removed", at: ago(r.trackHistory + 1) },
      { playlistId: playlist.id, trackKey: "keep", event: "removed", at: ago(r.trackHistory - 1) },
    ]);

    await db().insert(schema.metadataCache).values([
      { key: "rec:old", value: {}, source: "test", licence: "CC0", fetchedAt: ago(90), expiresAt: ago(31) },
      { key: "rec:stale", value: {}, source: "test", licence: "CC0", fetchedAt: ago(40), expiresAt: ago(5) },
      { key: "rec:fresh", value: {}, source: "test", licence: "CC0", fetchedAt: ago(1), expiresAt: ago(-5) },
    ]);

    result = await purgeExpiredRecords();
    kept = {
      security: (await db().select().from(schema.securityEvents)).map((x) => x.kind),
      errors: (await db().select().from(schema.appErrors)).map((x) => x.source),
      audit: (await db().select().from(schema.auditLog)).map((x) => x.action),
      jobs: (await db().select().from(schema.jobs)).map((x) => x.type).sort(),
      usage: (await db().select().from(schema.usageEvents)).map((x) => x.kind),
      api: (await db().select().from(schema.apiUsage)).map((x) => x.operation),
      history: (await db().select().from(schema.trackHistory)).map((x) => x.trackKey).filter((k) => k === "old" || k === "keep"),
      historyAll: (await db().select().from(schema.trackHistory)).map((x) => x.trackKey),
      users: (await db().select().from(schema.users)).map((x) => x.id),
      playlists: (await db().select().from(schema.playlists)).map((x) => x.id),
      metadata: (await db().select().from(schema.metadataCache)).map((x) => x.key).sort(),
    };
    expect(kept.historyAll.length).toBe(baseHistory + 1);
  });

  it("reports what it removed", () => {
    expect(result).toEqual({ securityEvents: 1, appErrors: 1, auditLog: 1, failedJobs: 2, succeededJobs: 1, usageEvents: 1, apiUsage: 1, trackHistory: 1, metadataCache: 1, opMetrics: 1, idempotencyKeys: 0 });
  });

  it("keeps expired metadata for 30 days as a stale fallback, then removes it", () => {
    expect(kept.metadata).toEqual(["rec:fresh", "rec:stale"]);
  });

  it("keeps everything inside its retention period", () => {
    expect(kept.security).toEqual(["keep"]);
    expect(kept.errors).toEqual(["keep"]);
    expect(kept.audit).toEqual(["keep"]);
    expect(kept.jobs).toEqual(["keep-failed", "keep-queued", "keep-running", "keep-succeeded"]);
    expect(kept.usage).toEqual(["import"]);
    expect(kept.api).toEqual(["keep"]);
    expect(kept.history).toEqual(["keep"]);
  });

  it("never touches accounts or playlists", () => {
    expect(kept.users).toHaveLength(1);
    expect(kept.playlists).toHaveLength(1);
  });

  it("is idempotent", async () => {
    expect(Object.values(await purgeExpiredRecords()).every((n) => n === 0)).toBe(true);
  });
});
