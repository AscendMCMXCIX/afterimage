/*
  Operating-cost model for the owner dashboard (pure; unit-tested in costs.test.ts).

  Everything here is an ESTIMATE built from published list prices and assumed per-operation
  compute, not a quote. Prices come from docs/research/INFRA_AND_METADATA_RESEARCH.md (Vercel,
  Supabase, Stripe AU) and should be re-checked on the providers' pricing pages before any decision
  that costs money. Costs are in US dollars (what Vercel and Supabase bill); subscription prices
  and Stripe fees are in Australian dollars (Stripe AU), converted with an assumed exchange rate.
*/

export type UsageKind = "generate" | "replace" | "refresh" | "import" | "export";
export type Cohort = "free" | "complimentary" | "paying" | "guest" | "owner";

export const COHORTS: Cohort[] = ["free", "complimentary", "paying", "guest", "owner"];
export const COHORT_LABEL: Record<Cohort, string> = { free: "Free", complimentary: "Complimentary Pro", paying: "Paying Pro", guest: "Guest", owner: "Owner" };

/** One cohort's activity over the last 30 days (treated as one month). */
export interface CohortUsage {
  /** Active people in the cohort (registered: active in 30 days; guests: distinct anonymous keys). */
  users: number;
  events: Partial<Record<UsageKind, number>>;
}

export interface CostInputs {
  cohorts: Record<Cohort, CohortUsage>;
  /** Current database size in bytes. */
  dbSizeBytes: number;
}

export interface CostLine {
  label: string;
  usd: number;
  note: string;
}

export interface CostAssumptions {
  /** US dollars per Australian dollar (assumed; check the current rate). */
  usdPerAud: number;
  /** Paid launch stack, per month, before usage. */
  launchFixed: CostLine[];
  /** Vercel Active CPU, on demand, US$ per hour. */
  activeCpuUsdPerHour: number;
  /** Usage credit included in Vercel Pro each month (US$). */
  includedUsageCreditUsd: number;
  /** Assumed Active CPU seconds per counted operation. */
  cpuSecondsPerEvent: Record<UsageKind, number>;
  /** Assumed Active CPU seconds per active person per month for page loads and reads. */
  baselineCpuSecondsPerUser: { registered: number; guest: number };
  /** Vercel Hobby's monthly Active CPU allowance, in hours. */
  hobbyCpuHoursPerMonth: number;
  /** Supabase Free database size limit, bytes. */
  freeDbBytes: number;
  /** Disk included with Supabase Pro, bytes, and the price beyond it. */
  launchDbIncludedBytes: number;
  launchDbExtraUsdPerGb: number;
  stripe: { domesticPct: number; internationalPct: number; fixedAud: number; billingPct: number };
  /** Share of subscribers paying with an international card (0..1). */
  internationalShare: number;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const DEFAULT_ASSUMPTIONS: CostAssumptions = {
  usdPerAud: 0.65,
  launchFixed: [
    { label: "Vercel Pro (1 seat)", usd: 20, note: "Commercial use and per-minute cron; includes US$20 usage credit." },
    { label: "Supabase Pro", usd: 25, note: "Daily backups, no pausing, 8 GB disk, 250 GB egress." },
    { label: "Spotify Web API", usd: 0, note: "No fee for API access." },
  ],
  activeCpuUsdPerHour: 0.128,
  includedUsageCreditUsd: 20,
  cpuSecondsPerEvent: { generate: 4, replace: 0.5, refresh: 4, import: 3, export: 1.5 },
  baselineCpuSecondsPerUser: { registered: 60, guest: 10 },
  hobbyCpuHoursPerMonth: 4,
  freeDbBytes: 500 * MB,
  launchDbIncludedBytes: 8 * GB,
  launchDbExtraUsdPerGb: 0.125,
  stripe: { domesticPct: 0.017, internationalPct: 0.035, fixedAud: 0.3, billingPct: 0.007 },
  internationalShare: 0.25,
};

/** Plain-language list of the assumptions, shown beside the estimate. */
export function assumptionNotes(a: CostAssumptions = DEFAULT_ASSUMPTIONS): string[] {
  const cpu = a.cpuSecondsPerEvent;
  return [
    "Now: Vercel Hobby, Supabase Free (500 MB database) and the Spotify API (no fee) cost nothing within their limits. Hobby is for non-commercial use only, so charging users needs the paid stack.",
    `Paid launch stack: ${a.launchFixed.map((l) => `${l.label} ${formatUsd(l.usd)}`).join(", ")} a month (about US$45–50 before usage).`,
    `Compute: ${formatUsd(a.activeCpuUsdPerHour, 3)} per Active CPU hour; assumed ${cpu.generate} s per generation, ${cpu.refresh} s per refresh, ${cpu.import} s per import, ${cpu.export} s per export, ${cpu.replace} s per replacement, plus ${a.baselineCpuSecondsPerUser.registered} s a month per active member and ${a.baselineCpuSecondsPerUser.guest} s per guest for page loads.`,
    `Vercel Pro's ${formatUsd(a.includedUsageCreditUsd)} monthly usage credit is applied before compute is billed.`,
    `Stripe (Australia): ${pct(a.stripe.domesticPct)} + A$${a.stripe.fixedAud.toFixed(2)} domestic cards, ${pct(a.stripe.internationalPct)} + A$${a.stripe.fixedAud.toFixed(2)} international, plus ${pct(a.stripe.billingPct)} for Billing.`,
    `Exchange rate assumed: A$1 = US$${a.usdPerAud.toFixed(2)}. Usage is the last 30 days, treated as one month.`,
  ];
}

function pct(x: number): string {
  return `${(Math.round(x * 1000) / 10).toString()}%`;
}

export function registeredCohort(c: Cohort): boolean {
  return c !== "guest";
}

/** Active CPU seconds a cohort uses in a month under the assumptions. */
export function cohortCpuSeconds(cohort: Cohort, usage: CohortUsage, a: CostAssumptions = DEFAULT_ASSUMPTIONS): number {
  let s = usage.users * (registeredCohort(cohort) ? a.baselineCpuSecondsPerUser.registered : a.baselineCpuSecondsPerUser.guest);
  for (const [kind, n] of Object.entries(usage.events) as [UsageKind, number | undefined][]) s += (n ?? 0) * (a.cpuSecondsPerEvent[kind] ?? 0);
  return s;
}

export function cpuSecondsToUsd(seconds: number, a: CostAssumptions = DEFAULT_ASSUMPTIONS): number {
  return (seconds / 3600) * a.activeCpuUsdPerHour;
}

export interface MonthlyEstimate {
  cpuHours: number;
  /** Compute at the on-demand rate, before any included credit. */
  usageUsd: number;
  free: { totalUsd: number; cpuHoursLimit: number; dbBytesLimit: number; overCpu: boolean; overDb: boolean };
  launch: { lines: CostLine[]; fixedUsd: number; billedUsageUsd: number; storageUsd: number; totalUsd: number };
}

export function estimateMonthly(inputs: CostInputs, a: CostAssumptions = DEFAULT_ASSUMPTIONS): MonthlyEstimate {
  const cpuSeconds = COHORTS.reduce((s, c) => s + cohortCpuSeconds(c, inputs.cohorts[c], a), 0);
  const cpuHours = cpuSeconds / 3600;
  const usageUsd = cpuSecondsToUsd(cpuSeconds, a);
  const fixedUsd = a.launchFixed.reduce((s, l) => s + l.usd, 0);
  const billedUsageUsd = Math.max(0, usageUsd - a.includedUsageCreditUsd);
  const extraDbGb = Math.max(0, inputs.dbSizeBytes - a.launchDbIncludedBytes) / GB;
  const storageUsd = extraDbGb * a.launchDbExtraUsdPerGb;
  const lines: CostLine[] = [
    ...a.launchFixed,
    { label: "Compute beyond included credit", usd: billedUsageUsd, note: `${formatHours(cpuHours)} Active CPU estimated; ${formatUsd(usageUsd)} at the on-demand rate before the ${formatUsd(a.includedUsageCreditUsd)} credit.` },
    { label: "Database disk beyond 8 GB", usd: storageUsd, note: `${formatBytes(inputs.dbSizeBytes)} used now.` },
  ];
  return {
    cpuHours,
    usageUsd,
    free: { totalUsd: 0, cpuHoursLimit: a.hobbyCpuHoursPerMonth, dbBytesLimit: a.freeDbBytes, overCpu: cpuHours > a.hobbyCpuHoursPerMonth, overDb: inputs.dbSizeBytes > a.freeDbBytes },
    launch: { lines, fixedUsd, billedUsageUsd, storageUsd, totalUsd: fixedUsd + billedUsageUsd + storageUsd },
  };
}

export interface CohortCost {
  cohort: Cohort;
  users: number;
  /** Compute per person per month at the on-demand rate (null when the cohort is empty). */
  usageUsdPerUser: number | null;
  /** Equal share of the paid stack's fixed and storage cost per active person. */
  sharedUsdPerUser: number | null;
  totalUsdPerUser: number | null;
}

/** Per-person monthly cost by cohort on the paid launch stack. */
export function cohortCosts(inputs: CostInputs, a: CostAssumptions = DEFAULT_ASSUMPTIONS): CohortCost[] {
  const est = estimateMonthly(inputs, a);
  const people = COHORTS.reduce((s, c) => s + inputs.cohorts[c].users, 0);
  const shared = people > 0 ? (est.launch.fixedUsd + est.launch.storageUsd) / people : null;
  return COHORTS.map((cohort) => {
    const u = inputs.cohorts[cohort];
    if (u.users <= 0) return { cohort, users: 0, usageUsdPerUser: null, sharedUsdPerUser: null, totalUsdPerUser: null };
    const usage = cpuSecondsToUsd(cohortCpuSeconds(cohort, u, a), a) / u.users;
    return { cohort, users: u.users, usageUsdPerUser: usage, sharedUsdPerUser: shared, totalUsdPerUser: usage + (shared ?? 0) };
  });
}

/** Stripe's fee on one monthly charge, in A$, blended by the international-card share. */
export function stripeFeeAud(priceAud: number, a: CostAssumptions = DEFAULT_ASSUMPTIONS): number {
  if (priceAud <= 0) return 0;
  const share = clamp(a.internationalShare, 0, 1);
  const cardPct = (1 - share) * a.stripe.domesticPct + share * a.stripe.internationalPct;
  return priceAud * (cardPct + a.stripe.billingPct) + a.stripe.fixedAud;
}

export interface BreakEven {
  priceAud: number;
  feeAud: number;
  netAud: number;
  netUsd: number;
  /** Compute cost of one more paying subscriber per month (US$). */
  marginalUsd: number;
  /** Monthly cost to cover on the paid stack (US$). */
  monthlyCostUsd: number;
  /** Paying subscribers needed; null when a subscription never covers its own cost. */
  subscribers: number | null;
}

/** Paying subscribers needed to cover the paid launch stack at a monthly price. */
export function breakEven(inputs: CostInputs, priceAud: number, a: CostAssumptions = DEFAULT_ASSUMPTIONS): BreakEven {
  const est = estimateMonthly(inputs, a);
  const feeAud = stripeFeeAud(priceAud, a);
  const netAud = priceAud - feeAud;
  const netUsd = netAud * a.usdPerAud;
  const ref = (["paying", "complimentary", "free"] as Cohort[]).find((c) => inputs.cohorts[c].users > 0);
  const marginalUsd = ref ? cpuSecondsToUsd(cohortCpuSeconds(ref, inputs.cohorts[ref], a), a) / inputs.cohorts[ref].users : cpuSecondsToUsd(a.baselineCpuSecondsPerUser.registered, a);
  const perSub = netUsd - marginalUsd;
  const subscribers = perSub > 0 ? Math.ceil(est.launch.totalUsd / perSub - 1e-9) : null;
  return { priceAud, feeAud, netAud, netUsd, marginalUsd, monthlyCostUsd: est.launch.totalUsd, subscribers };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/* Deterministic formatting (same output on the server and in every browser). */

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function money(prefix: string, n: number, decimals: number): string {
  if (!Number.isFinite(n)) return "—";
  const neg = n < 0;
  const abs = Math.abs(n);
  const smallest = 1 / 10 ** decimals;
  if (abs > 0 && abs < smallest) return `${neg ? "-" : ""}<${prefix}${smallest.toFixed(decimals)}`;
  const [i, f] = abs.toFixed(decimals).split(".");
  return `${neg ? "-" : ""}${prefix}${groupThousands(i ?? "0")}${f ? `.${f}` : ""}`;
}

/** "US$1,234.50"; values below the smallest unit show as "<US$0.01". */
export function formatUsd(n: number, decimals = 2): string {
  return money("US$", n, decimals);
}

export function formatAud(n: number, decimals = 2): string {
  return money("A$", n, decimals);
}

export function formatHours(h: number): string {
  if (h > 0 && h < 0.01) return "<0.01 h";
  const [i, f] = Math.max(0, h).toFixed(2).split(".");
  return `${groupThousands(i ?? "0")}.${f ?? "00"} h`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < MB) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < GB) return `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
  return `${(bytes / GB).toFixed(2)} GB`;
}

export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return `${n < 0 ? "-" : ""}${groupThousands(Math.round(Math.abs(n)).toString())}`;
}

export function emptyCostInputs(): CostInputs {
  return { dbSizeBytes: 0, cohorts: { free: { users: 0, events: {} }, complimentary: { users: 0, events: {} }, paying: { users: 0, events: {} }, guest: { users: 0, events: {} }, owner: { users: 0, events: {} } } };
}
