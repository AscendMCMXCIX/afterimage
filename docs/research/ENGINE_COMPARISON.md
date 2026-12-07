# Playlist engines: v1 against v2 on the same data

Recorded 7 Dec 2026. It compares the legacy engine (v1, `src/engine/`) with the curation engine in development (v2, `src/curation/`, docs/CURATION_ENGINE.md). Both see the same 63 labelled requests, choose from the same demo tracks and are scored by the same metrics. Nothing under `src/` was changed to take the first run; the re-run below follows the fixes.

Every number below comes from one run of `pnpm eval:compare`. The aggregates and per-case composites are in `scripts/eval/results/comparison.json`. The run takes about 6 seconds. Apart from the engine-time row, its output is identical from one run to the next (checked by running it twice).

## Re-run after the defect fixes (7 Dec 2026, later the same day)

The sections after this one record the **first** run, which found the v2 defects listed under "Defects found in v2". These were fixed in `src/curation/`, each with a regression test:

- track references now seed candidates and stand in for a style;
- pool widening and the refresh gate now count tracks usable under the artist cap;
- plural "singalongs" and "beats" are recognised;
- the first journey phrase wins;
- repeated notes are deduplicated.

Three more problems turned up while re-measuring, and were fixed too:

- **Length.** v2 overshot by up to a track. Selection now stops when one more track would land farther from the target than stopping short.
- **Refresh.** It could add a track by an artist whose rotated-out track it then restored, breaking the artist cap.
- **Ruled-out styles.** Widening let in styles close to a ruled-out one. Neighbours close to a ruled-out style are no longer added, "no k-pop" covers k-pop's named sub-styles, and a ruled-out style counts from 15% of a recording's tags (it was 30%).

`results/comparison.json` holds this run. Headline after the fixes, with the same pairing as below:

| Metric | v1 demo | v2 demo | v1 spotify-like | v2 sparse-tags |
|---|---|---|---|---|
| Composite | 0.87 | **0.90** (was 0.89) | 0.84 | **0.87** (was 0.83) |
| Refused cases / empty playlists | 2 / 1 | 0 / 3 | 2 / 2 | 0 / 3 |
| Duration error, mean | 7.1% | 6.9% (was 8.5%) | 8.3% | 11.7% (was 22.7%) |
| Cases with duration error > 10% | 6 | 4 | 6 | 11 (was 34) |
| Unique artist ratio | 0.59 | 0.87 | 0.55 | 0.81 |
| Genre fit to labels | 0.87 | 0.91 | 0.85 | 0.88 |
| Tracks in a ruled-out genre | 70.5% | 0.0% | 84.2% | 0.0% |
| Hard-violation share | 0.2% | 0.1% | 0.1% | 0.1% |
| Vocals violations | 20.9% | 11.4% | 20.9% | 8.8% |
| Energy in band | 72.9% | 79.0% | 72.8% | 75.7% |
| Energy-arc ρ vs stated journey | 0.02 | 0.82 (was 0.43) | 0.02 | 0.87 (was 0.43) |
| Deep-cut share | 50.0% | 90.6% | 36.6% | 100.0% |
| Flow gain vs shuffle (v1's own measure) | 49.8% | 43.9% | 50.6% | 41.0% |

Refresh, 10 weekly passes at 15%:

- v2 keeps the order of kept tracks at 100%, with no constraint violations, in every case.
- v2's duration error after 10 passes is at most 4.1% in the demo mode. It was up to 42% before, when playlists shrank.
- The one exception is the harness's "no-match" variant, which skips catalogue matching. There, explicit tracks still enter an "avoid explicit" playlist, because v2 checks explicit content only when matching on the catalogue. The server always matches (`src/server/curation/match.ts`, `avoidExplicit`), so this cannot happen on the site. It is recorded here because it is a property of the engine, not of the site.

Still worse than, or no better than, v1:

- **Empty playlists** for genres with no demo artists nearby: black metal, hyperpop, and "90s alt rock", which v1 leaves empty too. v1 falls back to a related genre in the first two.
- **Energy band read from text** is right in 51.6% of cases, against v1's 80.6%. 11 of the 31 labelled cases are left unset rather than misread; the measured energy of the tracks themselves is better (79.0% in band against 72.9%).
- **Flow gain vs shuffle** is lower. It measures v1's own genre-and-title transitions, which v2 deliberately does not optimise.
- **v2 is deterministic**: the same request gives the same playlist. Variety comes from refresh, not from re-generating.

All of this is on fictional demo data. It says nothing yet about real MusicBrainz and ListenBrainz coverage, which needs a live comparison once the owner turns v2 on for a private test (docs/OWNER_ACTIONS.md).

## Method

**Harness** (`scripts/eval/`, alongside the baseline harness in docs/research/ENGINE_BASELINE.md):

| File | Role |
|---|---|
| `v2-adapter.ts` | v1's demo catalogue behind v2's `MetadataProvider`; conversion of each request; catalogue matching; mapping v2 items back to v1's `PlaylistItem` shape |
| `v2-parsing.ts` | Scores v2's `parseText` and merged intent against the same labels as `text-parsing.ts` |
| `v2-refresh.ts` | The v2 rotation study, built on `planRefresh` |
| `compare.ts` | Runs v1 and v2 in one process, prints the side-by-side summary, writes the JSON |

Usage: `pnpm eval:compare [--seeds 3] [--only id,id]`.

**Same data.** v2 reads v1's demo catalogue (`src/providers/demo/catalog.ts`) through `DemoV1MetadataProvider`:

| v2 sees | Built from the demo record |
|---|---|
| Recording mbid, artist mbid | The demo track id and artist ids |
| ISRC, length, year | As given |
| Tags | The primary artist's genre labels at artist level. The first genre has 3–7 votes, the second 1–2 (fixed per artist by a hash), the same ranges as v2's own demo provider |
| Listeners | `round(10^(1 + popularity / 20))`: demo popularity 5 gives 18 listeners, 94 gives about 500,000. The mapping is monotonic and v2 only uses listener ranks, so v2 sees the demo popularity order exactly |
| Popularity band | Percentile of the track's popularity in the whole catalogue (mid-rank for ties) |
| `candidatesForTags` | Tracks whose primary artist carries a genre that `findGenre` maps a wanted tag to, inside the band. Artists are ordered by tag votes, then by a stable hash. Each artist's tracks are ordered by popularity and taken round-robin across artists |
| `candidatesNearArtist` | The artist's own tracks, then tracks by the demo's similar artists (`DemoCatalog.similarArtists`) inside the band, round-robin |
| `searchArtists` | Case-insensitive name substring |

**Catalogue modes:**
- **demo**: the demo catalogue as it is, for both engines.
- **v1 spotify-like** (as in the baseline) against **v2 sparse-tags**. About 40% of artists lose their genres. They are chosen with the same seeded `isBlanked` from `sources.ts`, so the same artists are blanked in both.
  - In sparse-tags mode those artists' recordings carry no tags, so v2 has no genres, energy or vocal estimate for them. They never match a tag search, as an untagged artist never appears in ListenBrainz tag radio.
  - Listeners and similar artists stay, because ListenBrainz derives them from listening, not from tags. This is the v2 analogue of MusicBrainz tags being sparse for less-known artists. The 40% share is an assumption, as in the baseline.

**Request conversion** (`toCurationRequest`):
- **Text:** the text, genre and mood reference labels, joined with commas, wrapped with `fromUserInput`.
- **Controls from `advanced`:**
  - genres (through `findGenre`), moods, energy and vocals;
  - discovery ÷ 100, `maxPerArtist` and explicit;
  - `yearFrom` and `yearTo`;
  - excluded artists by demo artist id.
- **References:** artist references become `anchorArtists` and track references become `anchorRecordings`, with the demo ids.
- **Target duration:** as given.

v2 runs through `curate` exactly as written. The AI interpreter is off, there are no preferences, and the clock is fixed at 7 Dec 2026.

**Matching.** `demoMatch` finds every recording, because each one is a demo track. When explicit content is avoided, an explicit track is not a match, as `matchRecording` drops explicit catalogue candidates. `curate` then refills the slot.

**Same metrics, same ground truth.** v2's items are mapped back to the demo `Track` and measured with the existing `measurePlaylist` and `compositeScore`.
- Genre, energy, vocal, era and popularity measures read the real demo record, as in the baseline.
- Coverage ("tracks without genres") reads what v2 saw: its known taxonomy tags.
- Anchor recordings carry the reason "You chose this track.", so they are exempt from the explicit and era checks, as v1's reference tracks are.

**v1 from the same run.** v1 runs in the same process with the baseline's settings: `generatePlaylist` with `maxCalls: 60`, 3 seeds, both modes. Every v1 figure below is from this run. The v1 headline rows are identical to docs/research/ENGINE_BASELINE.md, apart from engine time.

**Seeds.** v1 runs with seeds 7919, 15838 and 23757. The seed is not an input to v2: it has no randomness of its own, and the adapter is deterministic. v2 still runs 3 times per case, each with a fresh provider. All 63 cases gave identical playlists in all 3 runs, in both modes. So "seed variety" is 1.00 for v2: the seeds change nothing.

**Refresh study** (`v2-refresh.ts`). It uses the same 10 playlists as the baseline. Each is made by `curate`, then refreshed 10 times, one simulated week apart, with `planRefresh`. Each pass uses:
- rotation 0.15;
- the intent **stored at creation**, controls included;
- the recordings removed in the last 90 days as `recentlyUsed`;
- anchor recordings as locked items, as v1 locks reference tracks.

There is no server integration of v2 refresh yet, so the harness wires the public functions itself:
- candidates come from `rankPool(stored intent, target, now, current mbids)`;
- the current items are scored in that same pool;
- fresh candidates are matched with `demoMatch` before planning, as delivery would require.

For the explicit-avoid playlist, the study also runs without matching the fresh candidates ("no-match"), to show what `planRefresh` enforces on its own. Every pass is measured against the original request with v1's `constraintViolations` and `diffPlaylists`.

**Text parsing** (`v2-parsing.ts`) uses the same labels and definitions as `text-parsing.ts`. The differences:
- v2 reads one joined text, where v1 parses each reference alone;
- v2's energy is null when nothing implies one, and that counts as wrong where the case has an energy label (v1 always has a target, 3 "mid" by default);
- a "recency false positive" is still a hard year range from last year onwards, which v2 never sets for "new". Its soft `preferRecent` flag is counted separately.

## Headline comparison

The modes are paired: v1 demo with v2 demo, v1 spotify-like with v2 sparse-tags.

| Metric | v1 demo | v2 demo | v1 spotify-like | v2 sparse-tags |
|---|---|---|---|---|
| Composite score (0–1, ranking aid) | 0.87 | 0.89 | 0.84 | 0.83 |
| Refused cases (no playlist) | 2 | 0 | 2 | 0 |
| Empty playlists | 1 | 3 | 2 | 3 |
| Tracks per playlist | 14.5 | 15.1 | 14.4 | 12.3 |
| Duration error (mean) | 7.1% | 8.5% | 8.3% | 22.7% |
| Duration error (median over cases) | 0.8% | 3.8% | 0.8% | 14.6% |
| Cases with duration error > 10% | 6 | 5 | 6 | 34 |
| Duplicate rate (song key); ISRC duplicates; alternate versions | 0.0%; 0; 0 | 0.0%; 0; 0 | 0.0%; 0; 0 | 0.0%; 0; 0 |
| Unique artist ratio | 0.59 | 0.74 | 0.55 | 0.60 |
| Max tracks per artist (any credit) | 2.60 (2.77) | 1.71 (1.71) | 2.64 (2.80) | 1.81 (1.81) |
| Max tracks per album | 2.52 | 1.48 | 2.59 | 1.67 |
| Artist entropy (normalised) | 0.75 | 0.85 | 0.71 | 0.75 |
| Genre fit to labels * | 0.87 | 0.93 | 0.85 | 0.93 |
| in-catalogue genres * | 0.91 | 0.95 | 0.88 | 0.94 |
| genres without demo artists * | 0.62 | 0.78 | 0.63 | 0.78 |
| Share of tracks with fit ≥ 0.7 * | 87.4% | 96.2% | 84.6% | 95.6% |
| Share in expected family * | 87.5% | 94.2% | 85.4% | 93.0% |
| Fit to the engine's own intent † | 0.85 | 0.89 | 0.80 | 0.89 |
| Tracks without genres (engine view) | 0.0% | 0.0% | 3.0% | 6.8% |
| Genre-mix L1 vs intent (0–2) † | 0.95 | 0.80 | 1.06 | 0.85 |
| Tracks in a ruled-out genre (2 cases) | 70.5% | 0.0% | 84.2% | 0.0% |
| Hard-constraint violation share | 0.2% | 0.1% | 0.1% | 0.3% |
| Cases with any hard violation | 1 (excluded artist) | 1 (excluded artist) | 1 (excluded artist) | 1 (excluded artist) |
| Vocals-preference violations | 20.9% | 10.2% | 20.9% | 10.1% |
| Tracks in requested energy band | 72.9% | 80.8% | 72.8% | 79.5% |
| Mean energy in requested band | 74.4% | 82.8% | 76.7% | 82.8% |
| Energy-arc ρ vs stated journey ‡ | 0.02 | 0.43 | 0.02 | 0.43 |
| Tracks inside asked era | 100.0% | 100.0% | 100.0% | 100.0% |
| Deep-cut share ("deep cuts" cases) | 50.0% | 90.6% | 36.6% | 100.0% |
| Adjacent same artist | 0.05 | 0.05 | 0.05 | 0.16 |
| Same artist 2–3 apart | 0.26 | 0.03 | 0.50 | 0.10 |
| Avg transition cost (v1's measure) | 0.05 | 0.04 | 0.08 | 0.06 |
| Flow gain vs shuffle (v1's measure) | 49.8% | 33.1% | 50.6% | 17.1% |
| Seed variety (Jaccard; 1 = identical) | 0.21 | 1.00 | 0.22 | 1.00 |
| Provider calls per generation § | 28.9 | 2.6 | 29.3 | 2.6 |
| Engine time, no latency (ms) | 6.8 | 4.6 | 7.9 | 3.2 |

Notes on the table:
- **\* Genre measures** are means over non-empty playlists. v2's two empty playlists (black metal, hyperpop) drop out of v2's genre means, including "genres without demo artists" (5 of the 7 cases for v2, 7 of 7 for v1). In v1 those two cases score 0.50 and 0.49. The composite counts an empty playlist as 0, so it carries the loss.
- **† Intent measures:** 17 v2 requests end with no genre weights in the intent (artist-led or mood-only), so intent fit and L1 are undefined for them and left out. v1 always has intent genres.
- **‡ Energy arc:** v2's figure is over the 3 journey cases; v1 refuses "wind-down", so its figure is over 2.
- **§ Provider calls** are not comparable. v1 counts `CatalogSource` requests. v2 counts `MetadataProvider` calls, and one call returns up to 100 candidates or the metadata of up to 400 recordings. The live MusicBrainz and ListenBrainz cost of v2 is not measured here.
- The **refused or failed** v1 cases (road-trip-singalong, wind-down) score 0 in the composite and are left out of v1's other means. v2 never refuses, so its means include its weaker results on those cases.

## By category

The "fit" column is the labelled genre fit, else the expected-family share.

| Category | n | v1 demo | fit | duration error | v2 demo | fit | duration error | v1 spotify-like | v2 sparse-tags | duration error (v1 / v2) |
|---|---|---|---|---|---|---|---|---|---|---|
| constraint | 11 | 0.94 | 0.95 | 3.9% | 0.95 | 0.97 | 4.2% | 0.92 | 0.88 | 9.0% / 17.0% |
| context | 10 | 0.78 | 0.34 | 0.7% | 0.93 | 0.73 | 3.4% | 0.77 | 0.87 | 0.7% / 13.0% |
| genre | 21 | 0.94 | 0.89 | 0.8% | 0.85 | 0.95 | 13.9% | 0.92 | 0.80 | 1.0% / 30.0% |
| language | 18 | 0.77 | 0.85 | 21.3% | 0.89 | 0.93 | 8.6% | 0.73 | 0.81 | 22.1% / 24.3% |
| reference | 3 | 0.94 | 0.86 | 0.6% | 0.90 | 0.71 | 3.1% | 0.94 | 0.85 | 0.6% / 14.2% |

More on each category:
- **Vocals violations and energy in band (demo):**

  | Category | Vocals violations, v1 → v2 | Energy in band, v1 → v2 |
  |---|---|---|
  | context | 46.4% → 0.0% | 78.9% → 89.4% |
  | language | 28.6% → 16.2% | 57.2% → 69.9% |
  | constraint | 100.0% → 100.0% | 50.0% → 50.0% |

  The constraint row's 100% vocals violation is still the one instrumental-control case.
- **Genre** requests are where v2 loses on demo data. The fit is higher (0.95 against 0.89), but the composite is lower (0.85 against 0.94) because two playlists are empty and the lengths fall short (13.9% against 0.8%).
- **Context and language** requests are where v2 gains most. Composite goes 0.78 → 0.93 and 0.77 → 0.89 in demo mode.
- **Reference** requests lose fit: 0.86 → 0.71. A track reference contributes nothing to v2's candidates (see defect 1).

**By listening context (composite, demo):**

| Context | n | v1 | v2 |
|---|---|---|---|
| road trip | 1 | 0.00 | 0.60 |
| evening (wind-down) | 1 | 0.00 | 0.97 |
| dinner | 1 | 0.60 | 0.97 |
| sleep | 2 | 0.64 | 0.93 |
| heartbreak | 1 | 0.71 | 0.95 |
| party | 1 | 0.94 | 1.00 |
| focus | 3 | 0.95 | 0.91 |
| rainy day | 2 | 0.93 | 0.89 |
| morning | 2 | 0.98 | 0.99 |
| workout | 2 | 0.99 | 0.96 |

**Per case.** In demo mode, v2 scores higher than v1 by more than 0.05 on 12 cases, lower on 6, and within ±0.05 on 45. In sparse-tags against spotify-like mode, v2 is higher on 12, lower on 27, and within ±0.05 on 24.

## Text parsing

v2 reads the same text in both modes, so its parse is identical in both.

| Measure | v1 | v2 |
|---|---|---|
| Genre precision, strict (58 text cases) | 96.6% | 98.9% |
| Genre recall, strict | 81.9% | 83.0% |
| Genre precision, lenient | 97.8% | 98.9% |
| Genre recall, lenient | 90.8% | 92.9% |
| Intent weight on target genres | 92.9% | 81.7% |
| Vocals correct (22 labelled cases) | 27.3% | 31.8% |
| Vocals set when none asked | 0 | 0 |
| Energy band correct (31 labelled) | 80.6% | 51.6% (11 left unset) |
| Era correct (labelled cases) | 100.0% | 100.0% |
| Era correct (all cases) | 95.2% | 100.0% |
| Recency false positives (hard years) | 3: new-wave, new-age, new-york-indie | 0 |
| Soft "prefer recent" on the 3 "new …" non-recency cases | – | 1 (new-york-indie) |
| Journey read correctly (3 cases) | – | 2 |
| Negated genre added to intent | 2/2 | 0/2 |
| Negated genre made an exclusion | – | 2/2 |
| Artist exclusion in text understood | 0/1 | 0/1 |

What sits behind the v2 column:
- **Negation works.** "chill beats without rap" and "pop, not k-pop" put rap and k-pop in `avoidGenres`, and 0% of v2's tracks are in a ruled-out genre (v1: 70.5%).
- **"new" no longer sets years.** "new wave" and "new age" match as genre phrases. In "new york indie rock", "new" still sets the soft recent preference and "york" is unrecognised.
- **Energy is often left unset** rather than defaulted: 11 of 31 labelled cases. All are genre or artist requests whose words imply no energy, for example "trance", "dark techno", "classical piano", the ambient genre chip, the two metalcore artists and the two dubstep exclusion cases, plus "rock but nothing too heavy". 16 are read correctly, and 4 are misread:

  | Case | Read as | Wanted | Why |
  |---|---|---|---|
  | "summer road trip singalongs" | high | mid | (3.5 + 3.6) / 2 rounds to 3.6, the band edge |
  | "late night jazz" | mid | low | the night context sets 2.8 |
  | "liquid dnb for a sunny afternoon" | high | mid | "sunny" sets 3.8 |
  | melodic-bass artist + "nocturnal" | mid | high | the night context sets 2.8 |

- **Intent weight on target is lower** because context words add soft genre suggestions next to the named genre. For example, "lofi beats to study to" gives lo-fi plus ambient (from "study").
- **Journey:** "start calm and build up to a peak" is read as `peak`, not `build` (defect 4).

## Refresh

Ten weekly passes at 15%, measured against the original request. The no-match rows are excluded from the summary.

**Summary over all ten playlists:**

| | v1 demo | v2 demo | v1 spotify-like | v2 sparse-tags |
|---|---|---|---|---|
| Share swapped per pass | 15.9% | 14.7% | 16.8% | 14.9% |
| Swapped vs asked | 1.06× | 0.92× | 0.96× | 0.93× |
| Recycled within the cool-down | 0 | 0 | 0 | 0 |
| Relative order of kept tracks preserved | 41.7% | 100.0% | 44.2% | 100.0% |
| Playlists with violations after pass 10 | 5 | 0 | 6 | 0 |
| Violations after pass 10 (sum) | 22 | 0 | 25 | 0 |
| Duration error after pass 10 (mean) | 1.6% | 12.0% | 10.1% | 21.5% |

**v2 per playlist.** v2 had 0 violations at the start and 0 during the runs on every playlist except the no-match rows. "Unchanged" passes were 0 everywhere.

| Playlist | Mode | Swap | vs asked | Tracks: start → after pass 10 | Duration error: start → end |
|---|---|---|---|---|---|
| 2010s-indie-pop | demo | 10.8% | 0.68 | 18 → 11 | 2.8% → 42.4% |
| 2010s-indie-pop | sparse-tags | 10.1% | 0.70 | 16 → 10 | 3.1% → 39.9% |
| year-range-synthwave | demo | 9.1% | 0.65 | 16 → 9 | 2.1% → 35.0% |
| year-range-synthwave | sparse-tags | 11.0% | 0.70 | 11 → 7 | 28.5% → 55.8% |
| explicit-avoid-hiphop | demo | 13.2% | 0.90 | 19 → 16 | 7.0% → 19.9% |
| exclude-artist-control | sparse-tags | 15.6% | 0.85 | 10 → 8 | 41.1% → 50.9% |
| instrumental-control | sparse-tags | 15.9% | 0.90 | 12 → 10 | 27.1% → 39.3% |
| explicit-avoid-hiphop, no-match | demo | 15.2% | 1.07 | – | violations 0 → 5 (max 7); up to 7 explicit tracks in one pass |
| explicit-avoid-hiphop, no-match | sparse-tags | 17.3% | 1.28 | – | violations 0 → 11 (max 11); up to 11 explicit tracks in one pass |

The other v2 rows (melodic-bass-artist, lofi-study, exclude-anchor-artist, exclude-featured-artist, artist-cap-1, and the remaining modes) end with a duration error between 0.3% and 8.4%. They are printed by the run and stored in the JSON.

What the refresh study shows:
1. **The stored request holds.** Across 10 passes v2 never brought back an excluded artist, a track outside the years, an explicit track (with matching) or a track over the cap. v1 had 22 violations at the end in demo mode and 25 in spotify-like mode.
2. **Order is kept.** Surviving tracks keep their relative order in every pass (v1: 42–44%).
3. **Constrained playlists shrink** (defect 2). Where the eligible pool is small (a year range, avoided explicit content, sparse tags), each pass removes up to 15% but cannot add as many back. "2010s indie pop" loses 7 of 18 tracks in demo mode.
4. **Explicit avoidance depends on matching.** `planRefresh` applies the stored intent's constraints, but explicit content is only known at matching. Without matching the new candidates, 5 to 11 explicit tracks enter the "avoid explicit" playlist. A server integration must match fresh candidates before planning, as this harness does.

## The 10 worst v2 cases (demo, composite)

The v1 composite in demo mode is in brackets.

1. **black-metal, 0.00 (v1 0.81).** No demo artist carries black metal or its taxonomy neighbours (death metal, blackgaze), which is as far as `rankPool` widens. v2 widens one neighbour step only, with no second step (deathcore, which the demo has, is two steps away) and no fallback to the genre's family, so the playlist is empty. v1 widens to the metal family. The only limitation shown is "Not enough suitable tracks were found to fill the full length."
2. **hyperpop, 0.00 (v1 0.81).** The same: no demo artists for the genre or its neighbours (electropop, digicore, glitchcore). The playlist is empty.
3. **90s-alt-rock, 0.00 (v1 0.00).** The era 1990–1999 is read correctly as hard, and the demo catalogue starts in 2008, so the playlist is empty, as with v1. This is a catalogue artefact.
4. **road-trip-singalong, 0.60 (v1 0.00, refused).**
   - "singalongs" is not recognised: the lexicon has "singalong" only (defect 3), so vocals stay "any".
   - With no genre named, `genresForMoods` picks Future bass, Kawaii future bass, Tech house and Disco house for the moods driving, bright and warm.
   - 0% of tracks are in the expected pop, rock or folk families; mean energy is 4.0 against a mid label.
   - It is still a playlist where v1 refused.
5. **dream-pop-track-rainy, 0.80 (v1 0.91).** The dream-pop track reference contributes nothing beyond itself (defect 1). "rainy" then leads to mood genres: Bedroom pop, Singer-songwriter, Indie folk and Trip hop. Genre fit is 0.41, and 6% of tracks are in the expected family.
6. **beats-without-rap, 0.83 (v1 0.47).**
   - What works: rap is excluded and 0% of tracks are in a ruled-out genre.
   - What does not: "beats" is unrecognised, so there is no genre and the mood genres are Chillstep, Downtempo, Lo-fi and Lo-fi hip hop. Vocals are not read as instrumental.
7. **instrumental-hip-hop, 0.84 (v1 0.83).** Instrumental is parsed, but every hip hop track's vocal level is a genre estimate that is not verified. So the vocals constraint cannot reject them, and 100% are too vocal on the metric. This is the same failure as v1, and a circular metric (see Caveats).
8. **energy-1-house, 0.86 (v1 0.89).** Energy 1 is explicit, but every deep house track has the genre's estimated energy: 0% are in the low band (mean 3.1). Same as v1: the control cannot bite on genre-derived energy.
9. **no-vocals, 0.86 (v1 0.88).** "chill electronic, no vocals" is parsed correctly: instrumental, low energy. But the electronic tracks' estimated energy averages 3.2, so 0% are in the low band.
10. **late-night-jazz, 0.87 (v1 0.89).** "late night" maps to the night context (energy 2.8, mid) where the label is low. 0% of tracks are in the low band (mean 3.0).

**In sparse-tags mode** the list keeps black-metal, hyperpop, 90s-alt-rock, road-trip-singalong (0.57), dream-pop-track-rainy (0.66) and instrumental-hip-hop (0.69). The other four entries are short playlists from defect 2 in creation:

| Case | Composite (spotify-like v1) | Length |
|---|---|---|
| liquid-dnb-sunny | 0.74 (0.88) | 37.4 of 60 min |
| late-night-jazz | 0.74 (0.85) | 28.4 of 60 min |
| instrumental-control | 0.74 (0.87) | 43.7 of 60 min |
| city-pop | 0.76 (0.80) | 42.4 of 60 min |

## Where v2 is worse than v1

- **Filling the requested length.** v2 is worse in both modes:
  - in demo mode, the median duration error is 3.8% against 0.8%;
  - `selectDiverse` adds tracks until the total passes the target and never trims or swaps the last one, so a playlist overshoots by up to one track. "artist-cap-1" runs 66.3 of 60 minutes (10.6% error);
  - in sparse-tags mode, the mean duration error is 22.7% against 8.3%, and 34 cases are over 10% against 6. The main cause is defect 2 at creation. Examples (sparse-tags): late-night-jazz has 3 tagged artists left and gives 6 tracks, 28.4 of 60 minutes; shoegaze has 4 artists and gives 8 tracks, 30.4 minutes. v2's default cap is also 2 per artist, against v1's 3 at 60 minutes.
- **Genres with no catalogue coverage nearby** give an empty playlist (black metal, hyperpop), where v1 still gives a related one (0.81). On live MusicBrainz these genres exist; the risk is any tag with few tagged recordings and no tagged first-step neighbours.
- **Track references** (defect 1). "dream-pop-track-rainy" scores 0.80 against 0.91 in demo mode, and 0.66 against 0.94 in sparse-tags mode. The reference category's fit drops from 0.86 to 0.71.
- **Sparse tags hurt v2 more than missing genres hurt v1.** The composite falls 0.89 → 0.83 for v2, against 0.87 → 0.84 for v1. 27 cases are worse than v1's spotify-like run by more than 0.05.
- **Refresh shrinks constrained playlists** (defect 2). The mean duration error after 10 passes is 12.0% against v1's 1.6% in demo mode, and 21.5% against 10.1% in sparse-tags against spotify-like mode.
- **Energy reading.** The energy band is correct for 51.6% of labelled cases against 80.6%. Most of the gap is v2 leaving energy unset (11 cases) rather than misreading it. v1's "correct" cases include its default of 3 landing in the mid band.
- **Intent weight on the target genres** is 81.7% against 92.9%, from soft context genres added next to named ones.
- **Ordering by v1's transition measure.**
  - Flow gain over shuffle is 33.1% against 49.8% (demo) and 17.1% against 50.6% (sparse-tags). v2 orders by an energy journey and artist spacing, not genre-to-genre transitions, so this measure does not reward it.
  - Adjacent same-artist pairs rise to 0.16 per playlist in sparse-tags mode, against 0.05 for v1. They occur in 10 cases, mostly ones where every artist appears twice, and the three swap passes in `sequence` do not separate them all.
- **Artist exclusions written in the text** are not understood. v2 records "pellara" as unrecognised and does not exclude the artist. "dubstep but no Pellara" leaves the artist in:

  | Mode | v2 | v1 |
  |---|---|---|
  | demo | 1 of 17 tracks (5.9%) | 10.1% (mean over 3 seeds) |
  | sparse-tags / spotify-like | 2 of 12 tracks (16.7%) | 8.1% |

## Where v2 is better than v1 (on this data)

- **No refusals.** "summer road trip singalongs" and "start upbeat and wind down to something calm" give playlists, at 0.60 and 0.97 in demo mode.
- **Negation:** 0% of tracks in a ruled-out genre, against 70.5% and 84.2%.
- **No recency false positives:** new wave, new age and new york indie fill 60.7, 62.4 and 60.8 of 60 minutes in demo mode. v1 fills 23.5, 28.0 and 10.5 (means over its 3 seeds).
- **Vocals violations** are halved: 10.2% against 20.9%. In context requests they fall from 46.4% to 0%.
- **Journeys:** the energy-arc ρ is 0.43 against 0.02.
- **Deep cuts:** 90.6% against 50.0% in demo mode, and 100% against 36.6% in sparse mode, where v2 still has listener counts.
- **Artist variety:**
  - 0.74 unique artists per track against 0.59;
  - a mean maximum of 1.71 tracks per artist against 2.60;
  - same-artist repeats 2–3 apart: 0.03 against 0.26.
- **Hard eras starve less:**

  | Case | v2 | v1 |
  |---|---|---|
  | 2010s-indie-pop | 0.98 | 0.83 |
  | year-range-synthwave | 0.98 | 0.84 |

- **Refresh keeps the request and the order.** 0 violations against 22–25, and 100% of order kept against 42–44%.
- **Same output every time.** v2 is deterministic for the same input. With the AI interpreter off, it has no seed.

## Defects found in v2

None was fixed: `src/` was out of scope for this lane.

1. **Track references neither seed candidates nor genres.**
   - **Where:** `src/curation/pipeline.ts`, `rankPool`.
   - **Input:** `anchorRecordings` = [a dream-pop demo track], text "rainy".
   - **Expected:** candidates near the referenced recording, from its artist's neighbourhood or its tags, as for an anchor artist.
   - **Actual:**
     - only `intent.anchorArtists` reach `candidatesNearArtist`;
     - anchor recordings are only fetched and kept as required items;
     - `if (!genreIds.length && !intent.anchorArtists.length)` then fills the genres from the moods (Bedroom pop, Singer-songwriter, Indie folk, Trip hop).
   - **Effect:** genre fit 0.41, and 6% of tracks in the dream-pop family.
2. **Pool sufficiency ignores the artist cap, at creation and at refresh.**
   - **Creation** (`src/curation/pipeline.ts`, `rankPool`):
     - **Input:** "late night jazz", sparse-tags mode, default cap 2.
     - **Expected:** when the pool cannot fill the target within the artist cap, widen (the band, then neighbouring genres).
     - **Actual:** the widening test `new Set(refs.map((r) => r.mbid)).size < needed * 3` counts recordings, not usable tracks. The pool has 61 recordings, above `needed * 3` = 54, but they come from 3 artists, so `selectDiverse` can take 6. Neighbours are never asked, and the playlist runs 28.4 of 60 minutes.
     - **Same in demo mode:** afrobeats has 9 artists, 15 tracks, 50.4 minutes.
   - **Refresh** (`src/curation/refresh/plan.ts`, `planRefresh`, steps 2–4):
     - **Input:** "2010s indie pop" (stored years 2010–2019, cap 2), weekly passes at rotation 0.15.
     - **Expected:** rotate only as many tracks as can be replaced, or leave the playlist unchanged ("nothing changes when there is nothing good to change to").
     - **Actual:** the gate `fresh.length >= minUseful` counts fresh recordings, whatever their artists. In pass 8, 9 fresh recordings were available but none was by an artist under the cap once the rotated tracks were taken out. The plan still removed 2 and added 0.
     - **Effect:** over 10 passes the playlist goes from 18 to 11 tracks, and its duration error from 2.8% to 42.4%.
3. **Plural "singalongs" is not recognised.**
   - **Where:** `src/curation/intent/lexicon.ts` `VOCAL_PHRASES`, through `parseText`.
   - **Input:** "summer road trip singalongs".
   - **Expected:** `vocals: "vocal"`.
   - **Actual:** `vocals: null`, and `unknownTerms: ["singalongs"]`.
   - The tokenizer does no plural handling, so other plurals behave the same way: "beats", for example, is unrecognised in "chill beats without rap".
4. **The last journey phrase wins.**
   - **Where:** `src/curation/intent/parse.ts`, `parseText` (journey branch: `out.journey = p.journey` on every match).
   - **Input:** "progressive house, start calm and build up to a peak".
   - **Expected:** `build`.
   - **Actual:** `peak`, because "peak" comes after "build up".
5. **Minor: `rankPool` mutates its `intent` argument.** It pushes the "No style was named…" note into `intent.notes`. Calling it repeatedly with a stored intent, as a refresh would, adds the note again on every call. The harness passes a copy.

## Caveats

- **The catalogue is synthetic.** It has 56 genres with 9 artists each, mostly one or two genres per artist, uniform random popularity, releases from 2008 to 2026, and invented titles. This comparison shows how the two engines **behave on the same demo data**. It says nothing about the quality of live MusicBrainz or ListenBrainz data, live tag coverage, or ListenBrainz's real tag-radio and similar-artist ranking. The adapter's ordering (round-robin across artists, popularity within an artist) is an assumption.
- **Energy and vocals are estimated from genres for both engines**, by the same taxonomy (`genreEnergy`, `genreVocal`). So the energy-band, vocals and arc metrics partly measure the taxonomy against itself. A request whose genre implies its energy always looks compliant, and controls that differ from the genre (energy 1 on deep house, instrumental hip hop) cannot be met by either engine.
- **Genre fit uses v1's taxonomy similarity** (`profileSimilarity`) as the yardstick, and v2 ranks with the same taxonomy (`genrePairSimilarity`). Both engines are therefore judged by a measure close to the one v2 optimises.
- **Flow gain and transition cost are v1's measures** (`sequenceMetrics`). v2 does not optimise them.
- **Sparse-tags is an approximation** of MusicBrainz tag sparsity. The 40% share is an assumption, and listeners and similar artists are kept for every artist.
- **Small samples:** the negation and journey figures rest on 2–3 cases, and the refresh study on 10 playlists with one seed (v1) or no seed (v2).
- **The composite is a ranking aid only;** its weights are arbitrary (docs/research/ENGINE_BASELINE.md).
- **v2's wiring is the harness's own.** v2 is not yet integrated in the server, so request conversion, matching and the refresh assembly are this harness's wiring of v2's public functions. The server integration may differ.
