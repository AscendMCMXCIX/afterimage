# Playlist engine: quality baseline

Recorded 7 Dec 2026 against the engine described in docs/research/ENGINE_AUDIT.md, before the redesign. Nothing under `src/` was changed to take it. Every number below is copied from the run of `pnpm eval:quality baseline`. The full per-case, per-seed data is in `scripts/eval/results/baseline.json`. The run takes about 12 seconds. Apart from the wall-time and engine-time rows, its output is identical from one run to the next.

## Method

**Harness** (`scripts/eval/`):

| File | Role |
|---|---|
| `prompts.ts` | 63 labelled cases |
| `sources.ts` | Catalogue wrappers: call counting, latency, the spotify-like mode |
| `metrics.ts` | Pure per-playlist metrics |
| `text-parsing.ts` | Scores `parseText` and `buildIntent` |
| `refresh.ts` | Rotation study |
| `run.ts` | Runs everything, prints the summary, writes JSON |

Usage: `pnpm eval:quality [label] [--seeds N] [--only id,id]`.

**Prompt set.** There are 63 cases: 21 genre, 10 listening context, 18 tricky language, 11 advanced-control and 3 reference-led. Each case is a `GenerationRequest` as the create page sends it (text, genre, mood, artist or track references; a 60-minute target unless stated; advanced controls where relevant), plus human labels:
- expected genre ids or families, and genres ruled out;
- vocals, energy band (low <2.6, mid 2.6–3.6, high ≥3.6 on the engine's 1–5 scale), era;
- excluded artist names, artist cap, explicit avoidance;
- "deep cuts", a stated journey (build or wind-down);
- whether the text's "new" means new releases.

Seven cases ask for genres with no demo artists: city pop, amapiano, black metal, hyperpop, classical, new wave and new age (`inCatalogue: false`). The demo catalogue only has artists in 56 genres, all released from 2008 to 2026, so a pre-2008 era cannot be met either. These cases stay in to show how the engine degrades.

**Runs.** Each case runs with 3 seeds (7919, 15838, 23757) through `generatePlaylist` with `maxCalls: 60`, as `generateAction` calls it. Seed 7919 is then run again behind a seeded 5–40 ms delay on every provider call. That run gives the wall time and checks that the playlist is identical.

**Catalogue modes:**
- **demo**: the demo catalogue as it is.
- **spotify-like**, which approximates Spotify for new apps:
  - `similarArtists` is removed and `popularity` is null;
  - tracks arrive without genres (`genreSource: "none"`), as `mapTrack` returns them;
  - about 40% of artists have their genres blanked (seeded by artist id). These artists also drop out of `artistsForGenre`, as artists without genre data never match Spotify's `genre:` search;
  - `enrichGenres` makes one counted `getArtist` per distinct primary artist (first 25), as `src/server/spotify/catalog.ts` does.

**Ground truth.** Genre, energy, vocal and popularity measures read each chosen track's real demo record, not what the engine saw. So in spotify-like mode, a track whose genres were hidden from the engine is still judged on what it is. Coverage (tracks without genres) reads what the engine saw.

**Refresh study.** Ten playlists are each generated with seed 7919 and refreshed 10 times through `refreshPlaylist` (`maxCalls: 40`, rotation 15%, the default), one simulated week apart. The rotation memory is kept as `playlists.ts` builds it: removals within 90 days form the cool-down, tracks removed twice are churned, and add dates are kept. Every pass is measured against the **original request**, not the stored identity.

**Composite score.** It is used only to rank cases, worst first. It weights:

| Component | Weight |
|---|---|
| Genre fit (else expected-family share, else energy-in-band share) | 0.30 |
| Duration, 1 − min(1, 4 × error) | 0.15 |
| No hard-constraint violation | 0.15 |
| Vocals compliance | 0.10 |
| Energy-in-band share | 0.10 |
| No ruled-out genre | 0.05 |
| Era share | 0.05 |
| min(1, 1.5 × unique-artist ratio) | 0.05 |
| No duplicates | 0.05 |

A failed or empty generation scores 0.

## Metric definitions

| Metric | Definition |
|---|---|
| Duration error | \|total − target\| / target |
| Duplicate rate | (tracks − distinct song keys) / tracks; song key = base title + primary artist (`songKey`) |
| ISRC duplicates | tracks − distinct ISRCs |
| Alternate versions | song keys carried by more than one `trackKey` (remix, live, … of one song) |
| Unique artist ratio | distinct primary artists / tracks |
| Max per artist / album | largest count of tracks by one primary artist, or from one album; "any credit" counts featured artists too |
| Artist entropy | Shannon entropy of tracks per primary artist ÷ ln(tracks); 1 = every track by a different artist |
| Genre fit | mean `profileSimilarity(true genres, uniform profile of the labelled genres)`; "≥0.7" is the share of tracks at or above 0.7 |
| Expected-family share | share of tracks with a genre in a labelled family, or in the family of a labelled genre |
| Fit to intent | mean `profileSimilarity` to the engine's own intent weights |
| Genre-mix L1 | L1 distance (0–2) between the intent's normalised genre weights and the realised genre mass (each track spreads 1 over its genres) |
| Ruled-out genre | share of tracks with a genre the request ruled out ("without rap", "not k-pop") |
| Hard violations | per track: explicit despite "avoid" (references exempt), any credited artist excluded, release year outside the asked era or range, beyond the artist cap (advanced cap, else 2/3/4 by length). The share counts tracks breaking any of these. |
| Vocals violation | instrumental wanted: share with `estimateVocal` ≥ 0.5. Vocal wanted: share below 0.35. |
| Energy in band | share of tracks whose `estimateEnergy` is in the labelled band; "mean in band" = the playlist's mean energy is in the band |
| Energy-arc ρ | Spearman correlation between the track energies in order and the stated journey (build = rising, wind-down = falling) |
| Era share | share of dated tracks inside the asked era |
| Deep-cut share | share of tracks with true popularity < 40 (demo popularity is uniform from 5 to 94) |
| Adjacent / near same artist | same primary artist back to back; same primary artist 2 or 3 places apart |
| Avg transition, flow gain | `sequenceMetrics` average transition cost; gain = 1 − cost / mean cost of 5 seeded shuffles |
| Seed variety | mean pairwise Jaccard of track keys between the 3 seeds (lower = more varied) |
| Determinism | the latency run gives exactly the same track ids in the same order |
| Provider calls | every `CatalogSource` method call. "Budgeted" is what the engine's `Budget` counted; unbudgeted = total − budgeted (reference resolution, enrichment). |
| Wall time | the latency run's time end to end |

Text parsing (`text-parsing.ts`) reads `parseText` on each text, genre or mood reference, and the `Intent` the generation built. When generation throws, it uses `buildIntent` over the resolved references instead.
- **Precision and recall:** strict counts exact ids. Lenient also accepts direct neighbours (similarity ≥ 0.75) and labelled families.
- **Intent weight on target:** the share of intent genre weight on lenient matches.
- **Vocals, energy band, era:** checked against the labels.
- **Recency false positive:** the intent got `from ≥ this year − 1` when no era was asked.

## Headline baseline

| Metric | demo | spotify-like |
|---|---|---|
| Composite score (0–1, ranking aid) | 0.87 | 0.84 |
| Tracks per playlist | 14.5 | 14.4 |
| Duration error (mean) | 7.1% | 8.3% |
| Cases with duration error > 10% | 6 | 6 |
| Duplicate rate (song key) | 0.0% | 0.0% |
| ISRC duplicates / alternate versions | 0 / 0 | 0 / 0 |
| Unique artist ratio | 0.59 | 0.55 |
| Max tracks per artist (any credit) | 2.60 (2.77) | 2.64 (2.80) |
| Max tracks per album | 2.52 | 2.59 |
| Artist entropy (normalised) | 0.75 | 0.71 |
| Genre fit to labels | 0.87 | 0.85 |
| in-catalogue genres | 0.91 | 0.88 |
| genres without demo artists | 0.62 | 0.63 |
| Share of tracks with fit ≥ 0.7 | 87.4% | 84.6% |
| Share in expected family | 87.5% | 85.4% |
| Fit to the engine's own intent | 0.85 | 0.80 |
| Tracks without genres (engine view) | 0.0% | 3.0% |
| Genre-mix L1 vs intent (0–2) | 0.95 | 1.06 |
| Tracks in a ruled-out genre (2 cases) | 70.5% | 84.2% |
| Hard-constraint violation share | 0.2% | 0.1% |
| Cases with any hard violation | 1 (excluded artist) | 1 (excluded artist) |
| Vocals-preference violations | 20.9% | 20.9% |
| Tracks in requested energy band | 72.9% | 72.8% |
| Mean energy in requested band | 74.4% | 76.7% |
| Energy-arc ρ vs stated journey (2 cases) | 0.02 | 0.02 |
| Tracks inside asked era | 100.0% | 100.0% |
| Deep-cut share ("deep cuts" cases) | 50.0% | 36.6% |
| Adjacent same artist | 0.05 | 0.05 |
| Same artist 2–3 apart | 0.26 | 0.50 |
| Avg transition cost | 0.05 | 0.08 |
| Flow gain vs shuffle | 49.8% | 50.6% |
| Seed variety (Jaccard) | 0.21 | 0.22 |
| Deterministic under latency | 100.0% | 100.0% |
| Provider calls per generation | 28.9 | 29.3 |
| budgeted / unbudgeted | 28.7 / 0.3 | 28.9 / 0.4 |
| max in one case / cases over 60 | 60 / 1 | 61 / 1 |
| Wall time, 5–40 ms latency (mean / p90 ms) | 326 / 480 | 353 / 512 |
| Engine time, no latency (ms) | 9 | 7 |

The demo catalogue flatters the engine. Duplicates, artist caps and explicit or year filters work at generation time. The failures are in **understanding the request** (negation, "new", moods mapping to the wrong genres, refusing context-only requests), in **controls that cannot bite** because energy and vocals are genre-derived, in **starved pools** (an era or a genre-less artist), and in **refresh**, which drops the request's controls.

## Breakdowns

**By category.** The "fit" column is the labelled genre fit, else the expected-family share.

| Category | n | demo composite | fit | duration error | vocals viol. | energy in band | spotify-like composite | fit | duration error |
|---|---|---|---|---|---|---|---|---|---|
| constraint | 11 | 0.94 | 0.95 | 3.9% | 100.0% | 50.0% | 0.92 | 0.94 | 9.0% |
| context | 10 | 0.78 | 0.34 | 0.7% | 46.4% | 78.9% | 0.77 | 0.39 | 0.7% |
| genre | 21 | 0.94 | 0.89 | 0.8% | 0.0% | 79.7% | 0.92 | 0.83 | 1.0% |
| language | 18 | 0.77 | 0.85 | 21.3% | 28.6% | 57.2% | 0.73 | 0.85 | 22.1% |
| reference | 3 | 0.94 | 0.86 | 0.6% | – | 54.2% | 0.94 | 0.89 | 0.6% |

Notes on the table:
- The constraint row's 100% vocals violation is the one instrumental-control case.
- Language and context requests are where quality drops. Pure genre requests are good on the demo catalogue.

**By listening context** (demo; spotify-like within ±0.07 composite):

| Context | n | Composite | Fit | Energy in band | Notes |
|---|---|---|---|---|---|
| workout | 2 | 0.99 | – | 100.0% | Mood rules map well to high-energy genres |
| morning | 2 | 0.98 | 0.93 | 100.0% | |
| focus | 3 | 0.95 | 0.93 | 73.1% | |
| party | 1 | 0.94 | – | 86.7% | spotify-like 0.87, in band 67.5% |
| rainy day | 2 | 0.93 | 0.88 | 73.2% | |
| heartbreak | 1 | 0.71 | – | 39.3% | 39.3% of tracks too instrumental for "songs" |
| sleep | 2 | 0.64 | 0.29 | 96.1% | "asleep" is not matched (see worst cases) |
| dinner | 1 | 0.60 | 0.02 | 0.0% | "party" in "dinner party" → club genres |
| road trip | 1 | 0.00 | – | – | Refused |
| evening (wind-down) | 1 | 0.00 | – | – | Refused |

**By genre family** (where informative):
- **rock** (10 cases): duration error 24.8% (demo) and 24.7% (spotify-like). The rock cases hold the era and "new" cases: 90s alternative rock is empty; "new york indie rock" runs 10.6 of 60 min (demo) and 35.5 (spotify-like).
- **ambient** (4): genre fit 0.66, duration error 14.5%.
- **pop** (4): duration error 14.3% (demo) and 21.5% (spotify-like), from 2010s indie pop: 27.6 and 9.6 of 60 min on average.
- **dnb** (3): duration error 0.9% (demo) but 24.8% (spotify-like). One drum-and-bass artist reference with no genre data gives 3 tracks, 15.7 of 60 min (see "Other findings").
- **Spotify-like genre loss, single-genre requests:**

| Request | demo genre fit | spotify-like genre fit |
|---|---|---|
| Reggaeton | 1.00 | 0.67 |
| Late-night jazz | 1.00 | 0.68 |
| Melodic-bass artist | 1.00 | 0.83 |

  With 40% of a genre's artists missing from genre search, the engine widens to neighbours sooner.
- **house** and **electronic**: energy in band 0.0% and 19.4% (energy 1 on deep house; "chill electronic"). Every track in a genre has that genre's energy, so the energy control cannot move it.
- **Genres without demo artists:**

| Genre | Genre fit |
|---|---|
| Black metal | 0.50 |
| Hyperpop | 0.49 |
| City pop | 0.58 |
| Amapiano | 0.71 |
| Classical | 0.81 |

  The taxonomy's neighbours carry them. The fit is 0.62 in total against 0.91 for genres the catalogue has.

## Text parsing

Both modes give the same parse; intent weights differ slightly.

| Measure | demo | spotify-like |
|---|---|---|
| Genre precision, strict (58 text cases) | 96.6% | 96.6% |
| Genre recall, strict | 81.9% | 81.9% |
| Genre precision, lenient | 97.8% | 97.8% |
| Genre recall, lenient | 90.8% | 90.8% |
| Intent weight on target genres | 92.9% | 89.7% |
| Vocals correct (22 labelled cases) | 27.3% | 27.3% |
| Vocals set when none asked | 0 | 0 |
| Energy band correct (31 labelled) | 80.6% | 80.6% |
| Era correct (labelled cases) | 100.0% | 100.0% |
| Era correct (all cases) | 95.2% | 95.2% |
| Recency false positives | 3: new-wave, new-age, new-york-indie | same |
| Negated genre added to intent | 2/2 | 2/2 |
| Artist exclusion in text understood | 0/1 | 0/1 |

What sits behind these figures (from the per-case JSON):

**Genre precision.** It is high because the lexicon only matches known names. Its two misses are negations:
- "chill beats without rap" → intent `{rap: 1}`;
- "pop, not k-pop" → `{k-pop: 0.5, pop: 0.5}`, and 41% of that playlist's tracks are k-pop.

**Recall misses:**
- multi-genre labels where one name is given ("lofi" → only `lo-fi`);
- text with no genre word ("music to fall asleep to", "nocturnal").

**Vocals.** Most misses are genres people expect to be vocal (reggaeton, k-pop, neo soul) where the intent stays "any", which is harmless. The ones that matter:
- "chill electronic, no vocals" → `vocal` (audit bug 3);
- "music to fall asleep to", "new age meditation" and "chill beats without rap" → `any`.

The playlist-level vocals violation (20.9%) is the measure that counts.

**Energy misreads:**

| Case | Read as | Wanted | Why |
|---|---|---|---|
| dinner party | high | low | "party" rule |
| rock but nothing too heavy | high | mid | "heavy" rule, intent energy 4.6 |
| chill beats without rap | mid | low | |
| late-night jazz | mid | low | |
| liquid dnb sunny | high | mid | |
| melodic-bass artist + "nocturnal" | mid | high | |

**Search terms built from leftovers:**

| Leftover | Source |
|---|---|
| "tional" | "emotional emo": the substring cut, audit §5 |
| "but no pellara" | the exclusion sentence becomes a search |
| "only deep cuts", "winds down", "since 2020", "2010s", "new york", "piano", "meditation" | words the parser does not understand |

## Refresh

Ten weekly passes at 15%, measured against the original request.

**Summary over all ten playlists:**

| | demo | spotify-like |
|---|---|---|
| Share swapped per pass | 15.9% | 16.8% |
| Swapped vs asked | 1.06× | 0.96× |
| Recycled within the cool-down | 0 | 0 |
| Relative order of kept tracks preserved | 41.7% | 44.2% |
| Identity drift, true genres (start − end) | 0.001 | −0.011 |

**Per playlist.** "Violations" are hard violations at the start → after pass 10, with the maximum during the runs. The excluded and year columns are the maximum during the runs.

| Playlist | Mode | Swap | vs asked | Order kept | Violations | Excluded | Year | Duration error at end |
|---|---|---|---|---|---|---|---|---|
| 2010s-indie-pop | demo | 26.5% | 1.95 | 51.3% | 0→11 (max 11) | 0 | 11 | 0.1% |
| 2010s-indie-pop | spotify-like | 27.9% | 1.98 | 46.7% | 0→12 (max 12) | 0 | 12 | 1.5% |
| artist-cap-1 | demo | 15.4% | 1.00 | 44.5% | 0→7 (max 7) | 0 | 0 | 0.5% |
| artist-cap-1 | spotify-like | 17.0% | 1.15 | 46.9% | 0→9 (max 9) | 0 | 0 | 0.8% |
| exclude-featured-artist | demo | 15.0% | 1.10 | 39.6% | 0→2 (max 2) | 2 | 0 | 3.6% |
| exclude-featured-artist | spotify-like | 33.3% | 1.00 | 70.0% | 0→0 (max 1) | 1 | 0 | 76.5% |
| explicit-avoid-hiphop | demo | 6.5% | 0.43 | 34.4% | 0→1 (max 1) | 0 | 0 | 2.9% |
| explicit-avoid-hiphop | spotify-like | 4.2% | 0.27 | 35.9% | 0→1 (max 1) | 0 | 0 | 1.5% |
| exclude-artist-control | demo | 17.6% | 1.00 | 42.9% | 0→0 (max 0) | 0 | 0 | 2.3% |
| melodic-bass-artist | spotify-like | 14.7% | 0.83 | 36.6% | 0→1 (max 1) | 0 | 0 | 4.4% |

The other rows (lofi-study, exclude-anchor-artist, year-range-synthwave, instrumental-control and the remaining modes) have at most 1 violation. They are printed by the run and stored in the JSON.

What the refresh study shows:
1. **The request's controls are lost on refresh** (audit bug 1, now measured):
   - "2010s indie pop" gains 11–12 tracks from after 2019 over ten passes, because `intentFromIdentity` drops `years.to`;
   - an advanced cap of 1 per artist reverts to the default of 3, giving 7–9 tracks over the cap;
   - an excluded artist featured on the anchor artist's tracks returns (2 tracks in demo).

   Excluding an artist the playlist never browses does not show the bug in 10 passes: refresh gathers almost only from artists already in the playlist (`exclude-artist-control`, `exclude-anchor-artist`: 0). Explicit avoidance survives only because `intentFromIdentity` re-infers it from the identity's explicit share (below 2%). A playlist with explicit locked references would lose it.
2. **Order is not kept:** only 42–44% of kept tracks keep their relative order (audit bug 6).
3. **The cap is exceeded even at the default.** Several refreshes go one track over the default cap. In all 7 first occurrences, fewer tracks were removed than requested. That is consistent with the shortfall put-back (operations.ts:254-260) restoring a removed track after its artist's slot was reused.
4. **Constrained playlists barely rotate.** "Avoid explicit" hip hop rotates 27–43% of what was asked. "2010s indie pop" swaps about twice what was asked. The generated playlist (seed 7919) had 4 tracks: 16.2 minutes in demo mode, 14.4 in spotify-like. Refresh grows it to 17–18 tracks with post-2019 tracks.
5. **What works:** no track came back within the cool-down, and identity drift is negligible.

## The 10 worst cases (demo, composite)

1. **road-trip-singalong, 0.00.** "summer road trip singalongs" is refused with "Add at least one song, artist, album, genre or description". The intent has moods (driving, bright, warm), energy 3.55 and `vocal`, but no genre: no genre carries two of the three moods, and leftover words are dropped because they contain mood words.
2. **90s-alt-rock, 0.00.** The era 1990–1999 is parsed correctly. The year filter then removes every candidate because the demo catalogue starts in 2008, so the playlist is empty with no fallback or explanation beyond "only enough tracks for 0 minutes". This is a catalogue artefact, but it shows that a hard era filter applied after browsing (rather than in the search) can starve the pool.
3. **wind-down, 0.00.** "start upbeat and wind down to something calm" is refused the same way (moods calm and bright, no genres). Journey language is not understood at all.
4. **beats-without-rap, 0.47.** The intent is `{rap: 1}`, energy mid, vocals any:
   - genre fit 0.18;
   - 100% of tracks in a ruled-out genre;
   - mean energy 4.0, with 0% in the low band;
   - 100% too vocal.
5. **fall-asleep, 0.58.** "asleep" does not match the "sleep" rule (word boundary). "fall" matches the autumn rule, giving warm/melancholic moods → bedroom pop, singer-songwriter, indie folk. Genre fit is 0.00 (ambient or neoclassical wanted) and 100% of tracks are too vocal for sleep.
6. **dinner-party, 0.60.** "party" wins: the intent is club genres (trap EDM, UK garage, jump up, disco house…) with energy 4.45. 0% of tracks are in the low band (mean 4.4), and 2% are in the expected jazz/R&B/downtempo families.
7. **new-age, 0.70.** "new" sets a recent-years filter (2025 onwards: audit bug 2) on a genre with no demo artists. The result:
   - 28 of 60 minutes;
   - genre fit 0.57;
   - "meditation" sent as a search term;
   - vocals not set to instrumental.
8. **heartbreak, 0.71.** "heartbreak" maps to melancholic moods → 8 genres spread evenly, from future garage to grunge. The intent is "any" vocals, and 39% of tracks are too instrumental for "songs". Mean energy is 3.0, with 39% in the low band.
9. **new-wave, 0.73.** Recency false positive (2025 onwards) on a genre with no demo artists: 23 of 60 minutes in demo, an empty playlist in spotify-like mode.
10. **black-metal, 0.81.** No demo artists. The neighbours (death metal, blackgaze) are not in the catalogue either, so it widens to the metal family. Genre fit is 0.50.

In spotify-like mode the list is the same except:
- **new-wave** drops to 0.00 (empty);
- **new-york-indie** enters at 0.78: the recency false positive leaves 35 of 60 minutes;
- **black-metal** leaves.

## Other findings

- **A single artist reference without genre data collapses in production-like conditions.** `exclude-featured-artist` references one drum-and-bass artist whose genres are blanked in spotify-like mode. There is no genre, no similar artists and no search term, so the pool is that artist's own catalogue, capped at 3 tracks: 15.7 of 60 minutes, and 76.5% duration error after refresh. In the demo catalogue the same request gives 59.9 minutes. This is the clearest sign that the engine's quality depends on `similarArtists` and genre coverage that Spotify does not provide.
- **Controls that cannot bite:**
  - **Instrumental:** the advanced "instrumental" control on melodic bass leaves 100% of tracks above the vocal threshold. It is a −0.4 × |vocal − 0| penalty, and every melodic-bass track has the same genre-derived vocal estimate.
  - **Energy:** energy 1 on deep house leaves mean energy at 3.2, with 0% in the low band.
  - **Instrumental hip hop:** 100% vocal.
- **Discovery** works only from the slider. Advanced discovery 100 gives 81% deep cuts in demo (mean popularity 26), but 37% in spotify-like mode, where popularity is null and the term is dead. "only deep cuts" in text gives 19% (not parsed; it becomes a search term).
- **Era filters starve the pool.** "2010s indie pop" fills 27.6 of 60 minutes (demo) and 9.6 (spotify-like), averaged over the 3 seeds; one spotify-like seed gave a single track. Era compliance is 100%: the filter is right, but gathering does not aim at the era.
- **Journeys are ignored.** The arc correlation is 0.30 for "start calm and build up" and −0.27 for "starts upbeat and winds down". The engine always applies its own arc (opens at 40%, peaks at 65%). The mean of 0.02 is the two cancelling.
- **Diversity:**
  - in demo mode, 0.59 unique artists per track and a mean maximum of 2.6 tracks per artist: the cap (3 at 60 minutes) is often reached;
  - same-artist repeats 2–3 places apart double in spotify-like mode (0.26 → 0.50), where pools are thinner;
  - reggaeton: 0.39 unique-artist ratio, and 6.3 near repeats in spotify-like mode.
- **Cost:**
  - about 29 provider calls per generation;
  - one case (artist cap 1) spends nearly the whole 60-call budget (59.3 budgeted calls on average in demo mode, 59.7 in spotify-like) plus an unbudgeted reference lookup. It is the only case above 60;
  - the mean unbudgeted share is small here: the demo has one album page per artist, references already carry genres, and genre search only returns tagged artists. The audit's estimate of about 150 cold Spotify requests is not reproduced by this setup (see Limitations);
  - under 5–40 ms latency a generation takes 0.33–0.35 s on average (p90 about 0.5 s), and every result was identical to the run without latency.
- **Seed variety:** 21–22% overlap between seeds on average. The most repetitive cases have few eligible artists: 2010s indie pop 0.46, explicit-avoid hip hop 0.42.

## Limitations

- **The demo catalogue is synthetic.** It has 56 genres with 9 artists each, mostly one or two genres per artist, uniform random popularity, releases from 2008 to 2026, invented titles and no real audio. Good scores here are an upper bound. They say nothing about relevance on Spotify.
- **Energy and vocals are circular.** Both come from genres (`features.ts`), so the energy-band, vocals and arc metrics partly measure the taxonomy against itself. A request whose genre implies its energy will always look compliant. These metrics are informative mainly where the request's energy or vocals differ from the genre's (dinner party, no vocals, energy 1 on deep house).
- **Genre fit uses the engine's own taxonomy similarity** (`profileSimilarity`) as the yardstick. A redesign that changes the taxonomy should keep a fixed copy of this scorer, or compare on families.
- **Spotify-like mode is an approximation.** It does not simulate:
  - the second `getArtistAlbums` page or HTTP-level retries;
  - caches, 429 responses or quota errors;
  - Spotify's real search ranking;
  - genre labels that `toGenreIds` drops.

  The 40% blank share is an assumption, not a measurement.
- **Labels are one person's judgement.** Vocals labels on genres that are vocal by nature (reggaeton, k-pop) make the parse vocals accuracy look worse than it matters.
- **Small samples:** 3 seeds; the journey and negation metrics rest on 2 cases each; the refresh study uses one seed per playlist.
- **The composite is a ranking aid only;** its weights are arbitrary.

## Comparing a later engine

Run `pnpm eval:quality <label>`. It writes `scripts/eval/results/<label>.json` with the same structure (`modes[].overall`, `breakdown`, `worst`, `parsing`, `refresh`, `cases[]` with per-seed metrics, calls and a readable track sample), so it can be compared with `baseline.json`. Keep `prompts.ts` fixed while comparing. Add new cases in a separate commit and re-record the baseline when you do.
