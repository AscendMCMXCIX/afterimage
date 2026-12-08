import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { tlsOption } from "../src/server/db/tls";

/** As in scripts/deploy-setup.ts: Supabase's transaction pooler (6543) can't hold session settings; its session pooler (5432) can. */
function sessionModeUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname.endsWith(".pooler.supabase.com") && u.port === "6543") u.port = "5432";
    return u.toString();
  } catch {
    return url;
  }
}

/** Applies pending migrations from ./drizzle. Usage: DATABASE_URL=... pnpm db:migrate */
async function main() {
  const url = process.env.DATABASE_URL ?? "postgres://afterimage:afterimage@127.0.0.1:5432/afterimage";
  // Session mode, so the SETs below hold for the whole run (Supabase's transaction pooler on 6543
  // would keep them for one transaction only).
  const sql = postgres(sessionModeUrl(url), { max: 1, prepare: false, onnotice: () => {}, ...tlsOption(sessionModeUrl(url)) });
  // The app's role has time limits (migration 0009): lift them for this session.
  await sql`set statement_timeout = 0`;
  await sql`set lock_timeout = 0`;
  await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
  await sql.end();
  console.log("Migrations applied.");
}

main().catch((err) => {
  console.error("Migration failed:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
