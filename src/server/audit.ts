import "server-only";
import { headers } from "next/headers";
import { db, schema } from "./db";
import { hashIp } from "./crypto";
import { devFallbackAllowed, trustProxyHeaders } from "./env";
import { errorMessage, errorOrigin, log } from "./log";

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
  return hashIp(rateKeyIp(await clientIp())) ?? "unknown";
}

/**
 * A keyed hash of the client's network for per-IP limits on guests, or null when there's no
 * trustworthy address (then only the per-cookie limit applies, rather than one bucket for everyone).
 * Local machines are skipped too: every guest there is 127.0.0.1.
 */
export async function guestIpKey(): Promise<string | null> {
  if (devFallbackAllowed()) return null;
  return hashIp(rateKeyIp(await clientIp()));
}

/** IPv6 clients usually hold a whole /64, so they are keyed by that prefix; IPv4 by the address. */
export function rateKeyIp(ip: string | null): string | null {
  if (!ip || !ip.includes(":")) return ip;
  const [head = ""] = ip.split("%"); // zone id
  const parts = head.split("::");
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts.length > 1 && parts[1] ? parts[1].split(":") : [];
  const groups = parts.length > 1 ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  if (groups.length < 4) return ip;
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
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
  // The error's name and the first frame in src/ (no message text), so an error like "Cannot read
  // properties of undefined" can be traced to its line.
  const details = { ...context, ...errorOrigin(err) };
  log.error(message, { source, ...details });
  try {
    await db().insert(schema.appErrors).values({ source, message, context: details });
  } catch {
    // The log line above is the fallback.
  }
}

export { clientIp };
