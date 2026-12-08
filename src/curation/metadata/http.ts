/*
  JSON over HTTP for the independent sources: an identifying User-Agent, one call per second per
  host, retries with backoff on 429 and 5xx (honouring Retry-After), a timeout, and a circuit breaker
  per host. URLs never contain personal data: only MusicBrainz ids, our genre words, or the
  artist name a person typed to search.
*/

import { CircuitBreaker, RetryableError, SpacingLimiter, withRetry } from "../reliability";

export const USER_AGENT = "AFTERIMAGE/1.0 (+https://afterimage-playlists.vercel.app)";

export interface HostClient {
  get(path: string, params?: Record<string, string | number>): Promise<unknown>;
  post(path: string, body: unknown): Promise<unknown>;
}

export interface HostClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  intervalMs?: number;
  timeoutMs?: number;
  attempts?: number;
  sleep?: (ms: number) => Promise<void>;
  breaker?: CircuitBreaker;
}

function retryAfterMs(res: Response): number | null {
  const v = res.headers.get("retry-after");
  if (!v) return null;
  const secs = Number(v);
  return Number.isFinite(secs) ? Math.min(30_000, secs * 1000) : null;
}

export function hostClient(opts: HostClientOptions): HostClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const limiter = new SpacingLimiter(opts.intervalMs ?? 1100, Date.now, opts.sleep);
  const breaker = opts.breaker ?? new CircuitBreaker(new URL(opts.baseUrl).host, { failureThreshold: 4, cooldownMs: 2 * 60_000 });
  const request = (url: string, init: RequestInit) =>
    breaker.run(() =>
      withRetry(
        async () => {
          await limiter.wait();
          let res: Response;
          try {
            res = await fetchImpl(url, { ...init, headers: { "user-agent": USER_AGENT, accept: "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(opts.timeoutMs ?? 8_000) });
          } catch (err) {
            throw new RetryableError(err instanceof Error ? err.name : "network error");
          }
          if (res.status === 429 || res.status === 503 || res.status >= 500) throw new RetryableError(`HTTP ${res.status}`, retryAfterMs(res));
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return (await res.json()) as unknown;
        },
        { attempts: opts.attempts ?? 3, baseDelayMs: 1_000, maxDelayMs: 8_000, sleep: opts.sleep },
      ),
    );
  return {
    get(path, params = {}) {
      const url = new URL(path, opts.baseUrl);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
      return request(url.toString(), { method: "GET" });
    },
    post(path, body) {
      return request(new URL(path, opts.baseUrl).toString(), { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    },
  };
}
