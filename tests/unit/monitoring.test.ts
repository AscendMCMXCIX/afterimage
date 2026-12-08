import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const inserted: Record<string, unknown>[] = [];
vi.mock("@/server/db", () => {
  const chain = { values: (v: Record<string, unknown>) => (inserted.push(v), chain), onConflictDoUpdate: () => Promise.resolve(), then: (r: (x: unknown) => unknown) => Promise.resolve().then(r) };
  return { db: () => ({ insert: () => chain }), schema: { apiUsage: {}, appSettings: {}, appErrors: {}, securityEvents: {}, auditLog: {} } };
});
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const { errorMessage, errorOrigin } = await import("@/server/log");
const { recordAppError } = await import("@/server/audit");
const { inBackground } = await import("@/server/background");
const { spotifyFetch, resetSpotifyCooldown } = await import("@/server/spotify/http");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetSpotifyCooldown();
  inserted.length = 0;
});

const drizzleError = (cause: Error) => Object.assign(new Error('Failed query: select * from "users" where "id" = $1\nparams: someone@example.com'), { cause });
const pgError = (message: string, code: string) => Object.assign(new Error(message), { code });

describe("errorMessage redacts values quoted from input", () => {
  it("drops a value Postgres quotes back, with or without Drizzle's wrapper", () => {
    const raw = pgError('invalid input syntax for type uuid: "someone@example.com"', "22P02");
    for (const err of [raw, drizzleError(raw)]) {
      const m = errorMessage(err);
      expect(m).not.toContain("someone@example.com");
      expect(m).toContain("invalid input syntax for type uuid");
    }
    expect(errorMessage(drizzleError(raw))).toMatch(/^Database error 22P02: /);
  });

  it("drops the response body a JSON parse error quotes", () => {
    let err: unknown;
    try {
      JSON.parse("<!DOCTYPE html><html><body>Private Person's playlist</body></html>");
    } catch (e) {
      err = e;
    }
    const m = errorMessage(err);
    expect(m).not.toContain("DOCTYPE");
    expect(m).not.toContain("Private");
    expect(m).toMatch(/JSON/);
  });

  it("drops long tokens", () => {
    const token = "BQDx9fK2mZ0aLp7QwErTyUiOp1234567890abcdEFGH";
    const m = errorMessage(new Error(`request failed for ${token} at offset 3`));
    expect(m).not.toContain(token);
    expect(m).toContain("request failed for");
    expect(errorMessage(new Error("id 3f1c2b9e-8a7d-4c6b-9e5f-0a1b2c3d4e5f missing"))).not.toContain("3f1c2b9e-8a7d");
  });

  it("keeps database object names and the app's own messages", () => {
    expect(errorMessage(pgError('duplicate key value violates unique constraint "users_email_key"', "23505"))).toBe('duplicate key value violates unique constraint "users_email_key"');
    expect(errorMessage(pgError('column "status" of relation "jobs" does not exist', "42703"))).toBe('column "status" of relation "jobs" does not exist');
    expect(errorMessage(new TypeError("Cannot read properties of undefined (reading 'name')"))).toBe("Cannot read properties of undefined (reading 'name')");
    for (const m of ["Spotify couldn't find that item.", "Spotify is limiting requests right now. Try again in about 10 minutes.", "Saved in AFTERIMAGE, but Spotify's answer was lost."]) expect(errorMessage(new Error(m))).toBe(m);
  });
});

describe("errorOrigin", () => {
  it("keeps the error's name and its first frame inside src/, relative, with line and column only", () => {
    const err = new TypeError("Cannot read properties of undefined (reading 'x')");
    err.stack = [
      "TypeError: Cannot read properties of undefined (reading 'x') someone@example.com",
      "    at JSON.parse (<anonymous>)",
      "    at Object.thing (/home/app/node_modules/.pnpm/pkg@1.0.0/node_modules/pkg/src/index.js:10:2)",
      `    at loadPlaylist (${process.cwd()}/src/server/playlists/load.ts:42:17)`,
      `    at ${process.cwd()}/src/app/(app)/page.tsx:3:1`,
    ].join("\n");
    expect(errorOrigin(err)).toEqual({ errorName: "TypeError", errorAt: "src/server/playlists/load.ts:42:17" });
  });

  it("reads bundler and file URL frames", () => {
    const at = (frame: string) => {
      const e = new Error("x");
      e.stack = `Error: x\n    at fn (${frame})`;
      return errorOrigin(e).errorAt;
    };
    expect(at("webpack-internal:///(rsc)/./src/server/audit.ts:61:9")).toBe("src/server/audit.ts:61:9");
    expect(at("file:///var/task/src/app/(app)/admin/[id]/page.tsx:5:3")).toBe("src/app/(app)/admin/[id]/page.tsx:5:3");
    expect(at("/var/task/.next/server/chunks/123.js:1:4567")).toBeUndefined();
  });

  it("finds a real frame in src/", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>not json</html>", { status: 200 }));
    const err = await spotifyFetch("/me", { token: "t", operation: "me" }).catch((e: unknown) => e);
    expect(errorOrigin(err)).toMatchObject({ errorName: "SyntaxError", errorAt: expect.stringMatching(/^src\/server\/spotify\/http\.ts:\d+:\d+$/) });
  });

  it("gives nothing for a value that is not an error", () => {
    expect(errorOrigin("nope")).toEqual({});
  });
});

describe("recordAppError", () => {
  it("stores the error's name and where it happened, and nothing quoted from input", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const err = new TypeError('invalid input: "someone@example.com"');
    err.stack = `TypeError: invalid input: "someone@example.com"\n    at fn (${process.cwd()}/src/server/actions/create.ts:88:12)`;
    await recordAppError("action.create", err, { ref: "abc123" });
    const row = inserted.find((r) => r.source === "action.create")!;
    expect(row).toBeDefined();
    expect(row.context).toEqual({ ref: "abc123", errorName: "TypeError", errorAt: "src/server/actions/create.ts:88:12" });
    expect(JSON.stringify(row)).not.toContain("someone@example.com");
  });
});

describe("inBackground", () => {
  const flush = () => new Promise((r) => setTimeout(r, 20));

  it("logs a failure with the operation and the error's code only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    inBackground(() => Promise.reject(Object.assign(new Error("duplicate value someone@example.com"), { code: "23505" })), "usage_flush");
    inBackground(() => {
      throw new TypeError("secret detail");
    }, "cooldown_store");
    await flush();
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('"operation":"usage_flush"') && l.includes('"error":"23505"'))).toBe(true);
    expect(lines.some((l) => l.includes('"operation":"cooldown_store"') && l.includes('"error":"TypeError"'))).toBe(true);
    expect(lines.join("\n")).not.toContain("someone@example.com");
    expect(lines.join("\n")).not.toContain("secret detail");
  });

  it("reads the code Drizzle keeps on the cause", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    inBackground(() => Promise.reject(drizzleError(pgError("deadlock detected", "40P01"))), "metrics");
    await flush();
    expect(String(warn.mock.calls[0]?.[0])).toContain('"error":"40P01"');
  });

  it("never throws, even when logging itself fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      throw new Error("console broken");
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      expect(() => inBackground(() => Promise.reject(new Error("x")), "op")).not.toThrow();
      await flush();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
