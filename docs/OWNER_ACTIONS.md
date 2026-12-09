# Owner actions

A persistent checklist of what only the owner can do: account access, credentials, spending, legal acceptance and approvals. Tick items as they're done; the development notes in PROJECT_STATUS.md refer to these numbers.

## Urgent

- [x] **1. Repository visibility: public, by the owner's decision (7 December 2026).** So the code, its history, CI logs and artifacts are readable by anyone. Never commit a secret or personal data; every push is secret-scanned, CI prints counts and anonymous labels only, and the deployment's settings live only in Vercel and Supabase.

## To run the private preview (all doable from an iPhone, in Safari)

The detailed steps are in docs/DEPLOYMENT.md, "First deployment". Migrations, the scheduler and the generated secrets are handled by the build and the development session; these are the parts that need you.

- [ ] **2. Spotify Premium on the app owner's account.** Since February 2026 a Development Mode app works only while the Spotify account that owns it has Premium (Spotify's February 2026 migration guide); testers don't need it. Up to 5 users per app.
- [ ] **2a. Use the Spotify app you already have** (developer.spotify.com/dashboard). Settings → Edit:
  - Redirect URIs: `https://afterimage-playlists.vercel.app/api/auth/callback/spotify` (added 9 December 2026, action 48: the one sign-in uses). The first address's callback, `https://afterimage-phi.vercel.app/api/auth/callback/spotify`, is no longer used and can be removed. Keep `http://127.0.0.1:3000/api/auth/callback/spotify` if it's there.
  - APIs used: Web API.
  - User Management: your own Spotify account, then each tester (Development Mode allows 5 people, you included).
- [ ] **3. Keep the Client Secret out of chat, files and commits.** It goes only into Vercel → the project → Settings → Environment Variables, as `SPOTIFY_CLIENT_SECRET`, marked Sensitive, for Production. A development session never needs to see it.
- [ ] **4. Your Spotify username** (spotify.com/account → Edit profile → Username) goes into Vercel as `OWNER_SPOTIFY_USER_IDS`, beside `SPOTIFY_CLIENT_ID`.
- [x] **5. Supabase** (Free plan, no card; done 7 December 2026 in Tokyo; replaced 8 December 2026 by a project in Sydney): sign in with GitHub and generate an access token for the session's secure form (or create the project yourself). Revoke the token after the deployment works.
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

## Curation engine v2 (added 7 December 2026)

The new engine (docs/CURATION_ENGINE.md) is built and tested but **switched off**. Nothing below costs money unless the item says so. Each item says what it is, why, whether it is mandatory, what it blocks, where and how, and what it costs. Drafts of the letters are in docs/legal/ENQUIRY_DRAFTS.md.

### Required immediately

- [ ] **23. Decide whether the original engine (v1) stays on during the private preview.** *Mandatory decision; blocks nothing technical.*
  - **Why:** in our reading of Spotify's Developer Policy (III.13: Spotify Content may not be analysed "for any purpose"), v1's ranking by Spotify artist genres and track titles is analysis of Spotify Content. It has run since the first deployment. v2 does not do this (docs/research/CURATION_COMPLIANCE_RESEARCH.md §1h).
  - **Options:**
    - (a) Leave v1 on for the 5-person preview until Spotify answers item 27.
    - (b) Switch v2 on (item 24), which stops v1 for new playlists and refreshes of v2 playlists. Older v1 playlists keep refreshing with v1 until rebuilt.
    - (c) Turn automation off (Owner → Settings → Features) until Spotify answers.
  - **Recommendation:** (b) once item 24's check passes. Until then (a), with the risk understood.
  - **Where:** Owner → Settings → Features. No credentials, no cost.
- [ ] **24. Switch on "Curation engine v2" for the private preview, after the deployment carrying migration 0006 is live.** *Optional, recommended.*
  - **Blocks:** real-data quality checks and items 25–26.
  - **Steps:**
    1. Merge and deploy this branch (item 7's process; the build applies migration 0006: three new tables, nothing changed in existing ones).
    2. Owner → Settings → Features → "Curation engine v2" on.
    3. Create a playlist from an artist found through the MusicBrainz search and a few words; check the notes under "How this playlist was made".
    4. Refresh it (Refresh tab → Smart refresh).
  - **Verify:**
    - the notes name MusicBrainz;
    - tracks fit the request;
    - "not for me" adds an entry under Account → Music profile.
  - **Rollback:** switch it off. Playlists made by v2 keep their tracks, and refreshes of them stop using v2 (their stored v2 request is kept for when it is switched on again).
  - **Security:** v2 sends MusicBrainz and ListenBrainz the artist names searched and the recording IDs considered, from the server, with no user identifiers.
  - **Cost:** none. Both services are free, at one request a second.
- [ ] **25. Check v2's playlists honestly on real data.** *Mandatory before relying on v2.* The comparison (docs/research/ENGINE_COMPARISON.md) used fictional demo data only. Try genres you know, a "no …" request, an era, a "winds down" request and a refresh, and note where it falls short. A development session can run the same checks once v2 is on.

### Before private testing with friends

- [x] **26. Superseded on 7 December 2026: don't do this.** AFTERIMAGE now uses no paid AI APIs (docs/CHATGPT.md); the AI request reading below is switched off in the code whatever the key or switch says. Kept for the record. ~~Optional: AI request reading.~~ *Optional; off by default; the engine works fully without it.* An AI model (Anthropic's Claude) helps read requests the built-in parser can't fully understand. It receives only the words typed into AFTERIMAGE, never Spotify data, and can't set years, exclusions or artists.
  - **Account:** an Anthropic Console account (console.anthropic.com). This is a business agreement under Anthropic's Commercial Terms. Accepting them is yours to do; the session will not accept them.
  - **Steps:**
    1. Console → Settings → Billing: add credit.
    2. Console → Settings → Limits: set a monthly spend limit, for example US$5.
    3. Console → API keys → Create key.
    4. Put the key in Vercel → Settings → Environment Variables as `ANTHROPIC_API_KEY`, marked Sensitive, Production only.
    5. Owner → Settings → Features: "AI request reading" on, and an "AI daily spending limit" (default US$0.50, at most US$20).
    6. Optionally set `AFTERIMAGE_AI_MODEL` to `claude-haiku-5-5` (about 40 times cheaper) or `claude-sonnet-5-5`.
  - **Cost:** paid by usage.
    - About US$0.013 per AI call on the default model (Claude Opus 5.5, US$4 / US$20 per million input / output tokens), or about US$0.0003 on Haiku 5.5.
    - It is called only when the parser leaves words it doesn't know, or finds no style or mood.
    - The database caps spending per UTC day at your limit; at US$0.50 that is about 40 calls on the default model.
  - **Data:** Anthropic does not train on API content (Commercial Terms §B). Prompts on the default model are not retained by default (Anthropic's data-retention page; retention applies to the Fable and Mythos families). The privacy policy already names Anthropic.
  - **Verify:** create a playlist from an unusual request, then check Owner → Settings → Features, which shows today's AI spend and calls.
  - **Security:** if the key leaks, revoke it in the Console. The daily limit and the Console's spend limit cap the damage.
- [ ] **27. Send the Spotify clarification enquiry** (draft in docs/legal/ENQUIRY_DRAFTS.md, "Spotify"). *Mandatory before a public launch; recommended now.*
  - **Where:** developer.spotify.com → Support, or the developer community forum. We found no published route to written approval for small apps, so a reply may not come.
  - **Blocks:**
    - any decision to keep v1;
    - the per-playlist track-to-recording map that v2 stores;
    - automated refresh at scale.
  - Until Spotify answers, the features in question stay as they are: v1 is the owner's decision (item 23), and v2 keeps only the minimum.
- [ ] **28. Spotify User Management for each friend** (developer dashboard → your app → User Management). Up to 5 people, you included. Their Spotify account email is needed there, and only there.

### Before public launch

- [ ] **29. A written answer from Spotify** to item 27, and extended quota (item 20). Development Mode is for up to 5 users, and the Developer Policy ties wider use to Spotify's approval.
- [ ] **30. MetaBrainz licence for commercial use, or confirmation that AFTERIMAGE is non-commercial** (draft enquiry in docs/legal/ENQUIRY_DRAFTS.md, "MetaBrainz").
  - **Why:** MusicBrainz genre tags are CC BY-NC-SA 3.0. AFTERIMAGE is free with no ads, which our reading treats as non-commercial. A public service, or any revenue, needs MetaBrainz's view, and a commercial licence if they consider it commercial.
  - **Where:** metabrainz.org/contact, or their supporter sign-up (metabrainz.org/supporters).
  - **Cost:** free for non-commercial use. MetaBrainz asks commercial users to support them at a tier they agree.
- [ ] **31. Legal advice on the items listed in docs/research/CURATION_COMPLIANCE_RESEARCH.md, "Needs legal advice":**
  - CC BY-NC-SA "non-commercial" for a free public app;
  - the Privacy Act and the new automated-decision transparency rules (APP 1.7–1.9). Commentary says these apply from 10 December 2026, but the commencement wasn't checked;
  - the end-user terms Spotify requires;
  - relying on our reading of Spotify's terms without written permission.
- [ ] **32. Confirm each provider's data-transfer mechanism** in the privacy policy (Vercel, Supabase, MetaBrainz, Anthropic if item 26 is used).

### Before monetisation

AFTERIMAGE is free with no tiers or ads (owner's decision). If that ever changes:
- [ ] **33.** Spotify's commercial terms apply first: in Development Mode, commercial use is not allowed.
- [ ] **34.** A MetaBrainz commercial licence (item 30).
- [ ] **35.** Anthropic usage becomes a business cost: review the model choice.

### Optional

- [ ] **36. GetSongBPM** (getsongbpm.com/api): a free API key gives verified tempo and key for some songs. It requires a visible backlink. The terms are unverified, and v2 is not wired to it yet; tempo and key stay "unknown" until a verified source exists. Not needed for v2 to work.
- [ ] **37. Support MetaBrainz** (metabrainz.org/supporters) if AFTERIMAGE relies on their data. Optional for non-commercial use.

## Responsiveness and reliability (added 7 December 2026)

Nothing here needs a credential or money. Details in docs/RESPONSIVENESS.md.

- [ ] **38. Approve the merge of pull request #1** once CI is green. It includes migrations 0007 and 0008 (two new tables, nothing existing changes), applied by the build. Rollback is redeploying the previous version from Vercel.
- [ ] **39. Check that Fluid compute is on** (Vercel → the project → Settings → Functions → Fluid Compute; it is the default for projects created since 2025). Playlist generation now uses the platform's default time limit, which with Fluid compute is 300 seconds on Hobby and without it only 10. Leave it on; it costs nothing on Hobby.
- [ ] **40. After the deployment, open Owner → Diagnostics** once you've used the app a little: requests should be counted there. It is owner-only and shows anonymous counts.

## ChatGPT (added 7 December 2026)

ChatGPT, on your own ChatGPT Plus plan, is AFTERIMAGE's only creative AI. Details in docs/CHATGPT.md. The copy-and-paste handoff needs nothing from you. Sign in with ChatGPT, where AFTERIMAGE asks ChatGPT directly, needs OpenAI's approval, because AFTERIMAGE is a hosted website, not an app on your own computer. None of these steps costs money; don't add a payment method anywhere.

- [ ] **41. Try the handoff on your iPhone** after the merge: Create → Use ChatGPT instead → Share → ChatGPT, then paste the answer and Build. This is also the first check of the matching against real Spotify search.
- [ ] **42. Submit OpenAI's Sign in with ChatGPT interest form** (openai.com/form/sign-in-with-chatgpt-interest, from Safari). Say it is a personal, non-commercial, single-user website hosted on Vercel that wants ChatGPT plan usage for its owner's own ChatGPT Plus account. Read and accept any terms yourself; the session won't accept them for you. Then wait for OpenAI's answer: there is no other authorized way for a hosted site.
- [ ] **43. Only if OpenAI approves:** follow their instructions to create (free) or use an OpenAI Platform organization and register an OAuth app (platform.openai.com → OAuth apps, if they enable it). Prefer a **public** client. Callback, exactly: `https://afterimage-playlists.vercel.app/api/auth/chatgpt/callback`. Don't buy API credits or add billing: plan usage needs neither.
- [ ] **44. Then set the variables in Vercel** (Settings → Environment Variables, Production): `CHATGPT_OAUTH_CLIENT_ID`, `CHATGPT_OAUTH_REDIRECT_URI` (the callback above), `CHATGPT_OAUTH_SCOPES` if OpenAI names specific scopes, `CHATGPT_OAUTH_CLIENT_SECRET` only for a confidential client (marked Sensitive), and `CHATGPT_PLAN_USAGE_APPROVED=1`. Never paste any of them into a chat, a file or a commit.
- [ ] **45. Ask a session to finish the connection** (docs/CHATGPT.md, "Still to build after approval"): sign-in routes, encrypted token storage with a migration, the model picker and "Make with ChatGPT". It isn't working until a real request on the deployed site completes. The privacy policy is updated before it is switched on.
- [ ] **46. Optional tidy-up:** if `ANTHROPIC_API_KEY` was ever added in Vercel, delete it. It is never used.

## Reliability, Phase 2 (added 8 December 2026)

Nothing here needs a credential or money. Details in docs/RELIABILITY.md.

- [ ] **47. Run the owner acceptance test** (docs/OWNER_ACCEPTANCE.md) on your iPhone once the release is deployed. It takes about 30 minutes in one sitting. It writes only to one new playlist that the test itself creates, "AFTERIMAGE test". When you're done, send back "all as expected", or the step numbers that weren't. Part done: the session of 8 December (23:41–23:53 UTC) covered sign-in, importing, one generation and one new playlist saved to Spotify; production's records show nothing from steps 3.2, 4, 5 as written (the 10-hour "AFTERIMAGE test"), 6, 7 and 8 (docs/RELIABILITY.md, "Production verification").
- [x] **48. Finish the move to https://afterimage-playlists.vercel.app** Done 9 December 2026: the callback is registered and `SPOTIFY_REDIRECT_URI` deleted. (docs/DEPLOYMENT.md, "Addresses"). In the Spotify app (developer.spotify.com/dashboard → Settings → Edit → Redirect URIs), add `https://afterimage-playlists.vercel.app/api/auth/callback/spotify` and save. Then ask a session to delete `SPOTIFY_REDIRECT_URI` in Vercel and redeploy, or do it yourself (Settings → Environment Variables). If a pull request from the development branch is open and green, merging it after deleting the variable is that redeploy. Until then, keep the old address and its redirect: sign-in returns through it.
- [ ] **49. Close the session's access once you're done with it.** Revoke the Supabase access token (supabase.com → Account → Access Tokens) and the Vercel token (Vercel → Account Settings → Tokens). The Vercel token reaches every project on the account, UNIIVERSE included. Also retire the Sydney project's legacy JWT secret, which appeared in a development session's output on 8 December: Supabase → Settings → JWT Keys, rotate the legacy JWT secret (or, after moving to the new signing keys, revoke it); then Settings → API Keys, disable or regenerate the legacy `anon` and `service_role` keys. New API keys alone don't stop the old secret signing tokens. AFTERIMAGE uses none of them (it connects with `DATABASE_URL`), so rotating changes nothing for the app. A later session that should manage the deployment needs a new token, given through its secure form.

## Approvals needed before any spending

None requested. AFTERIMAGE uses no paid AI APIs (`src/server/ai-policy.ts`). Anything in docs/COSTS.md's "launch stack" (Vercel Pro, Supabase Pro, a domain) needs your explicit approval first.
