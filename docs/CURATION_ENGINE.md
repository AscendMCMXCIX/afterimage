# AFTERIMAGE curation engine (v2): architecture and plan

Status: **in development** (started 7 December 2026). The production site still runs the v1 engine (`src/engine/`). Nothing here is live until the progress log at the end says so.

Inputs: `docs/research/ENGINE_AUDIT.md` (what v1 does, its bugs), `docs/research/CURATION_COMPLIANCE_RESEARCH.md` (Spotify terms, data licences, AI terms), `docs/research/ENGINE_BASELINE.md` (measured quality of v1).

## 1. The constraint that shapes everything: the Spotify boundary

Our reading of Spotify's Developer Terms and Policy (quoted in the compliance research; not legal advice):

- T IV.2.1(a): no Spotify Content (metadata, playlists, user data) may be ingested into an AI or ML model, including prompts and embeddings.
- P III.13: Spotify Content may not be analysed "for any purpose", including building profiles of users.
- T IV.3.1 and IV.3.2: Spotify Content is stored only as strictly necessary, never indefinitely, and with no catalogue-wide ID map.
- The artist `genres` field is deprecated. Recommendations, audio features, audio analysis and related artists are unavailable to AFTERIMAGE.

So **Spotify is a delivery channel, not a source of intelligence**. v2 uses Spotify for three things only:

1. **Matching**: find the Spotify track for a recording AFTERIMAGE has already chosen from independent data. Matching is deterministic: ISRC first, then a title and artist search with string comparison. No AI is involved.
2. **Delivery**: create, replace and read playlists the user asked AFTERIMAGE to manage.
3. **Display**: show the matched track's title, artists and cover art with Spotify attribution.

All musical judgement comes from independent data and the user's own input:
- what fits the request;
- genres, similarity and energy;
- tempo and key;
- order.

v1 breaks this: it ranks and orders by Spotify artist genres and title text, and it builds a playlist identity from them. That is why v2 exists. Until v2 replaces it, the owner decides whether v1 stays on for the private preview (docs/OWNER_ACTIONS.md).

### Enforced in code, not just in docs

- `src/curation/` (v2) never imports `src/server/spotify/**` or the `Track` type that carries Spotify metadata. An import-graph test enforces this.
- The AI intent module receives only text the user typed in AFTERIMAGE and our own genre vocabulary. Nothing returned by Spotify reaches it: not reference names picked from Spotify search, not playlist contents. A test enforces the module boundary. The prompt builder accepts only a branded `UserText` type.
- First-party feedback (likes, "not for me") is stored against independent keys (MusicBrainz recording or artist ID, ISRC) where possible. It is never derived from Spotify listening activity, which AFTERIMAGE no longer has any access to. The history scopes and their reader were removed on 7 Dec 2026, and a test keeps them out.

## 2. Independent musical intelligence

| Source | Use | Licence (see research for verification status) | Notes |
|---|---|---|---|
| MusicBrainz core | artists, recordings, ISRCs, lengths, release years, relationships | CC0 | 1 request/s per IP, identifying User-Agent |
| MusicBrainz genres/tags | genres per artist and recording | CC BY-NC-SA 3.0 | AFTERIMAGE is free and non-commercial; attribution shown; a licence from MetaBrainz is needed before any commercial use |
| ListenBrainz | similar artists, listen counts (independent popularity), tag radio | CC0 (per its source repository) | 1 request/s; the tag endpoint rests on MusicBrainz tags (NC-SA) |
| Wikidata | genre fallback, cross-IDs | CC0 | query timeouts; User-Agent policy |
| AcousticBrainz | BPM, key, mood classifiers (frozen 2022) | CC0 | dumps only (very large); a curated subset import is future work |
| GetSongBPM | BPM, key | free key, backlink required | optional; off until the owner registers |

Every feature value carries provenance:

```ts
{ value, source, licence, confidence: 0..1, status: "verified" | "estimated" | "unavailable", fetchedAt }
```

- An **estimated** value is computed by AFTERIMAGE from independent data, for example energy from genre. It is never presented as measured.
- An **unavailable** value is treated as unknown. It is never filled with a made-up number.

Fetched independent metadata is cached in our database with its source, licence and fetch time. This is allowed by the licences above, with attribution.

## 3. Pipeline

```
user input ──► Intent (deterministic parser v2  ⊕  optional AI interpreter, user text only)
                 │  explicit controls always win; AI output validated against our vocabulary
                 ▼
          IntentProfile (validated)
                 ▼
  Candidate generation from independent data
  (genre → artists/recordings; similar artists; anchors the user named in AFTERIMAGE)
                 ▼
  Features + provenance (genres, era, popularity, BPM/key if verified, estimated energy)
                 ▼
  Adaptive ranking (weights from the intent) + diversity (MMR) + hard constraints
                 ▼
  Sequencing (journey templates; tempo/key only when verified; artist spacing; opener/closer)
                 ▼
  Catalogue matching on Spotify (ISRC → search), unmatched tracks dropped and refilled
                 ▼
  Playlist draft (Spotify IDs only for delivery and display)
```

The fallback is a deterministic engine using only our taxonomy and independent data.
- If the AI interpreter fails, the deterministic parser is used.
- If an independent source fails, the cache is used, then fewer sources.
- Feature flags gate each stage.

## 4. Modules (`src/curation/`)

- `types.ts`: shared types (IntentProfile, Recording, Features with provenance, journeys).
- `intent/`:
  - a deterministic parser with negation, contexts, activities and energy progressions;
  - an AI interpreter interface with an Anthropic implementation, off by default, with a budget and a circuit breaker;
  - the merge rules.
- `metadata/`:
  - the provider interface;
  - MusicBrainz, ListenBrainz and Wikidata clients (rate-limited, retried, circuit-broken, cached);
  - a demo provider for tests.
- `rank/`: adaptive scoring, diversity, constraints.
- `sequence/`: journeys, transition cost, optimiser.
- `match/`: deterministic Spotify matching (the only module that touches catalogue results).
- `refresh/`: rotation that keeps the playlist's identity, the stored request controls, change explanations and a no-change rule.
- `preferences/`: the optional profile from explicit input and first-party feedback, permanent versus per-context, with inspect, correct, disable, reset and delete.

## 5. Phases and status

| # | Phase | Status |
|---|---|---|
| 1 | Repository audit | done (ENGINE_AUDIT.md) |
| 2 | Compliance and licensing research | done, with unverified items (CURATION_COMPLIANCE_RESEARCH.md) |
| 3 | Architecture | this document |
| 4 | Data-provider feasibility | done (§7): the independent sources answer and carry what v2 needs |
| 5 | Baseline evaluation of v1 | in progress (ENGINE_BASELINE.md) |
| 6–11 | Metadata layer, AI intent, ranking, preferences, sequencing, refresh | not started |
| 12–14 | Security and compliance verification, comparative testing, docs and deployment | not started |

## 7. Data-provider feasibility (probed 7 Dec 2026)

Probed from the development environment with an identifying User-Agent, at no more than one request a second. Responses were read for shape only; nothing was stored.

| Endpoint | Result | What v2 uses it for |
|---|---|---|
| MusicBrainz `GET /ws/2/artist/{mbid}?inc=genres+tags` | 200, genres with vote counts (8 or more for a well-known artist) | artist genres, the core of candidate fit |
| MusicBrainz `GET /ws/2/isrc/{isrc}` | 503 "server is currently busy" on one try | ISRC to recording; shows the client must back off and retry, and cache |
| ListenBrainz `GET /1/lb-radio/tags?tag=…` | 200, recording MBIDs with tag source and count | candidates for a genre or mood request |
| ListenBrainz `GET /1/lb-radio/artist/{mbid}?mode=easy` | 200, recordings from the artist and similar artists, with listen counts | candidates near an artist the user named |
| ListenBrainz `POST /1/popularity/artist` | 200, total listens and listeners | independent popularity (never Spotify's) |
| ListenBrainz `GET /1/metadata/recording/?inc=artist+tag+release` | 200, artist credit, area, years, tags, links incl. Wikidata | features and provenance per recording |
| Wikidata SPARQL `ASK {}` | 200 | genre fallback, cross-IDs |
| `labs.api.listenbrainz.org` similar-artists | not reachable (host not allowed) | not needed: artist radio covers similar artists |

Conclusion: candidate generation, genres, era, popularity and similarity can all come from independent data. Tempo and key are not available from these endpoints; v2 treats them as unavailable unless a verified source supplies them, and never estimates them.

## 6. Progress log

- 7 Dec 2026: Removed the Spotify listening-history scopes and their reader. Audit and research done. Architecture written. Network allowlist extended to the MetaBrainz and Wikidata hosts; feasibility probed (§7).
