# Deployment

Nothing is deployed yet. This is the plan for a **private** deployment on free tiers, for the owner to carry out (each step that needs an account is in docs/OWNER_ACTIONS.md). Public launch needs the owner's explicit approval and the launch blockers in docs/COMPLIANCE.md resolved first.

## Target

| Part | Service | Plan | Notes |
|---|---|---|---|
| App | Vercel | Hobby (free) | Hobby is for non-commercial use: fine for a private preview, not for selling Pro. |
| Database | Supabase Postgres | Free | Use the pooled (Supavisor, transaction mode) connection string; the app disables prepared statements for it. Free projects pause after a week without activity. |
| Scheduler | Supabase `pg_cron` + `pg_net` | included | Calls the tick every 5 minutes. Fallback: a Cloudflare Workers cron trigger (free). |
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

1. **Spotify app** (developer.spotify.com): create the app, accept Spotify's terms yourself, add the redirect URI `https://<your-app>.vercel.app/api/auth/callback/spotify` (HTTPS is required for non-loopback addresses), and add up to 5 users under "User management" (Development Mode).
2. **Supabase:** create a project in the region closest to the users (for example Sydney). Copy the pooled connection string.
3. **Migrate:** from your computer, `DATABASE_URL="<pooled or direct url>" pnpm db:migrate`. Migration 0001 turns on RLS and removes the Data API roles' access.
4. **Vercel:** import the private GitHub repository. Framework: Next.js. Set the environment variables from docs/ENVIRONMENT.md for Production (generate the secrets locally, for example `openssl rand -base64 32`, and paste them only into Vercel's settings):
   `APP_URL`, `DATABASE_URL`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `OWNER_SPOTIFY_USER_IDS`, `CRON_SECRET`. Leave `PREVIEW_MODE` unset (private by default).
5. **Deploy**, then open `/api/health`: it must answer `ok: true` with `missingSettings: []`. It lists only the names of missing settings, never values.
6. **Invite yourself:** `DATABASE_URL=… pnpm preview:invite --label "Owner"` prints a one-time code; redeem it at `/preview`, then sign in with Spotify. Your account becomes owner because its Spotify id is in `OWNER_SPOTIFY_USER_IDS`.
7. **Scheduler** (below), then check Owner → Jobs after the next 5-minute mark.

## Scheduler (Supabase pg_cron + pg_net)

In the Supabase dashboard, enable the `pg_cron` and `pg_net` extensions, store the cron secret in Vault, and schedule the call. Run this in the SQL editor, replacing the two placeholders (the secret goes into Vault, the database's secrets manager, never into the repository):

```sql
select vault.create_secret('<CRON_SECRET>', 'afterimage_cron_secret');

select cron.schedule(
  'afterimage-tick',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://<your-app>.vercel.app/api/cron/tick',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'afterimage_cron_secret'),
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 60000
  );
  $$
);
```

Check it: `select * from cron.job_run_details order by start_time desc limit 5;` and `select status_code, created from net._http_response order by created desc limit 5;` (200 expected; 401 means the secret doesn't match).

**Fallback (Cloudflare Workers, free):** a Worker with a `*/5 * * * *` cron trigger that `fetch`es the same URL with the same header, the secret stored as a Worker secret (`wrangler secret put CRON_SECRET`).

Rotating `CRON_SECRET`: update Vault (`select vault.update_secret(...)`) and Vercel together, then redeploy.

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
- **Rollback:** Vercel → Deployments → the previous production deployment → "Instant Rollback". Code rolls back in seconds.
- **Migrations** are forward-only and should be additive (new columns nullable or defaulted, no drops in the same release that stops using them), so that rolling back the code never meets an incompatible schema. Take a backup before any migration.
- **Emergency switches** (Owner → Settings): turn off automation globally, close new accounts, turn off guest mode, or show a maintenance message, without a deploy.

## Going public (not now)

Requires the owner's explicit approval, plus: Spotify extended quota (organisations only), legal review, a legal entity, a commercial hosting plan (Vercel Pro), `PREVIEW_MODE=open`, removing `noindex`, and a custom domain. See COMPLIANCE.md and COSTS.md.
