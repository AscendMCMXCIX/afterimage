# Testing

| Suite | Command | What it covers | Needs |
|---|---|---|---|
| Unit | `pnpm test` (part of `pnpm verify`) | Engine (generation, duration, duplicates, artist caps, sequencing, rotation, the nine genre scenarios), editor operations, schedules and timezones, usage limits, operating-cost estimates, admin helpers, and two static checks: every server action checks its caller first, every page checks access itself | nothing |
| Database and server | `pnpm test:db` | Authentication and sessions, authorisation (cross-user access, owner-only actions), usage limits and allowances, admin actions and audit, the job queue (idempotency, leasing, retries, dead jobs), the scheduler, refreshes (rotation, locks, external changes, concurrency) | PostgreSQL |
| End to end | `pnpm build && pnpm test:e2e` | Real browser flows in demo mode on phone (iPhone 13 size), tablet and desktop: guest, create, edit, save, sync, automation, history, plus axe accessibility checks and overflow checks | PostgreSQL, Chromium |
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

Safari: the phone project renders an iPhone-sized touch screen in Chromium, because WebKit isn't installed in the development environment. Check on a real iPhone before launch.

ChatGPT: `tests/unit/chatgpt-handoff.test.ts` (what the request may contain, the answer parser, matching and local rules), `tests/unit/chatgpt-siwc.test.ts` (Sign in with ChatGPT requests, stream reading and errors, against a fake `fetch`) and `e2e/chatgpt.spec.ts` (copy, paste, build, save and refresh on every screen size). No AI is called in any test: answers are written by the tests from the demo catalogue. The fake-`fetch` tests show the requests are built as OpenAI documents them, not that OpenAI accepts them (docs/CHATGPT.md).

## Adverse conditions and measurements

`e2e/adverse.spec.ts` creates real failures in the browser by intercepting requests (slow and never-answering pages, lost connections, server errors, an expired session, Spotify's rate limit, double presses, reloads) and checks what a person sees. `scripts/perf/responsiveness.spec.ts` measures the interface against a production build (`PERF_LABEL=after PERF_RESULTS=docs/research/perf/responsiveness-after.json pnpm exec playwright test -c scripts/perf/playwright.perf.config.ts`); results and their method are in docs/RESPONSIVENESS.md.

## CI

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`: `pnpm verify`, the database tests against a Postgres service, the production build, and `pnpm audit --prod`. The end-to-end suite runs locally and on demand (`workflow_dispatch`) to keep Actions usage small. No scheduled workflows.
