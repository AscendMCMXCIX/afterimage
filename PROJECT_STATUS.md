# Project status

_Last updated: 8 December 2026._

**Summary:** Deployed privately at https://afterimage-playlists.vercel.app (the owner's address since 8 December 2026; https://afterimage-phi.vercel.app forwards to it) (Vercel Hobby, functions in Sydney) with a Supabase Free database (Sydney, since 8 December 2026): migrations applied, RLS on every table, no Data API access, scheduler running. Spotify is configured: the owner signed in, imported playlists and ran automated refreshes on the first database (Tokyo, 7 December). That database was deleted with its data on 8 December when it was replaced, so accounts, invites, imported playlists and automations start again from empty (the playlists on Spotify are untouched). Locally, AFTERIMAGE runs end to end in demo mode (a fictional catalogue and a simulated Spotify library). The GitHub repository is public by the owner's decision (owner action 1).

**7 December 2026, premium tier abandoned:** the owner abandoned the planned "Afterimage Pro" tier. AFTERIMAGE is a single free platform: every member has the same features, with guest and member usage limits that protect the service (docs/LIMITS.md). There is no billing and none is planned. Migration `0005_remove_premium_tier` drops the `entitlement_grants` table (it held no rows) and turns any stored plan limits into usage limits.

Status words used here:
- **Works (demo):** exercised in the browser and by automated tests against the demo provider.
- **Written, unverified:** implemented, but not run against the real service.
- **Not done:** missing.

## Features

| Area | Status | Notes |
|---|---|---|
| Sign-in with Spotify (PKCE, signed state) | Written, unverified | Demo sign-in works locally; refused on deployments. |
| Guest mode, drafts kept in the browser and restored after sign-in | Works (demo) | Owner switch: guest mode. |
| Private-preview gate with invite codes, `noindex` | Works (demo) | |
| Create: name, length, references (tracks, artists, albums, playlists), genres, moods, text, advanced controls | Works (demo) | The "discovery" and "familiarity" controls are deliberately left out (no popularity or listening history for new apps). |
| Editor: drag and drop (pointer, touch, keyboard), move controls, lock, pin, remove, add, search, replace, optimise, trim/fill, undo/redo, rename, export (CSV, text) | Works (demo) | |
| Version history and restore | Works (demo) | |
| Sync to Spotify (new or linked playlist), external-change detection | Works (demo); written, unverified on Spotify | |
| Import with three modes, diff preview, save as new | Works (demo); written, unverified on Spotify | |
| Automated refresh: daily or weekly, days, time, timezone, rotation, refresh now, pause, history, restore | Works (demo) | Needs an external scheduler in production (docs/DEPLOYMENT.md). |
| Durable jobs: idempotency, leasing, retries with backoff, one refresh per playlist, rate-limit handling | Works (demo) | Spotify 429s and token refresh are unverified. |
| Usage limits for guests and members, editable without code | Works (demo) | Protect the platform; no paid tiers or billing (docs/LIMITS.md). |
| Owner dashboard: overview, users, jobs, errors, security, usage and costs, settings, invites | Works (demo) | Phone layout checked. |
| Account: preferences, data export, disconnect, sign out everywhere, delete | Works (demo) | |
| Legal drafts (Terms, Privacy, Cookies, Acceptable Use, Attribution, Data) | Drafts | Not reviewed by a lawyer; placeholders are marked. |
| Retention and housekeeping, inactive-account deletion (12 months unused, then 30 days' notice) | Works (demo) | Never owners or accounts whose automation ran in the last 30 days; at most 25 per run; owner switch; audited. |
| Owner notices: dead jobs, paused automations, error spikes, inactive deletions, a quiet scheduler | Works (demo) | Shown in the owner dashboard with a badge in the navigation. No email or push (that would need another service). |
| Age eligibility (16+) | Works (demo) | Confirmed at sign-in; older accounts confirm once at `/confirm-age`. Owner can delete an account reported as under 16. |
| Atomic daily allowances; one copy per imported playlist | Works (demo) | Reserved under a per-user lock and given back on failure; a unique index keeps parallel imports to one copy. |
| Reconnect reminder before Spotify's 6-month authorisation runs out | Works (demo) | Three weeks ahead. |
| Production build step: migrations and scheduler set-up | Written, unverified | Runs only on Vercel production (`scripts/deploy-setup.ts`). |

## Verification

| Check | Result |
|---|---|
| `pnpm verify` (typecheck, lint, unit tests, secret scan) | See "Latest results" below |
| Database and server tests (`pnpm test:db`) | See below |
| End-to-end tests on phone, tablet and desktop, with axe (`pnpm test:e2e`) | See below |
| Engine evaluation on the nine required scenarios (`pnpm eval:engine`) | Length error 0.1–1.3%, no duplicates, genre fit 84–100%, rotation 16.7% per refresh with none recycled |
| Production build | Passes; every page renders per request (needed for the CSP nonce) |
| Independent security reviews | Three rounds; every finding that affects a release fixed (below) |
| Real Spotify integration | **Not verified** (owner actions 2–15) |
| Real iPhone and Safari | Not checked; the phone tests render an iPhone 13 viewport in Chromium |
| Deployment, scheduler, backups | Not done. The build step that migrates and sets up the scheduler is written and unit-tested; documented in docs/DEPLOYMENT.md |

### Latest results (7 December 2026, private-testing round)

- `pnpm verify`: typecheck and lint clean (one existing PostCSS warning), 259 unit tests passed, secret scan clean.
- `pnpm test:db`: 182 database and server tests passed (18 files), with new tests for parallel allowances, parallel imports, inactive-account deletion, owner notices, the 16+ confirmation, owner deletion of an account and the scheduler's work check.
- `pnpm build` and `pnpm test:e2e`: 145 passed, 2 skipped (desktop-only maintenance test), on phone, tablet and desktop, with axe.
- GitHub CI on pull request #1: verify, database tests and production build passed. The browser suite runs only on demand in CI and was run locally.
- Vercel's first builds failed because the project's framework preset was "Other" (Vercel's log: no `public` output folder). Fixed in the project and in `vercel.json`.
- Independent review of this round's diff: no critical or high findings. Fixed with regression tests:
  1. (Medium) The guest-capable create actions served an account that hadn't confirmed its age as a member. They now refuse it.
  2. (Low) The final delete of an inactive account re-checks every safeguard, not only the role and recent use.
  3. (Low) At the saved-playlist limit, a parallel import of the same playlist could get a limit error instead of the copy the other request made.
  Not changed: the `authorized_at` backfill uses the connection's creation date. No deployed data exists yet, so nothing is affected.

### Earlier results (first build, 7 December 2026)

- `pnpm verify`: typecheck and lint clean, 246 unit tests passed, secret scan clean.
- `pnpm test:db`: 142 database and server tests passed (13 files), including concurrency tests for the queue, the scheduler, invites, rate limits and usage limits.
- `pnpm test:e2e`: 145 passed, 0 failed, 2 skipped (the maintenance-mode test runs on desktop only), on phone (iPhone 13 viewport), tablet and desktop, with axe on every page. After the engine change below, the create, guest, playlist and settings specs were run again: 69 passed.
- The browser suite found and fixed: broad genre-only requests ("alternative", "rock") falling short of the requested length (the engine now widens to sub-genres and neighbours until there are enough distinct artists); the standard "how it was made" notes being shared between drafts and repeated; a Menu clipped at the bottom of the screen; lock and pin controls crowding rows on phones; a guest save bar that wrapped to five lines on phones; and the explicit-tracks switch stretching across the panel on desktop.
- Database test work found and fixed two defects: an open redirect through dot segments in `safeNext`, and the one-running-refresh guard never firing (it matched a wrapped error message).
- Independent security review: no critical or high findings. Nine medium and low findings, all fixed with regression tests:
  1. The owner role is re-checked against `OWNER_SPOTIFY_USER_IDS` on every request; removing an id demotes the account at once. An owner identity is never linked into another account.
  2. Guests are rate-limited per hashed IP as well as per cookie, with daily caps.
  3. Automations are re-checked against the current limits before each run and on resume. "Refresh now" is capped and works only on the caller's own job.
  4. Key rotation finishes: hourly re-encryption of tokens written with the previous key. Unreadable tokens ask for a reconnect.
  5. Database error text (query parameters) no longer reaches logs or stored errors.
  6. Security events from unauthenticated requests and rate-limit refusals are throttled.
  7. Saved and automated playlist limits are counted under a per-user lock.
  8. Development fallback secrets are refused on every deployment; the preview gate answers 503 without `SESSION_SECRET`.
  9. IP headers are trusted only on Vercel, locally, or with `TRUST_PROXY_HEADERS=1`.

  Also fixed: preview passes from a sign-in stop counting once the account is deleted.
- A second, independent review of the fixes themselves found two medium and six low issues. All but one are fixed with tests:
  - guest per-IP limits no longer collapse into one site-wide bucket where there is no trustworthy IP, and IPv6 is keyed by /64;
  - unreadable tokens are kept, so restoring the key recovers the connection;
  - scheduled refreshes settle a removed owner's role;
  - demotion isn't written by a deployment with no owners configured, and is audited once;
  - resuming an automation runs under the per-user lock;
  - re-encryption walks past unreadable rows.

## Launch blockers (docs/COMPLIANCE.md)

1. Spotify: Development Mode is limited to 5 users and is non-commercial. Extended quota is for organisations only, so a public launch needs Spotify's permission.
2. Legal: a lawyer's review of the drafts, a legal entity and contact details, EU and UK representatives if those users are served.
3. Trademark: the EUIPO "AFTERIMAGE" mark (class 9) needs an attorney's assessment.
4. Hosting: Vercel Hobby is non-commercial.
5. Retention: disconnecting keeps the display name and Spotify id. Whether storing Spotify metadata in version history fits Spotify's rules needs checking.
6. Spotify attribution has not been reviewed against Spotify's current Design Guidelines.

## Tracked, not yet done

- Real-device Safari checks (the owner's iPhone, once deployed).
- Owner notices appear in the dashboard only; an email or push channel would need another service.
