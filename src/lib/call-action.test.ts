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
