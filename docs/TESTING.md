# Testing

| Suite | Command | What it covers | Needs |
|---|---|---|---|
| Unit | `pnpm test` (part of `pnpm verify`) | Engine (generation, duration, duplicates, artist caps, sequencing, rotation, the nine genre scenarios), editor operations, schedules and timezones, usage limits, operating-cost estimates, admin helpers, and two static checks: every server action checks its caller first, every page checks access itself | nothing |
| Database and server | `pnpm test:db` | Authentication and sessions, authorisation (cross-user access, owner-only actions), usage limits and allowances, admin actions and audit, the job queue (idempotency, leasing, retries, dead jobs), the scheduler, refreshes (rotation, locks, external changes, concurrency) | PostgreSQL |
| End to end | `pnpm build && pnpm test:e2e` | Real browser flows in demo mode: guest, create, edit, save, sync, import, automation, history, plus axe accessibility checks and overflow checks. Projects: `phone` (Chromium at iPhone 13 size), `iphone-webkit` (WebKit, iPhone 13: the whole suite), `iphone-se-webkit` and `iphone-max-webkit` (WebKit at the smallest and largest iPhones: the layout, one-screen, accessibility and iOS specs), `tablet`, `desktop` | PostgreSQL, Chromium, WebKit |
| Engine quality | `pnpm eval:engine [--seeds N]` | A report of length error, duplicates, artist spread, genre fit, flow and rotation across the required scenarios | nothing |
| Secrets | `pnpm secrets:scan` | Credential-like content in any committable file | nothing |

## Local database

```sh
sudo service postgresql start
sudo -u postgres psql -c "create role afterimage login password 'afterimage' createdb;"
sudo -u postgres psql -c "create database afterimage owner afterimage;"
sudo -u postgres psql -c "create database afterimage_test owner afterimage;"
DATABASE_URL=postgres://afterimage:afterimage@127.0.0.1:5432/afterimage pnpm db:migrate
```

`pnpm test:db` uses `TEST_DATABASE_URL` (default: the local `afterimage_test` database) and migrates a fresh schema for each file. The end-to-end suite uses `DATABASE_URL` and signs in a fresh demo account per test, so it can run in parallel and repeatedly against the same database.

## What the tests prove, and what they don't

Every suite runs against the **demo provider**: a fictional catalogue and a simulated Spotify library stored in the database, implementing the same interfaces as the Spotify adapter. Passing tests prove the application's logic: permissions, data integrity, scheduling, the engine's behaviour. They do **not** prove the Spotify integration works. That needs a configured Spotify app and real accounts; the checklist is in docs/OWNER_ACTIONS.md ("Verify the Spotify integration").

Safari: the `iphone-*-webkit` projects run Playwright's WebKit, the engine Safari uses, with iPhone screen sizes, touch and device scale. `e2e/ios.spec.ts` holds what was found only in WebKit: 16 px fields (iOS zooms into smaller ones), a page left open across a deployment, a generation finishing after the person left Create, and selects changed before hydration. This is not a real iPhone: Home Screen mode, real suspension and memory pressure, the software keyboard and real networks are not reproduced. No test in this repository has run on a real device.

ChatGPT: `tests/unit/chatgpt-handoff.test.ts` (what the request may contain, the answer parser, matching and local rules), `tests/unit/chatgpt-siwc.test.ts` (Sign in with ChatGPT requests, stream reading and errors, against a fake `fetch`) and `e2e/chatgpt.spec.ts` (copy, paste, build, save and refresh on every screen size). No AI is called in any test: answers are written by the tests from the demo catalogue. The fake-`fetch` tests show the requests are built as OpenAI documents them, not that OpenAI accepts them (docs/CHATGPT.md).

## Adverse conditions and measurements

`e2e/adverse.spec.ts` creates real failures in the browser by intercepting requests (slow and never-answering pages, lost connections, server errors, an expired session, Spotify's rate limit, double presses, reloads) and checks what a person sees. `scripts/perf/responsiveness.spec.ts` measures the interface against a production build (`PERF_LABEL=after PERF_RESULTS=docs/research/perf/responsiveness-after.json pnpm exec playwright test -c scripts/perf/playwright.perf.config.ts`); results and their method are in docs/RESPONSIVENESS.md.

Load: `node scripts/perf/load.cjs --users 25 --rounds 4 --label X` runs simultaneous demo members (pages, generations, saves, imports) against a local demo server and writes p50/p95 and failures to `test-results/perf/load-X.json`. It refuses any address but a local one. Page vitals: `node scripts/perf/vitals.cjs --base URL [--demo] --label X` takes the p75 of 5 loads of each page in throttled Chromium (150 ms, 1.6 Mbit/s, CPU ×4) and unthrottled WebKit. Results and conditions are in docs/STABILITY.md.

Long playlists: `node scripts/perf/long-playlist.cjs --bases before=URL,after=URL --sizes 400,1000 --browsers webkit,chromium,chromium-x4` measures, on 400 and 1,000 tracks:

- opening: first rows, hydration, every row in, main-thread gaps;
- edits: remove, undo, redo, Optimise order, Move to top, keyboard move;
- the save request's size and time.

Give it two or more local builds and it interleaves their runs. Results and conditions are in docs/STABILITY.md, "Long playlists (second pass)". `e2e/long-playlist.spec.ts` checks the same playlists for correctness (no layout shift, scroll restore, the last rows reachable, a small 1,000-track save).

`E2E_PORT` moves the end-to-end suite's server off port 3000 (several suites at once on one machine).

## CI

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`: `pnpm verify`, the database tests against a Postgres service, the production build, and `pnpm audit --prod`. On pull requests (and on demand) the end-to-end suite runs too, in two jobs: Chromium (phone, tablet, desktop) and WebKit (the three iPhone projects). No scheduled workflows.
