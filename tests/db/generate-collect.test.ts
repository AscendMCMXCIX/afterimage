import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { generateAction } from "@/server/actions/create";
import { as, request, seedDemoUser, truncateAll } from "./helpers";

/*
  Regression: when the browser lost a generation's stream (iOS suspends a page in the background),
  trying again generated a second playlist and used a second of the day's generations. Asking
  again with the same key now collects the first result.
*/
describe("collecting a generation with its key", () => {
  beforeEach(truncateAll);

  const generations = async (userId: string) => (await db().select().from(schema.usageEvents).where(and(eq(schema.usageEvents.userId, userId), eq(schema.usageEvents.kind, "generate")))).length;

  it("the same key returns the same draft and uses one generation, even when asked again at once", async () => {
    const a = await seedDemoUser("collect");
    const body = { ...request("Collected", 30), idempotencyKey: "gen-key-0001-abcd" };
    const [first, again] = await Promise.all([as(a.jar, () => generateAction(body)), as(a.jar, () => generateAction(body))]);
    expect(first.ok && again.ok).toBe(true);
    expect(first.ok && again.ok && JSON.stringify(first.data.items.map((i) => i.track.id))).toBe(again.ok ? JSON.stringify(again.data.items.map((i) => i.track.id)) : "");
    const later = await as(a.jar, () => generateAction(body));
    expect(later.ok && first.ok && later.data.items[0]?.track.id === first.data.items[0]?.track.id).toBe(true);
    expect(await generations(a.user.id)).toBe(1);
  });

  it("a new key generates again", async () => {
    const a = await seedDemoUser("fresh");
    await as(a.jar, () => generateAction({ ...request("One", 30), idempotencyKey: "gen-key-0002-abcd" }));
    await as(a.jar, () => generateAction({ ...request("Two", 30), idempotencyKey: "gen-key-0003-abcd" }));
    expect(await generations(a.user.id)).toBe(2);
  });
});
