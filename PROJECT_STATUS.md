# Project status

_Last updated: 7 December 2026._

**Summary:** AFTERIMAGE runs end to end locally in demo mode (a fictional catalogue and a simulated Spotify library). The Spotify integration is written but **not verified against Spotify**, because no Spotify app credentials have been configured. Nothing is deployed. The GitHub repository is still public (owner action 1).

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
| Plans and limits, editable without code; complimentary Pro with history | Works (demo) | No billing, by design. |
| Owner dashboard: overview, users, Pro, jobs, errors, security, usage and costs, settings, invites | Works (demo) | Phone layout checked. |
| Account: preferences, data export, disconnect, sign out everywhere, delete | Works (demo) | |
| Legal drafts (Terms, Privacy, Cookies, Acceptable Use, Subscription, Attribution, Data) | Drafts | Not reviewed by a lawyer; placeholders are marked. |
| Retention and housekeeping | Works (demo) | Inactive-account deletion is not automated yet. |

## Verification

| Check | Result |
|---|---|
| `pnpm verify` (typecheck, lint, unit tests, secret scan) | See "Latest results" below |
| Database and server tests (`pnpm test:db`) | See below |
| End-to-end tests on phone, tablet and desktop, with axe (`pnpm test:e2e`) | See below |
| Engine evaluation on the nine required scenarios (`pnpm eval:engine`) | Length error 0.1–1.3%, no duplicates, genre fit 84–100%, rotation 16.7% per refresh with none recycled |
| Production build | Passes; every page renders per request (needed for the CSP nonce) |
| Independent security review | See below |
| Real Spotify integration | **Not verified** (owner actions 2–15) |
| Real iPhone and Safari | Not checked; the phone tests render an iPhone 13 viewport in Chromium |
| Deployment, scheduler, backups | Not done; documented in docs/DEPLOYMENT.md |

### Latest results

To be completed when the current test and review runs finish.

## Launch blockers (docs/COMPLIANCE.md)

1. Spotify: Development Mode is limited to 5 users and is non-commercial. Extended quota is for organisations only, so selling Pro needs Spotify's permission.
2. Legal: a lawyer's review of the drafts, a legal entity and contact details, EU and UK representatives if those users are served.
3. Trademark: the EUIPO "AFTERIMAGE" mark (class 9) needs an attorney's assessment.
4. Hosting: Vercel Hobby is non-commercial.
5. Tax and payments before Pro is sold.
6. Retention: inactive-account deletion is not automated. Disconnecting keeps the display name and Spotify id. Whether storing Spotify metadata in version history fits Spotify's rules needs checking.
7. Spotify attribution has not been reviewed against Spotify's current Design Guidelines.

## Tracked, not yet done

- Automatic deletion of inactive accounts.
- Notifying the owner of dead jobs and error spikes.
- Moving `formatCount` and `formatBytes` from `src/lib/costs.ts` into `src/lib/format.ts`.
- Real-device Safari checks.
