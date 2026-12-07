import "server-only";
import { sql } from "drizzle-orm";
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
  out inline only when Spotify asks for a short wait (Retry-After, plus jitter), for any method,
  since a 429 means the request was not carried out.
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
  one after another; this cap keeps the burst gentle on Spotify's rolling rate limit. A 429's
  inline wait holds its slot, which slows the rest down too.
*/
export const MAX_CONCURRENT = 5;
let active = 0;
const waiting: (() => void)[] = [];

async function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else active--;
}

/** For tests: calls in flight and queued. */
export function spotifyQueueState() {
  return { active, waiting: waiting.length };
}

export interface CallOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  operation: string;
  token: string;
  /** Called once on 401 to obtain a fresh token. */
  onUnauthorized?: () => Promise<string>;
}

function countUsage(operation: string, kind: "call" | "error" | "rate") {
  const day = new Date().toISOString().slice(0, 10);
  const inc = { calls: kind === "call" ? 1 : 0, errors: kind === "error" ? 1 : 0, rateLimited: kind === "rate" ? 1 : 0 };
  inBackground(() =>
    db()
      .insert(schema.apiUsage)
      .values({ provider: "spotify", operation, day, ...inc })
      .onConflictDoUpdate({
        target: [schema.apiUsage.provider, schema.apiUsage.operation, schema.apiUsage.day],
        set: { calls: sql`${schema.apiUsage.calls} + ${inc.calls}`, errors: sql`${schema.apiUsage.errors} + ${inc.errors}`, rateLimited: sql`${schema.apiUsage.rateLimited} + ${inc.rateLimited}` },
      }),
  );
}

export async function spotifyFetch<T>(path: string, opts: CallOptions): Promise<T> {
  await acquire();
  try {
    return await call<T>(path, opts);
  } finally {
    release();
  }
}

async function call<T>(path: string, opts: CallOptions): Promise<T> {
  let token = opts.token;
  let refreshed = false;
  const method = opts.method ?? "GET";
  const repeatable = method !== "POST";
  for (let attempt = 0; attempt < 3; attempt++) {
    countUsage(opts.operation, "call");
    let res: Response;
    try {
      res = await fetch(path.startsWith("https://") ? path : `${API_BASE}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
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
      const retryAfter = Number(res.headers.get("retry-after") ?? "5") || 5;
      const body = await res.text().catch(() => "");
      if (body.includes("QUOTA_EXCEEDED")) throw new ProviderError("Spotify's usage quota for AFTERIMAGE is used up for now.", "quota", retryAfter);
      if (retryAfter <= MAX_INLINE_WAIT_S && attempt < 2) {
        await sleep(retryAfter * 1000 + jittered(250));
        continue;
      }
      throw new ProviderError("Spotify is limiting requests right now. Please try again in a moment.", "rate_limited", retryAfter);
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
