import { describe, expect, it } from "vitest";
import { COHORTS, assumptionNotes, cohortCosts, cohortCpuSeconds, emptyCostInputs, estimateMonthly, formatHours, formatUsd } from "./costs";
import { formatBytes, formatCount } from "./format";

describe("estimateMonthly", () => {
  it("costs nothing on the free tiers and the fixed launch stack with no usage", () => {
    const est = estimateMonthly(emptyCostInputs());
    expect(est.free.totalUsd).toBe(0);
    expect(est.launch.fixedUsd).toBe(45);
    expect(est.launch.billedUsageUsd).toBe(0);
    expect(est.launch.storageUsd).toBe(0);
    expect(est.launch.totalUsd).toBe(45);
    expect(est.free.overCpu).toBe(false);
    expect(est.free.overDb).toBe(false);
  });

  it("adds compute from usage and applies the included credit first", () => {
    const inputs = emptyCostInputs();
    inputs.cohorts.member = { users: 10, events: { generate: 100 } };
    // 10 × 60 s baseline + 100 × 4 s = 1000 s
    expect(cohortCpuSeconds("member", inputs.cohorts.member)).toBe(1000);
    const est = estimateMonthly(inputs);
    expect(est.cpuHours).toBeCloseTo(1000 / 3600, 6);
    expect(est.usageUsd).toBeCloseTo((1000 / 3600) * 0.128, 6);
    expect(est.launch.billedUsageUsd).toBe(0); // well under the US$20 credit

    // 1,000 CPU hours at $0.128 = $128, minus $20 credit = $108 billed.
    inputs.cohorts.member = { users: 0, events: { generate: (1000 * 3600) / 4 } };
    const big = estimateMonthly(inputs);
    expect(big.usageUsd).toBeCloseTo(128, 6);
    expect(big.launch.billedUsageUsd).toBeCloseTo(108, 6);
    expect(big.launch.totalUsd).toBeCloseTo(153, 6);
    expect(big.free.overCpu).toBe(true);
  });

  it("guests use the lighter baseline", () => {
    expect(cohortCpuSeconds("guest", { users: 3, events: {} })).toBe(30);
    expect(cohortCpuSeconds("owner", { users: 1, events: { refresh: 2 } })).toBe(68);
  });

  it("flags the free database limit and bills disk beyond 8 GB on the launch stack", () => {
    const inputs = emptyCostInputs();
    inputs.dbSizeBytes = 600 * 1024 * 1024;
    expect(estimateMonthly(inputs).free.overDb).toBe(true);
    expect(estimateMonthly(inputs).launch.storageUsd).toBe(0);
    inputs.dbSizeBytes = 10 * 1024 ** 3;
    expect(estimateMonthly(inputs).launch.storageUsd).toBeCloseTo(0.25, 6);
  });
});

describe("cohortCosts", () => {
  it("returns nulls for empty cohorts and shares fixed cost equally", () => {
    const inputs = emptyCostInputs();
    inputs.cohorts.member = { users: 30, events: { generate: 300 } };
    inputs.cohorts.owner = { users: 1, events: { generate: 500, refresh: 200 } };
    inputs.cohorts.guest = { users: 50, events: { generate: 100 } };
    const rows = cohortCosts(inputs);
    const by = Object.fromEntries(rows.map((r) => [r.cohort, r]));
    expect(by.member!.sharedUsdPerUser).toBeCloseTo(45 / 81, 6);
    expect(by.owner!.usageUsdPerUser).toBeCloseTo(((60 + 500 * 4 + 200 * 4) / 3600) * 0.128, 6);
    expect(by.guest!.totalUsdPerUser).toBeCloseTo(((50 * 10 + 100 * 4) / 3600) * 0.128 / 50 + 45 / 81, 6);
    const empty = cohortCosts(emptyCostInputs());
    expect(empty.every((r) => r.usageUsdPerUser === null && r.totalUsdPerUser === null)).toBe(true);
  });

  it("has only the guest, member and owner cohorts: no paid tiers", () => {
    expect(COHORTS).toEqual(["member", "guest", "owner"]);
  });
});

describe("formatting", () => {
  it("formats money, counts, hours and bytes deterministically", () => {
    expect(formatUsd(45)).toBe("US$45.00");
    expect(formatUsd(1234.5)).toBe("US$1,234.50");
    expect(formatUsd(0)).toBe("US$0.00");
    expect(formatUsd(0.004)).toBe("<US$0.01");
    expect(formatUsd(0.0004, 3)).toBe("<US$0.001");
    expect(formatCount(1234567)).toBe("1,234,567");
    expect(formatCount(12)).toBe("12");
    expect(formatHours(1.999)).toBe("2.00 h");
    expect(formatHours(0.001)).toBe("<0.01 h");
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(600 * 1024 * 1024)).toBe("600 MB");
  });

  it("lists the assumptions in plain language", () => {
    const notes = assumptionNotes();
    expect(notes.some((n) => n.includes("Supabase Free (500 MB"))).toBe(true);
    expect(notes.some((n) => /stripe|billing|subscri|charging/i.test(n))).toBe(false);
  });
});
