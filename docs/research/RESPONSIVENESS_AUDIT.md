# Responsiveness and reliability audit (7 December 2026)

Why AFTERIMAGE sometimes looks stuck, what causes it, and the measurements taken before any fix.
The full per-component defect list (68 findings, each checked in the code) is in
`RESPONSIVENESS_DEFECTS.md`. The fixes, the after-measurements and what is still open are in
`docs/RESPONSIVENESS.md`.

## Root causes

1. **No route has a loading state.** Every signed-in page renders on the server on demand, and no
   segment has `loading.tsx`. Next.js then can't switch to the new page until the server's whole
   answer has arrived, and shows nothing in the meantime: the old page stays on screen and the
   click looks ignored. On the deployed site a page takes about 0.4 s warm and over 2 s cold
   (measured from this environment); opening a playlist then feels dead for that long.
2. **A request that fails on the network throws in the browser.** About 15 components await an
   action without `try/finally`. If the connection drops, a function times out or a deployment
   changes underneath, the await throws: the busy flag is never cleared, the spinner turns
   forever, and no message appears. Forms that use transitions throw to the error page instead,
   which discards what was typed.
3. **Server actions are dispatched one at a time per page** (Next.js 16, documented). Searches
   and suggestions run as actions, so they wait behind any slow action: while a generation runs,
   a search shows nothing until the generation finishes.
4. **Buttons re-enable before the navigation that follows them lands**, so a second tap repeats
   the work: a second saved copy of a draft, a second Spotify playlist from "Sync".
5. **No client-side timeout anywhere**, and no page sets a function duration; a request that never
   answers keeps its spinner indefinitely.
6. **The error page's "Try again" uses `reset()`**, which re-renders without refetching, so it
   cannot recover from a server failure; and it replaces the whole app shell.

## Baseline measurements (before any change)

Production build in demo mode on this machine (`scripts/perf/responsiveness.spec.ts`; raw numbers
in `perf/responsiveness-before.json`). Server slowness is simulated by holding responses in the
browser, so these show how the interface behaves when the server is slow.

| Measure | Before |
|---|---|
| Open a playlist, server answers at once: first visible change / content | 108 ms / 162 ms |
| Open a playlist, server takes 1.5 s: first visible change / content | **1,596 ms** / 1,862 ms (nothing moves until the page arrives) |
| Save preferences while the network drops: button after 4 s | **still spinning, no message** |
| Artist search alone (incl. 320 ms typing pause) | 866 ms |
| Artist search while a generation takes 4 s | **no results until the generation finished** (4.3 s) |
| Warm server render, main pages (median of 5) | 18–30 ms |
| Script downloaded on a first visit (uncompressed) | 473–614 KB |
| Deployed site, sign-in page first byte | 2.2 s cold, ~0.4 s warm |

The server itself is fast when warm; what people experience as "frozen" is the interface showing
nothing while it waits, and requests that never resolve into an outcome.
