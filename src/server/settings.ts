import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { AUDIENCES, DEFAULT_LIMITS, mergeLimits, type Audience, type UsageLimits } from "@/lib/limits";
import { db, schema, withDbRetry } from "./db";

/*
  Owner-controlled settings in app_settings.
  - "feature_flags": global switches (guest mode, new accounts, automation kill switch) and an
    optional maintenance message. Missing or malformed values fall back to the defaults field by field.
  - "usage_limits": overrides of the guest and member limits in src/lib/limits.ts. Only values that
    differ from the defaults are stored, so a later change to a default in code still applies.
  Reads are cached per request with React cache().
*/

export interface FeatureFlags {
  /** Signed-out visitors can generate playlists. */
  guestMode: boolean;
  /** New people can create an account (existing members can still sign in). */
  newAccounts: boolean;
  /** Global kill switch for scheduled refreshes. */
  automation: boolean;
  /** Retention: delete accounts unused for the inactivity period (src/server/inactive-accounts.ts). */
  inactiveDeletion: boolean;
  /** Shown to everyone when set. */
  maintenanceMessage: string | null;
  /** Curation engine v2 (docs/CURATION_ENGINE.md). Off: the v1 engine runs. */
  curationV2: boolean;
  /** Optional AI reading of request text (v2 only; also needs ANTHROPIC_API_KEY). */
  aiInterpreter: boolean;
  /** Most the AI reading may cost in a UTC day, in US dollars. */
  aiDailyBudgetUsd: number;
}

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = { guestMode: true, newAccounts: true, automation: true, inactiveDeletion: true, maintenanceMessage: null, curationV2: false, aiInterpreter: false, aiDailyBudgetUsd: 0.5 };

/** The highest daily AI budget the dashboard accepts, in US dollars. */
export const AI_BUDGET_MAX_USD = 20;

export const featureFlagsSchema = z.object({
  guestMode: z.boolean(),
  newAccounts: z.boolean(),
  automation: z.boolean(),
  inactiveDeletion: z.boolean().default(true),
  maintenanceMessage: z
    .string()
    .max(280, "Keep the maintenance message under 280 characters.")
    .transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").trim())
    .nullable()
    .transform((s) => (s ? s : null)),
  curationV2: z.boolean().default(false),
  aiInterpreter: z.boolean().default(false),
  aiDailyBudgetUsd: z.number().min(0, "The AI budget can't be negative.").max(AI_BUDGET_MAX_USD, `Keep the AI budget at or under US$${AI_BUDGET_MAX_USD} a day.`).default(0.5),
});

const FLAGS_KEY = "feature_flags";
const LIMITS_KEY = "usage_limits";

function readFlags(value: unknown): FeatureFlags {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const bool = (k: "guestMode" | "newAccounts" | "automation" | "inactiveDeletion" | "curationV2" | "aiInterpreter") => (typeof v[k] === "boolean" ? (v[k] as boolean) : (DEFAULT_FEATURE_FLAGS[k] as boolean));
  const msg = typeof v.maintenanceMessage === "string" && v.maintenanceMessage.trim() ? v.maintenanceMessage.trim().slice(0, 280) : null;
  const budget = typeof v.aiDailyBudgetUsd === "number" && Number.isFinite(v.aiDailyBudgetUsd) ? Math.min(AI_BUDGET_MAX_USD, Math.max(0, v.aiDailyBudgetUsd)) : DEFAULT_FEATURE_FLAGS.aiDailyBudgetUsd;
  return { guestMode: bool("guestMode"), newAccounts: bool("newAccounts"), automation: bool("automation"), inactiveDeletion: bool("inactiveDeletion"), maintenanceMessage: msg, curationV2: bool("curationV2"), aiInterpreter: bool("aiInterpreter"), aiDailyBudgetUsd: budget };
}

async function readSetting(key: string): Promise<{ value: unknown; updatedAt: Date; updatedBy: string | null } | null> {
  const rows = await db().select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).limit(1);
  return rows[0] ?? null;
}

async function writeSetting(key: string, value: unknown, actorUserId: string | null): Promise<void> {
  await db()
    .insert(schema.appSettings)
    .values({ key, value, updatedBy: actorUserId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedBy: actorUserId, updatedAt: new Date() } });
}

/** The current feature flags (defaults when unset). Cached per request. */
export const getFeatureFlags = cache(async (): Promise<FeatureFlags> => {
  const row = await withDbRetry(() => readSetting(FLAGS_KEY));
  return readFlags(row?.value);
});

export async function setFeatureFlags(flags: FeatureFlags, actorUserId: string | null): Promise<FeatureFlags> {
  const clean = featureFlagsSchema.parse(flags);
  await writeSetting(FLAGS_KEY, clean, actorUserId);
  return clean;
}

/* Usage limit overrides */

export type UsageLimitOverrides = Partial<Record<Audience, Partial<UsageLimits>>>;

const int = (min: number, max: number, what: string) => z.number().int(`${what} must be a whole number.`).min(min, `${what} must be at least ${min}.`).max(max, `${what} can be at most ${max}.`);

/** Allowed ranges for each limit (validated on save). */
export const LIMIT_RANGES: Record<Exclude<keyof UsageLimits, "automationFrequency">, { min: number; max: number; label: string }> = {
  generationsPerDay: { min: 0, max: 10_000, label: "Generations a day" },
  replacementsPerDay: { min: 0, max: 100_000, label: "Replacements a day" },
  importsPerDay: { min: 0, max: 10_000, label: "Imports a day" },
  savedPlaylists: { min: 0, max: 10_000, label: "Saved playlists" },
  managedPlaylists: { min: 0, max: 1_000, label: "Automated playlists" },
  versionsKept: { min: 0, max: 1_000, label: "Versions kept (0 keeps all)" },
  maxDurationMinutes: { min: 10, max: 600, label: "Longest playlist (minutes)" },
};

const usageLimitsSchema = z.object({
  generationsPerDay: int(LIMIT_RANGES.generationsPerDay.min, LIMIT_RANGES.generationsPerDay.max, "Generations a day"),
  replacementsPerDay: int(LIMIT_RANGES.replacementsPerDay.min, LIMIT_RANGES.replacementsPerDay.max, "Replacements a day"),
  importsPerDay: int(LIMIT_RANGES.importsPerDay.min, LIMIT_RANGES.importsPerDay.max, "Imports a day"),
  savedPlaylists: int(LIMIT_RANGES.savedPlaylists.min, LIMIT_RANGES.savedPlaylists.max, "Saved playlists"),
  managedPlaylists: int(LIMIT_RANGES.managedPlaylists.min, LIMIT_RANGES.managedPlaylists.max, "Automated playlists"),
  versionsKept: int(LIMIT_RANGES.versionsKept.min, LIMIT_RANGES.versionsKept.max, "Versions kept"),
  maxDurationMinutes: int(LIMIT_RANGES.maxDurationMinutes.min, LIMIT_RANGES.maxDurationMinutes.max, "Longest playlist"),
  automationFrequency: z.enum(["none", "weekly", "daily"]),
}) satisfies z.ZodType<UsageLimits>;

/** Full limits for guests and members, as submitted from the dashboard. */
export const allUsageLimitsSchema = z.object({ guest: usageLimitsSchema, member: usageLimitsSchema });

/** Only the values that differ from the defaults. */
export function overridesFrom(limits: Record<Audience, UsageLimits>): UsageLimitOverrides {
  const out: UsageLimitOverrides = {};
  for (const audience of AUDIENCES) {
    const diff: Partial<UsageLimits> = {};
    for (const key of Object.keys(DEFAULT_LIMITS[audience]) as (keyof UsageLimits)[]) {
      if (limits[audience][key] !== DEFAULT_LIMITS[audience][key]) (diff as Record<string, unknown>)[key] = limits[audience][key];
    }
    if (Object.keys(diff).length > 0) out[audience] = diff;
  }
  return out;
}

export interface UsageLimitSettings {
  limits: Record<Audience, UsageLimits>;
  overrides: UsageLimitOverrides;
  updatedAt: Date | null;
}

/** Effective usage limits with the stored overrides. Cached per request. */
export const getUsageLimitSettings = cache(async (): Promise<UsageLimitSettings> => {
  const row = await readSetting(LIMITS_KEY);
  const limits = mergeLimits((row?.value as UsageLimitOverrides | null) ?? null);
  return { limits, overrides: overridesFrom(limits), updatedAt: row?.updatedAt ?? null };
});

/** Validates the full limits for guests and members and stores only the differences from the defaults. */
export async function setUsageLimitOverrides(limits: Record<Audience, UsageLimits>, actorUserId: string | null): Promise<UsageLimitOverrides> {
  const clean = allUsageLimitsSchema.parse(limits);
  const overrides = overridesFrom(clean);
  await writeSetting(LIMITS_KEY, overrides, actorUserId);
  return overrides;
}

export async function resetUsageLimitOverrides(actorUserId: string | null): Promise<void> {
  await writeSetting(LIMITS_KEY, {}, actorUserId);
}

const TICK_KEY = "scheduler_last_tick";

/** The scheduler's heartbeat: each tick records when it ran (the owner dashboard warns when it stops). */
export async function recordTick(now = new Date()): Promise<void> {
  await writeSetting(TICK_KEY, now.toISOString(), null);
}

export async function lastTickAt(): Promise<Date | null> {
  const row = await readSetting(TICK_KEY);
  if (typeof row?.value !== "string") return null;
  const d = new Date(row.value);
  return Number.isNaN(d.getTime()) ? null : d;
}
