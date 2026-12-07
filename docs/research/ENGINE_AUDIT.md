# Playlist engine audit

Read-only audit, 7 Dec 2026. Scope: `src/engine/**`, `src/server/spotify/**`, `src/providers/**`, `src/server/providers.ts`, `src/server/actions/create.ts`, `src/server/jobs/refresh.ts`, the schema parts they use, and docs/ARCHITECTURE.md, docs/RECOMMENDATIONS.md and docs/AUTOMATION.md. `src/server/providers/` does not exist; provider selection is in `src/server/providers.ts`. `pnpm vitest run src/engine`: 31 tests passed.

## 1. End to end generation

**Request.** `GenerationRequest` = `{ name, targetDurationMs, references: Reference[], advanced?: AdvancedControls, seed? }` (src/lib/playlist-types.ts:75-82). References are track, artist, album, playlist, genre, mood or text (playlist-types.ts:44-54). Advanced controls cover genres, moods, energy 1–5, vocals, discovery, maxPerArtist, explicit, year range, excluded artists and track keys, and includeReferenceTracks (playlist-types.ts:56-73). `generateAction` validates the request, checks the allowance, loads feedback for members, and calls `generatePlaylist` with `maxCalls: 60` and a `Math.random` seed (src/server/actions/create.ts:90-110).

**Reference resolution** (src/engine/pipeline.ts:24-71). Up to 12 references are read in parallel (pipeline.ts:56): track → `getTrack`; artist → `getArtist`; album → `getAlbumTracks` (first 6 non-filler tracks become context) plus `getArtist` on the lead artist (pipeline.ts:36-42); playlist → the user's library, first 60 tracks (pipeline.ts:43-46); genre, mood and text become strings (pipeline.ts:47-48). Then `enrichGenres` runs on the reference and context tracks (pipeline.ts:64-67).

**Free text** (`parseText`, src/engine/intent.ts:87-139). This is pure lexicon matching:
- genres: the ~209-row taxonomy's ids, labels and aliases, longest first (intent.ts:91-106);
- moods: 28 hand-written rules that also set energy, vocals and fallback genres (intent.ts:38-66, 109-116);
- era: decade and year-range regexes (intent.ts:68-70, 117-132);
- recency: the words new, latest, recent, fresh (intent.ts:133);
- leftovers: up to 3 unmatched phrases become search terms (intent.ts:134-138).

**Intent** (`buildIntent`, intent.ts:163-256). Genre weights are summed per source and normalised to the top 8 (intent.ts:208, 153-160):

| Source | Weight |
|---|---|
| Reference track genres | 1.5 × 2 / number of genres (intent.ts:173-175) |
| Context track genres | 0.6 × 2 / number of genres (intent.ts:173-175) |
| Artist genres | 3 / number of genres (intent.ts:179) |
| Text genres | 3 (intent.ts:183) |
| Advanced genres | 5 (intent.ts:194) |
| Moods alone (no genre) | genres with a matching mood (intent.ts:200-206) |

The other parts:
- energy target: the mean of the reference estimates, blended 60/40 with the genre energy; the advanced value overrides it (intent.ts:209-217);
- default artist cap: 2 up to 45 minutes, 3 up to 120, 4 beyond (intent.ts:234-235).

**Gathering** (`gatherCandidates`, src/engine/gather.ts:76-186). It works within a call budget, counted per method call (gather.ts:40-56). The steps:
1. Up to 6 anchor artists, each `getArtist` + `getArtistAlbums` + 2–3 `getAlbumTracks` (gather.ts:116-124). Only tracks where the anchor is the primary artist are kept, unless the album has 3 tracks or fewer (gather.ts:105).
2. `similarArtists` if the provider has it (gather.ts:127-136). The demo catalogue does; Spotify does not.
3. Up to 4 primary genres via `artistsForGenre`, a random first or second page; each artist then costs albums + one album's tracks (gather.ts:139-160).
4. Widened genres: neighbours, then sub-genres, then 2-step neighbours. Two are always browsed, more while the pool is thin (gather.ts:163-169; genres.ts:333-343).
5. A track search for each unknown term (gather.ts:172-174).
6. `enrichGenres` on the tracks that still have no genres (gather.ts:177-182).

It stops early at 4× the wanted tracks with 1.5× the artists needed (gather.ts:95-96). Wanted tracks = target / 3.5 minutes (pipeline.ts:84).

**Spotify endpoints used** (src/server/spotify/catalog.ts):
- `GET /search` (limit ≤10; artist search with a `genre:"…"` filter, or track search) (catalog.ts:54-73, 116-121);
- `GET /artists/{id}` (catalog.ts:83-89);
- `GET /artists/{id}/albums` (album and single, up to 2 pages of 10) (catalog.ts:91-105);
- `GET /albums/{id}` (catalog.ts:107-114);
- `GET /tracks/{id}` (catalog.ts:75-81).

**Scoring** (`scoreCandidate`, src/engine/select.ts:85-132):

| Factor | Weight | Line |
|---|---|---|
| Genre fit (`profileSimilarity`, 0..1; genre-less tracks get 0.6/0.5/0.35 by provenance) | ×1.0 | 90-92, 97 |
| Energy fit `1 − |est − target| / (2.5·spread)` (0.6 if unknown) | ×0.45 | 93-97 |
| Provenance: reference 1, reference-artist 0.32, context 0.28, similar-artist 0.18, genre 0.1, search 0.05, existing 0.2 | additive | 47-55, 97 |
| Vocals mismatch | −0.4 × |vocal − want| | 100-103 |
| Mood overlap with the genres' moods | +0.08 each, max 2 | 104-108 |
| Popularity vs discovery (only if popularity ≠ null) | ±0.075 | 109-114 |
| Alternate version (remix/vip −0.12, others −0.22) | penalty | 115-116 |
| Filler (intro, skit… or <70 s) | −0.5 | 117; track-text.ts:66-71 |
| Liked track | +0.15 | 118 |
| `discourage` set | −0.35 (never set by any caller) | 119 |
| Seeded jitter | 0..0.06 | 122-123 |

Genre similarity rests entirely on the taxonomy: 1 for the same genre, 0.75 for neighbours, 0.55/0.45 within a family, 0.35 for two steps, 0.15 for related families (src/engine/genres.ts:371-383, 396-411).

**Filters** (`isExcluded`, select.ts:68-83):
- caller exclusions and excluded track keys;
- disliked tracks and artists;
- excluded artists, by id or name;
- explicit tracks when avoided (references exempt);
- the year range;
- duration outside 45 s–20 min.

Duplicates are dropped by ISRC and by song key (base title + primary artist), keeping the best-scoring version (select.ts:141-153; track-text.ts:55-64).

**Selection and duration fit** (`selectTracks`, select.ts:171-284).
- Quality floor: max(0.35, 0.45 × best) (select.ts:193-194).
- Greedy fill to target − 60 s, under the hard artist cap, with −0.22 for each earlier track by the artist and −0.08 for each by the album, a genre-balance pull of ±0.15, and −0.3 for overshooting by more than 4 minutes (select.ts:201-238).
- Up to 3 swap passes to bring the total within 60 s (select.ts:242-268).
- One short filler if the gap is still over 60 s (select.ts:271-278).
- The artist cap counts only the primary artist (select.ts:187, 208).

**Sequencing** (src/engine/sequence.ts). An energy arc: opens at 40%, peaks at 65% of the way, closes at 50% (sequence.ts:29-33). The transition cost (sequence.ts:42-47) is the sum of:
- genre distance × 0.9;
- |Δenergy| / 4 × 1.1;
- 0.1 if the vocal difference is over 0.6;
- 0.1 if the years differ by more than 25.

The order is built greedily, then improved by random pair swaps (min(6000, 60n) iterations), with artist spacing penalties of 3, 1 and 0.4 at 1, 2 and 3 places, and pinned items held in place (sequence.ts:49-64, 73-132).

**Track metadata** (`Track`, playlist-types.ts:14-32; mapped in src/server/spotify/map.ts:35-52):
- from Spotify: id, title, artists {id, name}, album {id, name, releaseYear, imageUrl, type}, durationMs, explicit, isrc, popularity (if returned) and externalUrl;
- genres: always `[]` from the track; filled from the artist (`genreSource: "artist"`) through `getArtist`, and mapped to taxonomy ids, with unknown labels dropped (map.ts:26-28; genres.ts:386-394);
- energy and vocal presence: derived at run time from genres and the title, never stored (src/engine/features.ts:22-47).

## 2. Refresh and rotation

`runRefresh` (src/server/jobs/refresh.ts:42-191). The steps:
1. It takes the run slot (refresh.ts:44-57).
2. It reads the remote playlist. A different snapshot whose track ids or order differ counts as an external change (src/server/playlists.ts:209-219).
3. On an external change it skips the run, or adopts the remote order, keeping lock and pin flags and stored genres, and enriches new tracks (refresh.ts:116-129; playlists.ts:222-228).
4. `refreshPlaylist` runs with `maxCalls: 40` and seed `hash(playlistId:runId)` (refresh.ts:136-137).
5. It saves a version, re-checks the snapshot, and writes a full replacement (refresh.ts:146-163).

`smartRefresh` (src/engine/operations.ts:201-282):
- **What is swapped:** round(n × rotation%), at least 1, unlocked and unpinned only (operations.ts:206-210). The staleness score is (1 − identity fit) × 1.2 + min(1, age / 120 days) × 0.8 + rand × 0.25. Disliked tracks get +5 and over-cap artists +1 (operations.ts:220-232).
- **Replacements** go through `selectTracks`, excluding current, recently removed and churned keys (operations.ts:238-246), with a drift guard of identity fit ≥ 0.45 (operations.ts:248). Shortfalls put the removed tracks back (operations.ts:254-260).
- **Order:** the result is fully re-sequenced except pinned slots (operations.ts:280, 285-287).
- **Rotation memory** (playlists.ts:169-187): `track_history` events from the last 365 days. Removals within 90 days form the cool-down; tracks removed more than once are churned forever; each track's last add date feeds staleness. Events are written on every `addVersion` (playlists.ts:144-148).
- **Explanations:** each added item's `reason` (operations.ts:265); counts in the notes (operations.ts:249, 259, 278); the notes stored as `playlist_versions.note` and in `refresh_runs.message` (refresh.ts:146, 166). Why a track was *removed* is not recorded.
- The identity is reconstructed by `intentFromIdentity` (intent.ts:259-278), not from the stored request (see §7).

## 3. Spotify data in decisions, persistence and leakage

**Used in ranking:**
- artist genre labels (genre fit, estimated energy, vocals, moods, sequencing, identity);
- track title text (version detection, filler detection, energy offsets: track-text.ts:8-31, features.ts:11-27);
- duration, explicit, release year, ISRC;
- popularity, when present (select.ts:109-114);
- search results, and which artists Spotify returns for `genre:` queries;
- album structure (newest, longest).

None of it is audio, audio features, recommendations or related artists (catalog.ts:9-14; genres.ts:4-8). All of it is algorithmic processing of Spotify metadata to rank and order tracks. **Flag:** the per-playlist `IdentityProfile` (genre weights, anchor artists, energy mean, explicit share) is a derived profile built from Spotify metadata and persisted (operations.ts:12-41; schema.ts:119). It describes a playlist, not a person, but it should be judged against Spotify's terms on derived data.

**Latent user profiling:** `SpotifyLibrary.familiarTrackIds` reads top tracks, recently played and saved tracks (src/server/spotify/library.ts:77-94). It is never called. `/api/auth/spotify` requests the history scopes when `?history=1` (src/app/api/auth/spotify/route.ts:27-32; src/lib/spotify-scopes.ts:4). No UI link sets it was found. docs/COMPLIANCE.md:46 says listening history is "not requested".

**Persisted Spotify content:**

| Store | Holds | Kept |
|---|---|---|
| `playlist_versions.items` | full `Track` JSON per item: titles, artist and album names, image URLs, ISRC, popularity, genres (schema.ts:133) | Members: 50 versions (src/lib/limits.ts:28). Owner: `versionsKept: 0` (src/server/allowances.ts:43), and `addVersion` prunes only when keep > 0 (playlists.ts:132), so the owner's versions are never pruned. Everything lasts as long as the playlist. |
| `playlists.request` | references with labels and image URLs (schema.ts:118) | as long as the playlist |
| `playlists.identity` | anchor artist names (schema.ts:119) | as long as the playlist |
| `track_history.track_key` | normalised "title::artist" (schema.ts:198-208) | 400 days (src/server/retention.ts:18) |
| `feedback.label` | track or artist names (schema.ts:210-223) | until deleted |

In-memory TTL caches per instance (catalog.ts:18-22, 71-112; cache.ts:6):

| Cache | TTL |
|---|---|
| Artists | 12 h |
| Album tracks | 12 h |
| Album lists | 6 h |
| Tracks | 6 h |
| Searches | 10 min |

docs/COMPLIANCE.md:191 already flags version history as a retention risk.

**Logs, analytics, third parties:** `spotifyFetch` logs only the operation and status (src/server/spotify/http.ts:120). `api_usage` stores per-day counts per operation (http.ts:53-64). Refresh failures log the playlist id and a redacted message (refresh.ts:188; src/server/log.ts:7-29). Reference warnings carry track titles into `summary.notes`, which go to the client only (pipeline.ts:32, 53, 88). No analytics or AI SDKs (privacy page, src/app/legal/privacy/page.tsx:51; COMPLIANCE.md:53). Vercel console logs are the only external sink.

## 4. Strengths

- A pure engine behind a `CatalogSource` interface, with the same code for Spotify and demo (pipeline.ts:11-14; providers/types.ts:50-64).
- Deterministic: mulberry32 seeds, per-artist seeded album picks, results merged in a fixed order despite parallel calls (random.ts:1-29; gather.ts:16-19, 102). Tested under jittered latency (engine.test.ts:281-293).
- A call budget, a global concurrency cap of 5, 429 handling with up to 5 s inline waits, 12 s timeouts, one retry on 5xx (gather.ts:40-56; http.ts:21, 86, 104-119).
- Solid duplicate and version handling: ISRC, song key, version-aware track key (track-text.ts).
- Drift-resistant refresh against a stored identity, rotation memory, lock and pin semantics, idempotent writes, external-edit safety (operations.ts:195-282; refresh.ts:150-153).
- Plain-language reasons and limitations shown to users (select.ts:125-131; operations.ts:86-89).
- An evaluation script and a demo catalogue designed with duplicate and remix traps (scripts/eval-engine.ts; src/providers/demo/catalog.ts:117-126).

## 5. Weaknesses

- **Genre-only matching.** Quality depends on artist genres that Spotify often leaves empty (RECOMMENDATIONS.md:7). Genres are artist-level, not track-level. Unknown Spotify genre strings are dropped (genres.ts:386-394). The similarity table is coarse: five steps (genres.ts:371-383).
- **No audio metadata.** No BPM, key, measured energy, valence, danceability, loudness or language. "Energy" is the mean of genre energies plus a title-based offset (features.ts:22-27), so all tracks by one artist share an energy, and the sequencing arc and transitions mostly reorder by artist genre.
- **Naive text parsing:**
  - word lists, no negation or semantics: "no vocals" alone matches both the instrumental rule and the "vocals" rule, and the 1–1 tie resolves to `"vocal"` (intent.ts:64-65, 221);
  - "love", "work" and "game" trigger moods;
  - the substring removal can cut words (intent.ts:103), for example "emotional emo" leaves the search term "tional emo".
- **Ranking.** Hand-tuned constants, no learning. Popularity is null on Spotify for new apps, so the discovery term is dead in production but active on the demo catalogue's random popularity (catalog.ts:110). Candidates come only from shallow browsing: 1–3 albums per artist, 10 results per search.
- **Sequencing.** Swaps only, recomputing the full cost each time (O(n) per iteration; sequence.ts:121-130). No harmonic or tempo mixing, no explicit opener or closer choice beyond a −0.2 bonus for references (sequence.ts:62).
- **Personalisation:**
  - feedback is dislike track/artist (hard exclusion) and like track (+0.15, only if the track happens to be in the pool) (select.ts:73-74, 118);
  - liked tracks never seed gathering;
  - `users.preferences` (explicit, discovery, excludedArtists, default duration) is stored (schema.ts:25, 36-42) but never read by the engine or the create page (src/app/(app)/create/page.tsx:22; create-flow.tsx:43);
  - no listening history.
- **Repetition.** Rotation memory is per playlist only. Nothing stops the same tracks appearing across a user's playlists.
- **Diversity.** Primary-artist cap and album penalty only. Features are uncounted. No era, popularity or label spread.

## 6. Interfaces for new providers or an AI intent layer

```ts
// src/providers/types.ts:50-64
interface CatalogSource {
  readonly id: ProviderId;                       // "spotify" | "demo"
  search(q: string, types: ("track"|"artist"|"album")[], opts?: { limit?: number; offset?: number }): Promise<SearchResults>;
  getTrack(id: string): Promise<Track | null>;
  getArtist(id: string): Promise<ArtistInfo | null>;
  getArtistAlbums(id: string, opts?: { limit?: number }): Promise<AlbumInfo[]>;
  getAlbumTracks(id: string): Promise<Track[]>;
  artistsForGenre(genreId: string, opts?: { limit?: number; offset?: number }): Promise<ArtistInfo[]>;
  similarArtists?(id: string): Promise<ArtistInfo[]>;
  enrichGenres(tracks: Track[]): Promise<Track[]>;
}
// src/engine/pipeline.ts:16-21, 77, 109, 115, 122
interface PipelineContext { source: CatalogSource; playlistTracks?: (id: string) => Promise<Track[]>; feedback?: Feedback; maxCalls?: number }
generatePlaylist(ctx, request: GenerationRequest): Promise<{ draft: PlaylistDraft; pool: ScoredCandidate[]; intent: Intent; calls: number }>
// src/engine/intent.ts:87, 163, 259
parseText(input: string): TextSignals
buildIntent(request: GenerationRequest, refs: ResolvedReferences): Intent
intentFromIdentity(identity: IdentityProfile, opts): Intent
// src/engine/gather.ts:76 / select.ts:85,171 / sequence.ts:73 / operations.ts:67,201
gatherCandidates(source, intent, opts: GatherOptions): Promise<GatherResult>
scoreCandidate(c: Candidate, intent: Intent, opts: ScoreOptions): ScoredCandidate
selectTracks(candidates: Candidate[], intent: Intent, opts: SelectOptions): SelectResult
sequence(items: PlaylistItem[], opts: SequenceOptions): PlaylistItem[]
generate(input: GenerateInput): GenerateOutput;  smartRefresh(input: RefreshInput): RefreshOutput
```

Where new work can plug in:
- **AI intent layer:** `parseText` → `TextSignals` and `buildIntent` → `Intent` (intent.ts:10-27) form a clean seam. An LLM could emit `TextSignals` or an `Intent` directly.
- **Metadata provider (BPM, key, energy):** there is no slot. `Track` has no feature fields, and `features()` reads only genres and the title (features.ts:44-47). A second interface (for example `enrichFeatures(tracks)`) would be needed, and `CatalogSource` mixes catalogue access with genre enrichment.
- **Provider selection:** hard-wired in `catalogFor` (src/server/providers.ts:43-52).

## 7. Tests and confirmed bugs

`src/engine/engine.test.ts`, 31 tests on the demo catalogue:
- 9 genre scenarios: duration within max(6%, 4 min), no duplicate songs or ISRCs, artist cap, ≥6 artists, genre fit ≥0.6, no adjacent same artist, ≤80 calls (engine.test.ts:28-67);
- reference locking, exclusions, explicit avoidance, cap of 1, determinism, 20/150-minute targets, empty request, dislikes (69-112);
- text parsing and aliases (114-129), versions (131-147), pins and flow gain (149-168);
- 15 refreshes: share, locks, pins, no recycling, duration ±8 min, identity fit ≥0.7 (170-201);
- all locked (203-209), replacement and rebuild (211-230), umbrella genres (232-249), latency determinism (281-293).

Not tested: `intentFromIdentity`, external-change adoption, budget enforcement, Spotify mapping. The DB tests (tests/db/refresh.test.ts) cover the job.

Bugs confirmed by reading the code:
1. **Refresh, replace and rebuild drop the user's request controls.** `intentFromIdentity` sets empty exclusions, the default artist cap, `years.to: null` and an explicit setting inferred from the identity (intent.ts:259-278). The stored `playlists.request` is never used (refresh.ts:132-137; pipeline.ts:109-126), so excluded artists can come back.
2. **"new" anywhere sets a hard recent-years filter.** "new wave", "new age" or "New York" give `from = this year − 1` (intent.ts:133, 188), and older tracks are then excluded (select.ts:76-79).
3. **"no vocals" alone resolves to vocal** (intent.ts:64-65, 221).
4. **The call budget is not a cap:**
   - `enrichGenres` makes up to 25 `getArtist` calls outside the budget (gather.ts:177-182; catalog.ts:123-130);
   - reference resolution is unbudgeted (pipeline.ts:24-71);
   - `getArtistAlbums` makes 2 HTTP calls for one budget unit (catalog.ts:96-102).
5. **`Budget.spend` swallows auth and quota errors** (only `rate_limited` is rethrown, gather.ts:52), so it keeps calling after `QUOTA_EXCEEDED` and returns a silently thinner pool.
6. **Docs say a refresh keeps the order** (operations.ts:196-199; refresh.ts:24-25; docs/AUTOMATION.md:22), but it re-sequences every unpinned track (operations.ts:280).
7. **Dead code:** "prefer a share of new music" is a comment only (operations.ts:251); `discourage` and `skipArtists` are never passed (select.ts:62; gather.ts:31).

## 8. Performance

Budgets:

| Operation | Budget |
|---|---|
| Generation | 60 (create.ts:105) |
| Replacement | 24 (create.ts:128; pipeline.ts:111) |
| Refresh | 40 (refresh.ts:137) |
| Rebuild | 60 (pipeline.ts:124) |

On top of the budget, a generation can make about 12–24 reference calls, up to 50 enrichment calls for references and 25 for candidates, and the second album page. So a cold generation can approach ~150 Spotify requests. Warm caches cut this a lot.

A refresh adds a playlist read, a track read on external change, up to 25 enrichment calls, a snapshot re-check and ⌈n/100⌉ writes (refresh.ts:109-156; library.ts:60-68).

Concurrency is 5 per server instance, shared by all users (http.ts:21-41). There are no cross-instance caches or limits. Sequencing costs O(n × min(6000, 60n)), up to 6000 full-cost evaluations at 400 tracks (sequence.ts:121).

## Baseline metrics we can measure (demo catalogue)

`scripts/eval-engine.ts` already computes length error, duplicates, artist count, max per artist, genre fit, adjacent same artist, flow gain vs shuffle and calls (eval-engine.ts:44-62). A harness could add:

- **Artist diversity:** unique primary artists / tracks; Gini or entropy of tracks per artist; featured-artist repeats.
- **Album concentration:** max tracks per album.
- **Duplicate rate:** by ISRC, by song key, and alternate versions of the same song (`versionOf`).
- **Duration error:** |total − target| / target; track-count variance across seeds.
- **Genre adherence:** mean `profileSimilarity` to the requested genres; share of tracks with fit ≥0.7; share with no genres.
- **Genre-mix fidelity:** KL divergence or L1 distance between the intended weights and the realised genre mass.
- **Energy-arc fit:** mean |estimated energy − `arcTarget`|. Note it is circular while energy comes from genres.
- **Transitions:** `avgTransition`; same-artist neighbours within 3 places.
- **Constraint compliance:** explicit, excluded artists, year range, artist cap. Run this also after refresh, to expose bug 1.
- **Seed stability:** Jaccard overlap between seeds (variety) and between identical seeds (must be 1).
- **Rotation:** share swapped vs requested; recycled within the cool-down; identity-fit drift over N refreshes; removed tracks that were the stalest.
- **Cost:** provider calls per generation, including the unbudgeted ones (wrap `CatalogSource` as engine.test.ts:253-279 does); wall time under simulated latency.
- **Text parsing:** a labelled prompt set scored on genres, moods, energy, era and vocals (catches bugs 2 and 3).

Caveat: the demo catalogue has `similarArtists` and full genre coverage, and Spotify has neither (catalog.ts:212-223, 111). Run the harness with `similarArtists` removed and a share of genres blanked, to approximate Spotify.
