/*
  Reliability helpers shared by the AI interpreter and the metadata clients (curation v2):
  a circuit breaker, retries with exponential backoff and jitter, and a per-host spacing limiter.
  All are in-process: on serverless each instance has its own state, which is safe (it can only
  make AFTERIMAGE call less, never more, than one instance alone would).
*/

export class CircuitOpenError extends Error {
  constructor(name: string) {
    super(`${name} is paused after repeated failures`);
    this.name = "CircuitOpenError";
  }
}

export interface BreakerOptions {
  /** Consecutive failures that open the circuit. */
  failureThreshold: number;
  /** How long it stays open before one trial call is allowed. */
  cooldownMs: number;
  now?: () => number;
}

export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  constructor(
    readonly name: string,
    private readonly opts: BreakerOptions,
  ) {}

  get state(): "closed" | "open" | "half-open" {
    if (this.openedAt === null) return "closed";
    return this.now() - this.openedAt >= this.opts.cooldownMs ? "half-open" : "open";
  }

  private now() {
    return (this.opts.now ?? Date.now)();
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === "open") throw new CircuitOpenError(this.name);
    try {
      const out = await fn();
      this.failures = 0;
      this.openedAt = null;
      return out;
    } catch (err) {
      this.failures++;
      if (this.failures >= this.opts.failureThreshold || this.state === "half-open") this.openedAt = this.now();
      throw err;
    }
  }
}

export class RetryableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "RetryableError";
  }
}

export interface RetryOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Retries only RetryableError (rate limits, 5xx, timeouts). Anything else fails at once. */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  const sleep = opts.sleep ?? realSleep;
  const random = opts.random ?? Math.random;
  let lastErr: unknown;
  for (let attempt = 0; attempt < opts.attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!(err instanceof RetryableError) || attempt === opts.attempts - 1) throw err;
      const backoff = Math.min(opts.maxDelayMs, opts.baseDelayMs * 2 ** attempt);
      const wait = Math.max(err.retryAfterMs ?? 0, backoff * (0.5 + random() / 2));
      await sleep(Math.min(wait, opts.maxDelayMs));
    }
  }
  throw lastErr;
}

/** Keeps calls to one host at least `intervalMs` apart (MusicBrainz and ListenBrainz ask for 1 a second). */
export class SpacingLimiter {
  private next = 0;
  constructor(
    private readonly intervalMs: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = realSleep,
  ) {}

  async wait(): Promise<void> {
    const t = this.now();
    const slot = Math.max(t, this.next);
    this.next = slot + this.intervalMs;
    if (slot > t) await this.sleep(slot - t);
  }
}
