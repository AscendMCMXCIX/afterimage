import { describe, expect, it } from "vitest";
import { endOfLocalDay, localDateString } from "./dates";

describe("endOfLocalDay", () => {
  it("returns the last millisecond of the day in UTC", () => {
    expect(endOfLocalDay("2026-12-31", "UTC")?.toISOString()).toBe("2026-12-31T23:59:59.999Z");
  });

  it("uses the owner's time zone", () => {
    // Sydney is UTC+11 in December: the day ends at 12:59:59.999 UTC.
    expect(endOfLocalDay("2026-12-31", "Australia/Sydney")?.toISOString()).toBe("2026-12-31T12:59:59.999Z");
    expect(endOfLocalDay("2026-07-01", "America/New_York")?.toISOString()).toBe("2026-07-02T03:59:59.999Z");
  });

  it("rejects invalid dates and falls back to UTC for unknown zones", () => {
    expect(endOfLocalDay("2026-02-30", "UTC")).toBeNull();
    expect(endOfLocalDay("31/12/2026", "UTC")).toBeNull();
    expect(endOfLocalDay("", "UTC")).toBeNull();
    expect(endOfLocalDay("2026-12-31", "Not/AZone")?.toISOString()).toBe("2026-12-31T23:59:59.999Z");
  });
});

describe("localDateString", () => {
  it("gives the calendar date in the zone", () => {
    const at = new Date("2026-12-07T20:00:00Z");
    expect(localDateString(at, "UTC")).toBe("2026-12-07");
    expect(localDateString(at, "Australia/Sydney")).toBe("2026-12-08");
  });
});
