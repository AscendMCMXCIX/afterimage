import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/server/db";
import { log } from "@/server/log";
import { isDemoMode, isProductionDeployment, missingProductionSettings, previewIsPrivate, spotifyConfigured } from "@/server/env";

/** Liveness and readiness. Reports names of missing settings only, never values. */
export async function GET() {
  let database = "ok";
  // The statement time limit the app's connections run with (migration 0009), so a deployment's
  // check can see it is in force. A setting, not data.
  let statementTimeout: string | null = null;
  try {
    const [row] = await db().execute<{ st: string }>(sql`select current_setting('statement_timeout') as st`);
    statementTimeout = row?.st ?? null;
  } catch (err) {
    database = "unavailable";
    // The error's code only (e.g. CONNECTION_CLOSED, ECONNRESET): never its message, which can name hosts.
    const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code).slice(0, 40) : "unknown";
    log.warn("health: database check failed", { code });
  }
  const missing = isProductionDeployment() ? missingProductionSettings() : [];
  const ok = database === "ok" && missing.length === 0;
  return NextResponse.json(
    { ok, database, statementTimeout, spotify: spotifyConfigured() ? "configured" : "not configured", demoMode: isDemoMode(), privatePreview: previewIsPrivate(), missingSettings: missing, version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
