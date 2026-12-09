# Deployment

AFTERIMAGE is deployed privately at https://afterimage-playlists.vercel.app on free tiers (the owner added that address on 8 December 2026 and made https://afterimage-phi.vercel.app forward to it; see "Addresses" below) (each step that needs the owner's accounts is in docs/OWNER_ACTIONS.md). Public launch needs the owner's explicit approval and the launch blockers in docs/COMPLIANCE.md resolved first.

## Target

| Part | Service | Plan | Notes |
|---|---|---|---|
| App | Vercel | Hobby (free) | Hobby is for personal, non-commercial use: fine for a private preview; check its terms before a public launch. Functions run in Sydney (`syd1`, `vercel.json`), beside the database. |
| Database | Supabase Postgres | Free | Use the pooled (Supavisor, transaction mode) connection string; the app disables prepared statements for it. Free projects pause after a week without activity. |
| Scheduler | Supabase `pg_cron` + `pg_net` | included | Checks every 5 minutes and calls the tick when work is due, and hourly. Fallback: a Cloudflare Workers cron trigger (free). |
| Domain | `*.vercel.app` | free | A custom domain is optional and costs money: not without approval. |

Vercel's own cron runs at most once a day on Hobby, and GitHub Actions schedules are delayed or dropped under load and bill Actions minutes, so neither is used for refreshes.

## Environments

| Environment | Where | Data | Spotify |
|---|---|---|---|
| Local | `pnpm dev` on 127.0.0.1:3000 | local Postgres | demo mode, or a Spotify app with the loopback redirect URI |
| Preview | Vercel preview deployments | a separate Supabase project (recommended) or none | a second Spotify app, or none |
| Production | Vercel production (`main`) | the production Supabase project | the production Spotify app, HTTPS redirect URI |

Demo mode is refused on every deployment.

## First deployment

Written so the owner can do their part from an iPhone, in Safari, with nothing installed. Every step that needs the owner is also in docs/OWNER_ACTIONS.md.

What happens on each production build (`pnpm vercel-build`, `scripts/deploy-setup.ts`), so nobody runs anything by hand:
- pending migrations are applied, under an advisory lock, through Supabase's session pooler (the build switches port 6543 to 5432 itself);
- the scheduler is set up or brought up to date: `pg_cron` and `pg_net`, the cron secret in Supabase Vault, and the `afterimage-tick` job. Every 5 minutes it checks in the database whether anything is due and calls `/api/cron/tick` only then, and once an hour for housekeeping. An idle preview wakes the app about 24 times a day instead of 288, which matters because Vercel Hobby's Active CPU allowance is shared by every project on the account;
- a failed migration stops the deployment, and the previous one keeps serving. A failed scheduler step only warns; the owner dashboard then shows that the scheduler is quiet.

Preview deployments skip both steps and must not be given the production `DATABASE_URL`.

### The owner's steps

1. **GitHub:** the repository is public by the owner's decision (owner action 1), so every setting below lives only in Vercel and Supabase.
2. **Supabase** (supabase.com, sign in with GitHub, Free plan, no card). Either:
   - **Done this way (8 December 2026, Sydney):** the owner created the project (`husfqmyjayemgqyprnqd`, Sydney, `ap-southeast-2`) and an access token for the session's secure form; the first project (Tokyo, 7 December) was deleted and its data with it. The session set a new generated database password that nobody saw and wrote `DATABASE_URL` (transaction pooler) straight into Vercel. Revoke the token once the deployment works.
   - **By hand:** New project, region near the users, "Generate a password". Then Connect → "Transaction pooler" connection string, with the password in place of `[YOUR-PASSWORD]`, becomes `DATABASE_URL` in Vercel (step 4).
3. **Vercel.** A project named `afterimage` already exists, connected to this repository, in the Vercel account that also hosts UNIIVERSE. Two things follow:
   - Vercel Hobby's free allowances (Active CPU above all) are shared by every project on the account. AFTERIMAGE is built to use little (the scheduler calls only when work is due), and the owner can watch Vercel → Usage. If UNIIVERSE ever needs the whole allowance, pause AFTERIMAGE (Project → Settings → pause) or move it to its own account.
   - The project was created with the framework preset "Other", so its first builds looked for a static `public` folder and failed. `vercel.json` now says `nextjs`, and the functions run in Sydney (`syd1`) beside the Supabase project in `ap-southeast-2`.
   For the session to set the secrets, create a token: Account Settings → Tokens → Create, scope the Hobby team, expiry 7 days, and give it through the session's secure form. It sets `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY` and `CRON_SECRET` (generated, never shown) and `APP_URL` as *sensitive* Production variables on the `afterimage` project only. A Hobby token reaches every project on the account, so revoke it as soon as this is done.
4. **Spotify** (developer.spotify.com/dashboard, the app you already have, Settings → Edit):
   - Redirect URIs: add `https://<your-app>.vercel.app/api/auth/callback/spotify`, exactly (the session gives you the address). Keep the loopback one if it is there.
   - "APIs used": Web API ticked.
   - User Management: your own Spotify account (name and the email it uses), and later each tester's.
   - Then in Vercel → the project → Settings → Environment Variables, add for **Production**, each marked *Sensitive*:
     `SPOTIFY_CLIENT_ID` (Basic Information → Client ID), `SPOTIFY_CLIENT_SECRET` ("View client secret"; copy it straight across and paste it nowhere else), and `OWNER_SPOTIFY_USER_IDS` (your Spotify username: spotify.com/account → Edit profile → Username, or the part after `/user/` in your profile link).
5. **Deploy:** production follows `main`. Merge the pull request on GitHub once CI is green (the GitHub app on the iPhone can do it: the pull request → Merge). Open `https://<your-app>.vercel.app/api/health`: `ok: true` and `missingSettings: []`.
6. **Sign in** on the iPhone: open the address, tap "Sign in with Spotify" on the preview page, tick the 16+ box, Continue. Your account is the owner because its Spotify id is in `OWNER_SPOTIFY_USER_IDS`. Owner → Overview should show the scheduler calling within 5 minutes.
7. **Invite testers:** Owner → Invites → create a code per person, send it privately, and add their Spotify account under User Management (Development Mode allows 5 people, you included).
8. **Add to Home Screen** (Safari → Share → Add to Home Screen) if you want it as an app icon.

### Without the tokens

Everything above also works by hand. Generate each secret on any computer and paste it only into Vercel's settings:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"  # SESSION_SECRET, CRON_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"     # TOKEN_ENCRYPTION_KEY
```

The tokens exist so that the owner, on a phone, never has to handle these values.

## Health and monitoring

- `/api/health`: database reachability, missing settings, demo/preview mode, deployed commit. Returns 503 when not ready.
- Owner dashboard: Overview (health, jobs, errors), Jobs (failed and dead jobs, retry), Errors (redacted), Security events, Usage and Spotify API calls.
- No paid monitoring. Vercel's free logs show request errors; the app's logger never writes tokens or secrets.

## Backups

Supabase Free keeps no downloadable backups, so take them yourself:

```sh
# Requires the Supabase CLI or pg_dump 15+. Use the direct (not pooled) connection string.
supabase db dump --db-url "$DATABASE_URL" -f backup-schema.sql
supabase db dump --db-url "$DATABASE_URL" --data-only -f backup-data.sql
```

Do this weekly and before every migration. Backups contain encrypted tokens and user data: store them encrypted and outside the repository. Restoring needs the same `TOKEN_ENCRYPTION_KEY` for tokens to be readable (otherwise users simply reconnect Spotify). Supabase Pro (US$25/month) adds daily backups: not without approval.

## Releases and rollback

- `main` is production. Work on branches; CI (`.github/workflows/ci.yml`) runs verify, the database tests and the build on pull requests.
- **Rollback:** Vercel → Deployments → the previous production deployment → "Instant Rollback". Code rolls back in seconds. Never to a2da98b or older: Supabase refuses connections without TLS since 8 December 2026, and only 79fe237 and later use it (docs/SECURITY.md, "Database").
- **Pages left open across a deployment:** each build carries its commit (`NEXT_PUBLIC_BUILD_VERSION`, the `x-afterimage-version` header on `/api/ping`). A page from an older build whose action the new server no longer has shows "AFTERIMAGE was updated" with Reload, instead of a connection error, and a page coming back from the background after five minutes offers to reload when a new version is live. Nothing typed is lost: unsaved edits are kept in the tab.
- **After a production deploy:** `/api/health` shows the deployed commit; check it matches, then load the public pages and Admin → Errors (docs/STABILITY.md, "Checking a deployment").
- **Migrations** are forward-only and should be additive (new columns nullable or defaulted, no drops in the same release that stops using them), so that rolling back the code never meets an incompatible schema. Take a backup before any migration.
- **Emergency switches** (Owner → Settings): turn off automation globally, close new accounts, turn off guest mode, or show a maintenance message, without a deploy.

## Going public (not now)

Requires the owner's explicit approval, plus: Spotify extended quota (organisations only), legal review, a legal entity, a hosting plan whose terms fit a public launch (for example Vercel Pro), `PREVIEW_MODE=open`, removing `noindex`, and a custom domain. See COMPLIANCE.md and COSTS.md.

## Addresses

Since 8 December 2026 the production address is https://afterimage-playlists.vercel.app. The first address, https://afterimage-phi.vercel.app, forwards every request to it (a 307 redirect set in Vercel → the project → Domains).

- **`APP_URL` is the new address.** The scheduler's job calls `APP_URL/api/cron/tick`. When it still called the old address, the redirect dropped its `Authorization` header, which curl (pg_net) doesn't send to another host, and the 12:00 UTC call was refused (401). The next build rescheduled the job.
- **Sign-in moves to the new address.** Until 9 December 2026 `SPOTIFY_REDIRECT_URI` named the old address's callback, the only one registered with Spotify, and the redirect forwarded Spotify's answer to the new address, where the sign-in cookie is. On 9 December the owner added `https://afterimage-playlists.vercel.app/api/auth/callback/spotify` to the Spotify app and the variable was deleted (owner action 48), so the callback is `APP_URL/api/auth/callback/spotify` from the first release built after that (be80f3c, 9 December, 00:38 UTC). Keep the old callback registered until a sign-in has come back through the new one (a rollback to a deployment built before 9 December would still send it), and keep the old address and its redirect anyway: links and Home Screen apps added from it still go through it.
- **Sessions are per address.** A sign-in on the old address doesn't carry over. Add the Home Screen app again from the new address.
