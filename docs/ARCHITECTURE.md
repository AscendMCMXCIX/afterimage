# Architecture

## Stack

| Layer | Choice | Why |
|---|---|---|
| Framework | Next.js 16 App Router, React 19, TypeScript (strict) | Server components keep data and secrets on the server; server actions give typed mutations without a public REST surface to maintain. |
| Styling | Tailwind CSS 4 with tokens in `src/app/globals.css` | One source of colours, type sizes, radii and motion. |
| Database | PostgreSQL via Drizzle ORM + postgres-js | Relational integrity (cascading deletes for disconnect/deletion), row locking for the job queue, partial unique indexes for concurrency guards. |
| Validation | zod 4 | Every input from the browser is parsed at the server boundary. |
| Drag and drop | @dnd-kit | Pointer, touch and keyboard sensors with screen-reader announcements. |
| Tests | vitest (unit, DB), Playwright + axe (e2e, accessibility) | |

## Directory map

```
src/
  app/                 routes: (app)/ member pages and admin, signin, preview, legal, api/
  components/          UI: ui/ (kit), editor/, create/, playlist/, settings/, admin/, shell/
  engine/              recommendation engine (pure TypeScript, no I/O): genres, intent, gather,
                       select, sequence, operations (refresh/rebuild/diff), pipeline
  providers/           provider interfaces + the fictional demo catalogue
  server/              server-only: env, db, auth, crypto, audit, rate limits, allowances,
                       playlists storage, jobs, spotify client, admin queries, settings, actions/
  lib/                 browser-safe shared code: types, validation, formatting, schedule, limits
  proxy.ts             preview gate, per-request CSP nonce, noindex while private
drizzle/               SQL migrations (incl. RLS lock-down and the one-running-refresh index)
scripts/               migrate, worker, create-invite, eval-engine, secret-scan
tests/, e2e/           test suites
```

Client components may import only `@/server/actions/*` from the server tree (ESLint rule in `eslint.config.mjs`); server modules import `server-only` so a mistaken client import fails the build.

## Request flow

1. **`src/proxy.ts`** runs first: while the preview is private it redirects visitors without a valid preview pass to `/preview` (or returns 401 JSON for API routes); it sets a fresh nonce-based Content Security Policy and `X-Robots-Tag: noindex`.
2. **Pages** (server components) call `requirePageUser()` / `requirePageOwner()` themselves before loading data; layouts never stand in for page checks.
3. **Mutations** are server actions in `src/server/actions/`. Each one establishes who is asking first (`requireUser`, `requireOwner`, or `caller()` for guest-capable actions), applies a rate limit, validates input with zod, scopes every query by the caller's user id, and returns `ActionResult` (`{ ok, data } | { ok: false, error }`) with a user-safe message.
4. **Route handlers** (`src/app/api/`) cover OAuth, sign-out, demo sign-in, data export, health and the scheduler tick, plus the two slow or frequent calls that must not wait in the browser's one-at-a-time queue for server actions: search (`POST /api/search`) and generation with live stages (`POST /api/generate`, newline-delimited JSON). Both run exactly the corresponding actions, guards included. State-changing and search handlers check the `Origin` header; `/api/client-events` takes anonymous browser failure reports for the owner's Diagnostics page.
5. **In the browser** every request goes through `callAction` / `useOperation` (src/lib/call-action.ts, src/components/ui/use-operation.ts): it always ends in an outcome (done, failed with a coded, plain-language error from src/lib/errors.ts, cancelled or timed out), and writes carry an idempotency key bound to the exact request. docs/RESPONSIVENESS.md describes the whole model.

## Data model (summary)

| Table | Holds |
|---|---|
| `users`, `identities`, `provider_connections` | Account, linked provider identity, encrypted tokens |
| `sessions` | SHA-256 hashes of opaque session tokens, expiry, last use |
| `playlists`, `playlist_versions` | Playlist metadata and identity profile; every saved state as a JSON item list (versioned, pruned to the versions limit) |
| `automations`, `refresh_runs` | Schedules; each run's outcome. A partial unique index allows one running refresh per playlist. |
| `track_history` | Added/removed events per playlist (rotation memory: cool-down, churn) |
| `feedback` | Disliked tracks and artists (used by every generation and refresh) |
| `jobs` | Durable queue: idempotency key, attempts, backoff, lease |
| `usage_events` | Counted actions for daily usage limits (docs/LIMITS.md) |
| `audit_log`, `security_events`, `app_errors`, `api_usage` | Accountability and operations |
| `rate_limits`, `app_settings`, `preview_invites`, `demo_remote_playlists` | Limits, owner settings (flags, usage limits), hashed invite codes, demo library |

Row Level Security is enabled on every table and Supabase's Data API roles have no grants (`drizzle/0001_lock_down_data_api.sql`): the database is reachable only through the app's own connection.

## Key decisions

- **Own genre knowledge base instead of Spotify's removed endpoints.** Spotify no longer gives new apps recommendations, related artists, audio features, top tracks or reliable artist genres. The engine uses an original taxonomy of about 200 genres (families, energy, vocal tendency, moods, neighbours) plus catalogue browsing (search, artist albums, album tracks). See RECOMMENDATIONS.md.
- **Versions first, provider second.** A change is saved as a new version before anything is written to Spotify; provider writes are idempotent full replacements, so a retry after a partial failure simply writes the same version again.
- **One press, one write.** Save, sync, apply, restore and import carry an idempotency key; the server (src/server/idempotency.ts) runs the work once per key, stores the answer with a fingerprint of the request, refuses the key for different details, and remembers a Spotify write whose outcome is unknown instead of repeating it. Spotify POSTs are never retried automatically.
- **External edits are detected, not overwritten.** The provider's snapshot id is stored after every read/write; a different snapshot with different contents means the playlist was edited elsewhere, and the user (or the automation's setting) decides.
- **Server-side scheduling.** An external scheduler calls `/api/cron/tick` every few minutes; the tick enqueues due automations idempotently per time slot and works the queue. Nobody needs the site open.
- **Guests keep drafts in the browser.** Guest playlists are never stored on the server; only hashed, anonymous usage counts are.
- **ChatGPT through the owner's own plan, no paid AI.** The manual handoff (src/lib/creative, src/server/creative/handoff.ts, src/components/chatgpt) builds a request from user-entered and MusicBrainz data only, and matches the pasted answer on the catalogue by title and artist. Sign in with ChatGPT is prepared in src/server/creative/chatgpt.ts and is not functional until OpenAI approves it; paid AI APIs are off by policy (src/server/ai-policy.ts). See CHATGPT.md.
- **Demo provider for development and tests.** A fictional catalogue and a database-backed simulated library implement the same interfaces as Spotify, and are refused on any deployment. Demo results prove the app's logic, not the Spotify integration.
