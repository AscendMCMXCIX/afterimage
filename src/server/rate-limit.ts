import "server-only";
import { sql } from "drizzle-orm";
import { db, schema } from "./db";
import { recordSecurityEvent } from "./audit";
import { errorMessage, log } from "./log";

/*
  Fixed-window rate limiting in Postgres (works across serverless instances without another
  service). One upsert per check. Keys are namespaced: "<bucket>:<subject>", where the subject is a
  user id or a hashed IP, never a raw IP.
*/
export interface Limit {
  bucket: string;
  max: number;
  windowSeconds: number;
}

export const LIMITS = {
  oauthStart: { bucket: "oauth", max: 20, windowSeconds: 600 },
  inviteRedeem: { bucket: "invite", max: 10, windowSeconds: 900 },
  generate: { bucket: "generate", max: 30, windowSeconds: 600 },
  search: { bucket: "search", max: 120, windowSeconds: 60 },
  // MusicBrainz asks for at most one request a second per client: searches there are cached and kept few.
  openSearch: { bucket: "open-search", max: 30, windowSeconds: 60 },
  mutate: { bucket: "mutate", max: 120, windowSeconds: 60 },
  adminAction: { bucket: "admin", max: 60, windowSeconds: 60 },
  cron: { bucket: "cron", max: 30, windowSeconds: 60 },
  refreshNow: { bucket: "refresh-now", max: 20, windowSeconds: 3_600 },
  // Guests, per hashed IP as well as per guest cookie (a cookie is free to discard).
  guestIp: { bucket: "guest-ip", max: 240, windowSeconds: 600 },
  guestGenerateDay: { bucket: "guest-gen-day", max: 40, windowSeconds: 86_400 },
  guestReplaceDay: { bucket: "guest-rep-day", max: 200, windowSeconds: 86_400 },
  // Unauthenticated requests that would record a security event (bad cron secret, bad OAuth state, bad origin).
  securityEvent: { bucket: "sec-event", max: 20, windowSeconds: 600 },
} satisfies Record<string, Limit>;

export class RateLimitError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super("Too many requests. Please wait a moment and try again.");
  }
}

export async function checkRateLimit(limit: Limit, subject: string): Promise<{ ok: boolean; retryAfter: number; firstRefusal: boolean }> {
  const key = `${limit.bucket}:${subject}`;
  const rows = await db()
    .insert(schema.rateLimits)
    .values({ key, windowStart: new Date(), count: 1 })
    .onConflictDoUpdate({
      target: schema.rateLimits.key,
      set: {
        count: sql`case when ${schema.rateLimits.windowStart} < now() - make_interval(secs => ${limit.windowSeconds}) then 1 else ${schema.rateLimits.count} + 1 end`,
        windowStart: sql`case when ${schema.rateLimits.windowStart} < now() - make_interval(secs => ${limit.windowSeconds}) then now() else ${schema.rateLimits.windowStart} end`,
      },
    })
    .returning({ count: schema.rateLimits.count, windowStart: schema.rateLimits.windowStart });
  const row = rows[0]!;
  const ok = row.count <= limit.max;
  const retryAfter = Math.max(1, Math.ceil((row.windowStart.getTime() + limit.windowSeconds * 1000 - Date.now()) / 1000));
  return { ok, retryAfter, firstRefusal: row.count === limit.max + 1 };
}

export async function enforceRateLimit(limit: Limit, subject: string): Promise<void> {
  const res = await checkRateLimit(limit, subject);
  if (!res.ok) {
    // One event per subject and window, so a flood of refused requests doesn't flood the log.
    if (res.firstRefusal) await recordSecurityEvent("rate_limited", { details: { bucket: limit.bucket } });
    throw new RateLimitError(res.retryAfter);
  }
}

/**
 * Records a security event for an unauthenticated request, at most `securityEvent.max` per IP hash
 * per window. Best effort, like recordSecurityEvent: the request is refused either way, so a
 * database that can't be reached must not turn a 401 or 403 into a 500 (production, 8 December
 * 2026: a refused scheduler call answered 500 while the database's connections were being reset).
 */
export async function recordThrottledSecurityEvent(kind: string, ipKey: string, details?: Record<string, unknown>): Promise<void> {
  try {
    const res = await checkRateLimit(LIMITS.securityEvent, `${kind}:${ipKey}`);
    if (res.ok) await recordSecurityEvent(kind, { details });
    else if (res.firstRefusal) await recordSecurityEvent(`${kind}_suppressed`, { details: { ...details, note: "further events from this source are not recorded for 10 minutes" } });
  } catch (err) {
    log.error("security event not recorded", { kind, error: errorMessage(err) });
  }
}

export async function purgeRateLimits(): Promise<void> {
  await db().delete(schema.rateLimits).where(sql`${schema.rateLimits.windowStart} < now() - interval '1 day'`);
}
