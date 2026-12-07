# Plans and entitlements

Three plans: **Guest** (not signed in), **Free** and **Afterimage Pro**. Nothing is on sale: there is no checkout and no live billing. Pro is reached only through a complimentary grant from the owner.

## Default limits (`src/lib/plans.ts`)

| | Guest | Free | Pro |
|---|---|---|---|
| Generations per day | 5 | 15 | 100 |
| Replacements per day | 25 | 100 | 1,000 |
| Saved playlists | 0 (drafts stay in the browser) | 15 | 500 |
| Automated playlists | 0 | 2 | 25 |
| Fastest automation | none | weekly | daily |
| Versions kept per playlist | 0 | 15 | 100 |
| Longest playlist | 2 h | 4 h | 10 h |
| Imports per day | 0 | 10 | 100 |

"Per day" means a rolling 24 hours, counted from `usage_events`. Guests are counted by a hashed anonymous key.

## Changing limits without code

Owner dashboard → Settings → Plan limits. The owner can change any number for any plan; only the differences from the defaults are stored (`app_settings` key `plan_limits`), and "Reset to defaults" removes them. Every change is audited with its before and after values. The same page holds the feature flags: guest mode, new accounts, automation (global switch) and a maintenance message.

## How a user's plan is decided (`src/server/entitlements.ts`)

1. The owner always has unrestricted access.
2. Otherwise, an active grant (not revoked, started, not ended) gives Pro. A permanent grant wins over a time-limited one.
3. Otherwise Free (signed in) or Guest.

All limits are enforced in server actions; the interface only reflects them.

## Complimentary Pro

Owner dashboard → Pro, or a user's page: grant Pro permanently or until a date, with an optional note. Granting replaces the user's earlier complimentary grant; revoking takes effect immediately. Every grant and revocation is kept (history) and audited. Owners can't be granted Pro (they don't need it).

## When limits are lowered

Nothing is deleted. A user over a new limit keeps what they have but can't add more (for example, a 16th saved playlist on Free).

Automations are checked against the current plan before every scheduled run, not only when saved: a daily (or several-days-a-week) schedule on a plan that now allows weekly, or an automation beyond the plan's count (the earliest-created keep running), is paused with the reason shown on the playlist. Resuming requires a schedule that fits. Limits on saved and automated playlists are counted under a per-user lock, so parallel requests can't exceed them together.

## Before Pro can be sold

Billing is a later milestone and needs the owner's approval: a payment provider account, prices (based on COSTS.md), tax registration, Terms and subscription terms reviewed by a lawyer, and Spotify's permission for commercial use (docs/COMPLIANCE.md). The grant table already has a `billing` source so billing can add grants without changing how plans are decided.
