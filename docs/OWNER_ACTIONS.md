# Owner actions

A persistent checklist of what only the owner can do: account access, credentials, spending, legal acceptance and approvals. Tick items as they're done; the development notes in PROJECT_STATUS.md refer to these numbers.

## Urgent

- [x] **1. Repository visibility: public, by the owner's decision (7 December 2026).** So the code, its history, CI logs and artifacts are readable by anyone. Never commit a secret or personal data; every push is secret-scanned, CI prints counts and anonymous labels only, and the deployment's settings live only in Vercel and Supabase.

## To run the private preview (all doable from an iPhone, in Safari)

The detailed steps are in docs/DEPLOYMENT.md, "First deployment". Migrations, the scheduler and the generated secrets are handled by the build and the development session; these are the parts that need you.

- [ ] **2. Spotify Premium on the app owner's account.** Since February 2026 a Development Mode app works only while the Spotify account that owns it has Premium (Spotify's February 2026 migration guide); testers don't need it. Up to 5 users per app.
- [ ] **2a. Use the Spotify app you already have** (developer.spotify.com/dashboard). Settings → Edit:
  - Redirect URIs: add `https://afterimage-phi.vercel.app/api/auth/callback/spotify`. Keep `http://127.0.0.1:3000/api/auth/callback/spotify` if it's there.
  - APIs used: Web API.
  - User Management: your own Spotify account, then each tester (Development Mode allows 5 people, you included).
- [ ] **3. Keep the Client Secret out of chat, files and commits.** It goes only into Vercel → the project → Settings → Environment Variables, as `SPOTIFY_CLIENT_SECRET`, marked Sensitive, for Production. A development session never needs to see it.
- [ ] **4. Your Spotify username** (spotify.com/account → Edit profile → Username) goes into Vercel as `OWNER_SPOTIFY_USER_IDS`, beside `SPOTIFY_CLIENT_ID`.
- [x] **5. Supabase** (Free plan, no card; done 7 December 2026, project in Tokyo): sign in with GitHub and generate an access token for the session's secure form (or create the project yourself). Revoke the token after the deployment works.
- [x] **6. Vercel** (done 7 December 2026; the session set `DATABASE_URL`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET` and `APP_URL`): the `afterimage` project already exists, in the account that hosts UNIIVERSE (free allowances are shared: watch Vercel → Usage). Create a 7-day token for the session's secure form so it can set the generated secrets; revoke it straight after, since a Hobby token reaches every project on the account.
- [ ] **7. Deploy:** merge pull request #1 yourself once CI is green (Hobby deploys only commits you authored, and the merge is yours), then check `/api/health`.
- [ ] **8. Sign in** from the preview page ("Sign in with Spotify"), then invite testers from Owner → Invites and send each code privately.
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
- [ ] **17. Legal review** of the drafts in `src/app/legal/` (Terms, Privacy, Cookies, Acceptable Use, Attribution, Data). They are drafts, not reviewed by a lawyer; placeholders are marked.
- [ ] **18. Legal entity and contact details** for the Terms and Privacy Policy (and a privacy contact address).
- [ ] **19. EU/UK representatives** (GDPR Article 27) if the service will be offered to people there.
- [ ] **20. Spotify access for a public launch.** Development Mode is non-commercial and limited to 5 users; extended quota is for organisations. A public launch needs Spotify's approval first.
- [ ] **21. Hosting for a public launch.** Vercel Hobby is for personal, non-commercial use: confirm a public launch fits it, or move to Vercel Pro (cost in docs/COSTS.md).
- [ ] **22. Approve the public launch** explicitly, once 16–21 are settled.

AFTERIMAGE is free with no paid tiers (owner's decision, 7 December 2026), so no payment provider, billing or tax registration for sales is needed.

## Approvals needed before any spending

None requested yet. Anything in docs/COSTS.md's "launch stack" (Vercel Pro, Supabase Pro, a domain) needs your explicit approval first.
