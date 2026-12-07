import { describe, expect, it } from "vitest";
import { backoffMs } from "./connectivity";

describe("backoffMs", () => {
  it("doubles from the base, caps, and jitters within ±30%", () => {
    expect(backoffMs(0, 1000, 30_000, () => 0.5)).toBe(1000);
    expect(backoffMs(3, 1000, 30_000, () => 0.5)).toBe(8000);
    expect(backoffMs(10, 1000, 30_000, () => 0.5)).toBe(30_000);
    expect(backoffMs(2, 1000, 30_000, () => 0)).toBe(2800);
    expect(backoffMs(2, 1000, 30_000, () => 1)).toBe(5200);
  });
});
