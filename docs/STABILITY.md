# Stability and performance overhaul (December 2026)

What was wrong, what was changed, how it was measured and tested, and what is still not known. The work is on the `claude/stability-overhaul` branch (pull request #3). No feature was added. The look, the branding and the ChatGPT direction are unchanged, and nothing new costs money.

## What people saw, and why

The reports were: pages taking forever, the site crashing, and imports of several playlists failing. Production's own records (Admin → Errors, operation metrics, the job queue, read-only and in aggregate) and reproductions in a local production build gave these causes:

| # | Cause | Effect |
|---|---|---|
| 1 | Production ran an old preview build (5088d3e). `main` held only the initial commit, so nothing merged reached production. | Fixes made since then never reached production. |
| 2 | Every import looked up artist genres. In Spotify's development mode they come back empty: 0 of 1,440 imported tracks got one. | Up to 25 wasted calls per import, and most of the rate limiting (429s). |
| 3 | No shared Spotify cooldown: each server instance learned about a rate limit on its own and kept calling. | Longer bans; "Spotify is limiting requests" for everyone. |
| 4 | An import retried after a lost answer ran twice. | Duplicate work and calls. |
| 5 | The Import page re-fetched the whole library on every visit and after each import (a revalidation inside a server action re-renders the page that called it). | Slow imports; several in a row stacked up and timed out. |
| 6 | Server errors that escaped their own handling left no trace. | "This page couldn't load" with nothing to investigate. |
| 7 | The database pool was replaced after idling without being closed, and a dropped connection wasn't retried. | Connections piled up, and the first page after a quiet spell failed. |
| 8 | Two token refreshes at once: the loser saw `invalid_grant` and revoked a connection that worked. | Spotify suddenly "disconnected". |
| 9 | The cron tick claimed 3 jobs against a 60 s limit. | Jobs cut off mid-run and retried. |
| 10 | The (now unused) Anthropic SDK was loaded on every server start. | Slower cold starts. |
| 11 | WebKit put back a select's value if it was changed before the page hydrated. Text typed before hydration was wiped in both engines. | Choices and words lost on a slow iPhone. |
| 12 | A screen-reader-only element in the privacy page's tables escaped its scroll box. | The page scrolled sideways on iPhones. |
| 13 | Imported playlists over 10 hours (one in production is 22 hours) couldn't be saved; Replace showed zod's raw wording. The 1,000-track limit didn't match across the code. | "Check the details" on every save of a long import. |
| 14 | A page left open across a deployment called actions the new server no longer has. | Shown as "Couldn't reach AFTERIMAGE". |
| 15 | A generation that finished after the person left Create, or after iOS suspended the page, was thrown away, although it had used one of the day's generations. | Lost playlists, and "generations left" going down for nothing. |
| 16 | Fields were 14 px. | iOS zoomed into every field, and the page stayed zoomed. |
| 17 | The editor re-rendered every row on every keystroke and wrote the whole list to storage each time. Optimise order recomputed the whole order for each swap. | Typing lag and a frozen page on long playlists. |
| 18 | Deleting the account or signing out everywhere raced its own redirect in WebKit. | Landed on Sign in instead of the home page. |
| 19 | One production playlist holds a track twice; its rows shared a key. | Row actions could act on the wrong copy. |

## What changed

- **Spotify:**
  - one shared cooldown per app, read by every instance and only ever lengthened;
  - an interactive lane, so a search is never queued behind a generation's bulk lookups;
  - no genre lookups on import;
  - over-long playlists refused from Spotify's reported total before every page is read;
  - a scheduled refresh of a playlist that grew past 1,000 tracks pauses its automation instead of retrying.
- **Imports:**
  - a queue: one at a time, with its status shown, a rate limit pausing the rest, and Try again with the same key so nothing imports twice;
  - the Import page no longer re-fetches after each import;
  - a 1,000-track limit, the same everywhere.
- **Generations:**
  - kept outside the Create page with an idempotency key: leaving the page, or iOS suspending it, no longer loses the result;
  - a stream cut short or timed out is collected again with the same key, and never generates or charges twice;
  - "Your playlist is ready" appears elsewhere in the app.
- **Server:**
  - every escaped error is recorded (route pattern, digest and redacted message only);
  - the DB pool is ended when replaced, a dropped connection is retried once on a fresh pool, and a pool is replaced only if it is still the one that failed;
  - concurrent token refreshes use the winner's token, revoke only a token that is really refused, and never return an expired one;
  - the cron tick runs one job within a 300 s budget;
  - background work never throws into a request.
- **Deployments:** each build carries its commit. An action from an older page shows "AFTERIMAGE was updated" with Reload, and a page returning from the background offers to reload when a new version is live.
- **iPhone:**
  - 16 px fields;
  - selects ignore taps until hydrated, and text typed before hydration is kept;
  - tables stay inside their scroll box;
  - the account redirects happen on the server.
- **Editor:**
  - rows memoised, and stable actions and drag inputs;
  - storage written when edits pause, and at once when the page is hidden or left;
  - off-screen rows skip rendering;
  - one icon sprite;
  - Optimise order judged from the positions a swap changes (same results, about 20 times faster on 1,000 tracks);
  - rows keyed uniquely for repeated tracks.
- **Validation:** a target length is bounded by the allowance on save and update, except a length the playlist already has or its tracks fill.

## Measurements

All numbers are synthetic lab measurements taken by this repository's scripts, not real-user data; none exists. Files: `docs/research/perf/stability/`.

**Conditions.**

- `scripts/perf/vitals.cjs`: p75 of 5 loads of each page.
  - "chromium-mobile": Chromium as an iPhone 13, throttled to 150 ms RTT, 1.6 Mbit/s down and CPU ×4.
  - "webkit": WebKit as an iPhone 13, unthrottled.
- INP is the slowest interaction in a scripted tap sequence, not field INP.
- Local runs: a production build (`next start`) in demo mode on a 4-core VM, before (the branch before this work) and after (this branch).
- Production: https://afterimage-phi.vercel.app, public pages only (signed-out pages; the member pages need a sign-in the scripts don't have).

**Pages, local build (p75).**

| Page | Engine | LCP before → after | INP before → after | CLS | DOM elements before → after |
|---|---|---|---|---|---|
| Home | chromium-mobile | 700 → 664 ms | 40 → 32 ms | 0 | 168 → 192 |
| Library | chromium-mobile | 684 → 724 ms | 48 → 24 ms | 0 | 159 → 192 |
| 400-track playlist | chromium-mobile | **1,208 → 796 ms** | **112 → 56 ms** | 0 | **13,434 → 9,856** |
| Create | chromium-mobile | 684 → 704 ms | 24 → 24 ms | 0 | 444 → 444 |
| Settings | chromium-mobile | 676 → 724 ms | 24 → 24 ms | 0 | 207 → 207 |
| 400-track playlist | webkit | 637 → 585 ms | 11 → 8 ms | n/a | as above |
| Other pages | webkit | 258–433 → 240–403 ms | 9–10 → 9–11 ms | n/a | |

Differences under about 50 ms on the short pages are within run-to-run noise. Every page is inside the targets (LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1) under these conditions. WebKit doesn't report CLS.

**Editor, 400-track playlist** (median of 3 attempts, ranges across runs; click or key to the next painted frame):

| Measure | Chromium before → after | WebKit before → after |
|---|---|---|
| Per keystroke in Description | 54–61 → 16–19 ms | 56–101 → 8–13 ms |
| Rows re-rendered by 10 keystrokes | 4,000 → 0 | 4,000 → 0 |
| One Remove | 114–153 → 63–67 ms | 111–238 → 104–120 ms |
| Optimise order | 388–539 → 99–105 ms | 621–1,066 → 295–311 ms |
| Main thread blocked while opening | 67–100 → 0–33 ms | 898–1,286 → 903–958 ms (no clear gain) |

**Simultaneous use, local** (`scripts/perf/load.cjs`: 25 demo members × 4 rounds of pages, search, generation, saves and imports, all at once): 600 requests and 0 failures, before and after. Generation p50 was 1.8 s and p95 2.2–2.5 s; page p95 was 1.3–1.9 s. The differences are within noise: this checks that nothing fails or duplicates under concurrency, not speed.

**Production, public pages** (https://afterimage-phi.vercel.app; signed-out pages only, as the scripts have no sign-in; same conditions as above). Before: build 5088d3e. After: 95232d7, deployed 7 December 2026.

| Page | Engine | LCP before → after | TTFB before → after | INP before → after | CLS |
|---|---|---|---|---|---|
| Home (served as /preview) | chromium-mobile | 2,264 → 1,008 ms | 1,378 → 466 ms | 64 → 40 ms | 0 |
| Privacy | chromium-mobile | 1,360 → 960 ms | 306 → 293 ms | 96 → 24 ms | 0 |
| Home | webkit | 485 → 436 ms | | 16 → 9 ms | n/a |
| Privacy | webkit | 941 → 621 ms | | 16 → 9 ms | n/a |

Five loads per page against a serverless deployment: a cold start in either run moves these figures by hundreds of milliseconds, so take them as "within target, and not slower", not as a measured speed-up. After the deployment, the public pages had no sideways scroll at 320 and 430 px in WebKit and no page errors.

## Long playlists (second pass)

A playlist holds up to 1,000 tracks, and one in production holds over 400. Opening one in WebKit still spent about a second parsing and hydrating every row. Every Save, Replace and Fill uploaded the whole list, at about 500 bytes a track: 482 KB for 1,000 tracks, against the 1 MB limit on a request. Nothing was removed or restyled.

**What changed.**

- **Opening** (`src/components/editor/editor.tsx`, TrackList):
  - The server renders, and the page hydrates, the first 60 rows.
  - The rest arrive after hydration in four growing steps (60 → 150 → 375 → 938 → all). The steps render as transitions, so a tap or key pressed meanwhile is handled first.
  - Until then, a spacer exactly as tall as the missing rows (`track-rows-pending` in `src/app/globals.css`) keeps the list at its full height. Nothing moves (CLS 0), and a reload deep in the list returns to the same row.
  - Nothing is virtualised: every row ends up in the page, so drag and drop, find in page, keyboard moves and the row menus reach every row.
  - dnd-kit's sortable context gets every row's id from the start. This keeps the rows already in from being re-rendered at each step.
- **Saving** (`src/lib/item-refs.ts`, `resolveSentItems` in `src/server/playlists.ts`):
  - A track unchanged from the version the editor holds is sent as a reference: its position in that version and its id, with its lock and pin.
  - The server reads that version of the member's own playlist, checks that each reference names the track at that position, and stores that stored track with the sent lock and pin.
  - It refuses as a conflict, writing nothing:
    - a reference past the end of the version;
    - a reference naming another track;
    - a reference into a version no longer kept.
  - New or changed tracks still go whole.
  - This covers Save, Replace, Fill and applying a Refresh or Rebuild preview. A draft's first save and a guest's Replace send whole lists, since there is no stored version to point to.
  - Order, repeated tracks, durations, the length check, the 1,000-track limit, idempotency keys and version conflicts behave as before.
- **Server-component payload:** each track appears once in the page's payload. It was left as it is.

**Measurements** (`scripts/perf/long-playlist.cjs`; files in `docs/research/perf/phase2/`). Conditions:

- local production builds in demo mode on the same 4-core VM, which other work was also using;
- iPhone 13 profile;
- each figure is the median of 6 opens, with the range across those opens;
- the builds' runs were interleaved, so load from other work fell on all of them;
- "before" is the branch before this pass;
- Chromium and WebKit run unthrottled. "Chromium ×4" slows the CPU four times, closer to a phone.

Columns:

- **First rows:** time to the first rows painted.
- **Usable:** time until the page has hydrated, so the first row's menu and drag handle work.
- **All rows:** time until every row is in the page and hydrated.
- **Main thread held:** the total length of the gaps over 50 ms between painted frames, from the first frame until a second after All rows. During those gaps the page could neither draw nor answer a tap.
- **TBT:** Chromium's total blocking time over the same window.

| 1,000 tracks | First rows | Usable | All rows | Main thread held | Longest frame |
|---|---|---|---|---|---|
| WebKit | 733 → **276 ms** | 1,566 → **495 ms** | 1,700 → 1,362 ms | 1,444 → 930 ms | 485 → 312 ms |
| Chromium | 260 → 146 ms | 501 → 252 ms | 617 → 604 ms | 113 → 60 ms (TBT 5 → 0) | 67 → 57 ms |
| Chromium ×4 | 525 → 246 ms | 1,756 → 770 ms | 2,722 → 2,128 ms | 1,342 → 850 ms (TBT 651 → 259) | 356 → 172 ms |

| 400 tracks | First rows | Usable | All rows | Main thread held | Longest frame |
|---|---|---|---|---|---|
| WebKit | 510 → 294 ms | 970 → 553 ms | 1,065 → 944 ms | 854 → 573 ms | 279 → 182 ms |
| Chromium | 186 → 129 ms | 336 → 258 ms | 390 → 425 ms | 0 → 0 ms | 0 → 0 ms |
| Chromium ×4 | 255 → 201 ms | 1,100 → 762 ms | **1,338 → 1,714 ms** | 688 → 501 ms (TBT 179 → 102) | 176 → 146 ms |

- **Ranges.** The ranges overlap little for First rows and Usable. They overlap a lot for All rows, apart from WebKit at 1,000.
- **Steady state.** CLS was 0 in every Chromium run, and the page's element count once every row is in is unchanged.
- **Extra work.** The steps add work after the page is usable: with the CPU ×4 a 400-track playlist takes about 0.4 s longer to have every row.
- **An earlier stepped build.** A build that also changed the sortable context at each step did more work: Chromium ×4 at 1,000 tracks took 3,037 ms for All rows and 589 ms TBT, in the same run. It is kept in the file as "steps".
- **The page's HTML:**
  - 400 tracks: 1,215 → 410 KB.
  - 1,000 tracks: 2,961 → 741 KB, or 78 → 30 KB compressed.

Edits to a 1,000-track playlist, median of 6 rounds, click or key to the next paint:

| 1,000 tracks | Remove | Undo | Optimise order | Move to top | Keyboard move |
|---|---|---|---|---|---|
| WebKit | 136 → 127 ms | 175 → 166 ms | 831 → 774 ms | 863 → 793 ms | 213 → 224 ms |
| Chromium | 148 → 160 ms | 164 → 184 ms | 335 → 295 ms | 224 → 235 ms | 193 → 155 ms |

These are within run-to-run noise either way: editing is unchanged once every row is in.

Saves:

| Tracks | Save request | Time to save, one sample |
|---|---|---|
| 1,000 | 482 → 64 KB | WebKit 1,003 → 981 ms, Chromium 681 → 467 ms |
| 400 | 193 → 26 KB | |

**Page vitals.** The 400-track page in `scripts/perf/vitals.cjs`, p75 of 5 loads. These runs are not interleaved; two before-and-after pairs were taken, the second on the final build:

- chromium-mobile:
  - LCP 796 → 688 ms and 780 → 768 ms. On a throttled network the list barely moves LCP.
  - INP 72 → 48 ms and 72 → 56 ms.
- WebKit: LCP 583 → 354 ms and 458 → 252 ms.

Every page stayed inside the targets.

**Tests.**

- `src/lib/item-refs.test.ts`:
  - references round-trip through removes, moves, lock changes and inserts;
  - repeated copies;
  - bad references are refused;
  - a 1,000-track list is over 600 KB whole and under 80 KB as references.
- `tests/db/compact-saves.test.ts`:
  - a 1,000-track save with references stores the same list as the whole one, at under a fifth of the size;
  - repeated copies keep their locks;
  - idempotency keys and stale versions;
  - the length check sees referenced durations;
  - Replace and applying a preview;
  - refusals, with nothing written: references past the end, at another track's position, to another member's track or to a version no longer kept; references in a draft save; another member's playlist.
- `tests/db/authorization.test.ts`: the reference forms of update, apply and Replace on another member's playlist.
- `e2e/long-playlist.spec.ts`, on phone, iPhone WebKit and desktop:
  - a 400-track playlist's first HTML holds some rows at full height, and nothing moves;
  - a reload at row 300 returns there;
  - a keyboard move and a row menu at the end of the list;
  - a 1,000-track save sends under 120 KB and keeps every track.

## Tests added

- **Unit:**
  - Spotify lanes and cooldown;
  - the generation store (join, keep, collect again with the same key, timeout, retry repeats the last request);
  - the import queue;
  - app-version checks;
  - row keys;
  - `sequence()` equivalence with full recomputation, and its speed.
- **Database:**
  - long imports (400 tracks, over 10 hours) save and Replace;
  - the 1,000-track refusal;
  - target bounds;
  - generation collection by key;
  - over-long refreshes pause;
  - the shared cooldown is never shortened;
  - the token-refresh race;
  - pool replacement under concurrent retries.
- **Browser** (Chromium, and WebKit at three iPhone sizes):
  - `e2e/ios.spec.ts`: 16 px fields, a stale-deploy action, a generation finishing elsewhere, selects and typing before hydration;
  - `e2e/import.spec.ts`: queue, Stop, failures, rate limit;
  - adverse-condition specs.
- **CI** runs the whole browser suite on pull requests in a Chromium job and a WebKit job.

Each regression test was checked to fail on the code before its fix, where practical.

## Not known, or not done

- **No real iPhone has run any of this.** Playwright's WebKit is Safari's engine, not an iPhone. Home Screen mode, real suspension, memory pressure, the keyboard and cellular networks are untested.
- **Real Spotify flows are unverified.** Every test uses the demo provider. Spotify behaviour (matching, rate limits, imports from a real account) is shown only by production's own records, not by tests.
- **Long playlists arrive in steps.** For a while after a 1,000-track playlist becomes usable (median about 0.9 s in WebKit, and 1.4 s in Chromium with the CPU slowed four times):
  - find in page and a screen reader's count of the list see only the rows already in;
  - a drag reaches only those rows.

  Drags started during the steps landed where expected in Chromium and WebKit, by keyboard and pointer.
- **The spacer assumes the row height.** It assumes a row is 53 px (52 px for the last). A change to a row's height must change `track-rows-pending`; `e2e/long-playlist.spec.ts` fails if the list's first height differs from its final one.
- **A reference into a pruned version is a conflict.** A preview applied as a new playlist after the original moved on by more than the versions kept is refused as a conflict, where it used to succeed. The same goes for Replace or Fill in an editor whose version has been pruned since it opened. Saves already required the current version.
- **Tracked for later:**
  - ~~a per-playlist lease on Spotify writes~~ and ~~a database statement timeout~~: done in Phase 2 (RELIABILITY.md);
  - a draft's first save uploads the whole list (a saved playlist's later writes send references);
  - the share link's clipboard fallback;
  - the genre lexicon's bundle size;
  - unsaved edits are kept in the tab (sessionStorage), not across a closed tab;
  - ~~the import queue doesn't survive a reload, and a quota error doesn't pause it~~: done since; it is kept in localStorage per person, runs in one tab at a time, and an allowance refusal stops the rest (src/lib/import-queue-sync.ts).

## Checking a deployment

1. `/api/health` reports `ok` and the deployed commit.
2. Load the home, sign-in and privacy pages on a phone. Run `node scripts/perf/vitals.cjs --base https://afterimage-phi.vercel.app --label production-after` for numbers.
3. Admin → Errors should show no new errors from the release. Admin → Jobs should show no failed or dead jobs.
4. To roll back: Vercel → Deployments → the previous production deployment → Instant Rollback (DEPLOYMENT.md).
