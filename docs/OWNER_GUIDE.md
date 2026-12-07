# Owner guide

The owner dashboard is at `/admin` ("Owner" in the navigation), visible only to accounts whose Spotify id is in `OWNER_SPOTIFY_USER_IDS`. Every page checks this on the server; every change is written to the audit log. It works on a phone: sections scroll horizontally at the top, and tables become stacked rows.

## Sections

| Section | What it's for |
|---|---|
| **Overview** | Health at a glance: database, missing settings, switched-off features, users (registered, active in 7 and 30 days, Pro), today's generations and refreshes, failing jobs, recent errors. |
| **Users** | Search by display name; open a user to see their account, plan, activity, playlists and automations (counts), recent refreshes, entitlement history, and to grant or revoke complimentary Pro. No tokens are ever shown. |
| **Pro** | Grant complimentary Afterimage Pro, permanently or until a date, with a note; current grants; full history. |
| **Jobs & refreshes** | The queue by status (queued, running, failed, dead), with attempts, last error and next attempt; retry a failed or dead job; recent refresh runs across all users. |
| **Errors** | Application errors by source and the most recent ones, redacted (no tokens, cookies or secrets). Kept 30 days. |
| **Security** | Security events (sign-ins, failed OAuth states, denied admin attempts, unauthorised cron calls, rate-limit hits, invite redemptions) and the audit log of every owner action. |
| **Usage & costs** | Spotify API calls per day and by operation (with 429s), counted actions per day, database size, and an estimate against the free tiers (docs/COSTS.md). |
| **Settings** | Feature switches and plan limits (below). |
| **Invites** | Private-preview invite codes: create (the code is shown once), see uses, revoke. |

## Feature switches (Settings → Features)

- **Guest mode:** lets people create drafts without an account.
- **New accounts:** when off, only existing users (and the owner) can sign in.
- **Automation:** the global switch for scheduled refreshes. When off, due refreshes wait and run once it is turned back on; "refresh now" still works.
- **Maintenance message:** a banner shown on every page.

They take effect at once, without a deploy.

## Plan limits (Settings → Plan limits)

Change any limit for Guest, Free or Pro; only the changes from the defaults are stored. "Reset to defaults" restores docs/ENTITLEMENTS.md's table. Lowering a limit never deletes anyone's data.

## Common tasks

- **Give a tester Pro:** Pro → find the user → choose "Permanent" or a date → Grant.
- **A refresh keeps failing:** Jobs → filter "dead" → read the error. If it is "reconnect Spotify", the user must reconnect; otherwise fix the cause, then Retry.
- **Something is wrong with automation for everyone:** Settings → turn Automation off, investigate, turn it back on.
- **Let a new tester in:** add their Spotify account in the Spotify dashboard (Development Mode, 5 users max), then Invites → New invite → send them the code privately.
- **Suspicious activity:** Security → events by kind. Repeated `admin_denied` or `oauth_state_invalid` events from many IP hashes deserve a look; rotate secrets (docs/SECURITY.md) if a key may have leaked.

## What the owner can't do here (by design)

- See or export anyone's Spotify tokens.
- Make someone else an owner (only `OWNER_SPOTIFY_USER_IDS` in the host's settings does that).
- Edit or delete another user's playlists.
- Charge anyone: there is no billing.
