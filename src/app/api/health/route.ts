import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/server/db";
import { isDemoMode, isProductionDeployment, missingProductionSettings, previewIsPrivate, spotifyConfigured } from "@/server/env";

/** Liveness and readiness. Reports names of missing settings only, never values. */
export async function GET() {
  let database = "ok";
  try {
    await db().execute(sql`select 1`);
  } catch {
    database = "unavailable";
  }
  const missing = isProductionDeployment() ? missingProductionSettings() : [];
  const ok = database === "ok" && missing.length === 0;
  return NextResponse.json(
    { ok, database, spotify: spotifyConfigured() ? "configured" : "not configured", demoMode: isDemoMode(), privatePreview: previewIsPrivate(), missingSettings: missing, version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
