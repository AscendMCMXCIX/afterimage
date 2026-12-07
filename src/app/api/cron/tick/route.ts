import { NextResponse } from "next/server";
import { env } from "@/server/env";
import { tick } from "@/server/jobs/tick";
import { ipFromHeaders, recordAppError } from "@/server/audit";
import { hashIp, safeEqual } from "@/server/crypto";
import { recordThrottledSecurityEvent } from "@/server/rate-limit";

/*
  Scheduler entry point. Called every 5 minutes by an external scheduler (Supabase pg_cron + pg_net,
  a Cloudflare Worker cron, or Vercel Cron) with "Authorization: Bearer $CRON_SECRET".
  Without a configured secret of 32+ characters, the endpoint refuses every request.
*/
// Fluid compute allows up to 300 s on Hobby. Jobs start only during the first 150 s, so the last
// one has room to finish before the limit instead of being cut off mid-refresh.
export const maxDuration = 300;

async function handle(request: Request) {
  const secret = env().CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || secret.length < 32 || !safeEqual(auth, `Bearer ${secret}`)) {
    await recordThrottledSecurityEvent("cron_unauthorised", hashIp(ipFromHeaders(request.headers)) ?? "unknown");
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  try {
    const result = await tick({ budgetMs: 150_000 });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    await recordAppError("cron.tick", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
