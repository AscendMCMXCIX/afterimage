# AFTERIMAGE: infrastructure and metadata research

Researched 7 Dec 2026. Scope: free-tier hosting and scheduling for a Next.js + TypeScript + PostgreSQL app, plus legal music metadata sources besides Spotify.

**How this was researched, and how far to trust it.** Direct page fetches (WebFetch) were blocked in this session: vercel.com and supabase.com did not resolve. So every claim below comes from web-search extracts of the official page cited next to it, not from a full read of that page. Where official pages disagree, or where only a third party says something, the claim is marked **unconfirmed**. Before any decision that costs money or carries legal weight, re-read the cited page.

---

## Part A: hosting, database, scheduling, payments

### A1. Vercel Hobby

| Topic | Finding | Source |
|---|---|---|
| Commercial use | Terms §4: Hobby is "only for your personal or non-commercial use", and Vercel may terminate Hobby projects without notice. Private testing is fine. A freemium launch that charges users is not. | https://vercel.com/legal/terms |
| Cron Jobs (legacy) | 100 per project. At most **once per day**: hourly or `*/30` expressions fail to deploy. Hourly precision: a `0 1 * * *` job can fire any time from 1:00 to 1:59. | https://vercel.com/docs/cron-jobs/usage-and-pricing |
| Schedules (beta, replacing Cron Jobs) | Hobby can run **at most once every 15 minutes**, with a fixed 15-minute jitter window. 100 static and 500 dynamic schedules. Vercel says these limits may change before general availability. | https://vercel.com/docs/schedules/limits , https://vercel.com/docs/schedules |
| Function duration | With Fluid compute: 300 s default and maximum (this replaced an older 60 s cap). | https://vercel.com/changelog/higher-defaults-and-limits-for-vercel-functions-running-fluid-compute , https://vercel.com/docs/functions/limitations |
| Active CPU and invocations | 4 h Active CPU and 1 M invocations a month. Time spent waiting on I/O is not billed as CPU. Over the limit, deployments pause (503 `DEPLOYMENT_PAUSED`), usually until 30 days have passed, and they do not resume by themselves. | https://vercel.com/docs/functions/usage-and-pricing |
| Deployment Protection | **Vercel Authentication** (team members sign in with Vercel) is included on every plan, Hobby included. The Hobby page says it covers preview *and production*. **Password Protection is not available on Hobby** (it costs $20 a month per project on Pro). Whether "All Deployments" protection (production included) is on Hobby is **unconfirmed**: the main Deployment Protection page says "all plans", a KB guide says "Pro and Enterprise". The KB suggests middleware (e.g. HTTP Basic Auth) as the free alternative. | https://vercel.com/docs/deployment-protection , https://vercel.com/docs/plans/hobby , https://vercel.com/kb/guide/locking-down-deployments |
| Environment variables | 64 KB total per deployment (names plus values, Node runtime). 5 KB per variable on Edge and Middleware. 1,000 per environment per project. Same limits on every plan. | https://vercel.com/docs/environment-variables , https://vercel.com/docs/limits |
| Pro, for launch | $20 a month per seat. Includes $20 of usage credit. Active CPU is billed on demand from about $0.128 an hour. Cron Jobs can run every minute. | https://vercel.com/pricing , https://vercel.com/docs/functions/usage-and-pricing |

### A2. Supabase Free

| Topic | Finding | Source |
|---|---|---|
| Database size | 500 MB per active project. Paused projects do not count. | https://supabase.com/changelog/33121-relaxing-database-size-limit-on-free-plan-0-5-gb-database-size-per-project , https://supabase.com/docs/guides/platform/billing-on-supabase |
| Pausing | Free projects pause after **1 week of inactivity**. A few requests a day usually keeps one awake, but that is not guaranteed. | https://supabase.com/pricing , https://supabase.com/kb/faqs/platform/free-postgres-for-side-projects |
| Projects | 2 free projects. Paused projects do not count toward the limit. | https://supabase.com/docs/guides/platform/billing-on-supabase |
| Egress | 5 GB uncached plus 5 GB cached. Whether that is per organization or per project is **unconfirmed**: the billing docs say it is the sum across all projects. Free plans are never billed for egress; going over leads to notice and a grace period. | https://supabase.com/docs/guides/platform/manage-your-usage/egress , https://supabase.com/kb/faqs/platform/egress-cost |
| pg_cron and pg_net | Both are supported on the hosted platform, and the docs show `cron.schedule('*/5 * * * *', … net.http_post(…))` calling an HTTPS endpoint, with precision down to the minute. That pg_cron is on the Free plan specifically is **unconfirmed** by an explicit statement, though the docs mark no plan restriction. Jobs stop while a project is paused. A 5-minute job of its own likely counts as activity, but this is **unconfirmed**. Secrets sent through pg_net sit decrypted in `net.http_request_queue` until the request is sent. | https://supabase.com/docs/guides/cron/quickstart , https://supabase.com/docs/guides/database/extensions/pg_net , https://supabase.com/docs/guides/functions/schedule-functions |
| Backups | **No automatic backups on Free.** Back up by hand with `supabase db dump`. Pro has 7 days of daily backups. Point-in-time recovery is an add-on at $100 a month for 7 days. | https://supabase.com/kb/faqs/platform/free-plan-backups , https://supabase.com/docs/guides/platform/backups |
| Pro, for launch | From $25 a month, including $10 of compute credit (one Micro instance), 8 GB of disk per database ($0.125 per GB after that) and 250 GB of egress per organization ($0.09 per GB uncached after that). | https://supabase.com/pricing , https://supabase.com/docs/guides/platform/manage-your-usage/egress |

### A3. Neon Free

| Topic | Finding | Source |
|---|---|---|
| Storage | 1 GB per project, 20 GB per account. An older blog post says 0.5 GB but is marked as superseded. | https://neon.com/docs/introduction/plans , https://neon.com/faqs/free-plan-limits-and-quotas |
| Compute | 100 CU-hours per project a month (about 400 h at 0.25 CU). Autoscaling up to 2 CU. 100 projects. | https://neon.com/docs/introduction/plans |
| Scale to zero | After 5 minutes idle. It cannot be turned off on Free. | https://neon.com/docs/introduction/scale-to-zero |
| Branching | 10 branches per project on Free. | https://neon.com/docs/introduction/plans |
| pg_cron | Available (1.6, PG14–18), but jobs run **only while the compute is awake**. pg_cron does not wake a suspended compute, and a frequent job keeps it awake and burns CU-hours. Neon's FAQ says pg_cron cannot call external APIs, and Neon recommends its own scheduled Function Triggers instead. | https://neon.com/docs/extensions/pg_cron , https://neon.com/guides/why-cron-job-keeps-neon-awake , https://neon.com/faqs/best-way-run-cron-jobs-postgres-scale-to-zero |
| Launch plan | Usage-based with no minimum: $0.106 per CU-hour and $0.35 per GB-month (an older figure was $0.14). Neon calls a typical spend about $15 a month. | https://neon.com/pricing |

**Takeaway:** Neon's database cannot be the scheduler. Supabase's can, through pg_cron and pg_net.

### A4. Free schedulers for a 5–15 minute HTTPS ping

| Option | Free limits | Fit | Source |
|---|---|---|---|
| **Cloudflare Workers Cron Triggers** | 5 cron triggers per account. 100,000 requests a day. 10 ms CPU per invocation; time spent waiting on `fetch()` does not count. Up to 15 min wall time. Paid plan: $5 a month minimum, 250 triggers. | **Good.** Every 5 minutes is 288 runs a day, far under the cap. | https://developers.cloudflare.com/workers/platform/limits/ , https://developers.cloudflare.com/workers/platform/pricing/ |
| **GitHub Actions `schedule`** | Shortest interval 5 min. Runs "can be delayed during periods of high loads", the top of each hour is busy, and "some queued jobs may be dropped". On a public repository, schedules turn off after 60 days with no repository activity. Each job is **rounded up to the next whole minute**. Free on public repositories with standard runners. Private repositories on Pro draw from an included allowance, now given as $18 of compute (about 3,000 Linux minutes at $0.006 a minute). | **Poor for every 5 minutes.** 288 runs a day × ≥1 min ≈ 8,600 billed minutes a month on a private repository, nearly three times the Pro allowance. On a public repository it costs nothing but is unreliable. | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows , https://docs.github.com/en/actions/using-workflows/disabling-and-enabling-a-workflow , https://docs.github.com/en/billing/reference/actions-minute-multipliers , https://docs.github.com/en/billing/reference/product-usage-included |
| **Upstash QStash** | Free plan: 1,000 messages a day (a soft limit; every delivery attempt counts, retries included). The schedule cap is **unconfirmed**: the pricing page shows both "1,000 active schedules" and "Max Active Schedules: 10" for Free. | **Workable.** 288 a day fits, with signed requests. | https://upstash.com/pricing/qstash |
| **Supabase pg_cron + pg_net** | Included in the project (see A2). | **Good** if the database is on Supabase. It also keeps the project active. | https://supabase.com/docs/guides/cron/quickstart |
| **Vercel Schedules (beta)** | Every 15 min at most on Hobby, ±15 min jitter. | Workable for a 15-minute refresh, but it is beta. | https://vercel.com/docs/schedules/limits |

### A5. Stripe

- **Test mode costs nothing to integrate.** Every account includes sandboxes (up to 5) that "simulate creating real objects without affecting actual transactions or moving real money". Checkout, Billing and test clocks for renewals and trials all work with test cards such as 4242 4242 4242 4242. That sandboxes are free is implied rather than stated outright on a pricing page. Sources: https://docs.stripe.com/sandboxes , https://docs.stripe.com/testing , https://docs.stripe.com/billing/testing
- **Live fees in Australia:** domestic cards **1.7% + A$0.30**, international cards **3.5% + A$0.30**. Billing (subscriptions), pay as you go: **0.7% of Billing volume**. Some Stripe AU pages show **1.65% + A$0.30** for domestic cards, alongside a footnote about lower pricing from 1 Apr 2027. Whether that rate applies now is **unconfirmed**. No monthly fee was found. Sources: https://stripe.com/au/pricing , https://stripe.com/au/billing/pricing , https://support.stripe.com/questions/april-2024-pricing-update-for-businesses-on-standard-pricing-in-australia

### A6. Spotify platform constraints (context the brief did not ask for, but critical)

- **Development Mode** since Feb–Mar 2026: the app owner needs **Spotify Premium**, each Client ID allows **up to 5 authorized users**, and search `limit` is capped at 10. Since July 2026 a developer can have 25 Client IDs, all sharing one quota. Spotify says Dev Mode is for "personal projects for non-commercial use". Sources: https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide , https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security , https://developer.spotify.com/blog/2026-07-23-web-api-quota-updates
- **Extended Quota Mode** (needed for any public launch): applications from **organizations only** (since 15 May 2025). Requirements: a registered legal entity, a launched service, **≥250k monthly active users**, presence in key markets, commercial viability. Sources: https://developer.spotify.com/documentation/web-api/concepts/quota-modes , https://developer.spotify.com/blog/2025-04-15-updating-the-criteria-for-web-api-extended-access
- **Monetisation:** "making a playlist manager app and charging users $5/month to use it is allowed" for non-streaming apps. Also: no ML training on Spotify content, no databases of Spotify content beyond what is "strictly necessary", metadata and cover art must link back to Spotify, and no Spotify data may go to ad networks. Sources: https://developer.spotify.com/compliance-tips , https://developer.spotify.com/policy , https://developer.spotify.com/terms

**Implication:** a public freemium AFTERIMAGE with Spotify sign-in is capped at 5 users per Client ID until it qualifies for Extended Quota. That makes a guest mode without Spotify (Part B) strategically important, and the business plan should be built around it.

---

## Part B: music metadata sources besides Spotify

### B1. MusicBrainz web service and Cover Art Archive

- **Data:** search (Lucene `query=`, including a `tag` field) and lookups by MBID for artists, recordings, releases, release groups and labels. `inc=genres`, `inc=tags` and `inc=ratings` return community genres and tags with vote counts. Genres cannot be browsed or searched as entities. No popularity metric. https://musicbrainz.org/doc/MusicBrainz_API , https://musicbrainz.org/doc/MusicBrainz_API/Search
- **Rate limit and auth:** no API key. **About 1 request per second per IP on average.** Above that, every request from the IP gets a 503. A **meaningful User-Agent is mandatory**: `AppName/version ( contact-url-or-email )`. Generic agents (blank, `python-urllib`, …) are throttled harder. https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting
- **Licence:** **core data (artists, releases, recordings, labels, …) is CC0.** **Supplementary data (tags, genres, ratings, annotations, search indexes) is CC BY-NC-SA 3.0**, and MetaBrainz says commercial use of genre data needs a commercial licence. The live data feed (replication) is also BY-NC-SA. https://musicbrainz.org/doc/About/Data_License , https://blog.metabrainz.org/2018/11/02/musicbrainz-introducing-genres/
- **Commercial terms:** "Commercial use allowed, but financial support strongly urged, even for CC0 data." Commercial supporter tiers start at Bronze, **$100 a month and up** (Silver $600, Gold $1,250, Unicorn $2,000). A "Stealth Start-Up" tier covers start-ups not yet offering a public service, and pre-revenue start-ups that expect revenue are told to sign up as commercial. Whether a tier includes the NC-licensed genre data is **unconfirmed**. https://metabrainz.org/datasets/postgres-dumps , https://metabrainz.org/supporters/account-type
- **Cover Art Archive:** no rate limiting is currently documented (it can still return 503). The images are hosted at the Internet Archive. **Image licensing is unconfirmed**: album art is generally copyrighted by its rights-holders, and no official CC licence for the images was found. https://musicbrainz.org/doc/Cover_Art_Archive/API

### B2. ListenBrainz

- **Data:** `GET /1/popularity/top-recordings-for-artist/{mbid}` and `POST /1/popularity/artist` (listen and listener counts for many artists at once). `GET /1/lb-radio/artist/{mbid}` returns similar artists, with `mode` easy/medium/hard and popularity bands. Also user statistics and recommendations. The Labs dataset hoster (labs.api.listenbrainz.org) has similar-artist tools; its API terms and limits are **unconfirmed**. https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html , https://listenbrainz.readthedocs.io/en/latest/users/api/index.html , https://labs.api.listenbrainz.org/
- **Rate limit and auth:** about 1 call a second, advertised in `X-RateLimit-*` headers, with 429 above the limit. A user token may raise it. Read endpoints mostly need no token. https://listenbrainz.readthedocs.io/en/latest/users/api/index.html
- **Licence:** listen data is CC0, and commercial use is allowed with support "strongly urged". Some derived dumps (e.g. MLHD+) are **not** licensed for commercial use. The licence of the similarity and popularity outputs specifically is **unconfirmed**. https://listenbrainz.org/data/ , https://metabrainz.org/datasets/derived-dumps

### B3. Last.fm API

- **Data:** search, artist, track and album info, top tags, similar artists and tracks, play and listener counts (well suited to enrichment).
- **Big change, 1 Dec 2026:** the current API Terms make non-commercial use conditional on the developer holding an **active Last.fm Pro subscription**, and describe the API as for "small, personal projects". Third parties report the price at about €4.99 a month and that keys on free accounts stopped working, except for scrobbling calls (**unconfirmed** beyond the Terms). https://www.last.fm/api/tos
- **Commercial use:** commercial or academic use needs Last.fm's **prior approval**, and unapproved commercial use is a material breach. https://www.last.fm/api/tos
- **Caching:** temporary only, as far as the app needs it, **capped at 50 MB** without written consent. Data must be refreshed, no permanent copies may replace the API, and no mass harvesting or redistribution is allowed. **Attribution:** credit Last.fm and link to it. https://www.last.fm/api/tos
- **Verdict:** not usable for a freemium product without a negotiated agreement.

### B4. Deezer API

- **Data:** open, keyless search and lookups for tracks, albums and artists, including Deezer's `rank` and `nb_fan` popularity fields and related artists (field details from general knowledge, **unconfirmed** in this session).
- **Rate limit:** a "query quota" exists. The commonly cited 50 requests per 5 seconds is **unconfirmed**. https://support.deezer.com/hc/en-gb/articles/360011538897-Deezer-FAQs-For-Developers
- **Terms:** use is limited to "private, personal and non-commercial" purposes as approved. Any other use needs Deezer's prior written approval. There is no paid API; commercial use goes through a partnership agreement. Full-track URLs must never reach end users. https://developers.deezer.com/termsofuse
- **Verdict:** not for a commercial product without an agreement.

### B5. Discogs API

- **Data:** search, artist, release, master and label lookups, with genres and styles (genres and styles from general knowledge, **unconfirmed**). Community have/want counts (**unconfirmed**).
- **Rate limit:** 60 requests a minute authenticated (a consumer key and secret is enough), 25 unauthenticated, a moving 60-second window per IP, 429 above it. https://www.discogs.com/developers
- **Licence:** **monthly data dumps are CC0.** Through the API, CC0 data (titles, tracklists, identifiers, credits, names) may be used commercially, and the Terms say commercial use is "generally permitted" at Discogs' discretion. **Restricted data (user data, marketplace data, images) may not be used commercially.** Whether genres and styles fall in the CC0 list is **unconfirmed**. https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use , https://data.discogs.com/

### B6. Wikidata

- **Data:** SPARQL and entity APIs: artists, genres (P136), MusicBrainz, Spotify and Discogs IDs for cross-linking, origin, and dates.
- **Licence:** **CC0**. No attribution is legally required, but Wikidata asks to be credited. https://www.wikidata.org/wiki/Wikidata:Data_access
- **Limits:** anonymous WDQS clients get about 4 queries a second and 240 a minute, about 18 concurrent queries, and 429 with `Retry-After` above that. A descriptive User-Agent is required. Queries time out at 60 s. https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/API
- **Verdict:** the cleanest commercially usable genre and cross-ID source. Coverage is thin for less-known artists.

### B7. AcousticBrainz

- MetaBrainz stopped collecting data in 2022 and planned to close the site in early 2023. The data is **CC0**. Full dumps (29.46 M submissions as of 6 Jul 2022, zstd-compressed) and feature CSVs are listed on the download page. Whether the deduplicated dump was published is **unconfirmed**. MetaBrainz itself stopped presenting the data as an accurate representation of the music. https://blog.metabrainz.org/2022/02/16/acousticbrainz-making-a-hard-decision-to-end-the-project/ , https://acousticbrainz.org/download
- **Verdict:** a frozen archive of roughly 1 TB. Only worth it for offline audio-feature experiments. Not for live use.

### B8. Others

- **Apple Music API:** needs Apple Developer Program membership ($99 USD a year) and a signed ES256 developer token (6 months at most). User-specific data also needs a Music User Token. Catalogue search and lookup work without the user signing in. The terms for commercial non-Apple-platform use were not checked: **unconfirmed**. https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens , https://developer.apple.com/programs/
- **Spotify's own catalogue** for guests (Client Credentials) is still bound by the Dev Mode quotas and Terms in A6.

---

## Recommendations

### (a) Infrastructure

**Private testing (cost: $0 a month):**
- **Vercel Hobby** for the Next.js app. Non-commercial testing is within the Terms.
  - Protect production with Vercel Authentication if the dashboard offers "All Deployments" on Hobby.
  - Otherwise, an HTTP Basic Auth gate in `middleware.ts`, its credentials in environment variables.
- **Supabase Free** for PostgreSQL. Use one project, and keep the second for staging.
  - Run a **pg_cron + pg_net job every 5 minutes** that POSTs to `/api/refresh` with an HMAC or shared-secret header. The job is the scheduler and also keeps the project from pausing.
  - Keep the endpoint's CPU low (Vercel Hobby allows 4 CPU-h a month). Do the batching in SQL, and let each call process a bounded number of due playlists.
- **Fallback scheduler: Cloudflare Workers Cron** on the free plan (5 triggers, 100k requests a day), if pg_net's secret handling or Supabase pausing becomes a problem.
- **Avoid GitHub Actions for a 5-minute ping:** on a private repository it costs about 8,600 minutes a month; on a public one it is unreliable and turns off after 60 idle days.
- **Back up by hand** with weekly `supabase db dump`, because Free has no backups.
- **Stripe in a sandbox** for Checkout and Billing, with test clocks for renewals. It costs nothing.

**Lowest-cost sustainable public launch:**

| Item | Monthly |
|---|---|
| Vercel Pro (1 seat). Cron every minute, and commercial use allowed. | ~$20 + any usage above the $20 credit |
| Supabase Pro: daily backups, no pausing, 8 GB, 250 GB egress | ~$25 |
| *or* Neon Launch, with the scheduler on Cloudflare or Vercel | ~$15 typical, usage-based |
| Cloudflare Workers Free, as a backup scheduler or health-check | $0 ($5 if the Paid plan is ever needed) |
| Stripe | 1.7% + A$0.30 domestic, 3.5% + A$0.30 international, plus 0.7% Billing |
| MetaBrainz commercial support, if MusicBrainz or ListenBrainz data is used commercially | $100+ (Bronze tier); strongly urged for CC0 data, and needed for genres and tags |
| **Total** | **about US$45–50 a month, plus about US$100 if MetaBrainz Bronze applies, plus Stripe fees** |

The total takes Vercel at $20 and Supabase at $25, before Stripe fees.

**Main risk: Spotify, not hosting.** Extended Quota requires an organization with ≥250k monthly active users. Until then, Spotify-connected features are limited to 5 users per Client ID, and Spotify frames Dev Mode as non-commercial. Plan the launch around a guest mode that works without Spotify, and treat Spotify sign-in as an optional export target.

### (b) Metadata

**Guest mode (search, lookups, building candidate playlists):**
- **MusicBrainz** for identity and catalogue data (CC0 core).
  - A compliant User-Agent, a server-side request queue held to 1 request a second, and caching of results in Postgres (allowed for CC0 data).
- **ListenBrainz** for popularity (`/popularity/*`) and similar artists (`/lb-radio/artist`), within its rate-limit headers.
- **Cover art from the Cover Art Archive**, used as hotlinks or thumbnails with attribution. Treat the artwork as third-party copyrighted (licence unconfirmed).

**Enrichment (genres, tags, similarity):**
- Before commercial launch, use **Wikidata P136 (CC0)** and **Discogs CC0 data** (from the monthly dump, so the 60/min API limit does not apply) as the genre and style base.
- Add **MusicBrainz genres and tags only under a MetaBrainz commercial licence or supporter agreement**: they are CC BY-NC-SA and fine for non-commercial testing.
- Use **AcousticBrainz** dumps only for offline experiments.

**Compliance caveats:**
1. Do not use **Last.fm** (Pro is required even for non-commercial use, commercial use needs approval, and caching is capped at 50 MB) or **Deezer** (non-commercial only) in the paid product without written agreements.
2. Keep Spotify data separate from the open-data stores. Do not build a database of Spotify content beyond what the app strictly needs, never train models on it, and link back to Spotify wherever its metadata or art is shown.
3. Record each field's source and licence in the schema (e.g. `source`, `license` columns), so NC-licensed fields can be switched off or removed before monetisation.
4. Credit MusicBrainz, ListenBrainz, Wikidata and Discogs on an "About data" page.
5. Re-check every item marked **unconfirmed** on its official page before launch, especially: Vercel production protection on Hobby, whether pg_cron is on Supabase Free, the QStash schedule cap, the 1.65% Stripe AU rate, whether a MetaBrainz supporter tier includes NC-licensed genre data, and the Cover Art Archive image rights.
