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
- **A replaced connection pool is retired, not cut off** (`src/server/db/index.ts`). On 8 December, before these limits reached production, four page loads failed with `CONNECTION_DESTROYED` (Admin → Errors: /playlists and /playlists/[id], two at 11:14 UTC and two at 11:16):
  - When a server instance had been idle, or lost a connection, it started a new pool and ended the old one with a 30-second cutoff.
  - Queries still running on the old pool at the cutoff failed with that error. A query handed to it at the moment it was replaced failed at once (`CONNECTION_ENDED`).
  - Now the old pool keeps serving what it was given. Its idle connections close by themselves, and it is ended 25 seconds later, after the 20-second statement limit.
  - What kept those queries waiting 30 seconds can't be told from the records. Page loads take no locks. Waiting for the pooler or for another session's transaction is now cut short by the limits above.
  - A connection error now records the pool's age and idle time (whole seconds) with the error, so the next one can be told apart.
  - Tests: `tests/db/db-recycle-queued.test.ts`, which reaches the database through a relay that takes 300 ms to open each connection, and `tests/unit/db-recycle.test.ts`.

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

(Added after the deployment.)

## Not known, or not done

- **No real iPhone has run any of this.** WebKit in Playwright is Safari's engine, not an iPhone: real suspension, memory pressure and Home Screen mode are untested. OWNER_ACCEPTANCE.md is the one check that covers them.
- **No real Spotify write has been tested by us.** The lease, the resumed writes and the rate limits are tested against the demo provider and Postgres. Production's records show only that the scheduled refresh ran (7 December: 8 tracks added, 8 removed).
- **Tracked for later:**
  - retention deletes run as single statements, not in batches; at today's sizes they finish in well under the 20-second limit;
  - unsaved edits are kept in the tab (session storage), not across a closed tab.
