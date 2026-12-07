import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

/*
  Runs before `next build` on Vercel (package.json "vercel-build"), for production deployments only:

  1. Applies pending database migrations, under an advisory lock so two builds never migrate at once.
     Migrations are additive (docs/DEPLOYMENT.md, "Releases and rollback"), so the deployment still
     serving keeps working while the new one builds, and an instant rollback meets a compatible schema.
  2. Sets up the scheduler in Supabase: the pg_cron and pg_net extensions, the cron secret in Supabase
     Vault (encrypted at rest, never in this repository), and a job that calls /api/cron/tick every
     5 minutes. Idempotent: each build brings the job and the secret up to date. If the database
     isn't Supabase (no Vault or pg_cron), it says so and the build carries on; the owner dashboard
     then shows that the scheduler isn't calling.

  It prints step names and outcomes only: never a connection string, secret or row.
  Preview deployments skip both steps (they must never touch the production database).
*/

const TICK_JOB = "afterimage-tick";
const VAULT_NAME = "afterimage_cron_secret";

function say(message: string) {
  console.log(`[deploy-setup] ${message}`);
}

/** Supabase's transaction pooler (port 6543) can't hold a session lock; its session pooler (5432) can. */
export function sessionModeUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname.endsWith(".pooler.supabase.com") && u.port === "6543") u.port = "5432";
    return u.toString();
  } catch {
    return url;
  }
}

/** The SQL that pg_cron runs every 5 minutes. The secret is read from Vault at call time. */
export function tickCommand(appUrl: string): string {
  const url = new URL("/api/cron/tick", appUrl);
  if (url.protocol !== "https:") throw new Error("APP_URL must be https for the scheduler");
  const literal = url.toString().replace(/'/g, "''");
  return [
    "select net.http_post(",
    `  url := '${literal}',`,
    `  headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = '${VAULT_NAME}'), 'Content-Type', 'application/json'),`,
    "  timeout_milliseconds := 60000",
    ")",
  ].join("\n");
}

function describe(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { code?: unknown; message?: unknown };
    const code = typeof e.code === "string" ? `${e.code} ` : "";
    // Postgres messages name objects, not values; still cap the length.
    return `${code}${typeof e.message === "string" ? e.message.slice(0, 200) : "unknown error"}`;
  }
  return "unknown error";
}

async function setUpScheduler(sql: postgres.Sql, appUrl: string, cronSecret: string): Promise<void> {
  await sql.unsafe("create extension if not exists pg_net with schema extensions");
  await sql.unsafe("create extension if not exists pg_cron with schema pg_catalog");
  const existing = await sql<{ id: string }[]>`select id from vault.secrets where name = ${VAULT_NAME}`;
  if (existing[0]) await sql`select vault.update_secret(${existing[0].id}::uuid, ${cronSecret})`;
  else await sql`select vault.create_secret(${cronSecret}, ${VAULT_NAME}, 'AFTERIMAGE scheduler: Authorization for /api/cron/tick')`;
  // cron.schedule updates the job of the same name, so a changed APP_URL takes effect on the next build.
  await sql`select cron.schedule(${TICK_JOB}, '*/5 * * * *', ${tickCommand(appUrl)})`;
}

async function main() {
  const env = process.env;
  if (env.VERCEL_ENV !== "production") {
    say(`skipped: ${env.VERCEL_ENV ? `a ${env.VERCEL_ENV} deployment` : "not on Vercel"} (production only)`);
    return;
  }
  if (!env.DATABASE_URL) {
    say("DATABASE_URL is not set: skipping migrations and the scheduler. /api/health will list what is missing.");
    return;
  }

  const sql = postgres(sessionModeUrl(env.DATABASE_URL), { max: 1, prepare: false, onnotice: () => {}, connect_timeout: 20 });
  try {
    await sql`select pg_advisory_lock(hashtext('afterimage:migrate'))`;
    try {
      await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
      say("migrations: up to date");
    } finally {
      await sql`select pg_advisory_unlock(hashtext('afterimage:migrate'))`;
    }

    const cronSecret = env.CRON_SECRET ?? "";
    const appUrl = env.APP_URL ?? "";
    if (cronSecret.length < 32 || !appUrl.startsWith("https://")) {
      say("scheduler: not set up yet (needs CRON_SECRET of 32+ characters and an https APP_URL)");
      return;
    }
    try {
      await setUpScheduler(sql, appUrl, cronSecret);
      say(`scheduler: ${TICK_JOB} calls /api/cron/tick every 5 minutes`);
    } catch (err) {
      say(`scheduler: not set up automatically (${describe(err)}). docs/DEPLOYMENT.md, "Scheduler", has the manual steps.`);
    }
  } catch (err) {
    // A failed migration stops the deployment: the previous one keeps serving.
    console.error(`[deploy-setup] migration failed: ${describe(err)}`);
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] && /deploy-setup\.[mc]?[tj]s$/.test(process.argv[1])) void main();
