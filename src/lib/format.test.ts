import { describe, expect, it } from "vitest";
import { formatUsd } from "./format";

describe("formatUsd", () => {
  it("shows cents, and sub-cent amounts to four places", () => {
    expect(formatUsd(0)).toBe("US$0.00");
    expect(formatUsd(0.5)).toBe("US$0.50");
    expect(formatUsd(0.0034)).toBe("US$0.0034");
    expect(formatUsd(0.0123)).toBe("US$0.01");
    expect(formatUsd(12.345)).toBe("US$12.35");
  });
});
