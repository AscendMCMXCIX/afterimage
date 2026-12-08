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
- **WebKit still takes about 0.9 s of main-thread work to open a 400-track playlist.** Most of it is parsing and hydrating 400 rows. Rendering fewer rows at first (virtualisation) would change drag and drop and find-in-page, so it wasn't done.
- **Tracked for later:**
  - a per-playlist lease on Spotify writes (Sync and a scheduled refresh are kept apart by snapshot checks, not a lock);
  - a database statement timeout;
  - Save, Replace and Fill upload the whole list;
  - the share link's clipboard fallback;
  - the genre lexicon's bundle size;
  - unsaved edits are kept in the tab (sessionStorage), not across a closed tab;
  - ~~the import queue doesn't survive a reload, and a quota error doesn't pause it~~: done since; it is kept in localStorage per person, runs in one tab at a time, and an allowance refusal stops the rest (src/lib/import-queue-sync.ts).

## Checking a deployment

1. `/api/health` reports `ok` and the deployed commit.
2. Load the home, sign-in and privacy pages on a phone. Run `node scripts/perf/vitals.cjs --base https://afterimage-phi.vercel.app --label production-after` for numbers.
3. Admin → Errors should show no new errors from the release. Admin → Jobs should show no failed or dead jobs.
4. To roll back: Vercel → Deployments → the previous production deployment → Instant Rollback (DEPLOYMENT.md).
