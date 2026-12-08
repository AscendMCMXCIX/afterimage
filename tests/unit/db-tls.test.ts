import net from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { databaseTls, tlsOption } from "@/server/db/tls";

/*
  Regression (production, 8 December 2026): postgres-js connects in plain text unless told
  otherwise, and the production DATABASE_URL (Supabase's pooler) names no sslmode, so the app's
  connection to the database was unencrypted.
*/

// A stand-in for a remote database: 127.0.0.2 is this machine, but not one of the local names.
let server: net.Server;
let port = 0;
const firstMessages: Buffer[] = [];

beforeAll(async () => {
  server = net.createServer((socket) => {
    socket.once("data", (chunk) => {
      firstMessages.push(chunk);
      socket.destroy();
    });
    socket.on("error", () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.2", r));
  port = (server.address() as net.AddressInfo).port;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/env", () => ({ env: () => ({ DATABASE_URL: `postgres://u:p@127.0.0.2:${port}/none` }) }));

describe("database connection encryption", () => {
  it("requires TLS for a remote database whose address names no sslmode", () => {
    expect(databaseTls("postgresql://user:pw@aws-1-ap-southeast-2.pooler.supabase.com:6543/postgres")).toBe("require");
    expect(databaseTls("postgres://user:pw@db.example.com/app")).toBe("require");
    expect(databaseTls("postgres://user:pw@[2001:db8::1]:5432/app")).toBe("require");
  });

  it("leaves the choice to the address when it names sslmode or ssl", () => {
    expect(databaseTls("postgres://user:pw@db.example.com/app?sslmode=verify-full")).toBeUndefined();
    expect(databaseTls("postgres://user:pw@db.example.com/app?ssl=true")).toBeUndefined();
    // No ssl key at all, so postgres-js still reads sslmode from the address.
    expect(tlsOption("postgres://user:pw@db.example.com/app?sslmode=disable")).toEqual({});
  });

  it("connects in plain text to a database on this machine (tests, CI, local development)", () => {
    for (const url of ["postgres://afterimage:afterimage@127.0.0.1:5432/afterimage_test", "postgres://a:b@localhost/x", "postgres://a:b@[::1]:5432/x", "postgres://a:b@db.localhost/x"]) {
      expect(tlsOption(url)).toEqual({});
    }
    expect(databaseTls("not a url")).toBeUndefined();
  });

  it("the app's pool asks the database for TLS before anything else", async () => {
    const { db, rawSql } = await import("@/server/db");
    // Not awaited: the stand-in never answers, so the query would wait out the connect timeout.
    void db()
      .execute(sql`select 1`)
      .catch(() => undefined);
    await vi.waitFor(() => expect(firstMessages.length).toBeGreaterThan(0), { timeout: 5000 });
    void rawSql()
      .end({ timeout: 0 })
      .catch(() => undefined);
    // SSLRequest: length 8, code 80877103. In plain text the first message is the startup message
    // (protocol 3.0, 196608), which carries the user name.
    const first = firstMessages[0]!;
    expect(first.readInt32BE(0)).toBe(8);
    expect(first.readInt32BE(4)).toBe(80877103);
  });
});
