# Reliability (Phase 2, December 2026)

The stability release (STABILITY.md, deployed as 95232d7 on 7 December 2026) fixed the crashes and slow loads people saw. Phase 2 deals with what was left: work lost to a reload or a closed app, Spotify writes that could overwrite each other, database calls without a time limit, and long playlists. This file says what changed, how each fix was tested, what was measured, and what is still not known.

Each fix has a regression test. Where practical, the test was run against the code before the fix and shown to fail there.

## What changed

### Work that outlives the page

- **The import queue** is kept in the browser's local storage, so a reload, a navigation, a closed tab or iOS suspending the app doesn't lose it.
  - Files: `src/lib/import-queue*.ts` and `src/components/playlist/import-queue-*.tsx`.
  - Each item keeps its own idempotency key, so an import that reached the server before the page went away is not done twice.
  - The stored queue carries a tag derived from the account (an HMAC of the user id, `localWorkOwner` in `src/server/crypto.ts`). Another account signing in on the same device never sees it.
  - It is removed at sign-out and expires after 12 hours.
  - Only one tab runs it at a time, through Web Locks, or a short lease where those aren't available. Other tabs follow its progress over BroadcastChannel.
  - When the account's allowance runs out, the rest of the queue stops instead of failing item by item. Refusals carry `allowance: true`.
- **A generation in progress** (signed in) keeps its request and key in local storage (`src/components/create/generation-store.ts`). If the page reloads or the app is killed while it runs, the next load collects the result with the same key, in the server's collect-only mode (`once(..., { collect: true })`). The playlist isn't generated, or counted against the allowance, a second time. A key the server never kept is answered `not_kept`, and the stored request is dropped. Stored generations older than ten minutes are dropped.
- **A server action that never answers** no longer holds up the page.
  - Next.js runs server actions one at a time, and an unanswered one blocks the next until the page navigates.
  - `callAction` now remembers a call that passed its time limit unanswered. The next press then says "Still waiting for an earlier answer" with a Reload button, instead of waiting without end.
  - Generation calls run outside that queue and are exempt.
  - Files: `src/lib/call-action.ts` and `NavigationWatch` in `src/components/playlist/opening-boundary.tsx`.

- **A save whose answer was lost no longer turns into a conflict with itself.**
  - Before, a Save that reached the server but whose answer was lost left the page on the old version.
  - The next Save, with more edits, was refused as "This playlist changed elsewhere". The Reload it offered threw those edits away, and so did a plain reload.
  - Now the lost save's key and request are kept with the edits, in this tab's session storage, so they survive a reload.
  - When the next save is refused, or a reload finds a newer version, the lost save is asked again with the same key. The server returns its first answer without saving twice. If the newer version is that save's own, the edits made since follow it.
  - An answer lost as the device goes offline counts too: on an iPhone changing networks, the request may already have left.
  - Several lost saves can be waiting. They all started from the same version, so at most one went through; asking the others again only refuses them. A save the server refused is never kept as lost, even when asking a lost one again fails.
  - Only a definite refusal ("conflict") means a lost save never applied. Any other answer (no answer, busy, a server error) leaves it unknown: it is kept and asked again later, and the page doesn't say "changed elsewhere" about its own save. A retry of the same save takes one place, not one per try (`src/components/editor/lost-saves.ts`).
  - A reload whose check of the lost save gets no answer keeps the edits stored and says so. The next reload tries again. A check that answers after new edits were made leaves those edits alone.
  - A follow-up whose own answer is lost isn't reported as "changed elsewhere": it becomes the lost save the next one follows.
  - File: `src/components/editor/editor.tsx`, `LostSave`.
- **Stored work is tidied on every page load** (`src/lib/local-work-sweep.ts`). Removed:
  - an import queue that is too old to restore, or belongs to another account;
  - when signed out, every import queue;
  - a pending generation belonging to another account.
  - Each import carries the queue's owner tag. The server refuses one sent for another account, which can happen when a tab was left open while someone else signed in. Signing out abandons a generation still running.

The cookies page (`/legal/cookies`) and COMPLIANCE.md describe both uses of local storage and how long each lasts.

### One Spotify writer per playlist

- **A write lease** (`src/server/write-lease.ts`, table `playlist_write_leases`, migration 0009) keeps writers apart. A Sync, a scheduled or "Refresh now" refresh, and a refresh finishing an earlier write each take the playlist's lease before reading Spotify and writing to it.
  - Before, two of them could read the same snapshot and both write, and the second silently replaced the first.
  - Taking the lease is one atomic statement, and nothing waits:
    - a Sync that finds the playlist busy says so ("Busy right now … try again in a minute");
    - a refresh that finds it busy is put back in the queue for a minute later, without counting as a failure.
  - The lease lasts 330 seconds, longer than any function may run (300 seconds). A holder that was cut off frees it by itself.
  - The lease is renewed right before each write, and the write is stopped if the lease was lost.
- **A write cut off partway is finished, not mistaken for outside edits.**
  - Spotify takes 100 tracks per request. A playlist of 250 tracks is written as a replace of the first 100, then two appends.
  - The playlist row now records the version being written (`pending_push_version`, migration 0010) until Spotify confirms it.
  - Suppose the next refresh finds Spotify holding the start of that version, either cut off at a multiple of 100 or whole. It finishes the write instead of adopting the short list as the owner's edits.
  - Anything else counts as a real outside change and is kept.
- **Versions are saved atomically, and a proposal keeps its snapshot only if nothing wrote in between.**
  - Saving a new version is one transaction (`addVersion`).
  - An applied refresh proposal keeps Spotify's snapshot only if the playlist's snapshot is still the one the proposal was made from. A Sync that ran in between can't be hidden.

### Database time limits

- **Migration 0009 sets the app's database role:**
  - `statement_timeout 20s`;
  - `lock_timeout 10s`;
  - `idle_in_transaction_session_timeout 60s`.

  Before, a stuck query could hold a function until Vercel cut it off at 300 seconds.
- **When a statement hits a limit**, people see "Busy right now" with a reference and a retry after 5 seconds, and the error is recorded (Admin → Errors). It isn't shown as a crash. `isDbTimeout` in `src/server/db/errors.ts` recognises codes 57014, 55P03 and 25P03.
- **Migrations and deploy setup** lift both limits for their own session (`set statement_timeout = 0`), so a long migration isn't cut off.
- **`/api/health` reports `statementTimeout`**, so a deployment shows whether the limit reached it.
- **Role settings apply to new connections.** The pooler's existing server connections pick them up as they are replaced.
- **SQL run as the same role**, the Supabase dashboard included, is also limited to 20 seconds. For a longer one-off query, run `set statement_timeout = 0;` first in the same session.
- **Queries that waited 30 seconds, then failed.** On 8 December, before these limits reached production, four page loads failed with `CONNECTION_DESTROYED` (Admin → Errors: /playlists and /playlists/[id], two at 11:14 UTC and two at 11:16).
  - **What the error means:** when a server instance has been idle, or loses a connection, it starts a new pool and ends the old one. Ending lets running queries finish, and postgres-js still runs the ones waiting for a connection. After a 30-second cutoff it fails whatever is still unanswered with this error. So those queries had been waiting at least 30 seconds.
  - **What kept them waiting can't be told from the records.** Page loads take no locks. Waiting on a statement, a lock or another session's open transaction is now cut short by the limits above (20 s, 10 s, 60 s). A query on a connection that died unnoticed still waits for the cutoff.
  - **Fixed alongside** (`src/server/db/index.ts`): the old pool was ended at once, so a query that another request had just started was refused (`CONNECTION_ENDED`): drizzle hands a query to the driver a few ticks after `db()` returns. The old pool is now ended 2 seconds after it is replaced. The delay is short so replaced pools don't pile up on an instance whose timers stand still while it is frozen.
  - **Diagnostics:** a connection error is recorded with the pool's age in whole seconds and why it was started (first use, after an idle spell, after a lost connection), so the next one shows whether the query may have run on a pool since replaced.
  - **Tests:** `tests/db/db-recycle-queued.test.ts` reaches the database through a relay that takes 300 ms to open each connection. Its last test failed on the old code. `tests/unit/db-recycle.test.ts` covers the rest.

### Scheduled work

- **Job leases cover the function's time limit.** A claimed job is leased for at least 360 seconds (300 + 60). A refresh still running can't be claimed and run a second time.
- **A cut-off run frees its slot after 7 minutes** (previously 20), so the next tick takes over sooner (AUTOMATION.md).
- **Each job outcome is counted** by trigger (`job.refresh.scheduled`, `job.refresh.manual`) for Admin → Diagnostics.

### Spotify rate limits

- **The cooldown applies to retries as well.** A 429 starts a shared cooldown (in the database, read by every instance). It is now checked before every retry as well as the first request, and one call makes at most 3 requests.
- **`Retry-After` is honoured** in both its forms, seconds or an HTTP date.
- **The token endpoint** (`tokenRequest`) handles 429, the cooldown and an unavailable service like the API does. A refresh token is never retried in a loop.
- **The many lookups of a generation and of a playlist's matching run in the "bulk" lane.** Bulk work never takes the last of the 5 concurrent slots, so a search or an import isn't stuck behind it.
- **Production evidence:** on 7 December `api_usage` recorded 12 responses of 429, on artist and playlist-item reads. That was before the genre lookups were removed in the stability release. The counts after this release are in "Production verification".

### Errors you can act on, without personal data

- **Every recorded error carries its origin** (`errorName`, `errorAt`: the function and file) and the operation it came from. Background work logs failures through `inBackground(work, operation)` instead of dropping them.
- **Error text is redacted before it is stored** (`redactErrorText`):
  - quoted values;
  - e-mail addresses;
  - long tokens containing digits;
  - query strings.

  Spotify object names ("playlist", "track") are kept so the message still says what failed.
- **Access tokens go only to `https://api.spotify.com`.** A `next` link pointing anywhere else is refused (`spotifyUrl`), and Spotify requests refuse redirects. A redirect would resend the request elsewhere: for the token endpoint, with the refresh token in its body.

## Tests

| Area | Tests |
|---|---|
| Write lease, Sync vs refresh, resume, cut-off writes, snapshots, time limits | `tests/db/write-lease.test.ts` |
| Job leases past 300 s, stale runs at 7 minutes | `tests/db/scheduler.test.ts` |
| Rate limits, cooldown on retries, lanes, URL restriction | `tests/unit/spotify-http.test.ts`, `tests/unit/spotify-lanes.test.ts` |
| Token endpoint errors | `tests/unit/spotify-tokens.test.ts`, `tests/db/token-endpoint-errors.test.ts` |
| Error origin and redaction | `tests/unit/monitoring.test.ts` |
| Collect-only generation, `not_kept` | `tests/db/generate-collect.test.ts`, `src/components/create/generation-store.test.ts` |
| Stored import queue, owner tag, one tab at a time, allowance stop | `src/lib/import-queue*.test.ts`, `src/lib/local-work.test.ts`, `tests/db/import-concurrency.test.ts` |
| An unanswered action | `src/lib/call-action.test.ts`; `e2e/adverse.spec.ts` ("an answer that never comes…") |
| Reload or killed app mid-import, second tab | `e2e/import.spec.ts` |
| Reload or killed app mid-generation | `e2e/ios.spec.ts` ("a generation and the page going away") |
| A lost save followed by more edits, with and without a reload; lost as the device goes offline; asking again fails; a follow-up's answer lost; a reload's check gets no answer | `e2e/adverse.spec.ts` ("…after a save whose answer was lost…" and the five after it); `src/components/editor/lost-saves.test.ts` |
| Stored work tidied per account, owner tag on imports, stored links | `src/lib/local-work-sweep.test.ts`, `src/lib/import-queue-storage.test.ts`, `tests/db/import-concurrency.test.ts` |
| Spotify requests refuse redirects | `tests/unit/spotify-http.test.ts`, `tests/unit/spotify-tokens.test.ts` |
| Long playlists: rows added in steps, saves by reference | `src/lib/item-refs.test.ts`, `tests/db/compact-saves.test.ts`, `e2e/long-playlist.spec.ts` |

Each of these was run on Chromium and WebKit (iPhone sizes) where it is a browser test. CI runs the full suite on both.

## Long playlists

The measurements, their conditions and the full runs are in STABILITY.md, "Long playlists (second pass)". In short:

- **Opening:** the first 60 rows are rendered on the server. The rest are added in four steps, with a spacer that keeps the list at its full height, so nothing jumps and scroll position is restored. Nothing is virtualised: drag and drop, find in page, keyboard moves and row menus reach every row once all are in (about 0.9 s after a 1,000-track playlist becomes usable in WebKit).
  - 1,000 tracks, WebKit at an iPhone's size: usable after 495 ms instead of 1,566 ms (median of six interleaved runs).
  - Page HTML: 741 KB instead of 2,961 KB.
- **Saving:** tracks unchanged from the version the editor holds are sent as references (`src/lib/item-refs.ts`). The server rebuilds the list from its own copy of that version of the member's playlist (`resolveSentItems`) and refuses a reference that doesn't match, writing nothing.
  - A 1,000-track save is 64 KB instead of 482 KB. This covers Save, Replace, Fill and applying a refresh.
  - A save that follows a lost save (above) points its references into the version that save made.
- **Trade-offs:**
  - With the CPU slowed four times, Chromium takes longer for every row of a 400-track playlist to be in (1.7 s instead of 1.3 s), in exchange for being usable sooner.
  - Replace or Fill is refused as a conflict when the editor's version has since been pruned (more versions saved than are kept); Save would be refused too. A preview saved as a new playlist sends its tracks whole, so it doesn't depend on that version being kept.
- **Tests:** `src/lib/item-refs.test.ts`, `tests/db/compact-saves.test.ts` (references to another member's playlist, another track, a pruned version and malformed references are all refused with nothing written), `tests/db/authorization.test.ts`, `e2e/long-playlist.spec.ts`.

## Production verification

8 December 2026: production on Vercel in Sydney (`syd1`), database on Supabase in Sydney. Checked from the development session. Its network can't reach Spotify's or Supabase's own web addresses, so the database was read through Supabase's management API: read-only, counts and settings only. The checks are signed out: they have no member session, so every members page is seen only as its redirect to the private-preview gate.

- **Releases:** f564943 (this phase) deployed at 11:50 UTC; a2da98b (the pool fix under "Database time limits", and the new address) at 12:26 UTC. 79fe237 (encryption of the database connection, below) at 13:31 UTC. be80f3c (sign-in on the new address, and a refusal that no longer depends on the database, below) at 00:38 UTC on 9 December. The checks below ran on a2da98b, again on 79fe237, and on be80f3c.
- **Deployment:** state READY, region `syd1`. Deploy setup applied the migrations and scheduled the job. The project's default function region (Vercel → Settings → Functions) was still Tokyo (`hnd1`) from its creation; `vercel.json` decides, so functions already ran in `syd1`, and the setting now says `syd1` too.
- **Database:**
  - 11 migrations applied; 27 tables, row-level security on all 27, no policies;
  - `anon` and `authenticated` have no privilege on any of the 27 tables and can't create in `public` (read with `has_table_privilege` and `has_schema_privilege`: an earlier `information_schema` query could not see grants made by other roles);
  - `service_role` keeps Supabase's default privileges on all 27 tables. The Data API exposes only `graphql_public` and `pg_graphql` isn't installed, so no Data API path reaches them (docs/SECURITY.md, "Database");
  - `rls_auto_enable`, Supabase's own event-trigger function, is executable by `anon` and `authenticated`: an event-trigger function can't be called directly, and its schema isn't exposed;
  - no public sequences or views; the write-lease table and `pending_push_version` exist;
  - the app's role has `statement_timeout=20s`, `lock_timeout=10s` and `idle_in_transaction_session_timeout=60s`;
  - `pg_cron`, `pg_net` and `supabase_vault` are installed; the scheduler's secret is in the vault; the job is active and calls the new address (the host read from `cron.job`).
- **Connection encryption: found unencrypted on a2da98b and every release before it.** postgres-js connects in plain text unless told otherwise, and the production `DATABASE_URL` (Supabase's pooler) names no `sslmode`. From 79fe237 the app, the build's setup and `pnpm db:migrate` require TLS for any database that isn't on the same machine (`src/server/db/tls.ts`; `tests/unit/db-tls.test.ts`, whose last test failed on the old code, which sent the startup message, user name included, in plain text). With TLS required, postgres-js can't connect if the pooler refuses it, so on that release a database `ok` from the health check means the connection is encrypted.
  - On 79fe237 the health check reports database `ok`. The build's setup step, which fails the build if it can't reach the database, also connected (through Supabase's session pooler, with TLS).
  - Supabase's SSL enforcement was turned on at 13:32:56 UTC. Afterwards health stayed `ok`, the scheduler's hourly calls to the app returned 200 (the ones still kept, 19:00 to 00:00 UTC), and no server error was recorded (the one 500 during the switch is below). That a client without TLS is now refused couldn't be tested from the development session, which can't reach the pooler.
  - The helper decides from postgres-js's own reading of the address (two adversarial re-checks found the hand-written parsing it first had disagreed with the driver in ways that failed open).
- **Health, in Chromium and in WebKit at three iPhone sizes:** `ok`, database `ok`, version a2da98b and then 79fe237, `statementTimeout` 20s, Spotify configured, demo mode off, from a function in `syd1`.
- **Signed-out checks** (`scripts/perf/production-check.cjs`; Chromium desktop and WebKit at iPhone 13, SE and 15 Pro Max): 120 of 120 on a2da98b (156 of 156 once the preview-pass checks below were added), 117 of 120 on f564943, 156 of 156 on 79fe237 with SSL enforcement on, and 156 of 156 on be80f3c, whose sign-in check requires the new address's callback. A run during the switch had one failure: below.
  - Every public page loads with no horizontal overflow; members pages go to the private-preview gate.
  - The six security headers are present (their values aren't checked); the Home Screen tags and the manifest (`standalone`, 3 icons) are served.
  - Members pages and API routes refuse a request with no preview pass or with a pass whose signature is wrong (two variants): pages redirect to the gate, and `/api/search`, `/api/generate`, `/api/chatgpt/answer`, `/api/account/export` and `/api/ping` answer 401. Sign-out is open by design and only redirects. A correctly signed pass that has expired can't be made without the secret; its refusal is covered by `tests/unit/preview-policy.test.ts`.
  - That is the preview gate (`src/proxy.ts`), which runs before any session check. A forged session cookie behind a valid pass, and Admin refusing a member, are covered by tests (`tests/db/auth.test.ts`: unknown, malformed and missing tokens; `requirePageOwner`), not on production: the checks hold no valid pass.
  - The scheduler's endpoint refuses a missing or wrong secret (401); the demo sign-in is closed (404).
  - The Spotify sign-in redirect uses PKCE (S256) with a 32-character state and the registered callback, and the sign-in cookie is `__Host-`, Secure and HttpOnly. A callback with a forged state is refused (and recorded as `oauth_state_invalid`). The old address forwards the Spotify callback with its query.
  - The checks' HTTP requests (scheduler, sign-in redirect, callbacks, API routes) use Playwright's request client, not the page's engine: their WebKit runs add no Safari coverage.
  - f564943's 3 failures were WebKit page errors on `/signin?_rsc=…` "due to access control checks": a blocked cross-origin fetch. That fits the server's redirects, which then still named the old address. The script also began letting each page settle at the same time, so which of the two changes cleared them isn't shown.
- **The owner's own use, 11:10–11:24 UTC, on the release before f564943** (records only): a real Spotify sign-in as the owner, an import, saves and two writes to Spotify (`replace_items`, `update_playlist`). Spotify calls: 50, with no errors and no 429s. The browser reported 5 error screens (`/` once, `/playlists` once, a playlist 3 times) and one action that couldn't reach the server. The server recorded 4 `CONNECTION_DESTROYED` failures ("Database time limits"); the screen on `/` has no matching server record. One export was refused as a conflict; the records don't say which check refused it, most likely the one for a playlist changed on Spotify outside AFTERIMAGE. Nobody has signed in since, so the Spotify code of f564943 and later releases hasn't yet run against real Spotify.
- **The owner's acceptance session, 8 December about 23:39–23:53 UTC, on 79fe237** (on the owner's iPhone, by the sessions' browser; the owner reported "all as expected"; production's records, counts and times only, show what reached the server):
  - sign-in: the morning's session was still in use at 23:39. Spotify sign-in was then started at least 21 times from three network addresses (19 from one address, within ten minutes of 23:39:14), and one completed, as the owner, at 23:40:58. A callback at 23:44:34 was refused as `oauth_state_invalid` (it didn't complete a sign-in started in the same browser), from an address that had started none. The records don't say why the other starts didn't finish: a sign-in that Spotify sends back with an error, or one left on Spotify's page, leaves no record. Vercel's free plan keeps no request log that would show them (its live log carries only what the app prints); the next sign-in's records will show whether it again takes several starts;
  - 18 playlists imported, each once (19 imported playlists in all, 19 different Spotify playlists), in one continuous run of about 27 seconds (23:48:54–23:49:21) with no pause longer than 4 seconds and no second run;
  - one generation (a 3-hour request, saved with 30 tracks) and 10 requests for replacement suggestions (whether any was used isn't recorded), then saved and written to Spotify: one new Spotify playlist created (one create call) and written again 7 seconds later, each write in one part, each under the write lease, uncontended;
  - Spotify calls: 133 more than after the morning's use (nobody else was signed in), with no errors and no 429s;
  - no server error recorded, and no error screen or unreachable action reported by the browser. A refused sign-in shows the sign-in page's own message, which these counters don't cover.
  - The records show nothing from steps 3.2 (a second generation), 4 (no saved edit), 5 as written (no 10-hour "AFTERIMAGE test", so no write in several parts, and no sync after removing tracks), 6 (no refresh and no automation saved), 7 (no save) and 8 (no ChatGPT answer or proposal). The single, unbroken import run leaves no room for step 2.3's second, interrupted run, and step 2.2's 30-second absence could only have overlapped the last import; whether the phone was locked during the generation (step 3.1) can't show.
- **A refusal that depended on the database:** in the run during the switch to SSL enforcement, one scheduler call without its secret answered 500, not 401. Recording a refused request (scheduler, forged OAuth state, cross-site request) ran a rate-limit write that wasn't best-effort, so the moment Supabase reset its connections turned the refusal into an error. It is now best-effort (`src/server/rate-limit.ts`; `tests/unit/refusal-without-database.test.ts`, which fails on the old code). The request was refused either way.
- **Scheduler:** the 11:00 UTC call returned 200. The 12:00 UTC call was refused (401): the owner had made the first address forward to a new one at 11:23, and the redirect drops the call's `Authorization` header. `APP_URL` now names the new address and the job calls it: a call by hand at 12:27 returned 200, and the scheduled call at 13:00 UTC returned 200. In between, the checks rightly made no call (nothing was due, and only the first five minutes of each hour call regardless).

## Not known, or not done

- **A real iPhone has run part of it.** The owner's session above signed in, imported, generated and wrote one playlist to Spotify on 79fe237, with no server error and no error screen reported; sign-in took many starts (above). WebKit in Playwright is Safari's engine, not an iPhone, so the rest of OWNER_ACCEPTANCE.md (steps 3.2, 4, 5 as written, 6, 7 and 8) is still the one check of those flows on a real iPhone.
- **No signed-in check by the development session.** It has no member session. The owner's use from about 23:39 UTC on 8 December (the morning's session, then a new sign-in) is the only signed-in use of the current releases the records show.
- **The write in several parts, a resumed write and two writers contending for the lease haven't met real Spotify.** The owner's session wrote one playlist of 30 tracks twice, each in one part, taking the lease uncontended. The lease, the resumed writes and the rate limits are tested against the demo provider and Postgres. No scheduled refresh has run yet: no automation has been set up again.
- **The ChatGPT handoff hasn't run on production** since the move (no handoff in the records): owner acceptance test, step 8.
- **Sign-in on the new callback address** started with be80f3c (00:38 UTC, 9 December 2026; docs/DEPLOYMENT.md, "Addresses"): the sign-in redirect now names `https://afterimage-playlists.vercel.app/api/auth/callback/spotify` (checked on production). Spotify checks a callback address only after its own sign-in, so the development session can't confirm that the new one is registered; the owner's next sign-in does. Until then the old callback stays registered: a rollback to a deployment built before 9 December would still send it.
- **The database's certificate isn't checked.** From 79fe237 the connection is encrypted, as `sslmode=require`, but the pooler's certificate isn't verified against Supabase's own certificate authority. Doing so means shipping that certificate with the app: tracked.
- **Tracked for later:**
  - retention deletes run as single statements, not in batches; at today's sizes they finish in well under the 20-second limit;
  - unsaved edits are kept in the tab (session storage), not across a closed tab.
