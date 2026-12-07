import "server-only";
import { headers } from "next/headers";
import { db, schema } from "./db";
import { hashIp } from "./crypto";
import { trustProxyHeaders } from "./env";
import { errorMessage, log } from "./log";

/** The client's IP from the platform's proxy headers, when they can be trusted (env.trustProxyHeaders). */
export function ipFromHeaders(h: Headers): string | null {
  if (!trustProxyHeaders()) return null;
  return h.get("x-real-ip")?.trim() || h.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

async function clientIp(): Promise<string | null> {
  try {
    return ipFromHeaders(await headers());
  } catch {
    return null;
  }
}

/** A keyed hash of the client's IP for rate limits ("unknown" when there is none: one shared bucket). */
export async function clientIpKey(): Promise<string> {
  return hashIp(await clientIp()) ?? "unknown";
}

export async function recordSecurityEvent(kind: string, opts: { userId?: string | null; details?: Record<string, unknown> } = {}): Promise<void> {
  try {
    await db().insert(schema.securityEvents).values({ kind, userId: opts.userId ?? null, ipHash: hashIp(await clientIp()), details: opts.details ?? {} });
  } catch (err) {
    log.error("security event not recorded", { kind, error: errorMessage(err) });
  }
}

export async function recordAudit(actorUserId: string | null, action: string, target: { type?: string; id?: string } = {}, details: Record<string, unknown> = {}): Promise<void> {
  await db().insert(schema.auditLog).values({ actorUserId, action, targetType: target.type ?? null, targetId: target.id ?? null, details });
}

export async function recordAppError(source: string, err: unknown, context: Record<string, unknown> = {}): Promise<void> {
  const message = errorMessage(err);
  log.error(message, { source, ...context });
  try {
    await db().insert(schema.appErrors).values({ source, message, context });
  } catch {
    // The log line above is the fallback.
  }
}

export { clientIp };
