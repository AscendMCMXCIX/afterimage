import "server-only";
import { eq, sql } from "drizzle-orm";
import { ProviderError } from "@/providers/types";
import { db, schema } from "../db";
import { log } from "../log";
import { inBackground } from "../background";

/*
  Spotify Web API transport: timeouts, Retry-After handling for 429 (rolling 30-second window),
  typed errors, and anonymous per-day usage counters for the owner dashboard. Tokens are passed in
  by the caller and never logged.

  Retries: a lost connection or a 5xx is retried once, after a jittered backoff, but only for
  requests that are safe to repeat (GET, PUT, DELETE: reading, replacing a playlist's items or
  details). A POST (creating a playlist, adding items) is never retried blindly: Spotify may have
  done it before the answer was lost, and repeating it would create a duplicate. A 429 is waited
  out inline only when Spotify asks for a short wait (Retry-After, in seconds or as an HTTP date,
  plus jitter), for any method, since a 429 means the request was not carried out. One call makes at
  most MAX_ATTEMPTS requests, and none while a cooldown runs (checked again before every retry).

  The token goes only to https://api.spotify.com: a `next` link anywhere else is refused.
*/
export const API_BASE = "https://api.spotify.com/v1";
const MAX_INLINE_WAIT_S = 5;

/** ±30% jitter, so many callers that failed together don't retry together. */
export function jittered(ms: number, random: () => number = Math.random): number {
  return Math.round(ms * (0.7 + 0.6 * random()));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/*
  At most MAX_CONCURRENT calls to Spotify at once per server instance. Callers (playlist
  generation above all) start lookups in parallel so that a hundred-odd single-item reads don't run
  one after another; this cap keeps the burst gentle on Spotify's rolling rate limit.

  Two lanes share the slots. "interactive" calls (a search someone is typing, reading a playlist to
  import it, writes) go before "bulk" ones (the many lookups of a generation), and bulk work never
  takes the last slot, so a search or an import isn't stuck behind a generation's hundred lookups.
  A call that has waited QUEUE_TIMEOUT_MS for a slot gives up with a "busy" error instead of
  waiting without end.
*/
export const MAX_CONCURRENT = 5;
const BULK_MAX = MAX_CONCURRENT - 1;
export const QUEUE_TIMEOUT_MS = 25_000;
export type Lane = "interactive" | "bulk";
let active = 0;
let activeBulk = 0;
interface Waiter {
  lane: Lane;
  resolve: () => void;
}
const waiting: Waiter[] = [];

function canStart(lane: Lane): boolean {
  return active < MAX_CONCURRENT && (lane === "interactive" || activeBulk < BULK_MAX);
}

function start(lane: Lane): void {
  active++;
  if (lane === "bulk") activeBulk++;
}

async function acquire(lane: Lane): Promise<void> {
  if (canStart(lane) && !waiting.some((w) => w.lane === "interactive" || lane === "bulk")) {
    start(lane);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const w: Waiter = { lane, resolve: () => {
      clearTimeout(timer);
      resolve();
    } };
    const timer = setTimeout(() => {
      const i = waiting.indexOf(w);
      if (i >= 0) waiting.splice(i, 1);
      reject(new ProviderError("AFTERIMAGE is busy talking to Spotify. Please try again in a moment.", "unavailable"));
    }, QUEUE_TIMEOUT_MS);
    waiting.push(w);
  });
}

/** Starts the next waiting call that may run: interactive first, bulk only within its share. */
function pump(): void {
  for (;;) {
    const i = waiting.findIndex((w) => w.lane === "interactive" && canStart("interactive"));
    const j = i >= 0 ? i : waiting.findIndex((w) => w.lane === "bulk" && canStart("bulk"));
    if (j < 0) return;
    const [w] = waiting.splice(j, 1);
    start(w!.lane);
    w!.resolve();
  }
}

function release(lane: Lane): void {
  active--;
  if (lane === "bulk") activeBulk--;
  pump();
}

/** For tests: calls in flight and queued. */
export function spotifyQueueState() {
  return { active, waiting: waiting.length };
}

/*
  Cooldown. When Spotify answers 429 with a wait longer than MAX_INLINE_WAIT_S, every call until
  then would only be refused again (and keeping on calling during a ban can lengthen it). So the
  wait is remembered, in this instance and in app_settings for the others, and calls made before
  it ends fail at once with how long is left, without reaching Spotify.
*/
const COOLDOWN_KEY = "spotify_cooldown";
const COOLDOWN_READ_EVERY_MS = 15_000;
let cooldownUntil = 0;
let cooldownReadAt = 0;

export function spotifyCooldownLeftS(now = Date.now()): number {
  return Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
}

/** For tests. */
export function resetSpotifyCooldown(): void {
  cooldownUntil = 0;
  cooldownReadAt = 0;
}

async function readSharedCooldown(): Promise<void> {
  const now = Date.now();
  if (now - cooldownReadAt < COOLDOWN_READ_EVERY_MS) return;
  cooldownReadAt = now;
  try {
    const [row] = await db().select({ value: schema.appSettings.value }).from(schema.appSettings).where(eq(schema.appSettings.key, COOLDOWN_KEY)).limit(1);
    const until = Date.parse(String((row?.value as { until?: string } | undefined)?.until ?? ""));
    if (Number.isFinite(until) && until > cooldownUntil) cooldownUntil = until;
  } catch {
    // The shared value is a courtesy; this instance's own memory still applies.
  }
}

/** Exported for tests. */
export function startCooldown(seconds: number): void {
  const until = Date.now() + Math.min(seconds, 24 * 60 * 60) * 1000;
  if (until <= cooldownUntil) return;
  cooldownUntil = until;
  inBackground(
    () =>
      db()
        .insert(schema.appSettings)
        .values({ key: COOLDOWN_KEY, value: { until: new Date(until).toISOString() } })
        // Only ever lengthened: a short Retry-After seen by an instance that hasn't read the shared
        // value yet must not cut short a longer ban another instance stored.
        .onConflictDoUpdate({
          target: schema.appSettings.key,
          set: { value: { until: new Date(until).toISOString() }, updatedAt: new Date() },
          setWhere: sql`coalesce((${schema.appSettings.value}->>'until')::timestamptz, '-infinity') < ${new Date(until).toISOString()}::timestamptz`,
        }),
    "spotify_cooldown_store",
  );
}

function waitWords(s: number): string {
  if (s < 90) return `about ${Math.max(1, s)} seconds`;
  if (s < 90 * 60) return `about ${Math.round(s / 60)} minutes`;
  return `about ${Math.round(s / 3600)} hours`;
}

export function rateLimitedError(retryAfterS: number): ProviderError {
  return new ProviderError(`Spotify is limiting requests right now. Try again in ${waitWords(retryAfterS)}.`, "rate_limited", retryAfterS);
}

/**
 * Fails at once, without reaching Spotify, while a cooldown (this instance's or the shared one) is
 * running. Every request to Spotify goes through this first, retries included.
 */
export async function assertNoSpotifyCooldown(): Promise<void> {
  await readSharedCooldown();
  const left = spotifyCooldownLeftS();
  if (left > 0) throw rateLimitedError(left);
}

/**
 * Seconds to wait from a Retry-After header, which may be a number of seconds or an HTTP date
 * (RFC 9110). Null when it is missing or unreadable.
 */
export function parseRetryAfter(header: string | null, now = Date.now()): number | null {
  const v = header?.trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) return Number(v);
  if (!/[a-z]/i.test(v)) return null;
  const at = Date.parse(v);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

const API_ORIGIN = new URL(API_BASE).origin;

/**
 * The URL a call goes to: a path under API_BASE, or a link Spotify gave (a page's `next`). The
 * bearer token is only ever sent to Spotify's API, so a link anywhere else is refused.
 */
function spotifyUrl(path: string): string {
  if (path.startsWith("/")) return `${API_BASE}${path}`;
  let u: URL | null = null;
  try {
    u = new URL(path);
  } catch {
    // not an absolute URL either
  }
  if (!u || u.origin !== API_ORIGIN || u.username || u.password) throw new ProviderError("Spotify returned a link AFTERIMAGE won't follow.", "invalid");
  return u.href;
}

export interface CallOptions {
  /** "bulk" for the many lookups of a generation; everything else is "interactive". */
  lane?: Lane;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  operation: string;
  token: string;
  /** Called once on 401 to obtain a fresh token. */
  onUnauthorized?: () => Promise<string>;
}

/*
  Usage counters: added up in memory and written in one go a moment later (one upsert per
  operation instead of one per call; a generation makes a hundred-odd calls).
*/
const pending = new Map<string, { operation: string; day: string; calls: number; errors: number; rateLimited: number }>();
let flushScheduled = false;
const FLUSH_DELAY_MS = 750;

async function flushUsage(): Promise<void> {
  flushScheduled = false;
  const rows = [...pending.values()];
  pending.clear();
  for (const r of rows) {
    await db()
      .insert(schema.apiUsage)
      .values({ provider: "spotify", operation: r.operation, day: r.day, calls: r.calls, errors: r.errors, rateLimited: r.rateLimited })
      .onConflictDoUpdate({
        target: [schema.apiUsage.provider, schema.apiUsage.operation, schema.apiUsage.day],
        set: { calls: sql`${schema.apiUsage.calls} + ${r.calls}`, errors: sql`${schema.apiUsage.errors} + ${r.errors}`, rateLimited: sql`${schema.apiUsage.rateLimited} + ${r.rateLimited}` },
      });
  }
}

function countUsage(operation: string, kind: "call" | "error" | "rate") {
  const day = new Date().toISOString().slice(0, 10);
  const key = `${operation}|${day}`;
  const row = pending.get(key) ?? { operation, day, calls: 0, errors: 0, rateLimited: 0 };
  if (kind === "call") row.calls++;
  else if (kind === "error") row.errors++;
  else row.rateLimited++;
  pending.set(key, row);
  if (flushScheduled) return;
  flushScheduled = true;
  inBackground(async () => {
    await sleep(FLUSH_DELAY_MS);
    await flushUsage();
  }, "spotify_usage_flush");
}

export async function spotifyFetch<T>(path: string, opts: CallOptions): Promise<T> {
  const url = spotifyUrl(path);
  await assertNoSpotifyCooldown();
  const lane = opts.lane ?? "interactive";
  await acquire(lane);
  try {
    return await call<T>(url, opts);
  } finally {
    release(lane);
  }
}

/** At most this many requests for one call: retries of every kind (429, 5xx, lost connection, 401) share it. */
const MAX_ATTEMPTS = 3;

async function call<T>(url: string, opts: CallOptions): Promise<T> {
  let token = opts.token;
  let refreshed = false;
  const method = opts.method ?? "GET";
  const repeatable = method !== "POST";
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // Before every request, the first included: a cooldown may have started while this call waited
    // for its slot, or while it waited to retry (another call's 429 can lengthen it meanwhile).
    await assertNoSpotifyCooldown();
    countUsage(opts.operation, "call");
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
        // Spotify never redirects these; following one would resend the request (and its body) elsewhere.
        redirect: "error",
      });
    } catch {
      countUsage(opts.operation, "error");
      if (attempt < 1 && repeatable) {
        await sleep(jittered(600));
        continue;
      }
      if (repeatable) throw new ProviderError("Spotify could not be reached. Please try again shortly.", "unavailable");
      throw new ProviderError("Spotify didn't answer in time, so this may or may not have gone through. Check Spotify before trying again.", "uncertain");
    }
    if (res.ok) {
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }
    if (res.status === 401 && opts.onUnauthorized && !refreshed) {
      refreshed = true;
      token = await opts.onUnauthorized();
      continue;
    }
    if (res.status === 429) {
      countUsage(opts.operation, "rate");
      const retryAfter = parseRetryAfter(res.headers.get("retry-after")) ?? 5;
      const body = await res.text().catch(() => "");
      if (body.includes("QUOTA_EXCEEDED")) {
        startCooldown(retryAfter);
        throw new ProviderError("Spotify's usage quota for AFTERIMAGE is used up for now.", "quota", retryAfter);
      }
      if (retryAfter <= MAX_INLINE_WAIT_S && attempt < MAX_ATTEMPTS - 1) {
        // The loop re-checks the cooldown before sending again.
        await sleep(retryAfter * 1000 + jittered(250));
        continue;
      }
      startCooldown(retryAfter);
      throw rateLimitedError(retryAfter);
    }
    countUsage(opts.operation, "error");
    if (res.status >= 500 && attempt < 1 && repeatable) {
      await sleep(jittered(800));
      continue;
    }
    // A write that failed on Spotify's side may still have been carried out.
    if (res.status >= 500 && !repeatable) {
      log.warn("spotify request failed", { operation: opts.operation, status: res.status });
      throw new ProviderError("Spotify had a problem while doing this, so it may or may not have gone through. Check Spotify before trying again.", "uncertain");
    }
    log.warn("spotify request failed", { operation: opts.operation, status: res.status });
    if (res.status === 401) throw new ProviderError("Your Spotify connection has expired. Reconnect Spotify to continue.", "auth");
    if (res.status === 403) throw new ProviderError("Spotify refused this request. In development mode, only accounts added to the app's allowlist can use it, and playlists you don't own can't be read.", "forbidden");
    if (res.status === 404) throw new ProviderError("Spotify couldn't find that item.", "not_found");
    if (res.status === 400) throw new ProviderError("Spotify rejected the request.", "invalid");
    throw new ProviderError("Spotify is unavailable right now. Please try again shortly.", "unavailable");
  }
  throw new ProviderError("Spotify is unavailable right now. Please try again shortly.", "unavailable");
}
