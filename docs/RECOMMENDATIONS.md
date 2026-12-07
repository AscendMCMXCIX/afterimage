# Recommendations and sequencing

The engine lives in `src/engine/` as pure TypeScript with no I/O; it reaches the catalogue only through the provider interface (`src/providers/types.ts`). For a given seed it is deterministic, which makes it testable.

## What Spotify does and doesn't give a new app

Since November 2024, Spotify gives new apps **no** recommendations endpoint, related artists, audio features (energy, tempo, valence…), audio analysis, artist top tracks, featured or category playlists. Search returns at most 10 results per call. Track popularity is reported as unavailable for new apps, and artist genres are often empty.

So AFTERIMAGE does not claim to analyse audio, measure "energy" from sound, or know what is popular. Everything below is built from what remains: search, artists, albums and their tracks, and the user's own playlists, plus an original genre knowledge base.

## The genre knowledge base

`src/engine/genres.ts`: about 210 hand-written genres in 22 families. Each has a typical energy (1 calm to 5 intense), a vocal tendency (0 instrumental to 1 vocal), mood words, neighbours and aliases. These are labelled heuristics about a genre in general, never claims about a particular recording. They are original work owned by the project; no third-party tag data with non-commercial licences is used.

## Generation pipeline

1. **Intent** (`intent.ts`): references (tracks, artists, albums, playlists), chosen genres, moods and free text are turned into genre weights, an energy target, vocal and era preferences, and exclusions. Text is matched against genre aliases and mood words; anything unrecognised becomes a search term. The create page shows how the text was read ("Direction").
2. **Gathering** (`gather.ts`): a pool of real catalogue tracks, by browsing: the referenced artists' albums and tracks, similar artists where the provider has them, artists the provider associates with the intent's genres and their neighbours, then search terms. Gathering stops only when the pool holds at least four candidates per wanted track *and* enough distinct artists for the per-artist cap to fill the playlist (one and a half times the minimum). Broad requests ("rock", "alternative", "indie") reach that by widening: first the genre's neighbours, then the more specific genres that list it as a neighbour (its sub-genres), then neighbours of neighbours (`widenGenres`). Two wider genres are always browsed; more only while the pool is still thin. Every call counts against a budget (60 per generation, 24 per replacement, 40 per refresh).
3. **Scoring and selection** (`select.ts`): genre fit, estimated energy fit, provenance (how the track was found), era, vocals and feedback penalties; filler (intros, skits), alternate versions and duplicate recordings are removed. Selection is greedy with diversity: an artist cap (default 3), penalties for repeating artists and albums, and a pull towards the intended genre mix, until the target length is reached. A swap pass then brings the total closer to the target using only tracks that score well enough.
4. **Sequencing** (`sequence.ts`): ordered along an arc that opens moderately, builds to a peak about two-thirds in and settles towards the end, scaled to the playlist's own energy range. Neighbouring tracks are kept close in genre, the same artist is spaced out, and vocal and instrumental tracks are balanced. Pinned items keep their positions.
5. **Reasons:** each track carries a short reason ("Because you chose …", "Close to drum and bass") shown under "Why each track".

Estimated energy and vocal presence come from a track's genres and its title (for example "acoustic" or "VIP"), and are labelled as estimates wherever they appear.

## Editing operations

- **Replace:** suggestions for one slot that fit its neighbours and the playlist's identity, excluding tracks already present.
- **Optimise flow:** re-sequences the unpinned tracks.
- **Trim / fill:** brings the length within tolerance (±max(3 minutes, 5%)).
- **Feedback:** disliked tracks and artists are excluded from every later generation, replacement and refresh.

## Imported playlists: three modes (`operations.ts`)

| Mode | What it does |
|---|---|
| Preserve and optimise | Keeps every track; removes exact duplicates and re-sequences. |
| Smart Refresh | Replaces a share (default 15%) of unlocked, unpinned tracks with new ones that fit the playlist's identity. |
| Full Rebuild | A new playlist built from the old one's identity; locked tracks stay. |

Every mode shows a diff (added, removed, moved) before anything changes, and for imported playlists the default is to save the result as a new playlist.

## Identity and rotation (refreshes)

When a playlist is saved, its **identity** is recorded: genre weights, energy range, vocal balance and era. Refreshes rotate against this stored identity, not against the current tracks, so the playlist does not drift over many refreshes. **Rotation memory** (`track_history`) keeps tracks that were rotated out from coming straight back (cool-down), and favours replacing tracks that have been in the playlist longest.

## Measured quality (demo catalogue)

`pnpm eval:engine` runs the required scenarios (melodic bass, dubstep, drum and bass, metalcore, K-pop, electronic, lo-fi, alternative, mixed) on the fictional demo catalogue. With three seeds at a one-hour target:

- length error 0.1–1.3%, no duplicates, at most 3 tracks per artist and no two adjacent;
- genre fit 84–100%;
- over 10 refreshes at 15% rotation, 16.7% of tracks swapped on average, none recycled, and the identity fit afterwards was 96.6%.

These numbers prove the engine's logic, not its quality on Spotify's real catalogue, which depends on how much genre data Spotify returns for the artists involved. It has to be judged with real accounts once the Spotify app is configured (docs/OWNER_ACTIONS.md).

## Known limits

- Without artist genre data from Spotify, genre fit falls back to the referenced artists and search terms. Artists with no genres are scored neutrally, not guessed.
- No listening history is used, so AFTERIMAGE cannot tell which songs a user already knows; the "familiarity" control is not offered.
- Popularity is unavailable to new apps, so there is no "discovery vs hits" control.
- Search caps (10 per call) and the call budget limit how deep a generation can look.
