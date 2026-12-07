import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { resetSpotifyCooldown, startCooldown } from "@/server/spotify/http";
import { truncateAll } from "./helpers";

/*
  Regression: the shared cooldown (one row every instance reads) was overwritten unconditionally,
  so an instance that hadn't yet read a 2-hour ban and then saw a 10-second Retry-After cut it
  short, and the other instances went back to calling Spotify during the ban.
*/
async function storedUntil(): Promise<number | null> {
  const [row] = await db().select().from(schema.appSettings).where(eq(schema.appSettings.key, "spotify_cooldown"));
  return row ? Date.parse((row.value as { until: string }).until) : null;
}

async function settle(check: () => Promise<boolean>) {
  for (let i = 0; i < 50 && !(await check()); i++) await new Promise((r) => setTimeout(r, 20));
}

describe("shared Spotify cooldown", () => {
  beforeEach(async () => {
    await truncateAll();
    resetSpotifyCooldown();
  });

  it("is only ever lengthened, never shortened by another instance's shorter wait", async () => {
    startCooldown(2 * 60 * 60);
    await settle(async () => (await storedUntil()) !== null);
    const long = (await storedUntil())!;
    expect(long - Date.now()).toBeGreaterThan(110 * 60_000);

    // Another instance, which hasn't read the shared value, sees a short Retry-After.
    resetSpotifyCooldown();
    startCooldown(10);
    await new Promise((r) => setTimeout(r, 200));
    expect(await storedUntil()).toBe(long);

    // A longer one still replaces it.
    resetSpotifyCooldown();
    startCooldown(3 * 60 * 60);
    await settle(async () => (await storedUntil())! > long);
    expect((await storedUntil())! - long).toBeGreaterThan(50 * 60_000);
  });
});
