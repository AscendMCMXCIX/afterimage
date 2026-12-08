import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

/** Applies pending migrations from ./drizzle. Usage: DATABASE_URL=... pnpm db:migrate */
async function main() {
  const url = process.env.DATABASE_URL ?? "postgres://afterimage:afterimage@127.0.0.1:5432/afterimage";
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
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
