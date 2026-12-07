# Spotify Web API feasibility research for AFTERIMAGE

Researched 2026-12-07. Scope: playlist creation, playlist management and scheduled automatic playlist refreshes, with a later freemium model and a paid "Pro" tier.

**Method and limits.** This session could not fetch `developer.spotify.com`, `techcrunch.com` or other sites directly: WebFetch failed DNS resolution because they are outside the session's allowed network domains. Every claim below therefore comes from web-search excerpts of the cited pages. Official Spotify pages are cited first, with third-party sources marked as such. One GitHub issue page could be fetched. Before relying on exact wording, especially the legal text of the Developer Terms and Policy, read the live pages once `developer.spotify.com` is allowed in the session's network settings. Anything that could not be confirmed is marked **unconfirmed**.

---

## 1. Development mode today

| Item | Current state | Source |
|---|---|---|
| Max users | **5 authorized users per Client ID** (was 25, the limit set in May 2021). | [S5], [S6]; 25-user history: [S3] |
| Allowlisting | Users are added by hand in the Developer Dashboard (app → *Users Management*). Non-allowlisted users may still be able to log in, but every API call with their token returns **403**. | [S1] |
| Premium | **The app owner must have an active Spotify Premium subscription.** Third-party reports say a lapse breaks the app for all its users. Whether allowlisted users also need Premium: **unconfirmed**. Sources say the owner needs it, and none says testers do (they would for playback control, which AFTERIMAGE does not need). | [S5], [S6], [T4] |
| Number of apps | Feb 2026: **1 Development Mode Client ID per developer**. Raised to **25 Client IDs per developer account on 23 Jul 2026**. All of an account's Development Mode Client IDs now **share one quota** (quota counted per developer account, not per app). | [S5], [S8], [S9] |
| Quota size | Not published. When the quota is used up, the response is a 429 with JSON body `"reason": "QUOTA_EXCEEDED"`, introduced in July 2026. A community estimate of about 25–28k calls a day is unverified. | [S8], [T6] |
| Spotify's stance | Development Mode "should not be relied on as a foundation for building or scaling a business on Spotify". Spotify says automation and AI changed the risk profile of developer access. | [S5] |

**The dates you remembered:**

- **27 Nov 2024: confirmed.** The blog post "Introducing some changes to our Web API" cut off Related Artists, Recommendations, Audio Features, Audio Analysis, Featured Playlists, Category Playlists, 30-second `preview_url` in multi-get responses, and algorithmic or Spotify-owned editorial playlists. The cut-off applies to apps registered on or after that date and to development-mode apps without a pending extension request. Existing extended-mode apps were unaffected. [S2]
- **15 Apr 2025: confirmed.** The blog post "Updating the Criteria for Web API Extended Access" announced that the new criteria apply from **15 May 2025**. Spotify said over 95% of extension applications failed basic security, privacy and licensing standards. [S4]
- **Feb 2026: confirmed, plus a later change.**
  - Spotify announced the changes on **6 Feb 2026**. They apply to **new Development Mode apps from 11 Feb 2026** and to **existing ones from 9 Mar 2026**. They cover Premium for the owner, the 5-user cap, 1 Client ID per developer, removed endpoints and fields, `/tracks`→`/items`, and a search limit of 10. [S5], [S6], [S7]
  - Spotify later **postponed the endpoint-access changes for existing integrations**, while the Premium requirement, user cap and Client ID limit went ahead on 9 Mar. [S5] No new date for that postponement was found (**unconfirmed**). Third-party sources conflict on whether existing apps now see the endpoint changes. **A new AFTERIMAGE app gets the full February 2026 restrictions.**
  - **Mar 2026:** the changelog reinstated `external_ids` on tracks and albums. [S10]
  - **May 2026:** the changelog added `account_id` to `GET /me`, a stable pseudonymous identifier that Spotify recommends over `id` for linking accounts. [S11]
  - **18 Jun 2026:** refresh token expiry announced (§4). [S12]
  - **23 Jul 2026:** 25 Client IDs per account, quota shared across them, `QUOTA_EXCEEDED` body added. [S8], [S9]
  - No Web API announcements for Aug–Dec 2026 were found (**unconfirmed**; the Community page also lists the quota post under 13 Aug 2026).

## 2. Extended quota mode eligibility

- **Organisations only, not individuals**, since 15 May 2025. [S1], [S4]
- Criteria on the quota-modes page: [S1]
  - a legally registered business entity;
  - an **active, launched service**;
  - **at least 250,000 monthly active users**;
  - **availability in "key Spotify markets"** (the list of markets was not found: **unconfirmed**);
  - commercial viability;
  - compliance with the Developer Terms.
- Process: apply from the app's page in the Developer Dashboard ("Request Extension"). [S13] Third parties report applying from a company email and reviews of up to 6 weeks (**unconfirmed**). [T5]
- Extended-mode apps are not affected by the February 2026 changes. [S6] Spotify did not say whether the 2024 removals can be reversed for apps extended later; it only said they apply to "new use cases" (**unconfirmed**).
- **For AFTERIMAGE:** a new product cannot reach the 250k MAU bar while capped at 5 users. In practice, a public Spotify-connected launch is not possible through the normal route without a separate commercial or partner arrangement with Spotify (**unconfirmed** whether such a route exists).

## 3. Endpoints: removed, restricted, current paths

**Removed or blocked for new and development-mode apps:**

| Endpoint or field | Status | Source |
|---|---|---|
| Recommendations (`GET /recommendations`), available genre seeds | Removed for new use cases (27 Nov 2024) | [S2] |
| Related Artists (`GET /artists/{id}/related-artists`) | Removed (2024) | [S2] |
| Audio Features, Audio Analysis | Removed (2024) | [S2] |
| Featured Playlists, Category Playlists | Removed (2024); browse endpoints also listed as removed in Feb 2026 | [S2], [S7] |
| Spotify-owned editorial and algorithmic playlists | Not accessible (2024) | [S2] |
| `preview_url` | Marked **Deprecated, nullable** in the reference; null for most tracks since late 2024; "not offered as a standalone product" | [S14], [T7] |
| Artist top tracks (`GET /artists/{id}/top-tracks`) | Removed (Feb 2026) | [S7] |
| New releases (`GET /browse/new-releases`), `GET /markets` | Removed (Feb 2026) | [S7] |
| Batch "get several" endpoints: `GET /tracks`, `/albums`, `/artists`, `/episodes`, `/shows`, `/audiobooks`, `/chapters` | Removed (Feb 2026); use `GET /tracks/{id}` etc. one at a time | [S6], [S7] |
| `GET /users/{id}`, `GET /users/{id}/playlists`, `POST /users/{id}/playlists` | Removed; use the `/me` versions | [S6], [S7] |
| Type-specific save, remove, contains and follow endpoints (`PUT/DELETE /me/tracks`, follow playlist, …) | Replaced by **`PUT`/`DELETE`/`GET /me/library`**, which take Spotify URIs | [S7], [T1] |
| Search (`GET /search`) | **`limit` max 10 (was 50), default 5 (was 20)**; paginate with `offset` | [S6], [S7] |
| Artist's albums (`GET /artists/{id}/albums`) | Available; reference shows **max limit 10, default 5** (date of change unconfirmed) | [S7], [S15] |
| Album tracks (`GET /albums/{id}/tracks`) | Available; max 50, default 20 | [S7], [S15] |

**Fields** (Feb 2026, development mode; [S7], [T1], the third-party list matching the official excerpts):

- Track: `popularity`, `available_markets` and `linked_from` removed; `external_ids` **reinstated in March**. [S10]
- Album: `popularity`, `label`, `available_markets` and `album_group` removed; `external_ids` reinstated.
- Artist: **`followers` and `popularity` removed**. The February changelog marks some entries "Reverted, see March 2026". Search excerpts confirm only the `external_ids` reversal, so whether artist `followers` and `popularity` came back is **unconfirmed**.
- **`genres`** is not in the February list. The reference marks artist `genres` deprecated, and forum reports describe it as frequently empty (**partly unconfirmed**). [T8]
- Playlist object: `tracks`→`items`. Playlist item: `track`→`item`.
- **`GET /me`: `country`, `email`, `product`, `explicit_content` and `followers` removed** for development mode. [S6]
- **Fields that remain** (inferred from the absence of removals, **not exhaustively confirmed**): `id`, `name`, `uri`, `external_urls`, `artists`, `album`, `duration_ms`, `explicit`, `track_number`, `disc_number`, `is_playable`, `images`.

**Current paths:**

| Operation | Path | Notes / scope |
|---|---|---|
| Create playlist | **`POST /me/playlists`** (`/users/{id}/playlists` removed) | Body: `name` (required), `public` (default true), `collaborative` (needs `public:false`), `description`. About 11,000 playlists per user. [S16] |
| Get current user's playlists | `GET /me/playlists` | `playlist-read-private`; collaborative playlists only with `playlist-read-collaborative`. [S7], [S17] |
| Get playlist | `GET /playlists/{id}` | For playlists the user neither owns nor collaborates on, **metadata only; `items` absent**. [S6] |
| Get playlist items | **`GET /playlists/{id}/items`** (`/tracks` removed) | Limit max 50; **403 unless the user owns or collaborates on the playlist**. [S18] |
| Add items | `POST /playlists/{id}/items` | At most 100 per request; returns `snapshot_id`. [S19] |
| Reorder / replace items | `PUT /playlists/{id}/items` | [S19], [T1] |
| Remove items | `DELETE /playlists/{id}/items` | At most 100; optional `snapshot_id`. [S19] |
| Change details | `PUT /playlists/{id}` | Still available. [S7] |
| Top items | `GET /me/top/{artists\|tracks}` | `time_range` short (~4 weeks), medium (~6 months, default) or long (~1 year); limit 50; `user-top-read`. [S20] |
| Recently played | `GET /me/player/recently-played` | Limit 50; `after`/`before` cursors in Unix ms (one or the other); `user-read-recently-played`. [S21] |
| Saved tracks | `GET /me/tracks` (still available); writes go through `/me/library` | `user-library-read`. [S7] |

- **`snapshot_id`:** every add, remove or move creates a new snapshot. Passing a `snapshot_id` targets that version; concurrent changes are merged into the latest version. [S19]
- **Followed playlists the user does not own:** a development-mode app **cannot read their tracks**, only their metadata. [S6], [S18]

## 4. OAuth

- **Flows.** Authorization Code, or Authorization Code with PKCE, for user data. Client Credentials only for non-user catalogue data. The Implicit Grant **was removed on 27 Nov 2025**. [S22], [S23]
- **Redirect URIs.** HTTPS is required, except for loopback IP literals:
  - **`http://127.0.0.1:3000/...` is allowed** (and `[::1]`);
  - **`localhost` is forbidden**;
  - you may register the loopback address without a port and supply the port at request time.
  - Enforced for new apps from 9 Apr 2025 and for all apps from **27 Nov 2025**. [S22], [S23], [S24]
- **Token lifetimes.** Access tokens last 1 hour (`expires_in`). A refresh response may or may not include a new refresh token: store a new one if it comes, otherwise keep the old one. [S25]
- **Refresh token expiry.** Refresh tokens now **expire 6 months after issue**, applying to existing apps from **20 Jul 2026**:
  - refreshing does **not** extend the 6 months;
  - an expired token returns `400 {"error":"invalid_grant"}`;
  - the user must authorize again;
  - tokens carry no issue timestamp, so store the authorization date yourself.

  For AFTERIMAGE's scheduled refreshes, this means a forced re-consent at least every 6 months. [S12]
- **Scopes** [S17], [S16]:

  | Need | Scope |
  |---|---|
  | Create or modify public playlists | `playlist-modify-public` |
  | Create or modify private playlists | `playlist-modify-private` |
  | Create collaborative playlists | both modify scopes |
  | Read private playlists | `playlist-read-private` |
  | Read collaborative playlists | `playlist-read-collaborative` |
  | Top artists and tracks | `user-top-read` |
  | Recently played | `user-read-recently-played` |
  | Saved tracks | `user-library-read` |

- **Revoking access.** The user goes to spotify.com → Account → Security and Privacy → *Manage apps* (spotify.com/account/apps) → **Remove Access**. [S26] Afterwards the app's refresh fails with `invalid_grant` [S25]. No revocation webhook was found (**unconfirmed**).

## 5. Developer Terms and Policy

The Developer Terms in force are **Version 10, effective 15 May 2025**. [S27]

**(a) ML/AI.**
- The Developer Policy prohibits using "the Spotify Platform or any Spotify Content to train a machine learning or AI model **or otherwise ingest Spotify Content into** a machine learning or AI model". [S28]
- The Terms repeat the prohibition, and so do the API reference pages and the "Building with AI" guide. [S27], [S14], [S29]
- A community moderator (not Spotify staff) said there is no exception. [T9]
- **Feeding Spotify metadata to an LLM at runtime** (for example, track names into a prompt) plausibly falls under "otherwise ingest". Spotify has published no ruling (**unconfirmed**). Treat it as prohibited unless Spotify approves it in writing.

**(b) Commercial use.**
- Commercial use of SDAs is generally not permitted. **Non-Streaming SDAs** (no playback) may only: [S28], [T10]
  - sell advertising, sponsorships or promotions on the SDA;
  - sell the SDA or access to it, including e-commerce started inside it.
- A paid "Pro" subscription for a non-streaming app appears to fall under "selling access to the SDA". No official confirmation of a subscription model was found, and community views conflict (**unconfirmed**; get Spotify's view in writing).
- Streaming SDAs, and the Web Playback SDK, require Spotify's **prior written approval** for commercial use. [S28], [S30]
- The Terms forbid **selling Spotify Content or data obtained from Spotify**. They also forbid passing Spotify-derived data, even aggregated or anonymised, to ad networks, data brokers or monetisation tools, even with the user's consent. [S27]
- The Policy prohibits creating **derived listenership metrics or user profiles for ad or marketing targeting**. [S28]
- Development Mode is explicitly "not a foundation" for a business. [S5]

**(c) Scheduled automatic changes.**
- No clause found that prohibits user-authorized automatic changes to the user's own playlists (**unconfirmed**; no explicit permission found either).
- Relevant limits:
  - no artificial inflation of play or follow counts "by bots, scripts or automated processes";
  - no "excessive service calls not strictly required";
  - no robots or scrapers.

  [S28], [S27]
- Spotify's stated aim in February 2026 was to curb automated usage. [S5]
- Combined with the quota, this argues for change-only writes driven by `snapshot_id`, and for low call volumes.

**(d) Storing and caching.**
- Spotify Content may not be stored indefinitely, and may not be stored, aggregated or compiled beyond what is "strictly necessary to operate your SDA". Only **temporary** caching of metadata and cover art is allowed. [S27]
- When a user disconnects, the app must **delete that user's Spotify personal data**: the Data Protection Appendix gives **5 days**. [S27]
- When the developer's access terminates, delete all Spotify Content. [S27]
- No fixed cache time-to-live was found (**unconfirmed**).

**(e) Attribution and branding.** [S31], [S28], [S14]
- Content from Spotify (metadata, artwork) must carry Spotify branding: the full logo (icon plus wordmark), with the icon alone only as a device app icon.
- Every item must **link back** to the matching Spotify artist, album, track or playlist. Link labels: "OPEN SPOTIFY", "PLAY ON SPOTIFY" or "LISTEN ON SPOTIFY", or "GET SPOTIFY FREE" when Spotify is not installed.
- Artwork may be resized, but **not cropped, overlaid, blurred or logo-stamped**. Metadata must not be manipulated.
- Spotify content should not sit next to content from similar services.
- No minimum logo size for web use was found (hardware pages give 70 px for the full logo).
- An explicit "not affiliated with Spotify" disclaimer requirement: **unconfirmed**.

**(f) Recommendations, combining data, unauthenticated users.**
- No clause bans playlist generation as such. However, the Policy bans products that "mimic, replicate or attempt to replace a core user experience of Spotify" without written permission, and Spotify judges this case by case. [S28], [T11]
- Recommendations and Related Artists are also unavailable (§3).
- **Transfers to another service** are allowed only so that a user can move their own personal data or playlist metadata. The Terms and the Widget Terms bar sending Spotify Content to third parties or competing services. [S28], [S27]
- Mixing or segueing with other audio is banned. [S28]
- Whether you may combine Spotify metadata with non-music data inside your own app: no specific ban found (**unconfirmed**). The caching and "strictly necessary" rules apply.
- **Showing Client Credentials catalogue search to guests:** no policy text found either way (**unconfirmed**). In Development Mode it would also draw on the shared quota.

**(g) Age.**
- The Policy (§III item 8) prohibits SDAs **directed at children**, and requires blocking known child users. [S28]
- No developer-specific minimum age was found (**unconfirmed**). Spotify's consumer minimum is generally 13, higher in some countries, per secondary sources.

**(h) Markets.**
- Extended quota requires availability in "key Spotify markets". [S1]
- No Developer Terms clause restricting an SDA to particular markets was found (**unconfirmed**). The `available_markets` and `GET /markets` data are gone in Development Mode.

## 6. Rate limits

- The rate limit is computed over a **rolling 30-second window**. It is lower in Development Mode, and Spotify publishes no numbers. [S13]
- Exceeding it returns **429 with `Retry-After` in seconds**: wait that long, then back off exponentially. [S13], [S29]
- The development-mode **quota** is separate: shared across the developer account, flagged `"reason":"QUOTA_EXCEEDED"`. One report saw `Retry-After` of about 86,000 s (about 24 h, single report). [S8], [T6]

---

## Feasibility verdict per AFTERIMAGE feature

| Feature | Verdict | Why |
|---|---|---|
| Playlist creation | **Supported** | `POST /me/playlists` with the modify scopes. Development Mode allows only 5 users and requires an owner with Premium. |
| Playlist reading | **Restricted** | Items readable only for owned or collaborative playlists. Followed playlists give metadata only. |
| Playlist modification | **Supported** | `POST`/`PUT`/`DELETE /playlists/{id}/items`, 100 items per call, `snapshot_id`. |
| Track discovery (search) | **Restricted** | Search capped at 10 results per page; no new releases, browse or featured playlists. |
| Artist/album metadata | **Restricted** | Single-item GETs only; no top tracks; no popularity or followers (artist reversal unconfirmed), no label; genres unreliable; artist albums capped at 10 per page. |
| Listening history | **Supported** | Top items and recently played (50) remain; no full history. |
| Recommendations | **Prohibited** (for new apps) | Recommendations and Related Artists removed in 2024. Your own logic is allowed only within the "core experience" and AI limits. |
| Audio features | **Prohibited** (for new apps) | Audio Features and Audio Analysis removed in 2024. |
| Automated scheduled management | **Restricted** | Not prohibited, but limited by the shared quota, the "excessive calls" rule and **refresh tokens expiring after 6 months**. |
| ML/AI | **Prohibited** | No training on, or ingestion of, Spotify Content. LLM use at runtime is likely covered (unconfirmed). |
| Monetisation (Pro subscription) | **Unconfirmed** (leaning Restricted) | Non-streaming apps may sell access or ads; a subscription is not explicitly confirmed. No reselling of data, no ad targeting. Mass-market launch is blocked by Development Mode's 5 users and the 250k-MAU extended bar. |
| Public access (guests, unauthenticated) | **Unconfirmed** | No clause found; Client Credentials calls consume the quota; for public launch the extended-quota bar applies. |

**Overall:** technically, every core AFTERIMAGE playlist feature works for **up to 5 allowlisted users** under an owner with Premium. A public freemium launch on Spotify is **not feasible through the standard route** until the product, run by a registered organisation, has 250k MAU. Plan for a non-Spotify-first launch, another music provider, or direct contact with Spotify's partnerships team.

---

## Sources (all accessed 2026-12-07 through web-search excerpts; direct fetches of developer.spotify.com were blocked by this session's network)

Official (developer.spotify.com and spotify.com):
- [S1] Quota modes: https://developer.spotify.com/documentation/web-api/concepts/quota-modes
- [S2] Introducing some changes to our Web API (27 Nov 2024): https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api
- [S3] Improving the developer and user experience for third-party apps (27 May 2021): https://developer.spotify.com/blog/2021-05-27-improving-the-developer-and-user-experience-for-third-party-apps
- [S4] Updating the Criteria for Web API Extended Access (15 Apr 2025): https://developer.spotify.com/blog/2025-04-15-updating-the-criteria-for-web-api-extended-access
- [S5] Update on Developer Access and Platform Security (6 Feb 2026): https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security
- [S6] February 2026 Web API Dev Mode Changes, Migration Guide: https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide
- [S7] Web API Changelog, February 2026: https://developer.spotify.com/documentation/web-api/references/changes/february-2026
- [S8] Web API quota updates for Development Mode (23 Jul 2026): https://developer.spotify.com/blog/2026-07-23-web-api-quota-updates
- [S9] Web API Changelog, July 2026: https://developer.spotify.com/documentation/web-api/references/changes/july-2026
- [S10] Web API Changelog, March 2026: https://developer.spotify.com/documentation/web-api/references/changes/march-2026
- [S11] Web API Changelog, May 2026: https://developer.spotify.com/documentation/web-api/references/changes/may-2026
- [S12] Introducing refresh token expiration (18 Jun 2026): https://developer.spotify.com/blog/2026-06-18-refresh-token-expiration
- [S13] Rate limits: https://developer.spotify.com/documentation/web-api/concepts/rate-limits
- [S14] Get Track reference: https://developer.spotify.com/documentation/web-api/reference/get-track
- [S15] Get Artist's Albums: https://developer.spotify.com/documentation/web-api/reference/get-an-artists-albums ; Get Album Tracks: https://developer.spotify.com/documentation/web-api/reference/get-an-albums-tracks
- [S16] Create Playlist: https://developer.spotify.com/documentation/web-api/reference/create-playlist
- [S17] Scopes: https://developer.spotify.com/documentation/web-api/concepts/scopes
- [S18] Get Playlist Items: https://developer.spotify.com/documentation/web-api/reference/get-playlists-items
- [S19] Playlists concept: https://developer.spotify.com/documentation/web-api/concepts/playlists ; Add Items: https://developer.spotify.com/documentation/web-api/reference/add-items-to-playlist ; Remove Items: https://developer.spotify.com/documentation/web-api/reference/remove-items-playlist ; Update Items: https://developer.spotify.com/documentation/web-api/reference/reorder-or-replace-playlists-items
- [S20] Get User's Top Items: https://developer.spotify.com/documentation/web-api/reference/get-users-top-artists-and-tracks
- [S21] Get Recently Played Tracks: https://developer.spotify.com/documentation/web-api/reference/get-recently-played
- [S22] Redirect URIs: https://developer.spotify.com/documentation/web-api/concepts/redirect_uri
- [S23] Reminder: OAuth Migration, 27 November 2025 (14 Oct 2025): https://developer.spotify.com/blog/2025-10-14-reminder-oauth-migration-27-nov-2025
- [S24] Increasing the security requirements for integrating with Spotify (12 Feb 2025): https://developer.spotify.com/blog/2025-02-12-increasing-the-security-requirements-for-integrating-with-spotify ; Migrate away from insecure redirect URIs: https://developer.spotify.com/documentation/web-api/tutorials/migration-insecure-redirect-uri
- [S25] Refreshing tokens: https://developer.spotify.com/documentation/web-api/tutorials/refreshing-tokens ; Authorization Code with PKCE: https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow
- [S26] Spotify support, Spotify on other apps: https://support.spotify.com/us/article/spotify-on-other-apps/
- [S27] Spotify Developer Terms (v10, effective 15 May 2025): https://developer.spotify.com/terms
- [S28] Spotify Developer Policy: https://developer.spotify.com/policy
- [S29] Building with AI: https://developer.spotify.com/documentation/web-api/tutorials/building-with-ai
- [S30] Web Playback SDK: https://developer.spotify.com/documentation/web-playback-sdk ; Compliance tips: https://developer.spotify.com/compliance-tips
- [S31] Design & Branding Guidelines: https://developer.spotify.com/documentation/design

Third-party (secondary; used for dates or corroboration only):
- [T1] rspotify issue #550 (fetched directly; Feb–Mar 2026 field and endpoint list): https://github.com/ramsayleung/rspotify/issues/550
- [T2] TechCrunch, 6 Feb 2026: https://techcrunch.com/2026/02/06/spotify-changes-developer-mode-api-to-require-premium-accounts-limits-test-users/
- [T3] Neowin: https://www.neowin.net/news/spotify-now-requires-premium-accounts-for-developer-mode-api-access/
- [T4] itechguides: https://www.itechguides.com/spotify-changes-developer-mode-api-to-require-premium-accounts-and-limit-test-users/
- [T5] vorplabs (extended quota process notes): https://vorplabs.com/agent-tools/spotify-api-changes
- [T6] GitHub issue on the Development Mode quota (community estimate): https://github.com/RadiatorTwo/LoupixDeck.Plugin.SpotifyPremium/issues/15
- [T7] Spotify Community, Preview URLs Deprecated?: https://community.spotify.com/t5/Spotify-for-Developers/Preview-URLs-Deprecated/td-p/6791368
- [T8] Spotify Community, artist genres not returned: https://community.spotify.com/t5/Spotify-for-Developers/Get-Artist-API-is-not-returning-any-or-all-Genres/td-p/6880841
- [T9] Spotify Community, AI/ML clarification: https://community.spotify.com/t5/Spotify-for-Developers/Clarification-on-using-Spotify-data-with-AI-ML-models/td-p/6033126
- [T10] Spotify Community, Is My Playlist App Considered a Streaming App?: https://community.spotify.com/t5/Spotify-for-Developers/Is-My-Playlist-App-Considered-a-Streaming-App/td-p/6939262
- [T11] Spotify Community, AI playlist apps policy question: https://community.spotify.com/t5/Spotify-for-Developers/AI-Spotify-Policy-in-Apps-such-as-PlaylistAI-and-Playlistable/m-p/5862887/highlight/true
- AppleInsider, 12 Oct 2020 (playlist-transfer enforcement): https://appleinsider.com/articles/20/10/12/spotify-reportedly-threatens-developers-over-transferring-playlists-to-other-services
