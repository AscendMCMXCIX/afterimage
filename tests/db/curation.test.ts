import { beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { db, schema } from "@/server/db";
import { aiSpendToday, dbAiBudget } from "@/server/curation/ai-budget";
import { dbMetadataCache } from "@/server/curation/cache";
import { suggestReplacementsAction } from "@/server/actions/create";
import { as, savePlaylist, seedDemoUser, truncateAll, versionItems } from "./helpers";

/*
  Curation v2's database pieces: the shared AI daily spending limit, the open-metadata cache, and
  the migration's protections on the new tables (RLS on, nothing for Supabase's Data API roles).
*/

beforeEach(async () => {
  await truncateAll();
});

describe("AI daily budget", () => {
  it("reserves within the limit and refuses past it", async () => {
    const budget = dbAiBudget(0.01);
    expect(await budget.tryReserve(0.006)).toBe(true);
    expect(await budget.tryReserve(0.006)).toBe(false);
    expect((await aiSpendToday()).usd).toBeCloseTo(0.006, 6);
  });

  it("refuses a single estimate larger than the limit without writing", async () => {
    expect(await dbAiBudget(0.001).tryReserve(0.01)).toBe(false);
    expect(await aiSpendToday()).toEqual({ usd: 0, calls: 0 });
  });

  it("a zero budget refuses every call", async () => {
    expect(await dbAiBudget(0).tryReserve(0.000001)).toBe(false);
  });

  it("settles to the actual cost and counts the call", async () => {
    const budget = dbAiBudget(1);
    expect(await budget.tryReserve(0.05)).toBe(true);
    await budget.settle(0.05, 0.02);
    expect(await aiSpendToday()).toEqual({ usd: 0.02, calls: 1 });
  });

  it("a failed call releases its reservation", async () => {
    const budget = dbAiBudget(1);
    expect(await budget.tryReserve(0.05)).toBe(true);
    await budget.settle(0.05, 0);
    expect(await aiSpendToday()).toEqual({ usd: 0, calls: 0 });
  });

  it("concurrent reservations never pass the limit", async () => {
    const budget = dbAiBudget(0.05);
    const results = await Promise.all(Array.from({ length: 20 }, () => budget.tryReserve(0.01)));
    expect(results.filter(Boolean).length).toBe(5);
    expect((await aiSpendToday()).usd).toBeCloseTo(0.05, 6);
  });
});

describe("metadata cache", () => {
  it("stores, reads back and replaces entries with their source and licence", async () => {
    await dbMetadataCache.setMany([{ key: "rec:a", value: { n: 1 }, source: "ListenBrainz", licence: "CC0", ttlMs: 60_000 }]);
    await dbMetadataCache.setMany([{ key: "rec:a", value: { n: 2 }, source: "ListenBrainz", licence: "CC0", ttlMs: 60_000 }]);
    const got = await dbMetadataCache.getMany(["rec:a", "rec:missing"]);
    expect(got.get("rec:a")).toEqual({ n: 2 });
    expect(got.has("rec:missing")).toBe(false);
    const [row] = await db().select().from(schema.metadataCache);
    expect(row?.source).toBe("ListenBrainz");
    expect(row?.licence).toBe("CC0");
  });
});

describe("migration 0006 protections", () => {
  it("turns RLS on and grants nothing to the Data API roles", async () => {
    const sql = postgres(process.env.TEST_DATABASE_URL ?? "postgres://afterimage:afterimage@127.0.0.1:5432/afterimage_test", { max: 1, onnotice: () => {} });
    try {
      const tables = ["metadata_cache", "ai_usage_daily", "user_preferences"];
      const rls = await sql<{ relname: string; relrowsecurity: boolean }[]>`select relname, relrowsecurity from pg_class where relname in ${sql(tables)}`;
      expect(rls.map((r) => r.relname).sort()).toEqual([...tables].sort());
      expect(rls.every((r) => r.relrowsecurity)).toBe(true);
      const roles = await sql<{ rolname: string }[]>`select rolname from pg_roles where rolname in ('anon', 'authenticated')`;
      for (const { rolname } of roles) {
        for (const t of tables) {
          const [g] = await sql<{ ok: boolean }[]>`select has_table_privilege(${rolname}, ${`public.${t}`}, 'SELECT') as ok`;
          expect(g?.ok).toBe(false);
        }
      }
    } finally {
      await sql.end();
    }
  });
});

describe("replacement suggestions for a saved playlist (review finding 3)", () => {
  it("read the state from the owner's playlist in the database, so another person's playlist id is refused", async () => {
    const value = { guestMode: true, newAccounts: true, automation: true, inactiveDeletion: true, maintenanceMessage: null, curationV2: true };
    await db().insert(schema.appSettings).values({ key: "feature_flags", value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
    const owner = await seedDemoUser();
    const other = await seedDemoUser();
    const p = await savePlaylist(owner.user.id);
    const items = await versionItems(p.id, p.currentVersion);
    const res = await as(other.jar, () => suggestReplacementsAction({ items, index: 0, identity: p.identity, targetDurationMs: p.targetDurationMs, playlistId: p.id }));
    expect(res).toMatchObject({ ok: false, code: "not_found" });
    const mine = await as(owner.jar, () => suggestReplacementsAction({ items, index: 0, identity: p.identity, targetDurationMs: p.targetDurationMs, playlistId: p.id }));
    expect(mine.ok).toBe(true);
  });
});

