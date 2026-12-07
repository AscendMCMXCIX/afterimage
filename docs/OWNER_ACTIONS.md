# Owner actions

A persistent checklist of what only the owner can do: account access, credentials, spending, legal acceptance and approvals. Tick items as they're done; the development notes in PROJECT_STATUS.md refer to these numbers.

## Urgent

- [ ] **1. Make the GitHub repository private.** It is currently **public** (github.com/AscendMCMXCIX/afterimage). The development environment cannot change repository settings (the request is refused), so: GitHub → the repository → Settings → General → Danger Zone → Change visibility → Private. Nothing secret has been committed (every push is scanned), but the code and docs are readable until this is done.

## To run the private preview

- [ ] **2. Create the Spotify app** at developer.spotify.com/dashboard. You accept Spotify's Developer Terms yourself; nobody can do this for you.
  - Redirect URIs: `http://127.0.0.1:3000/api/auth/callback/spotify` (local) and, once deployed, `https://<your-app>.vercel.app/api/auth/callback/spotify`.
  - APIs: Web API.
  - Under "User management", add each tester's Spotify account (Development Mode allows 5, including yours).
- [ ] **3. Keep the Client Secret out of chat, files and commits.** Put it only in `.env.local` on your computer (git-ignored) and in Vercel's environment settings. If a development session needs it to verify the integration, it will ask through the environment's secure credential form, never in the conversation.
- [ ] **4. Find your Spotify user id** (Spotify → Profile → ⋯ → Copy link to profile: the part after `/user/`) for `OWNER_SPOTIFY_USER_IDS`.
- [ ] **5. Create a Supabase project** (Free plan, no card). Copy the pooled connection string. Run the migrations (docs/DEPLOYMENT.md, step 3).
- [ ] **6. Create the Vercel project** (Hobby, free) from the private repository and set the environment variables (docs/ENVIRONMENT.md). Generate secrets locally with `openssl rand -base64 32`.
- [ ] **7. Set up the scheduler** (docs/DEPLOYMENT.md, "Scheduler"): pg_cron + pg_net, with the cron secret in Supabase Vault.
- [ ] **8. Create invite codes** for yourself and testers (`pnpm preview:invite --label "Name"`) and send them privately.

## Verify the Spotify integration

The real integration is written but unverified. With the app configured, check (or let a development session check, after adding the needed network access and credentials through the environment settings):

- [ ] **9.** Sign in with Spotify (owner account): profile, owner role.
- [ ] **10.** Search and generate a playlist in a few genres you know; judge the quality honestly.
- [ ] **11.** Save and sync to Spotify (new playlist), edit it in Spotify, then sync again: AFTERIMAGE should detect the external change.
- [ ] **12.** Import one of your playlists; try the three modes; save as new.
- [ ] **13.** Turn on automation, "refresh now", then wait for a scheduled refresh.
- [ ] **14.** Revoke AFTERIMAGE's access in your Spotify account settings: automations should pause with "Reconnect Spotify".
- [ ] **15.** A tester (non-owner) account: no access to `/admin`.

## Legal and business (before any public launch)

- [ ] **16. Trademark search.** An EUIPO mark "AFTERIMAGE" (018562970, class 9, held by Aurogon) exists; class 9 covers software. Have a trademark attorney check Australia (IP Australia), the US (USPTO), the EU and the UK before investing in the name.
- [ ] **17. Legal review** of the drafts in `src/app/legal/` (Terms, Privacy, Cookies, Acceptable Use, Subscription, Attribution, Data). They are drafts, not reviewed by a lawyer; placeholders are marked.
- [ ] **18. Legal entity and contact details** for the Terms and Privacy Policy (and a privacy contact address).
- [ ] **19. EU/UK representatives** (GDPR Article 27) if the service will be offered to people there.
- [ ] **20. Spotify commercial use.** Development Mode is non-commercial; extended quota is for organisations. Selling Pro needs Spotify's permission first.
- [ ] **21. Hosting for commercial use.** Vercel Hobby is non-commercial: Vercel Pro before charging (cost in docs/COSTS.md).
- [ ] **22. Tax and payments** (GST registration, Stripe account) before Pro is sold.
- [ ] **23. Approve the public launch** explicitly, once 16–22 are settled.

## Approvals needed before any spending

None requested yet. Anything in docs/COSTS.md's "launch stack" (Vercel Pro, Supabase Pro, a domain) needs your explicit approval first.
