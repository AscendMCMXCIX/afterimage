# Costs

**Now: US$0.** Nothing has been bought and no paid service or usage-based billing is active. Prices below are list prices as last known, before any purchase; check each provider's current pricing page first. Every purchase needs the owner's explicit approval.

## Private preview (free tiers)

| Service | Plan | Cost | Limits that matter |
|---|---|---|---|
| Vercel | Hobby | US$0 | Non-commercial use only. About 4 hours of Active CPU per month, 1M function invocations, 100 GB transfer. |
| Supabase | Free | US$0 | 500 MB database, 5 GB egress per month, pauses after a week without activity, no downloadable backups. |
| Spotify Web API | Development Mode | US$0 | Up to 5 users, added by hand; non-commercial. |
| Scheduler | Supabase pg_cron / Cloudflare Workers | US$0 | |
| GitHub | private repository | US$0 | Actions minutes from the owner's plan; CI is pull-request-only and stays small. |

**The main free-tier pressure is Vercel Active CPU.** The 5-minute tick is about 8,640 calls a month. An idle tick is mostly waiting on the database, but each cold start costs CPU, so expect roughly 15–45 minutes of the 4-hour allowance for ticks alone. Measure it in Vercel → Usage in the first week; a 10-minute schedule halves it.

Database size: a saved playlist with 15 versions of 20 tracks is roughly 100–200 KB. 5 users with 15 playlists each is well under 50 MB.

## Estimated launch stack (only after approval)

| Item | Approximate cost | Why |
|---|---|---|
| Vercel Pro | US$20 per member per month | Hosting beyond Hobby's personal, non-commercial terms; more CPU, more frequent cron if wanted |
| Supabase Pro | US$25 per month | No pausing, daily backups, 8 GB database, more egress |
| Domain | US$10–20 per year | A custom address (optional) |
| Transactional email (if added) | US$0 on a free tier at low volume | Only if account email is introduced |
| **Total** | **about US$45–50 per month** plus the domain | |

These are operating costs only. AFTERIMAGE is free with no paid tiers and no billing (owner's decision, 7 December 2026), so there are no payment fees, prices or revenue to plan for. Owner → Usage estimates the database and function load for guests, members and the owner from measured actions and Spotify calls per day, to show when the free tiers stop being enough.

## What would add cost

Extended Spotify quota (no fee, but organisation-only), a lawyer's review, trademark filing, an EU/UK representative, paid monitoring or analytics (not planned). None is approved.

**AI.** None is billed. Paid AI APIs are off by policy (`src/server/ai-policy.ts`), and the earlier optional AI request reading never runs. ChatGPT is used through the owner's own ChatGPT Plus plan: by copy and paste today, and through Sign in with ChatGPT if OpenAI approves it (docs/CHATGPT.md). Neither adds a cost.
- With a key it is usage-billed: about US$0.013 per call on the default model, or US$0.0003 on Claude Haiku 5.5.
- It is called only when the built-in parser leaves words it doesn't understand.
- The database enforces a daily limit the owner sets: default US$0.50, at most US$20.
- MusicBrainz and ListenBrainz are free; a public or commercial launch needs MetaBrainz's view on licensing (item 30).
