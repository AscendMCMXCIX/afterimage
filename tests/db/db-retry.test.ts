import { describe, expect, it } from "vitest";
import { rawSql, withDbRetry } from "@/server/db";

/*
  Regression: after a lost connection every retrying request replaced the shared pool and ended
  the one before it, so two requests retrying at once ended each other's fresh pool, and queries
  on it then failed with CONNECTION_ENDED.
*/
describe("withDbRetry", () => {
  it("two requests that lose the connection at once replace the pool once and both carry on", async () => {
    const used: ReturnType<typeof rawSql>[] = [];
    const read = () => {
      let first = true;
      return async () => {
        // Like a request that takes its handle, then awaits something else before querying.
        const pool = rawSql();
        await new Promise((r) => setTimeout(r, 10));
        if (first) {
          first = false;
          throw Object.assign(new Error("connection closed"), { code: "CONNECTION_CLOSED" });
        }
        used.push(pool);
        return pool`select 1 as one`;
      };
    };
    const before = rawSql();
    const [a, b] = await Promise.all([withDbRetry(read()), withDbRetry(read())]);
    expect(a[0]!.one).toBe(1);
    expect(b[0]!.one).toBe(1);
    expect(used[0]).toBe(used[1]);
    expect(used[0]).not.toBe(before);
    // The pool both retried on is still open for later queries.
    expect((await used[0]!`select 2 as two`)[0]!.two).toBe(2);
  });
});
