/*
  Usage limits (docs/LIMITS.md). AFTERIMAGE has no paid tiers: every signed-in member has the same
  features and the same limits. The limits protect the platform (Spotify's shared quota, hosting
  allowances, abuse), not a product ladder. Guests get a small allowance and no saved playlists,
  because without an account nothing can be kept. The owner is the administrator and is not limited.
  Defaults live here; the owner can override any number from the dashboard (app_settings
  "usage_limits"), so limits change without a code change.
*/
export type Audience = "guest" | "member";

export const AUDIENCES: Audience[] = ["guest", "member"];

export interface UsageLimits {
  generationsPerDay: number;
  replacementsPerDay: number;
  savedPlaylists: number;
  /** Playlists with automatic refreshes turned on. */
  managedPlaylists: number;
  /** Fastest automation allowed: "daily" (any days of the week), "weekly" (one day) or "none". */
  automationFrequency: "weekly" | "daily" | "none";
  versionsKept: number;
  maxDurationMinutes: number;
  importsPerDay: number;
}

export const DEFAULT_LIMITS: Record<Audience, UsageLimits> = {
  guest: { generationsPerDay: 5, replacementsPerDay: 25, savedPlaylists: 0, managedPlaylists: 0, automationFrequency: "none", versionsKept: 0, maxDurationMinutes: 120, importsPerDay: 0 },
  member: { generationsPerDay: 30, replacementsPerDay: 200, savedPlaylists: 100, managedPlaylists: 10, automationFrequency: "daily", versionsKept: 50, maxDurationMinutes: 600, importsPerDay: 30 },
};

export const AUDIENCE_LABEL: Record<Audience, string> = { guest: "Guests", member: "Members" };

export function mergeLimits(overrides: Partial<Record<Audience, Partial<UsageLimits>>> | null | undefined): Record<Audience, UsageLimits> {
  const out = structuredClone(DEFAULT_LIMITS);
  if (!overrides) return out;
  for (const audience of AUDIENCES) {
    const o = overrides[audience];
    if (!o || typeof o !== "object") continue;
    for (const [k, v] of Object.entries(o)) {
      const key = k as keyof UsageLimits;
      if (!(key in out[audience])) continue;
      if (typeof out[audience][key] === typeof v) (out[audience] as unknown as Record<string, unknown>)[key] = v;
    }
  }
  return out;
}
