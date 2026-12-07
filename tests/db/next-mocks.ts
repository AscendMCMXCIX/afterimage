/*
  In-memory stand-ins for next/headers, next/cache and next/navigation, so server modules can run
  under vitest. tests/db/setup.ts registers them with vi.mock; tests switch between browsers by
  swapping the active cookie jar (withJar / newJar).
*/

export interface CookieOptions {
  maxAge?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  path?: string;
}

export class CookieJar {
  readonly values = new Map<string, string>();
  readonly options = new Map<string, CookieOptions>();

  get(name: string): { name: string; value: string } | undefined {
    const value = this.values.get(name);
    return value === undefined ? undefined : { name, value };
  }

  getAll(): { name: string; value: string }[] {
    return [...this.values].map(([name, value]) => ({ name, value }));
  }

  has(name: string): boolean {
    return this.values.has(name);
  }

  set(name: string, value: string, options: CookieOptions = {}): this {
    this.values.set(name, value);
    this.options.set(name, options);
    return this;
  }

  delete(name: string): this {
    this.values.delete(name);
    this.options.delete(name);
    return this;
  }
}

let jar = new CookieJar();
let requestHeaders = new Headers({ "user-agent": "vitest", "x-real-ip": "203.0.113.7" });

/** Starts a fresh "browser" (empty cookie jar) and makes it the active one. */
export function newJar(): CookieJar {
  jar = new CookieJar();
  return jar;
}

/** Makes an existing jar the active one. */
export function withJar(j: CookieJar): CookieJar {
  jar = j;
  return jar;
}

export function currentJar(): CookieJar {
  return jar;
}

export function setRequestHeaders(init: Record<string, string>): void {
  requestHeaders = new Headers(init);
}

export async function cookies(): Promise<CookieJar> {
  return jar;
}

export async function headers(): Promise<Headers> {
  return requestHeaders;
}

export class RedirectError extends Error {
  readonly digest: string;
  constructor(public readonly url: string) {
    super("NEXT_REDIRECT");
    this.digest = `NEXT_REDIRECT;replace;${url};307;`;
  }
}

export function redirect(url: string): never {
  throw new RedirectError(url);
}

/** Like Next's: rethrows its own control-flow errors (redirect, notFound), ignores the rest. */
export function unstableRethrow(err: unknown): void {
  if (err instanceof RedirectError || (err instanceof Error && err.message === "NEXT_NOT_FOUND")) throw err;
}

export function notFound(): never {
  throw new Error("NEXT_NOT_FOUND");
}

export const revalidated: string[] = [];

export function revalidatePath(path: string): void {
  revalidated.push(path);
}

export function revalidateTag(): void {}
