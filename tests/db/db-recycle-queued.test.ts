import net from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, IDLE_RECYCLE_MS, rawSql, withDbRetry } from "@/server/db";
import { resetEnvCache } from "@/server/env";

/*
  Replacing the instance's pool (src/server/db/index.ts).

  Regression (production, 8 December 2026): ending the old pool at once refused a query that
  another request had just started, which drizzle hands to the driver a few ticks after db()
  returns (CONNECTION_ENDED). The last test failed on the old code.

  The first two guard what must keep working: queries waiting for a connection, and a request whose
  neighbour retries on a fresh pool. Both pass on the old code too: postgres-js reconnects for
  queries still waiting in a pool being ended.

  The database is reached through a relay that takes 300 ms to open each connection, as a distant
  pooler does.
*/

const g = globalThis as unknown as { __afterimageDbUsedAt?: number };
const SAVED = { url: process.env.DATABASE_URL, max: process.env.DB_POOL_MAX };
let relay: net.Server;
const relayed = new Set<net.Socket>();

beforeAll(async () => {
  const target = new URL(SAVED.url!);
  relay = net.createServer((client) => {
    relayed.add(client);
    client.on("close", () => relayed.delete(client));
    client.pause();
    setTimeout(() => {
      const upstream = net.connect(Number(target.port || 5432), target.hostname, () => {
        client.pipe(upstream).pipe(client);
        client.resume();
      });
      const close = () => {
        client.destroy();
        upstream.destroy();
      };
      upstream.on("error", close);
      client.on("error", close);
      client.on("close", close);
      upstream.on("close", close);
    }, 300);
  });
  await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
  const port = (relay.address() as net.AddressInfo).port;
  const url = new URL(SAVED.url!);
  url.host = `127.0.0.1:${port}`;
  process.env.DATABASE_URL = url.toString();
  process.env.DB_POOL_MAX = "2";
  resetEnvCache();
});

afterAll(async () => {
  process.env.DATABASE_URL = SAVED.url;
  process.env.DB_POOL_MAX = SAVED.max;
  resetEnvCache();
  idleSpell();
  db(); // later files get a pool of the usual size on the direct address
  // Closes what replaced pools still hold open, rather than waiting for their idle timeout.
  for (const socket of relayed) socket.destroy();
  await new Promise((r) => relay.close(r));
});

afterEach(() => idleSpell());

/** As if the instance had been idle long enough for the next db() to start a fresh pool. */
function idleSpell() {
  g.__afterimageDbUsedAt = Date.now() - IDLE_RECYCLE_MS - 1000;
}

/** Sends a query (drizzle sends one only once it is awaited), as page code does with `await db()…`. */
function send(text: ReturnType<typeof sql>): Promise<number> {
  return db()
    .execute(text)
    .then((rows) => Number((rows as unknown as { n: number }[])[0]!.n));
}

/** Lets drizzle hand the queries to the driver; the pool's connections are still opening. */
const handedOver = () => new Promise((r) => setTimeout(r, 20));

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms))]);
}

describe("replacing the pool", () => {
  it("queries waiting for a connection in the old pool still run", async () => {
    idleSpell();
    const old = rawSql();
    // A page's queries: two open the pool's two connections, the rest wait for one of them.
    const queries = [1, 2, 3, 4, 5].map((n) => send(sql`select ${n}::int as n`));
    await handedOver();
    // Another request, after the instance was idle, replaces the pool while they wait.
    idleSpell();
    expect(rawSql()).not.toBe(old);
    expect(await within(5000, Promise.all(queries))).toEqual([1, 2, 3, 4, 5]);
  });

  it("a retry after a lost connection doesn't strand another request's waiting queries", async () => {
    idleSpell();
    db();
    const queries = [1, 2, 3, 4].map((n) => send(sql`select ${n}::int as n`));
    await handedOver();
    // Another request loses its connection and retries on a fresh pool.
    let lost = true;
    const retried = withDbRetry(async () => {
      if (lost) {
        lost = false;
        throw Object.assign(new Error("connection closed"), { code: "CONNECTION_CLOSED" });
      }
      return send(sql`select 9::int as n`);
    });
    expect(await within(5000, Promise.all([...queries, retried]))).toEqual([1, 2, 3, 4, 9]);
  });

  it("a query sent just as another request replaces the pool still runs", async () => {
    idleSpell();
    db();
    const query = send(sql`select 7::int as n`);
    idleSpell();
    db(); // replaces the pool before drizzle has handed the query over
    expect(await within(5000, query)).toBe(7);
  });
});
