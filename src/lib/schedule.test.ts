import { describe, expect, it } from "vitest";
import { nextRun, zonedToUtc, describeSchedule } from "./schedule";

describe("schedule", () => {
  it("converts local time with the right offset (Sydney, AEDT)", () => {
    expect(zonedToUtc(2026, 12, 7, 7, 0, "Australia/Sydney").toISOString()).toBe("2026-12-06T20:00:00.000Z");
  });
  it("finds the next daily run", () => {
    const after = new Date("2026-12-06T21:00:00Z"); // 08:00 Sydney on the 7th
    expect(nextRun({ frequency: "daily", daysOfWeek: [], timeOfDay: "07:00", timezone: "Australia/Sydney" }, after).toISOString()).toBe("2026-12-07T20:00:00.000Z");
  });
  it("finds the next weekly run on a chosen weekday", () => {
    const after = new Date("2026-12-07T00:00:00Z"); // Monday
    const next = nextRun({ frequency: "weekly", daysOfWeek: [5], timeOfDay: "18:30", timezone: "UTC" }, after);
    expect(next.toISOString()).toBe("2026-12-11T18:30:00.000Z");
  });
  it("handles daylight-saving transitions (New York, spring forward)", () => {
    // 8 Mar 2026: 02:30 doesn't exist in New York; the run happens at a valid instant that day.
    const next = nextRun({ frequency: "daily", daysOfWeek: [], timeOfDay: "02:30", timezone: "America/New_York" }, new Date("2026-03-08T05:00:00Z"));
    expect(next.getTime()).toBeGreaterThan(new Date("2026-03-08T05:00:00Z").getTime());
    expect(next.getTime()).toBeLessThan(new Date("2026-03-09T00:00:00Z").getTime());
    // After the change, 07:00 local is 11:00 UTC (EDT).
    expect(nextRun({ frequency: "daily", daysOfWeek: [], timeOfDay: "07:00", timezone: "America/New_York" }, new Date("2026-03-10T00:00:00Z")).toISOString()).toBe("2026-03-10T11:00:00.000Z");
  });
  it("never returns a time in the past", () => {
    const after = new Date("2026-12-07T07:00:00Z");
    expect(nextRun({ frequency: "daily", daysOfWeek: [], timeOfDay: "07:00", timezone: "UTC" }, after).toISOString()).toBe("2026-12-08T07:00:00.000Z");
  });
  it("describes schedules", () => {
    expect(describeSchedule({ frequency: "weekly", daysOfWeek: [1, 5], timeOfDay: "07:00", timezone: "Australia/Sydney" })).toBe("Every Mon, Fri at 07:00 (Australia/Sydney)");
  });
});
