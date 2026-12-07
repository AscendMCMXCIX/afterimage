# Responsiveness, reliability and feedback (December 2026)

What made AFTERIMAGE look frozen or lose work, what was changed, how it was measured and tested,
and what is still open. The audit that started it is `research/RESPONSIVENESS_AUDIT.md`; the
per-component defect list (68 findings, each checked in the code) is
`research/RESPONSIVENESS_DEFECTS.md`.

## Root causes found

| # | Cause | What people saw | Fixed by |
|---|---|---|---|
| 1 | No route had a loading state, so Next.js kept the old page on screen until the new one had fully arrived | A tap on a playlist seemed ignored for 0.4–2+ s | `loading.tsx` for the app, the library and a playlist; the playlist tabs answer at once |
| 2 | A link pressed while its prefetch was still on its way shows **no** loading state at all: Next waits for the whole page (measured: 5.4 s with nothing on screen when the page took 2.5 s) | "Playlists sometimes don't open" | `OpeningBoundary` (src/components/playlist/opening-boundary.tsx): the press shows the playlist's loading screen with its name at once, and gives up after 20 s with a message |
| 3 | About 15 components awaited a server action without `try/finally`; a dropped connection, a function time limit or a deployment underneath threw in the browser | Spinners that never stopped, no message | Every request goes through `callAction` (src/lib/call-action.ts) and `useOperation`, which always end in an outcome |
| 4 | Forms used transitions; a throw went to the error page | "This page couldn't load", and what was typed was gone | Same: failures are results, shown inline next to the form |
| 5 | Server actions run one at a time per page | A search typed during generation showed nothing until the playlist was made | Search and generation are route handlers (`/api/search`, `/api/generate`) |
| 6 | Buttons re-enabled before the navigation that followed them, and writes had no idempotency | A second tap saved a second copy, or made a second Spotify playlist | The operation stays pending until the next page is shown; every write carries a key bound to the exact request |
| 7 | No client timeout anywhere | Endless waiting | Each operation has a "taking longer than usual" point and a time limit, with Try again and Stop waiting |
| 8 | The error page's Try again re-rendered without refetching | It never recovered | It uses Next.js's `retry()`, which fetches the page again, and keeps the app shell |
| 9 | With a loading screen, the response status is sent before the page runs | A playlist that isn't yours answered 200 instead of 404 | The ownership check runs in the playlist's layout, above its loading screen (`owned.ts`); home and list loading screens moved into route groups |
| 10 | Spotify writes were retried after a lost answer or a 5xx | Possible duplicate playlists on Spotify | POSTs are never retried; an unknown outcome is reported as "Not sure it went through" and remembered under its key |

The full list of individual defects, with their status, is in `research/RESPONSIVENESS_DEFECTS.md`.

## What was built

**One operation model** (`src/components/ui/use-operation.ts`, `op-status.tsx`). Every button that
does something goes through it: idle → working (pressed and busy at once, focus kept, announced to
screen readers) → "taking longer than usual" → done, failed (with what happened and what to do),
cancelled or timed out. A second press while one is in flight does nothing. A navigation that
follows success keeps the button busy until the new page is on screen. Nothing can stay pending:
every operation has a time limit.

**One error framework** (`src/lib/errors.ts`). Every failure carries a code; the code maps to one
of a few kinds people can tell apart (offline, couldn't reach AFTERIMAGE, took too long, signed
out, Spotify, too many requests, limit, check the details, changed elsewhere, not found, our
problem), each with a title, a plain explanation, whether trying again makes sense, and a fixing
link where there is one (Sign in again, Reconnect Spotify). Unexpected server failures show a short
reference the owner can look up.

**Writes that can't happen twice.** Save, sync, apply, restore and import send an idempotency key.
The server (`src/server/idempotency.ts`) runs the work once per key and stores the answer with a
fingerprint of the request; the same key with different details is refused, and a retry of the
same request gets the first answer. The browser (`use-intent-key.ts`) makes a new key whenever the
request changes (new edits, another choice, a new saved version) and keeps it only when the answer
was lost. A Spotify write whose outcome is unknown is never repeated automatically.

**Retries with care.** Reads that fail on the network are retried twice with exponential backoff
and jitter (search, connectivity probes). Spotify reads and replacements are retried once on a lost
connection or a 5xx; a 429 waits out `Retry-After` (plus jitter) when it is short and otherwise
says so with the wait. Writes are retried only by the person, with the same key.

**Work that survives.** The Create form, an unsaved draft and unsaved edits to a saved playlist are
kept in the tab's sessionStorage: a reload, a lost connection or an expired session doesn't lose
them. Leaving a playlist with unsaved edits by a link asks first; coming back by Back restores them.
Signing out clears them.

**Opening a playlist.** Instant acknowledgement with the playlist's name, a skeleton in the shape
of the page, tabs that switch at once, no duplicate navigation from repeated taps, and a clear
message with the library still usable if it never arrives.

**Real progress for generation.** `/api/generate` streams the stages the server actually goes
through (understanding the request, finding candidates, building the order…); nothing is
simulated. A stream that stops before its result is reported as "took too long", with the form
kept.

**Connectivity.** A small indicator appears only when something is wrong: "You're offline", or
"Reconnecting…" while a probe with backoff checks `/api/ping`; "Back online" for a moment after.

**Diagnostics for the owner** (`/admin/diagnostics`, owner only, checked on the server). How each
operation ended and how long it took over 7 days, anonymous browser reports (timeouts, lost
connections, page errors) by page, database round trip, Spotify call and rate-limit counts, job
health, and a lookup for the reference people see. Nothing in it identifies a person, a playlist
or anything from Spotify; the browser report endpoint accepts only this site, fixed kinds and
codes, and known page routes.

## Measurements

MEASUREMENTS_PLACEHOLDER

## Tests

- Unit (`pnpm verify`): the call wrapper (lost connections, timeouts, malformed answers,
  redirects, server errors, a synchronous throw), error descriptions, backoff, the single probe
  loop, Spotify transport retries (POST never retried, unknown outcomes, Retry-After), the
  client-events route allow-list, the page access checks.
- Database (`pnpm test:db`): `once` (one run per key, concurrent duplicates, released on failure,
  still-running, abandoned, per user, a different request refused, an unknown Spotify outcome kept,
  purge), metrics, browser reports (other sites, kinds, codes and routes refused or counted as
  "other"), action idempotency for save, export and update, runs marked seen, the sync conflict
  code, diagnostics.
- Browser (`e2e/adverse.spec.ts`, real conditions created by intercepting requests): opening a
  playlist on a slow connection (every size), a playlist that never opens, offline and back, search
  losing its connection, search during generation, generation stages and failures keeping the form,
  the Create form across a reload, a double press of Save, a save whose answer is lost and is tried
  again, an expired session, Spotify's rate limit, leaving unsaved edits. The rest of the browser
  suite covers every page on phone, tablet and desktop.

TEST_RESULTS_PLACEHOLDER

## Limitations and what is still open

- Measured locally against a production build in demo mode, with slowness created in the browser.
  The deployed site (cold starts, real Spotify) has not been measured after these changes; that
  needs the deployment.
- The admin user page (`/admin/users/[id]`) for an unknown id still answers 200 with the not-found
  content, because its loading screen sends the status first. Owner-only, so it leaks nothing.
- A signed-out visit to a member page that has a loading screen is redirected by the browser, not
  by an HTTP redirect.
- "Refresh now" still runs the refresh inside the request; it is bounded and reports its outcome,
  but a long refresh holds that request.
- Spotify usage is counted with one small database write per call. It runs after the answer, but a
  large generation makes many such writes.
- The guarantees against duplicates rely on the idempotency table; keys and their answers are kept
  for a day.

## Deployment and rollback

- Migration `0007_ops_metrics_idempotency` adds the `op_metrics` and `idempotency_keys` tables
  (with `request_hash`). It only adds; nothing existing changes. It is applied by the build, like
  the earlier migrations.
- No new environment variables, services or paid features.
- Rollback: redeploy the previous version from Vercel. The new tables are then simply unused and
  can stay. Keys in flight at the moment of a rollback lose their protection against a repeat.
- After deploying, the owner can confirm on `/admin/diagnostics` that requests are being counted.
