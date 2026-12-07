# Usage limits

AFTERIMAGE is one free platform with no paid tiers: every signed-in member has the same features (playlist creation, personalisation, editing, sequencing and automated refreshes). Limits exist only to protect the platform (Spotify's API quotas, hosting budgets and abuse prevention), not to sell anything. There is no billing, no checkout and no payment provider.

Two audiences: **guest** (not signed in) and **member** (signed in). The owner is the administrator and has unrestricted access; that is an administrative role, not a plan.

## Default limits (`src/lib/limits.ts`)

| | Guest | Member |
|---|---|---|
| Generations per day | 5 | 30 |
| Replacements per day | 25 | 200 |
| Imports per day | 0 | 30 |
| Saved playlists | 0 (drafts stay in the browser) | 100 |
| Automated playlists | 0 | 10 |
| Fastest automation | none | daily (any days of the week) |
| Versions kept per playlist | 0 | 50 |
| Longest playlist | 2 h | 10 h |

"Per day" means a rolling 24 hours, counted from `usage_events`. Guests are counted by a hashed anonymous key. The types are `Audience = "guest" | "member"` and `UsageLimits`; `DEFAULT_LIMITS` holds the table and `mergeLimits` applies the owner's overrides.

## Changing limits without code

Owner dashboard → Settings → Usage limits. The owner can change any number for either audience; only the differences from the defaults are stored (`app_settings` key `usage_limits`, overrides keyed `guest` and `member`), and "Reset to defaults" removes them. Every change is audited with its before and after values. The same page holds the feature flags: guest mode, new accounts, automation (global switch) and a maintenance message.

## How limits are applied (`src/server/allowances.ts`)

1. The owner (administrator) always has unrestricted access: no daily counts, every playlist version kept and the longest playlist length (600 minutes), whatever the member limits say.
2. Otherwise a signed-in user gets the member limits, and anyone else the guest limits.

`allowanceFor(user)` returns an `Allowance` (`audience`, `limits`, `unlimited`). All limits are enforced on the server, in server actions; the interface only reflects them. An action over a limit fails with a `LimitError` whose message says which limit was reached.

Daily limits are reserved atomically: `reserveAllowance` takes a lock per subject (the user, or the guest's hashed key) and kind of action, counts usage in the last 24 hours (`usageInLastDay`) and records the new use in the same transaction. `withAllowance` gives the use back if the action then fails. Saved and automated playlists are counted and written under a per-user lock in the same way. Parallel requests therefore can't exceed a limit together.

## When limits are lowered

Nothing is deleted. A user over a new limit keeps what they have but can't add more (for example, another saved playlist once they are at the limit).

Automations are checked against the current limits before every scheduled run, not only when saved (`src/server/automation-policy.ts`): a schedule faster than the limit allows, or an automation beyond the allowed count (the most recently turned on or resumed keep running), is paused with the reason shown on the playlist. Resuming requires a schedule that fits.

## History

Until 7 December 2026 the code had a planned "Afterimage Pro" tier (never sold; only complimentary grants). The owner abandoned it: migration `drizzle/0005_remove_premium_tier.sql` dropped the empty `entitlement_grants` table and converted any stored `plan_limits` setting into `usage_limits` (free → member, guest → guest; Pro values discarded). To reverse it, re-create the table from the definition in `drizzle/0000` (quoted in the migration's comment); there is nothing to restore because it held no rows.
