# AFTERIMAGE: handover

_7 December 2026. Branch `claude/afterimage-development-1zoakg` on github.com/AscendMCMXCIX/afterimage._

**In one paragraph:** AFTERIMAGE is built and runs end to end on a local machine in demo mode. Every feature in the specification is in place, and the automated tests cover it on phone, tablet and desktop. Two things stand between it and your own private testing, and both need your accounts:

1. The real Spotify integration is written but **has not been run against Spotify**. No Spotify app exists yet, and creating one means accepting Spotify's terms, which only you can do.
2. **Nothing is deployed.** Hosting and the database need your Vercel and Supabase accounts.

Also, the GitHub repository is **still public**. Please make it private first (docs/OWNER_ACTIONS.md, item 1). The development environment's request to do so was refused.

---

## 1. Product overview

AFTERIMAGE (Playlist creation & management) builds Spotify playlists from what you give it:

- **Inputs:** artists, tracks, albums, playlists, genres, moods, a short description and advanced controls (energy, era, vocals, explicit tracks, artist limits).
- **Ordering:** it sequences the result along an energy arc.
- **Editing:** reorder by dragging, lock and pin tracks, replace, trim or fill, undo and restore versions.
- **Existing playlists:** import one and choose Preserve and optimise, Smart Refresh or Full Rebuild, with a preview of every change before anything is written.
- **Automation:** a playlist can refresh itself daily or weekly, on the days and at the time you choose, swapping a share of tracks while keeping the ones you locked.
- **Plans:** a Free plan and Afterimage Pro, whose limits you edit in the owner dashboard. Pro is not on sale, and no billing exists.
- **Guests:** can create, edit and export without an account, and save by signing in.

## 2. Private preview URL

**None.** It has not been deployed. Deployment needs your Vercel and Supabase accounts (both free, no card). The steps are in docs/DEPLOYMENT.md, "First deployment", and they take about 30 minutes. Until then, the app runs on your computer (section 3).

## 3. Your owner account

- **On a deployment:**
  - Put your Spotify user id in `OWNER_SPOTIFY_USER_IDS`.
  - Redeem an invite code at `/preview` (`pnpm preview:invite --label "Owner"`).
  - Sign in with Spotify. Your account becomes the owner because of that variable, and it is re-checked on every request.
  - There is no owner password, no sign-up form for owners and no way to promote yourself from the interface.
  - Owner pages open at `/admin`.
- **Locally, today, without Spotify:**
  - Follow README.md, "Quick start (local demo)": Node 22, pnpm, PostgreSQL, then `pnpm db:migrate` and `pnpm dev`.
  - Open http://127.0.0.1:3000/signin and choose **Demo owner**, or **Demo listener** to see a member's view.
  - Demo mode uses a fictional catalogue and a simulated library. It only works on 127.0.0.1 and is refused on every deployment.

docs/OWNER_GUIDE.md explains the owner dashboard: users, complimentary Pro, plan limits, jobs, errors, security events, usage and costs, invites and switches such as guest mode and maintenance.

## 4. Implemented features

The full table is in PROJECT_STATUS.md, "Features". In short:

- **Create:** references of every kind, genres (about 210, in 22 families) and moods, a free-text description, and advanced controls. A "Direction" panel shows what it understood before you generate.
- **Editor:**
  - drag and drop with pointer, touch and keyboard;
  - lock, pin, remove, add from search, replace with suggestions;
  - optimise order, trim or fill to length;
  - undo and redo, rename, export to CSV or text;
  - version history with restore.
- **Library:** save, sync to a new or linked Spotify playlist, and detect changes made in Spotify since the last sync.
- **Import:** the three modes, a diff preview, apply or save as new.
- **Automation:**
  - schedules (daily on Pro, weekly on Free), a rotation share, refresh now, pause and resume, history;
  - durable jobs with leasing, retries with backoff, idempotency, one refresh per playlist at a time, and rate-limit handling;
  - a 15-step refresh, described in docs/AUTOMATION.md.
- **Accounts:**
  - Spotify sign-in (PKCE, signed state) and guest mode;
  - preferences and avoided tracks and artists;
  - data export, disconnect, sign out everywhere, and account deletion.
- **Owner dashboard:** as above, and it works on a phone.
- **Private preview:** an invite-code gate and `noindex` everywhere.
- **Legal drafts:** Terms, Privacy, Cookies, Acceptable Use, Subscription, Attribution, Data (`/legal`).

What it deliberately does not do:

- It doesn't use listening history, popularity or audio analysis. Spotify removed those features for new apps, and the engine uses its own genre heuristics instead.
- It sends nothing to AI providers.
- It has no "discovery" or "familiarity" sliders, because it couldn't honour them truthfully.

## 5. Verified Spotify functionality

**None has been verified against Spotify.** The sign-in, catalogue search, library reading, playlist writing, token refresh and rate-limit handling are written to Spotify's current documentation and tested against a simulated provider. That doesn't prove they work with the real service. Owner actions 9–15 list the checks to run once the Spotify app exists. A development session can run them with you, if you add network access and enter the credentials through the environment's secure form. Never paste them into a conversation.

## 6. Spotify restrictions and approvals

From docs/research/SPOTIFY_FEASIBILITY_RESEARCH.md and docs/COMPLIANCE.md §7.1:

- **Development Mode** allows 5 Spotify accounts, including yours. You add each one by hand in the Spotify dashboard, your Spotify Premium must stay active, and the mode is non-commercial.
- **Extended quota** (needed for a public launch) is only for organisations with a launched service and at least 250,000 monthly active users. AFTERIMAGE is not eligible, so a public launch needs a separate arrangement with Spotify. Whether such a route exists is unconfirmed.
- **Charging for Pro** needs Spotify's written confirmation first.
- **Removed for new apps:** recommendations, related artists, audio features, artist top tracks, browse and editorial playlists. The engine was designed around their absence.
- **Before launch:**
  - check the attribution (Spotify logo, link-backs) against Spotify's Design Guidelines;
  - decide what storing track metadata in version history should look like;
  - decide whether disconnecting should also delete the display name and Spotify id.

## 7. Test results

Latest runs, 7 December 2026:

| Suite | Result |
|---|---|
| `pnpm verify` (typecheck, lint, unit tests, secret scan) | Clean; 246 unit tests passed |
| `pnpm test:db` (database and server, including concurrency) | 142 passed |
| `pnpm test:e2e` (Playwright on phone, tablet and desktop, with axe accessibility checks) | 145 passed, 0 failed, 2 skipped (a desktop-only test); the create, guest, playlist and settings specs re-run after the last engine change: 69 passed |
| `pnpm eval:engine` (melodic bass, dubstep, drum and bass, metalcore, K-pop, electronic, lo-fi, alternative, mixed) | Length within 1.3% of the target, no duplicates, genre fit 84–100%, 16.7% of tracks swapped per refresh with none recycled |
| Production build | Passes |

Not tested:

- Real Spotify.
- Real iPhones and Safari: the phone tests use an iPhone 13 viewport in Chromium.
- A deployed environment.
- The CI workflow on GitHub: it hasn't run yet, and `actionlint` couldn't be run here.

## 8. Security review findings

Two independent reviews (PROJECT_STATUS.md, "Latest results"; controls in docs/SECURITY.md):

- **First review:** no critical or high findings. Nine medium and low findings, all fixed with regression tests. Among them:
  - the owner role re-checked on every request;
  - guests limited per network;
  - automations re-checked against the plan;
  - key rotation completed;
  - database error text kept out of logs;
  - plan limits counted under a lock;
  - development secrets refused on deployments;
  - IP headers trusted only where safe.
- **Second review, of those fixes:** two medium and six low findings. All but one are fixed with tests. The one left: daily allowances are checked and then recorded, so a burst of parallel requests can exceed one by a few. The rate limits bound this.

Built in from the start:

- PKCE and signed OAuth state.
- Encrypted Spotify tokens (AES-GCM, with key rotation).
- Signed, HTTP-only cookies.
- A strict CSP with a per-request nonce.
- Origin checks on every change.
- Server-side permission checks on every action and page, enforced by tests.
- Row-level security on, with Supabase's Data API roles locked out.
- No tokens or secrets in logs, errors or the browser.
- A secret scan in `pnpm verify`, run before every push during development and in CI.

## 9. Remaining defects and limitations

- **Spotify not verified, nothing deployed, repository public:** above.
- **Not automated yet:**
  - deletion of inactive accounts;
  - notifying you of dead jobs or error spikes (you see them in the dashboard).
- **No age confirmation (16+) at sign-in yet.** COMPLIANCE.md §7.1 recommends one before launch.
- **Spotify refresh tokens expire after six months.** The app then asks the user to reconnect, but there is no advance reminder.
- **Concurrency limits:**
  - two imports of the same Spotify playlist started at the same moment can create two copies;
  - daily allowances can be exceeded by a few under a burst (section 8).
- **Lowered plan limits:** when a plan's automation limit is lowered, the earliest-created automations keep running, not the most recently enabled.
- **Engine quality:** measured only on the fictional demo catalogue. Real-catalogue quality, above all for broad genres, needs your ears once Spotify is connected. Without Spotify's genre data on tracks, fit is inferred from artists and search terms.
- **Small:** in the "Add tracks" search, the first Escape clears the field and the second closes the panel.

## 10. Credentials and external configuration you need

All of these go only in Vercel's environment settings and your own `.env.local`, never in the repository or a conversation. Each variable is described in docs/ENVIRONMENT.md.

| What | Where from |
|---|---|
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Your Spotify app (developer.spotify.com). Redirect URIs: `http://127.0.0.1:3000/api/auth/callback/spotify` and `https://<your-app>.vercel.app/api/auth/callback/spotify` |
| `OWNER_SPOTIFY_USER_IDS` | Your Spotify user id |
| `DATABASE_URL` | Supabase, the pooled connection string |
| `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET` | Generate locally: `openssl rand -base64 32` |
| `APP_URL` | The deployment's HTTPS address |
| Scheduler | Supabase pg_cron + pg_net, with the cron secret in Supabase Vault (docs/DEPLOYMENT.md, "Scheduler") |

## 11. Operating costs

- **Today and for the private preview: US$0.** This uses Vercel Hobby, Supabase Free, Spotify Development Mode, a free scheduler and GitHub.
- **Free-tier pressure:** Vercel's Active CPU allowance. The 5-minute scheduler tick should use roughly 15–45 minutes of the 4 hours a month; check it in Vercel's Usage page in the first week.
- **Supabase Free:** pauses after a week without activity and has no downloadable backups. docs/DEPLOYMENT.md gives a `supabase db dump` backup routine.
- **A commercial launch (only with your approval):** about US$45–50 a month (Vercel Pro and Supabase Pro), plus a domain if wanted, plus payment fees and tax once Pro is sold. Details in docs/COSTS.md.

Nothing has been bought or activated.

## 12. Legal and commercial launch blockers

From docs/COMPLIANCE.md (a draft analysis, not legal advice):

1. **Spotify:** the 5-user limit, extended quota only for organisations, and written permission needed before charging.
2. **Legal drafts:** need a lawyer's review, and the placeholders need filling: legal name, contact, governing state, database region.
3. **A legal entity:** Spotify's extended access is for organisations only.
4. **EU and UK representatives,** if those users are served.
5. **Trademark:** a registered EU mark "AFTERIMAGE" exists in class 9 (software). Have an attorney check before investing in the name.
6. **Hosting:** Vercel Hobby is non-commercial.
7. **Tax and payments:** GST registration and Stripe, before Pro is sold.
8. **Retention:** automate inactive-account deletion and settle what disconnecting deletes.
9. **Your explicit approval** of any public launch.

## 13. Recommended next steps

1. **Make the repository private** (owner action 1).
2. **Run it locally in demo mode** (README.md) and explore it. Feedback on the design, the editor and the create flow can start now.
3. **Create the Spotify app** and add your account (owner actions 2–4). Then try it locally with the loopback redirect URI, or let a development session run the verification checks with credentials entered through the secure form.
4. **Deploy privately** on Vercel Hobby and Supabase Free (owner actions 5–8, docs/DEPLOYMENT.md), set up the scheduler, and invite up to four testers.
5. **Judge the playlists on your real library,** above all in the genres you know best. Tune the genre table (`src/engine/genres.ts`) from what you hear.
6. **Then the tracked items:** inactive-account deletion, the 16+ confirmation, the token-expiry reminder, owner notifications and the import uniqueness index (PROJECT_STATUS.md, "Tracked, not yet done").
7. **Before any launch:** the legal, trademark and Spotify questions in section 12.
