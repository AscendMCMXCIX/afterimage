# Environment variables

All configuration is read on the server by `src/server/env.ts` and validated once. Secrets never reach the browser, logs or error messages. `/api/health` reports only the *names* of missing production settings.

- **Development:** copy `.env.example` to `.env.local` (git-ignored).
- **Production:** set the values in the hosting provider's encrypted environment settings (Vercel → Project → Settings → Environment Variables). Never put a value in a source file, a commit, an issue or a chat.

| Variable | Required | Purpose | Format and notes |
|---|---|---|---|
| `APP_URL` | Yes | The public origin. Used for redirects, cookie security (`__Host-` cookies and HSTS when it is `https`), the Origin check on route handlers, and the default Spotify redirect URI. | Local: `http://127.0.0.1:3000` (Spotify rejects `localhost`). Production: `https://…`, no trailing slash. |
| `DATABASE_URL` | Yes | Postgres connection. | Use the provider's pooled (transaction-mode) URL on serverless hosts; prepared statements are off for that reason (`src/server/db/index.ts`). Production only: the build migrates through the same URL (Supabase's port 6543 becomes the session pooler's 5432). Never give a preview deployment the production URL. |
| `SESSION_SECRET` | Production | Signs the preview pass and the OAuth state cookie. | At least 32 random characters. A fixed development fallback exists only off-deployment; a deployment refuses to start without it. |
| `TOKEN_ENCRYPTION_KEY` | Production | AES-256-GCM key for Spotify access and refresh tokens at rest. | 32 bytes, base64. Losing it means every user must reconnect Spotify. |
| `TOKEN_ENCRYPTION_KEY_PREVIOUS` | Only while rotating | Lets tokens written with the old key be read. They are re-encrypted with the current key on next use. | See SECURITY.md → Key rotation. |
| `SPOTIFY_CLIENT_ID` | For Spotify | Spotify app client id. | From the Spotify developer dashboard. |
| `SPOTIFY_CLIENT_SECRET` | For Spotify | Spotify app client secret. | Secret: set only in `.env.local` or the host's settings. |
| `SPOTIFY_REDIRECT_URI` | No | Overrides the callback URL. | Must match the dashboard entry exactly. Default `APP_URL/api/auth/callback/spotify`. Production doesn't set it since 9 December 2026: the default is the registered callback (docs/DEPLOYMENT.md, "Addresses"). |
| `OWNER_SPOTIFY_USER_IDS` | Production | Spotify user ids that get the owner role at sign-in. | Comma-separated. The only way to become owner; there is no registration or promotion endpoint. |
| `CRON_SECRET` | Production | Authorises the external scheduler's calls to `/api/cron/tick`. | At least 32 random characters, sent as `Authorization: Bearer …`. Shorter values are refused. Each production build copies it into Supabase Vault for `pg_cron` (`scripts/deploy-setup.ts`), so change it only in Vercel. |
| `PREVIEW_MODE` | No | `private`: invite-only access, `noindex` on every page. `open`: no gate. | Defaults to private on a deployment and open locally. Opening it is a launch decision for the owner. |
| `AFTERIMAGE_DEMO_MODE` | No | `1` turns on the local demo (fictional catalogue, simulated library, one-click demo sign-in). | Refused whenever `VERCEL_ENV` is set or `APP_URL` is not loopback, whatever the value. |
| `VERCEL_ENV` | Set by Vercel | Marks a deployment (`production`, `preview`). | Don't set it yourself. On any deployment the development fallbacks for `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` are refused, and the preview gate answers 503 until `SESSION_SECRET` is set. |
| `ANTHROPIC_API_KEY` | No | **Not used** since 7 December 2026: paid AI is off by policy (`src/server/ai-policy.ts`, docs/CHATGPT.md), whatever this is set to. | Don't set it; delete it if it was set (docs/OWNER_ACTIONS.md, item 46). |
| `CHATGPT_OAUTH_CLIENT_ID` | Only after OpenAI's approval | The Sign in with ChatGPT client ID (docs/CHATGPT.md). | From OpenAI's approval. With the next four, the integration becomes "configured, not yet verified", never "working" until a real request completes. |
| `CHATGPT_OAUTH_REDIRECT_URI` | With the client ID | The exact registered callback. | HTTPS only: `https://afterimage-playlists.vercel.app/api/auth/chatgpt/callback`. |
| `CHATGPT_OAUTH_CLIENT_SECRET` | Confidential clients only | Sent only in the token request's Basic header. | Secret: Vercel only, marked Sensitive. A public client has none. |
| `CHATGPT_OAUTH_SCOPES` | No | The scopes OpenAI's approval specifies. | Default: the published plan-usage scopes. |
| `CHATGPT_PLAN_USAGE_APPROVED` | With the client ID | `1` once OpenAI has confirmed plan usage for this client. | Anything else keeps Sign in with ChatGPT off. |
| `AFTERIMAGE_AI_MODEL` | No | Chooses the model for the AI reading. | One of `claude-opus-5-5` (default), `claude-sonnet-5-5`, `claude-haiku-5-5` (cheapest). Anything else is refused at start. |
| `TRUST_PROXY_HEADERS` | Only off Vercel | `1` makes the app believe `X-Real-IP` / `X-Forwarded-For` for per-IP rate limits. | Vercel sets these headers itself and is trusted automatically. Behind another host, set `1` only if its proxy overwrites them; otherwise every client shares one rate-limit bucket (safe, but stricter). |

## Generating secrets

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"  # SESSION_SECRET, CRON_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"     # TOKEN_ENCRYPTION_KEY
```

Use different values per environment (local, preview, production).

## Test-only variables

| Variable | Used by |
|---|---|
| `TEST_DATABASE_URL` | `pnpm test:db`; defaults to the local `afterimage_test` database. |
