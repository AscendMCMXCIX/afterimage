import { afterEach, describe, expect, it, vi } from "vitest";
import { backoffMs, getConnectivity, reportReachable, reportUnreachable, resetConnectivity } from "./connectivity";

afterEach(() => {
  resetConnectivity();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("backoffMs", () => {
  it("doubles from the base, caps, and jitters within ±30%", () => {
    expect(backoffMs(0, 1000, 30_000, () => 0.5)).toBe(1000);
    expect(backoffMs(3, 1000, 30_000, () => 0.5)).toBe(8000);
    expect(backoffMs(10, 1000, 30_000, () => 0.5)).toBe(30_000);
    expect(backoffMs(2, 1000, 30_000, () => 0)).toBe(2800);
    expect(backoffMs(2, 1000, 30_000, () => 1)).toBe(5200);
  });
});

describe("reconnecting", () => {
  it("runs one probe loop however many requests fail meanwhile, and stops once anything answers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { onLine: true });
    let answer: (r: Response) => void = () => {};
    const fetch = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", fetch);
    reportUnreachable();
    expect(getConnectivity()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(2000); // the first probe is on its way
    expect(fetch).toHaveBeenCalledTimes(1);
    reportUnreachable();
    reportUnreachable();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch).toHaveBeenCalledTimes(1);
    // Another request succeeds while the probe is out: no further probes.
    reportReachable();
    answer(new Response(null, { status: 503 }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(getConnectivity()).toBe("online");
  });
});
