# Security

AFTERIMAGE holds OAuth tokens that can change people's Spotify playlists, so the main assets are those tokens, account integrity (nobody acts on someone else's playlists), and the owner's administrative power. The design follows the OWASP Top 10 and ASVS level 2 where they apply. This document states what is implemented; open items are listed at the end and in PROJECT_STATUS.md.

To report a vulnerability, contact the owner privately (contact address to be configured; see docs/OWNER_ACTIONS.md). Please don't open a public issue.

## Authentication and sessions

- Sign-in is Spotify OAuth only: Authorization Code with **PKCE (S256)** and a random `state`. State, verifier and destination are kept in a signed, httpOnly, 10-minute cookie; the callback verifies all three, so a login cannot be forced on a victim (login CSRF). Invalid states are recorded as security events.
- Sessions are opaque 256-bit random tokens. The database stores only their **SHA-256 hash**, so a database leak does not expose usable sessions.
- Cookies are `HttpOnly`, `SameSite=Lax`, `Secure` with the `__Host-` prefix on HTTPS.
- Lifetime: 30 days absolute (7 days for the owner), 7 days idle, renewed at most hourly. A new session is created at every sign-in (no session fixation). "Sign out everywhere" deletes every session of the account.
- The demo sign-in exists only in demo mode, which is refused when `VERCEL_ENV` is set or `APP_URL` is not a loopback address.

## Authorisation

- **Owner role:** granted only from server configuration (`OWNER_SPOTIFY_USER_IDS`), checked at each sign-in. There is no owner registration endpoint, no promotion UI, no hard-coded password.
- **Every page checks access itself** (`requirePageUser` / `requirePageOwner`); a layout's check never stands in, because layouts and pages render in parallel.
- **Every server action establishes the caller before any other asynchronous step**, then applies a rate limit and zod validation. `requireOwner` records denied attempts as `admin_denied` security events. Static tests hold both rules: `src/server/actions/guards.test.ts` (every exported action's first `await` is a guard) and `src/app/page-guards.test.ts` (every page checks access itself).
- **No insecure direct object references:** every playlist query is scoped by the caller's user id (`getOwnedPlaylist`); another user's id gives "not found".
- Admin actions write an audit-log entry for every change (who, what, before → after).

## Secrets and tokens

- Spotify access and refresh tokens are encrypted at rest with **AES-256-GCM** (`src/server/crypto.ts`): random IV, authentication tag, key id prefix. The key is `TOKEN_ENCRYPTION_KEY`; a deployment refuses to run without it.
- Tokens never reach the browser, logs, analytics or error messages. The logger (`src/server/log.ts`) redacts token-, secret-, cookie- and authorization-like keys; stored error contexts go through the same redaction, and admin views redact again before display.
- The Spotify client secret is used only server-side for token exchange and the app token.
- `invalid_grant` on refresh marks the connection revoked and pauses the user's automations with a "reconnect" message instead of retrying forever.
- Preview invite codes are stored only as SHA-256 hashes and shown once.
- `pnpm secrets:scan` (part of `pnpm verify` and CI) fails on credential-like content in any committable file.

### Key rotation

1. Generate a new key. Set `TOKEN_ENCRYPTION_KEY_PREVIOUS` to the old key and `TOKEN_ENCRYPTION_KEY` to the new one; redeploy.
2. Tokens are re-encrypted with the new key when next used (each refresh-token use rewrites them). After every active connection has refreshed (at most an hour of use per user; to be thorough, wait a week), remove `TOKEN_ENCRYPTION_KEY_PREVIOUS`.
3. Rotate `SESSION_SECRET` by replacing it: preview passes and in-flight OAuth flows become invalid (people re-enter their invite or restart sign-in); sessions are unaffected because they are random tokens, not signed values. Rotate `CRON_SECRET` in the host and the scheduler together.

## Browser-side protections

- **Content Security Policy** with a per-request nonce and `strict-dynamic` (`src/proxy.ts`, `src/lib/preview-policy.ts`): no inline script without the nonce, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self' https://accounts.spotify.com`, images only from self and Spotify's image CDNs. Every page renders per request so Next.js can apply the nonce.
- Headers (`next.config.ts`): `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, a restrictive `Permissions-Policy`, and HSTS on HTTPS. `X-Powered-By` is off.
- **CSRF:** server actions are protected by Next.js's Origin check; state-changing route handlers check `Origin` themselves (`assertSameOrigin`); cookies are `SameSite=Lax`.
- **Output:** React escapes all text. Links to Spotify are validated to `https://open.spotify.com`, images to Spotify's CDN origins (`src/lib/validation.ts`), so no `javascript:` URL can reach the page. CSV export neutralises spreadsheet formulas.

## Abuse controls

- Fixed-window rate limits in Postgres (`src/server/rate-limit.ts`): OAuth start 20/10 min per IP hash, invite redemption 10/15 min per IP hash, generation 30/10 min, search 120/min, mutations 120/min, admin actions 60/min, cron 30/min.
- Plan allowances (daily generations, replacements, imports; saved and automated playlist counts) are enforced on the server.
- Spotify calls go through one client that honours `Retry-After`, retries with backoff, caps calls per operation, and records usage per day.
- Request bodies for server actions are capped at 512 KB; playlists at 500 items; every string has a maximum length.

## Privacy by design

- IP addresses are stored only as keyed HMAC hashes, and only in security events and rate-limit keys.
- No email address, no payment data, no third-party analytics or advertising, no tracking cookies.
- Disconnecting Spotify deletes the user's playlists, versions, automations, feedback and tokens immediately; deleting the account cascades everywhere.
- Retention periods are enforced automatically (`src/server/retention.ts`).
- Spotify content is never sent to AI providers or used to train models; the engine is deterministic code.

## Database

- RLS is on for every table and Supabase's `anon`/`authenticated` roles have no grants: the Data API cannot read or write anything. The app connects with its own role.
- Queries go through Drizzle with bound parameters; the few raw SQL fragments use the `sql` template with parameters.
- Concurrency: optimistic version checks on playlist writes; a partial unique index allows one running refresh per playlist; `FOR UPDATE SKIP LOCKED` job leasing; atomic invite redemption.

## Open items

- Independent security review findings and their resolution: see PROJECT_STATUS.md.
- Not yet verified against the real Spotify API (token refresh, 429 handling, write paths).
- Inactive-account deletion is not automated yet.
- Dependency auditing runs in CI (`pnpm audit --prod`); no automated update bot is configured.
