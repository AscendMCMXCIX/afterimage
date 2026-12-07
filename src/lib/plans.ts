/*
  Plan capabilities (docs/ENTITLEMENTS.md). Defaults live here; the owner can override any number
  from the dashboard (stored in app_settings "plan_limits"), so tiers change without a code change.
  Pricing is deliberately not set: it waits for real operating costs and Spotify's commercial terms.
*/
export type PlanId = "guest" | "free" | "pro";

export interface PlanLimits {
  generationsPerDay: number;
  replacementsPerDay: number;
  savedPlaylists: number;
  managedPlaylists: number;
  /** Shortest automation interval allowed: "weekly" or "daily". */
  automationFrequency: "weekly" | "daily" | "none";
  versionsKept: number;
  maxDurationMinutes: number;
  importsPerDay: number;
  advancedCuration: boolean;
}

export const DEFAULT_LIMITS: Record<PlanId, PlanLimits> = {
  guest: { generationsPerDay: 5, replacementsPerDay: 25, savedPlaylists: 0, managedPlaylists: 0, automationFrequency: "none", versionsKept: 0, maxDurationMinutes: 120, importsPerDay: 0, advancedCuration: true },
  free: { generationsPerDay: 15, replacementsPerDay: 100, savedPlaylists: 15, managedPlaylists: 2, automationFrequency: "weekly", versionsKept: 15, maxDurationMinutes: 240, importsPerDay: 10, advancedCuration: true },
  pro: { generationsPerDay: 100, replacementsPerDay: 1000, savedPlaylists: 500, managedPlaylists: 25, automationFrequency: "daily", versionsKept: 100, maxDurationMinutes: 600, importsPerDay: 100, advancedCuration: true },
};

export const PLAN_LABEL: Record<PlanId, string> = { guest: "Guest", free: "Free", pro: "Afterimage Pro" };

export function mergeLimits(overrides: Partial<Record<PlanId, Partial<PlanLimits>>> | null | undefined): Record<PlanId, PlanLimits> {
  const out = structuredClone(DEFAULT_LIMITS);
  if (!overrides) return out;
  for (const plan of ["guest", "free", "pro"] as PlanId[]) {
    const o = overrides[plan];
    if (!o) continue;
    for (const [k, v] of Object.entries(o)) {
      const key = k as keyof PlanLimits;
      if (!(key in out[plan])) continue;
      if (typeof out[plan][key] === typeof v) (out[plan] as unknown as Record<string, unknown>)[key] = v;
    }
  }
  return out;
}
