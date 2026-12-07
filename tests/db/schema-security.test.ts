import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/server/db";

/* docs/SECURITY.md: every application table has Row Level Security on (no policies), so a hosted
   Data API can't read it even if exposed. A new table without it fails here. */
describe("schema security", () => {
  it("every table in public has row level security enabled", async () => {
    const rows = await db().execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' and not rowsecurity order by tablename`);
    expect([...rows].map((r) => r.tablename)).toEqual([]);
  });
});
