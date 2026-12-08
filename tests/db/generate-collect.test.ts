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

  /*
    A page reloaded, or killed by iOS, mid-generation collects with the key it kept
    (src/components/create/generation-store.ts). Collecting never generates: a key nobody holds a
    result under is "not_kept", and costs nothing.
  */
  it("collecting with the key of a generation collects its draft without generating again", async () => {
    const a = await seedDemoUser("resume");
    const body = { ...request("Resumed", 30), idempotencyKey: "gen-key-0004-abcd" };
    const first = await as(a.jar, () => generateAction(body));
    const collected = await as(a.jar, () => generateAction({ ...body, collect: true }));
    expect(first.ok && collected.ok && collected.data.items.map((i) => i.track.id).join()).toBe(first.ok ? first.data.items.map((i) => i.track.id).join() : "");
    expect(await generations(a.user.id)).toBe(1);
  });

  it("collecting waits for a generation still being made under the key, and uses one generation", async () => {
    const a = await seedDemoUser("resume-wait");
    const body = { ...request("Waited", 30), idempotencyKey: "gen-key-0005-abcd" };
    const claimed = async () => {
      for (let i = 0; i < 500; i++) {
        if ((await db().select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.userId, a.user.id))).length) return;
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    // Collect once the first request has claimed the key (it is then still generating, or just done).
    const [first, collected] = await Promise.all([as(a.jar, () => generateAction(body)), claimed().then(() => as(a.jar, () => generateAction({ ...body, collect: true })))]);
    expect(first.ok && collected.ok).toBe(true);
    expect(await generations(a.user.id)).toBe(1);
  });

  it("collecting with a key nothing is kept under answers not_kept and generates nothing", async () => {
    const a = await seedDemoUser("resume-unknown");
    const res = await as(a.jar, () => generateAction({ ...request("Unknown", 30), idempotencyKey: "gen-key-0006-abcd", collect: true }));
    expect(res).toMatchObject({ ok: false, code: "not_kept" });
    expect(await generations(a.user.id)).toBe(0);
    // Nothing was claimed either: the key isn't held.
    expect(await db().select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.userId, a.user.id))).toHaveLength(0);
  });

  it("another person's key collects nothing", async () => {
    const a = await seedDemoUser("resume-owner");
    const b = await seedDemoUser("resume-other");
    const body = { ...request("Theirs", 30), idempotencyKey: "gen-key-0007-abcd" };
    expect((await as(a.jar, () => generateAction(body))).ok).toBe(true);
    expect(await as(b.jar, () => generateAction({ ...body, collect: true }))).toMatchObject({ ok: false, code: "not_kept" });
    expect(await generations(b.user.id)).toBe(0);
  });

  it("a new key generates again", async () => {
    const a = await seedDemoUser("fresh");
    await as(a.jar, () => generateAction({ ...request("One", 30), idempotencyKey: "gen-key-0002-abcd" }));
    await as(a.jar, () => generateAction({ ...request("Two", 30), idempotencyKey: "gen-key-0003-abcd" }));
    expect(await generations(a.user.id)).toBe(2);
  });
});
