# Draft enquiries (for the owner to send)

Drafts only. Nothing here has been sent, and no development session will send them or accept terms for you. Fill the bracketed parts and send from your own account. Keep personal details out of this repository: the brackets stay brackets here.

## Spotify: clarification of the Developer Terms and Policy

**Where:** developer.spotify.com → Support (or the Spotify for Developers community forum, which is public, so leave out anything private).

**Subject:** Clarification request: independent music metadata with Spotify used only for matching and playlist delivery

> Hello,
>
> I run AFTERIMAGE, a free, non-commercial web app in Development Mode (Client ID: [your Client ID]) that builds and maintains playlists for its users (at most five allowlisted people). It has no ads, no payments and no streaming. I want to be sure it complies with the Spotify Developer Terms and Developer Policy, and would be grateful for your view on the points below.
>
> How it works: AFTERIMAGE chooses recordings using open data from MusicBrainz and ListenBrainz (artists, recordings, ISRCs, genre tags, listener counts) and the user's own input in AFTERIMAGE. It then uses the Spotify Web API only to (1) find the matching Spotify track by ISRC search, or by a title and artist search compared deterministically, (2) create and update playlists the user asked it to manage, and (3) display the matched tracks with Spotify attribution. No Spotify Content is sent to any AI or machine-learning model. An optional AI step reads only the words the user typed in AFTERIMAGE.
>
> 1. **Matching.** Is using the Search endpoint to find the Spotify track for a recording chosen from independent data acceptable under Developer Policy III.13 ("analyze the Spotify Content")?
> 2. **Per-playlist mapping.** For each playlist the user asked us to manage, we store which Spotify track ID corresponds to which MusicBrainz recording ID, so that a later refresh can judge the playlist's tracks from independent data. The map is deleted with the playlist and is never shared across users or playlists. Is that permitted storage under Developer Terms IV.3, and is there a maximum retention period you expect?
> 3. **Filtering at match time.** When a user asks for "no explicit tracks" or excludes an artist, we skip Spotify search results whose explicit flag or artist ID matches. Is applying the user's own instruction to search results in this way acceptable?
> 4. **Automated refresh.** A user can ask AFTERIMAGE to refresh a playlist they own on a schedule (swapping a share of tracks for new ones chosen from independent data). Is this acceptable under Developer Policy III.11?
> 5. **Earlier versions.** Before this change, AFTERIMAGE ranked candidate tracks partly using Spotify artist genre labels returned by the Web API. We have replaced this. If that earlier use was not permitted, please tell me so I can confirm it is fully removed.
> 6. **Development Mode scope.** Is a free app for five allowlisted users, used by me and friends, within "private personal use" (Developer Terms III.1(a))?
> 7. **Endpoint rules.** Which set of endpoint rules applies to my Client ID: those for apps created before or after 11 February 2026?
>
> Thank you,
> [your name]

## MetaBrainz Foundation: MusicBrainz genre tags (CC BY-NC-SA 3.0)

**Where:** metabrainz.org/contact.

**Subject:** Use of MusicBrainz tags in a free, non-commercial playlist app

> Hello,
>
> I run AFTERIMAGE, a free web app with no ads, payments or premium tiers. It builds playlists for a handful of invited users and uses MusicBrainz (artists, recordings, ISRCs, genre tags) and ListenBrainz (tag radio, artist radio, recording popularity) through the public APIs. It sends at most one request a second with an identifying User-Agent, and caches responses with their source and licence.
>
> 1. We treat our use of MusicBrainz genre tags (CC BY-NC-SA 3.0) as non-commercial, because AFTERIMAGE earns no money. Do you agree?
> 2. We map tags to our own genre list and weight them per recording, for our own ranking, and show attribution on an Attribution page. We do not publish the mapped data for others to reuse. Is that compatible with the share-alike term, or would you like us to handle it differently?
> 3. If AFTERIMAGE later became public (still free) or ever earned money, which licence or supporter tier would you expect?
> 4. Is there anything you would like us to change in how we call the APIs (rate, caching period, User-Agent)?
>
> Thank you,
> [your name]

## Anthropic (only if AI request reading will be used)

No enquiry is needed. Before turning it on (docs/OWNER_ACTIONS.md, item 26), read and accept Anthropic's Commercial Terms yourself in the Console. A development session cannot accept them for you. Then check the data-retention page for the model you choose.
