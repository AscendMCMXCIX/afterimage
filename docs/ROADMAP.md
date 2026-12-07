# Roadmap

## Now: private preview

1. Owner configures the Spotify app, Supabase, Vercel and the scheduler (docs/OWNER_ACTIONS.md).
2. **Verify the real Spotify integration** with the owner's account and up to four testers: sign-in, search, generation quality on real genres, import, sync, external-change detection, scheduled refresh, token refresh, revoked access.
3. Fix what real data reveals (genre coverage for artists Spotify returns without genres, search-term quality, call budgets).
4. A week of scheduled refreshes; watch Jobs, Errors, Usage and Vercel Active CPU.

## Next

- Check on a real iPhone (installed and in Safari); the e2e suite renders iPhone sizes in Chromium only.
- Automatic deletion of inactive accounts (legal drafts promise a period; not automated yet).
- Undoing a disconnect fully (also clearing the display name and Spotify id), or documenting why they are kept.
- Owner notifications for dead jobs and error spikes (email or push, free tier).
- Playlist cover images, if Spotify's image upload scope is approved for the app.
- Spotify attribution review against the current Design Guidelines.

## Later, with the owner's approval

- Legal entity, lawyer-reviewed Terms and Privacy Policy, EU/UK representatives if serving those users.
- Spotify extended quota (organisations only) or another arrangement with Spotify for a public launch.
- Public launch: `PREVIEW_MODE=open`, indexing allowed, custom domain, Vercel Pro and Supabase Pro.
- Other music services through the provider interface (for example Apple Music, Tidal), each under its own terms.

## Not planned

- Paid tiers, subscriptions, billing, advertising or other monetisation: AFTERIMAGE is one free platform (owner's decision, 7 December 2026). Usage limits protect the service (docs/LIMITS.md).
- Sending Spotify data to AI providers or training models on it.
- Audio analysis claims, popularity claims, or anything Spotify no longer provides to new apps.
- Scraping or unofficial APIs.
