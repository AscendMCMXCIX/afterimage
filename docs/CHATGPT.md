# ChatGPT in AFTERIMAGE

AFTERIMAGE is for the owner's personal use, mostly on an iPhone. Its only creative AI is the owner's own ChatGPT Plus subscription. There are no paid AI APIs, no other AI providers and no extra subscriptions, and nothing depends on a personal computer.

## Status (7 December 2026)

| Path | State |
|---|---|
| **Manual handoff** (copy the request to ChatGPT, paste the answer back) | **Implemented and tested** on the demo catalogue (unit and browser tests on phone, tablet and desktop). Works with any ChatGPT plan, because the person uses ChatGPT themselves. On the live site it matches tracks through the real Spotify search; that path is the same code the tests run against the demo catalogue, and it is verified once the owner uses it on the deployed site. |
| **Sign in with ChatGPT** (AFTERIMAGE asks ChatGPT directly, on the owner's plan) | **Not functional.** The code is prepared and unit-tested, but **no authorized inference request has been made**. It waits for OpenAI's approval (owner actions 41–45). Until a real, authorized request completes, it is described as "waiting for OpenAI's approval", never as working. |
| **Paid AI** (the Anthropic interpreter in curation engine v2) | **Off by policy**: `PAID_AI_APIS_ALLOWED = false` in `src/server/ai-policy.ts` is checked before any AI provider, whatever the flags or environment variables say. The code stays, unused. |

## Why Sign in with ChatGPT can't be switched on yet

OpenAI's documentation (read 7 December 2026, sources below) says:

- Sign in with ChatGPT is "currently available to selected commercial partners through a limited trial. ChatGPT plan usage is available to all open-source partners and selected private clients."
- The open-source plan-usage flow is for "open-source and locally hosted apps". Its sign-in registers a client dynamically and redirects only to a loopback address (`http://127.0.0.1:PORT/auth/callback`) on the person's own computer. For a self-hosted VM, OpenAI says to complete the sign-in locally and transfer the credentials.
- "If you're interested in offering it in a paid or remotely hosted app, complete the interest form."

AFTERIMAGE is remotely hosted (Vercel) and the owner uses an iPhone, so:

- the loopback flow would need a computer, which this project must not rely on;
- copying a computer's credentials to a server isn't what OpenAI describes for a website;
- the authorized path is OpenAI's interest form, then an OAuth client that OpenAI enables for the owner's OpenAI Platform organization, with a registered HTTPS callback.

Using the loopback flow from a website, scraping ChatGPT, calling `backend-api` endpoints or using someone else's client ID would all be unauthorized, and none of them is implemented.

## The manual handoff, on an iPhone

**Create → Use ChatGPT instead** (under Generate):

1. Fill in the Create form as usual: a few words, genres, moods, artists from MusicBrainz, length and advanced settings.
2. **Share** opens the iPhone share sheet: choose the ChatGPT app. **Copy request** and **Open ChatGPT** are there as well. "What ChatGPT will see" shows the exact text.
3. In ChatGPT, send the request. Copy its whole answer.
4. Back in AFTERIMAGE, tap **Paste** (or touch and hold the box), then **Build playlist from answer**.
5. The draft opens in the usual editor: reorder, lock, replace or remove tracks, then **Save playlist**. "How this playlist was made" lists the suggestions that weren't found.

**A playlist → Refresh → Refresh with ChatGPT** works the same way. Choose the share of tracks to swap and add a few words if you like. AFTERIMAGE proposes the swap, and you review it and apply it (or save it as a new playlist), exactly as with Smart refresh. On a playlist made with curation engine v2, the swapped-out tracks are remembered, so a later refresh doesn't bring them straight back.

The pasted answer and the open panel are kept in the tab (`sessionStorage`, keys starting `afterimage:`); in a refresh, so are "In your words" and the share to swap, so the request still matches the answer. Switching to the ChatGPT app and back, even if Safari reloads the page, loses nothing. Signing out clears them.

## What may go to ChatGPT

The request is built in the browser by `src/lib/creative/brief.ts`. It contains only:

- the words the person types (the description; in a refresh, "In your words");
- genres and moods: typed by the person or picked from AFTERIMAGE's own lists;
- artists found through the MusicBrainz search (source `musicbrainz` with a MusicBrainz id), as artists to build around or to leave out;
- the length, energy, vocals, release years, explicit preference and most tracks per artist;
- in Create, the name the person typed, unless it contains something picked from Spotify. The automatic name ("Inspired by …", "… and beyond") is never used, and a refresh never includes the playlist's name, because it may have come from Spotify (an import, or a copy saved from one).

Everything that came from Spotify is left out and listed under "Left out of the request": tracks, albums, playlists and artists picked from Spotify search, Spotify artists excluded in the advanced settings, and an imported playlist's name and tracks. So Spotify content and metadata never reach ChatGPT or any AI, as the Spotify Developer Policy requires. Those choices still apply locally: excluded artists stay out, and picked tracks stay in, locked.

AFTERIMAGE itself sends nothing to ChatGPT. The person copies or shares the request.

## What happens to the answer

The answer is untrusted text (`src/lib/creative/answer.ts`):

- it is read as the requested JSON (`afterimage-playlist-v1`), with one "Artist – Title" per line as a fallback;
- it is limited to 60,000 characters and 120 tracks;
- control characters, invisible direction marks and `<` `>` are stripped, and each field is capped;
- it is used only as search words and as plain text on screen. Nothing in it is run or followed as an instruction.

Matching (`src/server/creative/handoff.ts`):

- Each suggestion becomes a catalogue search: first Spotify's field search for every suggestion, then plain words for the ones not found. At most 90 searches per answer, four at a time, so a long list is looked up in full before any second try.
- A suggestion counts only when a result has the same normalised title and a matching artist, using the curation engine's matcher (`src/curation/match/catalogue.ts`). Titles in any script keep their words, and a title or artist with nothing left to compare matches nothing. No match is better than a wrong match.
- Unmatched suggestions are listed, never guessed.
- Applied locally:
  - excluded artists (by id and by name), reference tracks included;
  - no explicit tracks, if asked;
  - most tracks per artist;
  - duplicates, including tracks already in the playlist on a refresh;
  - the length.
- Release years, energy and mood are asked of ChatGPT and not checked on the tracks. The draft's limitations say so.

The data goes one way. ChatGPT's words go into the music service's search, as if the person typed them. Nothing from the music service goes back to ChatGPT. The draft says the tracks were suggested by ChatGPT and pasted by the person.

Both actions (`importChatGptAnswerAction`, `proposeFromChatGptAction`):

- check who is asking first;
- use generation's rate limits and daily allowance;
- run behind same-origin checks; the Create import goes through `POST /api/chatgpt/answer`, so the pasted text stays out of addresses and logs and out of the browser's server-action queue.

## Sign in with ChatGPT: what is prepared

`src/server/creative/chatgpt.ts`, from OpenAI's documentation:

- **Configuration:** `chatGptStatus()` is `awaiting_approval` unless the owner sets the variables from OpenAI's approval. Even then it is only `configured_unverified`.
- **Sign-in:**
  - a fresh PKCE (S256) verifier, state and nonce for each sign-in;
  - the authorization URL with `resource=https://api.openai.com/v1`;
  - code exchange and refresh: a public client sends its id in the body; a confidential client sends its secret only in the Basic header.
- **Before inference:**
  - checks that the granted scope includes `chatgpt.tokens.use.direct`;
  - recognises the refresh errors after which the person signs in again.
- **Inference:**
  - `POST https://api.openai.com/v1/responses` with `store: false` and `stream: true`;
  - instructions rather than system messages;
  - none of the parameters the preview rejects (temperature, top_p, max_output_tokens, metadata, user, background, conversation, previous_response_id, hosted tools).
- **Stream reading:** collects `response.output_text.delta` and requires `response.completed`; `response.failed`, `response.incomplete` and `error` end it with an error.
- **Errors:** each documented code is mapped to a plain message and a next step. For example, the usage limit pauses and links to ChatGPT settings → Usage. Nothing ever falls back to anything billed.
- **Tests:** the unit tests (`tests/unit/chatgpt-siwc.test.ts`) use a fake `fetch`. They show the requests are built as documented, not that OpenAI accepts them.

### Still to build after approval

1. Routes `GET /api/auth/chatgpt/start` and `/api/auth/chatgpt/callback`:
   - owner-only, checked on the server;
   - state, nonce and verifier kept server-side for the one sign-in;
   - the ID token verified against OpenAI's JWKS (issuer `https://auth.openai.com`, audience = client ID, nonce).
2. A `chatgpt_connections` table:
   - tokens encrypted like Spotify's (`src/server/crypto.ts`);
   - RLS on and no Data API grants;
   - never sent to the browser, logged or put in addresses;
   - a disconnect action that deletes them.
3. A model picker from `GET /v1/models` (models with `visibility: "list"`).
4. **Make with ChatGPT** beside the manual handoff:
   - the same brief as input (so the same Spotify rule holds);
   - the same answer parser and matcher;
   - OpenAI's UI guidelines: "Continue with ChatGPT" with OpenAI's approved branding, a first-use explanation, a note when the plan is used, and a clear message with options when the limit is reached.
5. **Verification:** a real authorized request completes on the deployed site and is recorded. Only then may anything say the integration works.

The exact scopes and parameters for an approved partner website are not public. `CHATGPT_OAUTH_SCOPES` lets the owner set what OpenAI's approval specifies, without a code change.

## Environment variables (only after OpenAI's approval)

| Name | Value |
|---|---|
| `CHATGPT_OAUTH_CLIENT_ID` | The OAuth client ID OpenAI issues (typically `oaiapp_…`). |
| `CHATGPT_OAUTH_REDIRECT_URI` | The exact registered callback: `https://afterimage-playlists.vercel.app/api/auth/chatgpt/callback` (HTTPS only). |
| `CHATGPT_OAUTH_CLIENT_SECRET` | Only for a confidential client. Secret: set it in Vercel, marked Sensitive, never in a chat, file or commit. A public client has none. |
| `CHATGPT_OAUTH_SCOPES` | Optional: the scopes OpenAI's approval specifies. Default: the published plan-usage scopes. |
| `CHATGPT_PLAN_USAGE_APPROVED` | `1`, set only once OpenAI has confirmed plan usage for this client. |

## Compliance notes

- **Spotify Developer Policy:** no Spotify content or metadata is sent to AI, used to train a model or fed into one. ChatGPT's output is only used as search words on Spotify's search endpoint, within the app's normal search use and limits. No scraping, and no workaround of any restriction.
- **OpenAI:** only the owner's own ChatGPT account, used by the owner. Nothing calls ChatGPT's private endpoints or automates the ChatGPT app. Sign in with ChatGPT is used only after OpenAI approves it.
- **No billing:** no OpenAI API key, no API credits and no billing setup. An OpenAI Platform organization, if OpenAI's approval needs one, is free, and no payment method is needed for it.
- **Privacy policy:** updated. It names no AI provider, explains the handoff, and says OpenAI's own terms cover what the person sends in ChatGPT. If Sign in with ChatGPT is approved, the policy must be updated before it is switched on, because OpenAI would then receive requests from AFTERIMAGE.

## Sources

- [Sign in with ChatGPT: overview and availability](https://developers.openai.com/siwc)
- [ChatGPT plan usage for open-source tools](https://developers.openai.com/siwc/token-sharing-open-source), with [Sign in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery), [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [Token reference](https://developers.openai.com/siwc/token-sharing-open-source/token-reference) and [Self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)
- [Sign-in on your website](https://developers.openai.com/siwc/website) and [Request an OAuth client](https://developers.openai.com/siwc/request-client-id)
- [UI and UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines)
- [Sign in with ChatGPT interest form](https://openai.com/form/sign-in-with-chatgpt-interest/)
