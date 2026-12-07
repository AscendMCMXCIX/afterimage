import { afterEach, describe, expect, it, vi } from "vitest";
import { callAction } from "./call-action";
import { getConnectivity, resetConnectivity } from "./connectivity";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetConnectivity();
});

describe("callAction", () => {
  it("passes a result through", async () => {
    expect(await callAction(async () => ({ ok: true as const, data: 1 }))).toEqual({ ok: true, data: 1 });
  });

  it("turns a thrown network failure into a coded result instead of throwing (the stuck-spinner bug)", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    const res = await callAction(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(res).toMatchObject({ ok: false, code: "network" });
  });

  it("handles a function that throws before it returns a promise", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    const res = await callAction((): Promise<{ ok: true; data: number }> => {
      throw new TypeError("Failed to fetch");
    });
    expect(res).toMatchObject({ ok: false, code: "network" });
  });

  it("says offline when the device has no connection", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    const res = await callAction(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(res).toMatchObject({ ok: false, code: "offline" });
  });

  it("resolves as a timeout when no answer comes, so nothing waits forever", async () => {
    vi.useFakeTimers();
    const pending = callAction(() => new Promise<never>(() => {}), { timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1001);
    expect(await pending).toMatchObject({ ok: false, code: "timeout" });
  });

  it("treats a malformed answer as a failure, never as success", async () => {
    expect(await callAction(async () => undefined as never)).toMatchObject({ ok: false, code: "internal" });
  });

  it("marks the service reachable again after a success", async () => {
    await callAction(async () => ({ ok: true as const, data: null }));
    expect(getConnectivity()).toBe("online");
  });
});

describe("callAction: rejections that are not lost connections", () => {
  it("treats redirect() as accepted and a thrown server error as internal", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/x;307;" });
    expect((await callAction(() => Promise.reject(redirect))).ok).toBe(true);
    const thrown = Object.assign(new Error("An error occurred in the Server Components render."), { digest: "3141592653" });
    expect(await callAction(() => Promise.reject(thrown))).toMatchObject({ ok: false, code: "internal", ref: "3141592653" });
  });
});

/*
  Regression: after a deployment, a page left open (a Home Screen app) called actions the new
  server doesn't have. Next throws UnrecognizedActionError with no digest, which read as "Couldn't
  reach AFTERIMAGE" with a flashing "Back online", and every retry failed the same way.
*/
describe("callAction on a page from an older deployment", () => {
  it("reports stale_version, marks an update as available and doesn't blame the connection", async () => {
    const { getUpdateAvailable } = await import("./app-version");
    const { describeError } = await import("./errors");
    vi.stubGlobal("navigator", { onLine: true });
    class UnrecognizedActionError extends Error {
      constructor(m: string) {
        super(m);
        this.name = "UnrecognizedActionError";
      }
    }
    const res = await callAction(() => Promise.reject(new UnrecognizedActionError('Server Action "7f3a" was not found on the server. \nRead more: …')));
    expect(res).toMatchObject({ ok: false, code: "stale_version" });
    expect(getConnectivity()).toBe("online");
    expect(getUpdateAvailable()).toBe(true);
    const shown = describeError(res as { ok: false; error: string; code: string }, { write: true });
    expect(shown).toMatchObject({ kind: "updated", retryable: false, fix: { label: "Reload", reload: true } });
  });

  it("recognises the message alone too (a renamed class after minification)", async () => {
    const { isUnrecognizedAction } = await import("./call-action");
    expect(isUnrecognizedAction(new Error('Server Action "abc123" was not found on the server.'))).toBe(true);
    expect(isUnrecognizedAction(new TypeError("Failed to fetch"))).toBe(false);
  });
});
