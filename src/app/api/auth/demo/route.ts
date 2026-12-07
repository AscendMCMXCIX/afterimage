import { NextResponse } from "next/server";
import { env, isDemoMode } from "@/server/env";
import { assertSameOrigin } from "@/server/auth/origin";
import { signInWithProfile } from "@/server/auth/signin";
import { db, schema } from "@/server/db";
import { seedDemoLibrary } from "@/server/demo/library";
import { safeNext } from "@/lib/safe-next";

/** Demo sign-in: loopback demo mode only (isDemoMode refuses on any deployment). */
export async function POST(request: Request) {
  if (!isDemoMode()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await assertSameOrigin(request))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const form = await request.formData();
  const asOwner = form.get("role") === "owner";
  const who = String(form.get("who") ?? "listener").replace(/[^a-z0-9-]/gi, "").slice(0, 24) || "listener";
  const providerUserId = asOwner ? "demo-owner" : `demo-${who}`;
  const ageConfirmed = form.get("age") === "confirmed";
  const result = await signInWithProfile({ provider: "demo", providerUserId, displayName: asOwner ? "Demo owner" : "Demo listener", avatarUrl: null, demoOwner: asOwner, ageConfirmed });
  if (!result.ok) return NextResponse.redirect(new URL(`/signin?error=${result.reason === "closed" ? "closed" : result.reason === "age" ? "age" : "demo"}`, env().APP_URL), 303);
  await db()
    .insert(schema.providerConnections)
    .values({ userId: result.userId, provider: "demo", providerUserId, status: "active", accessTokenEnc: "demo", scopes: "demo" })
    .onConflictDoNothing();
  await seedDemoLibrary(providerUserId);
  return NextResponse.redirect(new URL(safeNext(String(form.get("next") ?? ""), "/create"), env().APP_URL), 303);
}
