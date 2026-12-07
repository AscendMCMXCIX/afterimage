import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS, assumptionNotes, breakEven, cohortCosts, cohortCpuSeconds, emptyCostInputs, estimateMonthly, formatAud, formatHours, formatUsd, stripeFeeAud, type CostAssumptions } from "./costs";
import { formatBytes, formatCount } from "./format";

const a = DEFAULT_ASSUMPTIONS;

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
    inputs.cohorts.free = { users: 10, events: { generate: 100 } };
    // 10 × 60 s baseline + 100 × 4 s = 1000 s
    expect(cohortCpuSeconds("free", inputs.cohorts.free)).toBe(1000);
    const est = estimateMonthly(inputs);
    expect(est.cpuHours).toBeCloseTo(1000 / 3600, 6);
    expect(est.usageUsd).toBeCloseTo((1000 / 3600) * 0.128, 6);
    expect(est.launch.billedUsageUsd).toBe(0); // well under the US$20 credit

    // 1,000 CPU hours at $0.128 = $128, minus $20 credit = $108 billed.
    inputs.cohorts.free = { users: 0, events: { generate: (1000 * 3600) / 4 } };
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
    inputs.cohorts.free = { users: 30, events: { generate: 300 } };
    inputs.cohorts.paying = { users: 10, events: { generate: 500, refresh: 200 } };
    inputs.cohorts.guest = { users: 50, events: { generate: 100 } };
    const rows = cohortCosts(inputs);
    const by = Object.fromEntries(rows.map((r) => [r.cohort, r]));
    expect(by.complimentary!.usageUsdPerUser).toBeNull();
    expect(by.owner!.totalUsdPerUser).toBeNull();
    expect(by.free!.sharedUsdPerUser).toBeCloseTo(45 / 90, 6);
    expect(by.paying!.usageUsdPerUser).toBeCloseTo(((10 * 60 + 500 * 4 + 200 * 4) / 3600) * 0.128 / 10, 6);
    expect(by.guest!.totalUsdPerUser).toBeCloseTo(((50 * 10 + 100 * 4) / 3600) * 0.128 / 50 + 0.5, 6);
  });
});

describe("Stripe fees and break-even", () => {
  it("blends domestic and international card fees and adds Billing", () => {
    const fee = stripeFeeAud(10);
    // 10 × (0.75 × 1.7% + 0.25 × 3.5% + 0.7%) + 0.30
    expect(fee).toBeCloseTo(10 * (0.75 * 0.017 + 0.25 * 0.035 + 0.007) + 0.3, 9);
    expect(stripeFeeAud(0)).toBe(0);
    const domestic: CostAssumptions = { ...a, internationalShare: 0 };
    expect(stripeFeeAud(10, domestic)).toBeCloseTo(10 * 0.024 + 0.3, 9);
  });

  it("works out subscribers needed for the launch stack", () => {
    const be = breakEven(emptyCostInputs(), 5);
    const net = 5 - (5 * (0.75 * 0.017 + 0.25 * 0.035 + 0.007) + 0.3);
    expect(be.netAud).toBeCloseTo(net, 9);
    expect(be.netUsd).toBeCloseTo(net * 0.65, 9);
    const marginal = (60 / 3600) * 0.128;
    expect(be.marginalUsd).toBeCloseTo(marginal, 9);
    expect(be.subscribers).toBe(Math.ceil(45 / (net * 0.65 - marginal)));
    expect(be.subscribers).toBe(16);
  });

  it("returns null when a subscription can't cover its own fees", () => {
    expect(breakEven(emptyCostInputs(), 0.3).subscribers).toBeNull();
    expect(breakEven(emptyCostInputs(), 0).subscribers).toBeNull();
  });

  it("uses the paying cohort's usage as the marginal cost when there is one", () => {
    const inputs = emptyCostInputs();
    inputs.cohorts.paying = { users: 2, events: { refresh: 3600 } };
    const be = breakEven(inputs, 8);
    expect(be.marginalUsd).toBeCloseTo(((2 * 60 + 3600 * 4) / 3600) * 0.128 / 2, 9);
  });
});

describe("formatting", () => {
  it("formats money, counts, hours and bytes deterministically", () => {
    expect(formatUsd(45)).toBe("US$45.00");
    expect(formatUsd(1234.5)).toBe("US$1,234.50");
    expect(formatUsd(0)).toBe("US$0.00");
    expect(formatUsd(0.004)).toBe("<US$0.01");
    expect(formatUsd(0.0004, 3)).toBe("<US$0.001");
    expect(formatAud(4.5)).toBe("A$4.50");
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
    expect(notes.some((n) => n.includes("1.7% + A$0.30"))).toBe(true);
    expect(notes.some((n) => n.includes("3.5% + A$0.30"))).toBe(true);
    expect(notes.some((n) => n.includes("0.7% for Billing"))).toBe(true);
  });
});
