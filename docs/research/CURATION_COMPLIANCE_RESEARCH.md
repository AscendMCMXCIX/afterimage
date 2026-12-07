# Curation engine: compliance and data-licensing brief

Dated 7 December 2026. Research input for the planned "intelligent curation engine" (AI intent parsing, independent metadata, first-party feedback, sequencing, automated refresh).

> **Not legal advice.** "Our reading" marks interpretation, not fact. Items that need a lawyer or Spotify's written permission are listed at the end.

**How this was checked.** The Spotify pages, the Anthropic pages, and the MetaBrainz source repositories on GitHub were fetched directly today and are quoted verbatim. The session's network blocked musicbrainz.org, listenbrainz.org, acousticbrainz.org, wikidata.org, discogs.com, last.fm, deezer.com, getsongbpm.com, cyanite.ai, oaic.gov.au and legislation.gov.au. For those, only web-search summaries were available, and every such claim is marked **unverified**. Re-check them before relying on them.

---

## 1. Spotify

Sources: Developer Terms, "Version 10, effective as of 15 May, 2025" (https://developer.spotify.com/terms, cited **T**); Developer Policy, "Effective as of 15 May, 2025" (https://developer.spotify.com/policy, **P**); Compliance Tips (https://developer.spotify.com/compliance-tips, **CT**); Quota modes (https://developer.spotify.com/documentation/web-api/concepts/quota-modes, **QM**); Design guidelines (https://developer.spotify.com/documentation/design, **DG**); Feb 2026 migration guide (https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide, **MG**); changelogs at `/documentation/web-api/references/changes/{february,march,may,july}-2026`.

**Definition that drives everything (T II.8):** "Spotify Content" means "any content, data, information or material made available through the Spotify Platform, Spotify Service or by Spotify. This may include, among other things, ... metadata, playlists, and user data including Spotify Personal Data."

### a. ML/AI, training, embeddings

- T IV.2.1(a) bans "using the Spotify Platform or any Spotify Content to train a machine learning or AI model or otherwise ingesting Spotify Content into a machine learning or AI model". P III.14 says the same. The Recommendations and Audio Features reference pages repeat it as an "Important policy note".
- Embeddings are not mentioned by name.
- **Our reading:**
  - "Ingesting ... into a machine learning or AI model" is wider than training. It covers putting Spotify API responses into an LLM prompt (search results, track or artist names returned by Spotify, artist genres, the user's top items or playlist contents). It also covers computing embeddings from them.
  - Text the user types (for example "songs like Teardrop by Massive Attack") is not "made available ... by Spotify", so it falls outside the definition, even when it matches Spotify metadata.
  - Design rule: the LLM sees only user text and independent metadata. Spotify responses feed deterministic code only, never a model.
  - Whether a name that our code has already matched to Spotify becomes "Spotify Content" when it is echoed back to the LLM is a grey area. **Needs Spotify clarification.**

### b. Profiling, listening analysis, storing created playlists

- P III.13: "Do not analyze the Spotify Content or the Spotify Service for any purpose, including without limitation, creating new or derived listenership metrics, benchmarking, functionality, usage statistics, user metrics, or building profiles of users, including for the purpose of targeting them with advertising or marketing."
- T V.4: data outside the consented categories needs "explicit consent ... before using it for any purpose other than displaying it back to the user". T V.7: process Spotify Personal Data only "for as long as is necessary to provide your SDA".
- **Our reading:**
  - Building taste profiles from `GET /me/top/*`, recently played or saved tracks is high risk under III.13, even though those endpoints remain available (Feb 2026 changelog, "Personalisation").
  - Feedback collected inside AFTERIMAGE (likes, skips, "more like this") is our own data. Keying it to Spotify track IDs, or deriving features from Spotify metadata, brings III.13 back into play. Key feedback to MBID or ISRC where possible.
- **Storing contents of playlists we created:** permitted only "as strictly necessary to operate your SDA" (T IV.3.1(a), quoted below). Playlist items are now returned only for "playlists the user owns or collaborates on" (MG).

### c. Caching and storage

- T IV.3.1(a): "you may not store, aggregate or create compilations or databases of Spotify Content, other than as strictly necessary to operate your SDA. You must use reasonable efforts to ensure that any data you display to users is the most up to date data ... and to delete older data. Do not store Spotify Content indefinitely."
- T IV.3.2: "Do not locally cache any Spotify Content, except as strictly necessary to enhance the performance of your SDA ... limited to the temporary caching of: metadata and cover art".
- CT: "Avoid storing data that your app can fetch on the fly through the Spotify API."
- On disconnect, the app must "delete and no longer request or process any of that user's Spotify Personal Data" (T V.8).
- No numeric retention period is published. IDs are not addressed separately. **Our reading:** IDs are "data" and so Spotify Content. Store only the IDs needed to run the service (managed playlist IDs, current items), with a documented time limit, and no catalogue-wide ID map. **Needs Spotify clarification** on how long a "temporary" cache may live and on keeping track IDs in history.

### d. Deterministic matching of independently sourced names

- Search remains available. Its limit is "Default: limit=5 Range: 0 - 10" (was 50) and offset is 0–1000 (https://developer.spotify.com/documentation/web-api/reference/search).
- Available filters: "album, artist, track, year, upc, tag:hipster, tag:new, isrc, and genre". The March 2026 changelog reverted the removal of `external_ids` (ISRC): "will continue to be available".
- Limits:
  - T IV.2.4(a) bans "using any robot, spider ... or other tool to retrieve, duplicate, or index any portion of the Spotify Service or Spotify Content (which includes playlist data)";
  - IV.2.4(b) bans "making excessive service calls";
  - development-mode quotas are counted per developer account (July 2026 changelog).
- **Our reading:** matching a bounded candidate list per request (ideally by `isrc:` filter, with names as a fallback) looks permissible. Pre-indexing the catalogue, or keeping a permanent MBID↔Spotify ID table, risks IV.2.4(a) and IV.3.1.

### e. Reordering, algorithmic generation, competition

- The Update Playlist Items endpoint can "Either reorder or replace items in a playlist" (https://developer.spotify.com/documentation/web-api/reference/reorder-or-replace-playlists-items).
- P III.7 bans letting a system "segue, mix, re-mix, or overlap any Spotify Content". That is about audio, not track order.
- P III.11: "Do not build products or services that mimic, or replicate or attempt to replace a core user experience of Spotify ... without our prior written permission. Your product or service must add independent value".
- Other limits: an app "must not have a specific artist or artists as the sole subject" (P II.1); no artificial inflation of plays (P II.2); "Don't manipulate any content or metadata" (DG).
- CT lists "Making a playlist manager app" and "a playlist discovery website" as allowed uses.
- No clause bans recommendation features as such, but Spotify withdrew its own recommendation endpoints from new apps (see the table).
- **Our reading:** sequencing and algorithmic generation from search results are allowed in principle. An automated "made for you" refresh could be seen as replicating Discover Weekly-style experiences (III.11). **Needs Spotify clarification.**

**Endpoint availability for development-mode apps (checked 7 Dec 2026):**

| Function | Status | Source |
|---|---|---|
| Search | Available; max 10 results | Feb 2026 changelog |
| Get track / album / artist (single) | Available. Batch `GET /tracks`, `/albums`, `/artists` "[REMOVED]". Removed fields: track `popularity`; album `label`, `popularity`; artist `followers`, `popularity` | Feb 2026 changelog |
| Artist `genres` field | Still documented, but marked "Deprecated" | Get Artist reference |
| Create playlist | `POST /me/playlists` (`POST /users/{id}/playlists` removed) | Feb 2026 changelog |
| Playlist items add/reorder/replace/remove | `/playlists/{id}/items` (POST/PUT/DELETE); GET only for owned/collaborative playlists | MG |
| Recommendations, Audio Features, Audio Analysis, Related Artists | Not available to "New apps that are registered on or after" 27 Nov 2024, or to dev-mode apps without a pending extension request; reference pages say "Deprecated" | https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api |
| Genre seeds | Reference page says "Deprecated"; not named in the Nov 2024 post (**unverified** for dev mode) | Get Available Genre Seeds reference |
| Artist top tracks | "[REMOVED]" for dev mode | Feb 2026 changelog |

Endpoint changes apply to dev-mode apps created on or after 11 Feb 2026. For existing integrations they were "postponed" on 9 March (https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security). Which set binds AFTERIMAGE depends on its Client ID's creation date (**unverified**).

### f. Development mode and extended quota

- QM:
  - "Up to 5 authenticated Spotify users";
  - each must be added to the allowlist;
  - "The app owner must have a Spotify Premium account".
- Client IDs per developer went from 1 to 25 in July 2026, and existing apps with more users were "grandfathered" (MG).
- The Feb 2026 post: dev mode is for "non-commercial use by individual developers" and "should not be relied on as a foundation for building or scaling a business on Spotify."
- Extended quota (QM): "as of May 15th 2025, Spotify only accepts applications from organizations (not individuals)". Requirements:
  - "Established Business Entity";
  - "active, and Launched Service";
  - "at least 250k MAUs";
  - "available in key Spotify markets";
  - "Commercial Viability";
  - review "can take up to six weeks".
- **Design consequence:** plan for 5 users indefinitely.

### g. Commercial use, attribution, branding

- **Commercial use:** the licence is "for private personal use" (T III.1(a)). P IV.2: "commercial uses are not permitted for SDAs" except, for apps that do not stream, "advertising, sponsorships, or promotions" and "the sale of, or sale of access to" the app (P IV.3). Also P III.10 (no products "targeted for use by businesses") and T V.5 ("You will not sell any Spotify Content"). Using player endpoints makes the app a Streaming SDA (CT list).
- **Attribution:** P II.4.1 requires attribution "by using the Spotify Marks". P II.4.2 requires that "Metadata, cover art and Audio Preview Clips must be accompanied by a link back". DG requires the "full logo (icon + wordmark)", says to keep artwork "in its original form", and says "Track, artist, playlist, and album titles must always be presented with the metadata provided by Spotify." The app name must not "begin with 'Spot'" (P VI.2).

### h. Spotify artist genres in our ranking

- The field is "Deprecated" (reference).
- **Our reading:** using it in ranking is "analyz[ing] the Spotify Content" (P III.13). Passing it to an LLM is ingestion (T IV.2.1(a)). It is also unreliable. Do not use it; take genres from MusicBrainz, Wikidata or Discogs instead.

---

## 2. Independent metadata sources

**MusicBrainz** (**unverified**: musicbrainz.org was blocked; search summaries of https://musicbrainz.org/doc/About/Data_License and https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting only):
- Licence: core data (artists, recordings, releases, ISRC, relationships) is CC0. Supplementary data ("annotations, tags (including genre associations) and ratings", statistics, edit history) and the Live Data Feed are CC BY-NC-SA 3.0. Commercial use of the supplementary data needs a licence from MetaBrainz.
- API: about 1 request per second per IP; each request needs an identifying User-Agent; HTTP 503 when exceeded.
- **Constraint:** MusicBrainz genres are tags, so they are under NC-SA.

**ListenBrainz** (verified from the source repository, https://github.com/metabrainz/listenbrainz-server, last commit 5 Dec 2026):
- Licence:
  - the footer says "User listen data and text is made public under the ... Creative Commons Zero (CC0) license";
  - the README says "All of our data is available for commercial use", with supporter tiers at https://metabrainz.org/supporters/account-type.
- API: `docs/users/api/index.rst` says "never make more than ONE call per second".
- Relevant endpoints:
  - `/1/lb-radio/artist/<mbid>`, which "returns a dict of all the similar artists" with `total_listen_count`;
  - `/1/lb-radio/tags`, which takes "the MusicBrainz tag to fetch recordings for" and a popularity range;
  - popularity endpoints that give "total listen and listeners count".
- Conflict: the tags endpoint rests on MusicBrainz tags, which are NC-SA. **Clarify with MetaBrainz.**

**AcousticBrainz** (verified only from the archived repository, https://github.com/metabrainz/acousticbrainz-server, last commit Jan 2023; the live site was blocked):
- Status:
  - "In 2022, the decision was made to stop collecting data";
  - "All of the data contained in AcousticBrainz is licensed under the CC0 license (public domain)";
  - the download page lists "2022-07-06: ... downloadable archives of all submissions made to AcousticBrainz (29,460,584 submissions)".
- Data: BPM, key and high-level mood/genre classifiers per MBID, frozen in 2022. Whether the dumps can still be downloaded today is **unverified**.

**Wikidata** (**unverified**, search summary of https://www.wikidata.org/wiki/Wikidata:Licensing):
- Licence: structured data in the main, Property and Lexeme namespaces is CC0.
- Data: genres, record labels, MusicBrainz and Discogs IDs.
- Query service: a reported 60-second timeout and a User-Agent policy.

**Discogs** (**unverified**, search summary of https://support.discogs.com/hc/en-us/articles/360009334593):
- Licence: the API terms split "CC0 Data" from "restricted data"; monthly data dumps are CC0.
- Rate limit: reportedly 60 requests per minute with authentication and 25 without, on a moving 60-second window.

**Last.fm** (**unverified**, https://www.last.fm/api/tos):
- Commercial use requires "a commercial use agreement".
- Reported terms on caching ("in accordance with the HTTP headers") and attribution were not confirmed against the official page.

**Deezer** (**unverified**): neither the terms nor the track `bpm` field could be checked.

**GetSongBPM** (**unverified**, https://getsongbpm.com/api):
- Free API key, but you "must link back to GetSongBPM.com", or the account is suspended.
- The About page reportedly calls the database CC BY 4.0.

**Commercial providers** (all **unverified**):
- **Cyanite**: paid; tags BPM, key, mood and instruments from audio you supply. Never supply Spotify audio or previews: that would be analysing Spotify Content.
- **Musiio**: acquired by SoundCloud in 2022; no public API found.
- **Tunebat**: no official API. Its site says key and BPM "are provided by Spotify". Do not use: it is derived Spotify data.
- **Songstats**: paid, API key on request; aggregates platform statistics, including Spotify's.

**Legitimate BPM, key and energy without Spotify audio:** AcousticBrainz dumps (CC0, frozen), GetSongBPM (with a backlink), Deezer's `bpm` (terms unverified), Cyanite on licensed audio (paid).

---

## 3. AI provider: Anthropic API

- **Commercial Terms** (effective Jun 17, 2025; https://www.anthropic.com/legal/commercial-terms):
  - B: "Anthropic may not train models on Customer Content from Services."
  - C: data is processed under the DPA.
  - D.3: the customer "must notify its Users, that factual assertions in Outputs should not be relied upon without independently checking their accuracy".
  - D.4 bans using the service "to build a competing product or service, including to train competing AI models".
- **Data retention** (https://platform.claude.com/docs/en/manage-claude/api-and-data-retention):
  - "Retained data is never used for model training without your express permission."
  - "Conversation content (your prompts and Claude's outputs) is not retained by default; the exception is Covered Models" (the Fable and Mythos families, 30 days).
  - "if a chat or session is flagged, Anthropic may retain inputs and outputs for up to 2 years."
- **Usage Policy** (effective Nov 12, 2026; https://www.anthropic.com/legal/aup): bans uses that "Infringe ... the intellectual property rights of a third party". Ordinary music-taste prompts raise no issue there. Never send lyrics or Spotify responses (§1a).
- **Pricing** (https://platform.claude.com/docs/en/about-claude/pricing):
  - Claude Haiku 5.5: **$0.10 input / $0.50 output per million tokens** for prompts up to 100,000 tokens, and $0.50 / $2.50 above that;
  - Batch: $0.05 / $0.25;
  - Haiku 4.5: $1 / $5.
- **Design note:** prompts can hold personal data, so name Anthropic as a processor in the privacy policy. What bars sending Spotify Content to Anthropic is §1a, not Anthropic's terms.

---

## 4. Australian law pointers (needs professional advice; all **unverified**, from search summaries)

- **Privacy Act 1988 and the APPs:**
  - The small business exemption covers businesses with annual turnover of $3 million or less (OAIC, https://www.oaic.gov.au/privacy/privacy-for-organisations/small-business).
  - Exceptions include a business that trades in personal information (without consent or legal authority) and health service providers. A business can also opt in.
  - Reform proposals to remove the exemption are pending; whether they have passed is unverified.
- **Privacy and Other Legislation Amendment Act 2024** (Royal Assent 10 Dec 2024; https://www.legislation.gov.au/C2024A00128/asmade):
  - New APPs 1.7–1.9 require an APP entity's privacy policy to describe automated decisions that use personal information and could significantly affect individuals.
  - Commentary (JWS, Allens) gives commencement as 10 December 2026, three days after this brief's date. The commencement table was not checked.
  - It binds AFTERIMAGE only if it is an APP entity. Whether playlist curation could "significantly affect" anyone is for a lawyer.

---

## Summary table

| Source | Data | Licence | Commercial? | AI/ML? | Attribution | Cost | Verdict |
|---|---|---|---|---|---|---|---|
| Spotify Web API | Catalogue IDs, names, ISRC, playlists | Proprietary (Developer Terms) | Limited (P IV.3), dev mode non-commercial | **No** (T IV.2.1(a)) | Logo plus link back | Free; owner needs Premium | Use with conditions: matching and playlist writes only |
| MusicBrainz core | Artists, recordings, ISRC, relationships | CC0 (unverified) | Yes | Yes | None required | Free; 1 req/s | Use |
| MusicBrainz tags/genres | Genres, tags, ratings | CC BY-NC-SA 3.0 (unverified) | Licence needed | Yes, subject to NC-SA | BY plus SA | Free (non-commercial) | Use with conditions |
| ListenBrainz | Listens, similar artists, popularity, tag radio | CC0 (verified, repo) | Yes (README) | Yes | None required | Free; tiers | Use (check the tag provenance) |
| AcousticBrainz dump | BPM, key, mood classifiers (frozen 2022) | CC0 (verified, repo) | Yes | Yes | None required | Free | Use (stale coverage) |
| Wikidata | Genres, labels, cross-IDs | CC0 (unverified) | Yes | Yes | None required | Free | Use |
| Discogs dumps | Genre/style, release info | CC0 dumps (unverified) | Yes (dumps) | Yes (dumps) | Check API terms | Free | Use dumps with conditions |
| Last.fm | Tags, similarity, play counts | Proprietary (unverified) | Agreement needed | Unverified | Unverified | Free API | Do not use until terms are read |
| Deezer | BPM, release info | Proprietary (unverified) | Unverified | Unverified | Unverified | Free API | Do not use until terms are read |
| GetSongBPM | BPM, key | Free with backlink; CC BY 4.0 claimed (unverified) | Unverified | Unverified | Backlink required | Free | Use with conditions |
| Cyanite | BPM, key, mood, instruments, similarity | Proprietary, paid | Paid | Their terms | Unverified | Paid | Do not use now (needs licensed audio and budget) |
| Tunebat | BPM, key (Spotify-derived) | No API | No | No | — | — | Do not use |
| Songstats / Musiio | Platform statistics / tagging | Proprietary | Paid / unavailable | Unverified | Unverified | Paid | Do not use |
| Anthropic Haiku 5.5 | Intent parsing | Commercial Terms | Yes | No training on inputs | Users must be told outputs can be wrong | $0.10 / $0.50 per MTok | Use with conditions (no Spotify Content in prompts) |

## Needs Spotify clarification

1. Is echoing a user's text, after it has been matched to Spotify, back to an LLM "ingesting Spotify Content"? Are embeddings of our own independent metadata, keyed to Spotify IDs, allowed?
2. How long may track IDs and created-playlist contents be kept (the "temporary" cache in T IV.3.2; history kept so we don't repeat tracks)?
3. Does ranking on first-party feedback keyed to Spotify track IDs count as "analyz[ing] the Spotify Content" (P III.13)?
4. Is automated, personalised playlist refresh a "core user experience" under P III.11?
5. Which endpoint rules bind AFTERIMAGE's Client ID: pre- or post-11 Feb 2026? And is genre-seed access available?
6. Is a free, non-streaming app for 5 allowlisted users compatible with "private personal use" (T III.1(a))?

## Needs legal advice

1. The meaning of "non-commercial" under CC BY-NC-SA for a free public app, and the share-alike effect on derived genre data.
2. Whether the Privacy Act applies (small business exemption, its exceptions, opting in) and whether APP 1.7–1.9 (from 10 Dec 2026, unverified) reach automated playlist curation.
3. The required end-user agreement terms (T V.11) and privacy-policy disclosures (T V.12), including AI processing by Anthropic.
4. The enforceability and risk of relying on "our reading" of T IV.2.1(a) and P III.13 without written permission from Spotify.
