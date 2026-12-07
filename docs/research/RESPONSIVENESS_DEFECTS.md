# AFTERIMAGE client interaction audit (read-only, 7 Dec 2026)

Scope: every `"use client"` file under src/components and src/app (28 files), plus the server actions they call.
Severity: **H** = the user can get stuck, lose work or create duplicate data; **M** = confusing, or no feedback; **L** = polish.

## Cross-cutting facts behind many findings

- **X1. Plain `await action()` with no try/finally** (≈15 places, listed per component). A network failure, a 504 from a function timeout or deploy skew makes the await throw. The busy flag is never cleared, no error is shown, and the result is an unhandled rejection.
- **X2. `startTransition(async () => await action())` and `useActionState`** (ActionButton, DeleteUserForm, ConfirmAgeForm, admin InviteForm, FlagsForm, UsageLimitsForm, preview InviteForm).
  - In React 19 a throw inside a transition or form action goes to the nearest error boundary.
  - So a lost request replaces the whole page with `src/app/error.tsx` ("This page couldn't load") and throws away the form's unsaved state. `reset()` does not refetch.
  - These forms never get stuck, but they lose input and show a misleading message.
- **X3. Sequential dispatch.** Every action on a page shares one client queue. The slow ones block searches and replacement suggestions:
  - `generateAction`: up to 60 provider calls; v2 uses MusicBrainz;
  - `proposeChangeAction`;
  - `refreshNowAction`: runs `processJobs(25_000)` inline, `src/server/actions/automation.ts:104`;
  - `importPlaylistAction`;
  - `exportPlaylistAction`.

  This also applies to `markRunsSeenAction`, which fires on mount (HistoryPanel).
- **X4. No `maxDuration` on any page segment.** The only one in the repo is on `api/cron/tick`. Long actions run under the platform default with no client-side timeout. A function timeout turns into X1 or X2.
- **X5. Busy buttons** (`src/components/ui/button.tsx:40`). `busy` sets `disabled` plus `aria-busy`, and the spinner is `aria-hidden`.
  - Disabling the focused button drops keyboard focus to `<body>`.
  - Nothing announces "working".
  - Most success and error messages do use `role=status`/`alert`.
  - **(M, a11y)** Fix: keep focus by using `aria-disabled` while busy, and add a visually hidden status ("Saving…").
- **X6. No pressed state.** No `active:` style in `buttonClass`, Segmented, Switch, the chips or the menu items. Only the drag handle has `active:cursor-grabbing`. On touch there is no tap feedback until the request returns. **(L)**

---

## editor/editor.tsx (Editor; drafts and saved playlists)

1. **H: saving a draft can be double-submitted and create duplicate playlists.**
   - Where: `save()` at 439–502. After `saveDraftAction` succeeds, `router.push` (465) is not awaited, and `finally { setSaving(false) }` (499–501) re-enables "Save playlist" straight away.
   - The draft stays on screen until navigation commits (a cold RSC fetch). A second tap runs `saveDraftAction` again, and it has no idempotency key, so the user gets two library playlists.
   - Fix: keep `saving` true on the success path; navigate inside `startTransition`, or return before `finally` resets.
2. **H: unsaved edits are lost on in-app navigation.**
   - Where: the `beforeunload` guard (186–194) only covers a reload or closing the tab.
   - The playlist tabs (`playlists/[id]/page.tsx`, the `TABS` Links) and the sidebar and tab-bar Links navigate on the client. They unmount the Editor (it is rendered only for `tab === "tracks"`, page.tsx:118) and silently discard every edit and the undo history.
   - Fix: guard Link clicks while dirty (confirm), or keep the edits in sessionStorage as drafts are kept.
3. **M→H: "Sync to Spotify" sends the saved version, not the one on screen.**
   - Where: SyncButton sits in the page header. `exportPlaylistAction` reads `currentItems(playlist)` from the database.
   - With unsaved edits in the Editor, Sync writes the old version, the dialog reports success, and the user believes their edits are on Spotify.
   - Fix: disable Sync, or warn, while the Editor is dirty; or save first.
4. **M: edits made during a save are discarded.**
   - Where: `key={playlist.currentVersion}` (page.tsx:118). A successful save calls `router.refresh()` (498); the version changes and the Editor remounts.
   - Edits made while the save was in flight are thrown away; the toolbar and rows stay enabled during a save.
   - The "Saved…" status (492) and the undo history also vanish on the remount, so the success message may never be seen or announced.
5. **M→H: "Fill to length" can't recover from a failure and overwrites edits.**
   - Where: `fill()` (380–426) awaits up to three `suggestReplacementsAction` calls one after another, with no try/finally.
   - A throw leaves `filling` true for good, so "Fill to length" stays a spinner.
   - Stale closure: `next` starts from the click-time `items`, and `commit` (built from `history.value` at that render) commits at 413. Every drag, remove or target-length change made during the fill is silently overwritten (the old target is restored too). Undo can recover the edits, but nothing tells the user.
   - Fix: disable editing while filling, or merge the result into the latest state through a functional commit; wrap the loop in try/finally.
6. **M: "Replace…" can stay a skeleton forever.**
   - Where: `actions.replace` (253–280) is `void suggestReplacementsAction(...).then(...)` with no `.catch`.
   - On a throw the dialog stays on its skeleton (944–946) indefinitely, with no error. The sequence guard (`replaceSeq`) is correct.
   - Each open charges a "replace" allowance (`withAllowance(..., "replace")`), even when the dialog is closed before the reply.
7. **M: "Not for me" and "Less of this artist" give no feedback, can fail silently, and use a stale closure.**
   - Where: `feedback` (281–310).
   - The menu closes and nothing shows until `feedbackAction` returns, which can queue behind another action (X3). There is no busy state and no try/catch, so on a throw nothing happens and no error is shown.
   - It removes with `removeAt(items, index)` from the click-time `items` and a stale `commit` (300–301), which overwrites any edit made meanwhile.
8. **L: a locked track gets a false "Removed" message.**
   - Where: 300–308. For a locked track the row is not removed, yet the status still says "Removed. It won't be suggested again."
9. **M: "Start over" discards the draft in one tap.**
   - Where: 828–831 → `CreateFlow.discard`. The generated draft and its sessionStorage copy are dropped with no confirmation and no undo, and it cost a daily generation.
10. **L: conflict detection matches the error's text.**
    - Where: 485, `/changed in another tab|automatic refresh/`. It works today (ConflictError's message, `src/server/playlists.ts:140`) but breaks if the copy changes. Fix: use `res.code === "conflict"`, which `run` already returns.

## editor/catalog-search.tsx (CatalogSearch; used by Create, Add tracks and Leave out)

1. **M: the spinner can spin forever.**
   - Where: the debounced effect (438–455). The `setTimeout(async …)` awaits the action with no try/catch.
   - On a throw, `busy` (set at 434) is never cleared: the spinner spins, "N results" is never announced, and there is an unhandled rejection.
2. **M: requests that have started are never cancelled.**
   - The sequence guard drops stale replies correctly, but `clearTimeout` only cancels timers that haven't fired.
   - A slow typist (pauses over 320 ms, or 600 ms for v2) queues one action per pause. Under sequential dispatch the latest query waits behind every earlier one, plus any slow action on the page (generate, Fill, Replace).
   - Each one also counts against rate limits: `LIMITS.search` 120/min and `openSearch` 30/min, the latter shared with MusicBrainz.
   - Fix: a GET route handler with an `AbortController` (see item 10 below).
3. **L: no announcement while searching.**
   - Where: 468–470. While `busy`, the live region is empty; a screen-reader user gets nothing until the reply.

## create/create-flow.tsx (CreateFlow)

1. **H: "Generate" can stay stuck, and the form is lost on reload.**
   - Where: `generate()` at 103–118; the await is at 110 and `setBusy(false)` at 111, with no try/finally.
   - `generateAction` is the slowest action in the app (up to 60 provider calls; v2 MusicBrainz is about 1 req/s), with no page `maxDuration` and no client timeout (X4). A 504 or a dropped connection leaves "Building your playlist…" disabled forever.
   - The only way out is a reload, which loses the whole form: references, description, moods and the advanced settings. Only finished drafts go to sessionStorage.
   - Fix: try/finally plus an error message; keep the form in sessionStorage.
2. **M: searches queue behind generation.**
   - While generating, the form stays editable and searchable (191, 193). Searches typed now queue behind generation (X3) and show a spinner for up to a minute.
   - Fix: disable the form's inputs while busy, e.g. with `<fieldset disabled>`.
3. **L: the generation count goes stale.**
   - Where: `generationsLeft` (285) comes from the server and is never refreshed after a generation (no `router.refresh()`, and `generateAction` doesn't revalidate). After "Start over" it overstates the generations left.
4. **L: small tap targets.**
   - Remove a reference: 28 px (`h-7 w-7`, 202).
   - Stop leaving out an artist: 24 px (`h-6 w-6`, 419).
5. **M (a11y): generation isn't announced.**
   - The busy state lives only on the now-disabled button (X5): no live region says "Building your playlist", and focus drops when the button disables.

## playlist/sync-button.tsx (SyncButton)

1. **H: a failed request can leave a stuck spinner and lead to a duplicate Spotify playlist.**
   - Where: `submit()` (139–151), no try/finally. On a throw "Update playlist"/"Create playlist" spins forever.
   - Worse, `exportPlaylistAction` may have finished on the server (Spotify was written) before the response was lost.
   - A reload and retry with target "new" creates a second playlist on Spotify.
2. **H: the default target goes stale, which creates duplicate playlists.**
   - Where: `useState<Target>(linked && origin === "generated" ? "linked" : "new")` (132) is only an initial value.
   - After the first "Save to Spotify", `router.refresh()` makes `linked` true, but `target` stays `"new"`.
   - The next Sync opens with "Save as a new playlist" preselected, so a casual confirm creates another Spotify copy instead of updating the linked one.
   - Fix: re-derive the target when `linked` changes, or reset it in `close()`.
3. **M: "Review changes first" leaves the dialog open.**
   - Where: 179. It calls `router.push(...?tab=refresh)` without closing the dialog.
   - SyncButton lives in the page header, which is preserved across the tab change, so the modal stays open over the Refresh tab.
   - Fix: call `close()` before `push`.
4. **L: closing mid-request carries the result into the next open.**
   - Closing the dialog during a request (backdrop, Esc or ✕ all stay active while busy) resets `done`. The late reply then sets `done`, so the next open shows "Updated on Spotify" from the earlier request.
5. **L: matching on error text.**
   - Where: 145, `/changed outside AFTERIMAGE/i`. The external-change detection matches the message text; prefer a dedicated `code`.

## playlist/modes-panel.tsx (ModesPanel; Preview changes / Apply)

1. **H: both buttons can stay stuck.**
   - "Preview changes": `propose()` (42–43) has no try/finally. `proposeChangeAction` is long (Spotify `readRemote`, then a rebuild with 60 calls), so a 504 leaves "Preview changes" spinning.
   - Apply: `apply()` (53–54) has no try/finally. On a throw `applying` never resets, and both "Save as new playlist" and "Apply to this playlist" stay disabled forever.
2. **M: "Save as new" gives no feedback during navigation.**
   - Where: 54–58. It clears `applying` and the proposal, then calls `router.push` outside a transition.
   - The proposal vanishes and nothing shows a pending state until the new page arrives.
   - Fix: keep `applying` set; navigate inside `startTransition`.
3. **L: a conflict leaves no way forward.**
   - After an apply conflict (an automatic refresh in the meantime) the stale proposal stays applicable and fails the same way each time. Fix: on `code === "conflict"`, clear the proposal and prompt to preview again.

## playlist/automation-panel.tsx (AutomationPanel)

1. **H: the whole panel can lock up.**
   - Where: `save` (83–89), `pause` (93–99) and `refreshNow` (103–109), none with try/finally.
   - All three buttons are `disabled={busy !== null}`, so one lost request locks every action in the panel until a reload.
   - `refreshNowAction` holds the request open for up to 25 s of inline job processing plus a Spotify write: it is the most likely to time out.
2. **M: "Refresh now" blocks the page's other actions.**
   - While it runs (up to about 25 s or more), every other action on the page queues behind it (X3).
   - Its success message says "Refresh started", though the work was awaited.
3. **L (a11y): the disabled schedule is only disabled visually.**
   - Where: 128. The disabled schedule block uses `pointer-events-none opacity-50` plus `aria-disabled` on a `<div>`. Keyboard and screen-reader users can still tab into it and change the controls.
   - Fix: use `<fieldset disabled>`.

## playlist/history-panel.tsx (HistoryPanel)

1. **H: one failure disables every Restore button.**
   - Where: `restore()` (58–64), no try/finally. On a throw `busy` stays set, and every Restore button is `disabled={busy !== null}` (94).
2. **M: viewing history mis-marks refreshes as seen, so failures can go unbadged.**
   - Where: `useEffect(() => void markRunsSeenAction(), [runs.length])` (53–55).
   - A write action on every view; its rejection is never handled, and it takes a slot in the action queue, so a Restore clicked at once waits behind it.
   - The server side (`automation.ts:113`) marks **all** of the user's unseen runs seen: other playlists' runs, and runs still `running`.
   - The nav badge counts only finished unseen runs (`src/server/page-context.ts:21`). So a run that is running while any history tab is open, and later fails, is already "seen" and never raises the badge.
   - Fix: limit it to this playlist and to `status <> 'running'`.

## playlist/import-button.tsx (ImportButton)

1. **H: the spinner can spin forever.**
   - Where: `go()` (64–73), no try/catch. On a throw the spinner spins forever.
   - Import can be long: all the playlist's tracks plus `enrichGenres`, with no `maxDuration`.
2. **M: parallel imports navigate unexpectedly.**
   - Each row has its own `busy`, so other rows' Import buttons stay enabled during an import.
   - Two quick imports queue (X3). Both succeed and both call `router.push`: the user lands on the second playlist, the first is never shown, and both use import allowance.
   - Fix: one page-level busy state.

## playlist/delete-playlist.tsx (DeletePlaylist)

1. **M: Remove is re-enabled during navigation, and errors can stick.**
   - Where: `confirm()` (137–144). `setBusy(false)` runs before `router.push("/playlists")`, outside a transition.
   - The dialog stays open with Remove enabled while navigation loads. A second tap gets a "not found" error flashed before the page changes.
   - With no try/finally, a throw leaves Remove spinning for good.
   - The error is not cleared when retrying.

## settings/danger-zone.tsx (DangerZone)

1. **H: sign-out and delete can hang with no way to tell the outcome.**
   - Where: `act()` (159–166), no try/finally.
   - For "Sign out everywhere" and "Delete account" the server can complete (sessions gone, cookie deleted) while the response is lost. The dialog then spins forever, and the user can't tell whether their account was deleted.
   - Fix: try/catch; after an unknown outcome, reload to `/` (a deleted session redirects anyway).
2. **L: the dialog can be closed mid-request.**
   - Backdrop, Esc and ✕ stay active while busy; the action still completes and then navigates.

## settings/music-profile-form.tsx (MusicProfileForm)

1. **H: the form can lock up.**
   - Where: `act()` (33–36), no try/finally. On a throw `busy` stays true, both fieldsets stay `disabled` and Save, Reset and Delete stay disabled: the form is locked until a reload.
2. **M: Reset and Delete have no confirmation.**
   - Where: 79, 83. "Reset" (clear every entry) and "Delete profile" run in one tap, with no confirmation and no undo; each wipes the stored profile, including the "not for me" history.
3. **M: a switch change made during a save is overwritten.**
   - Where: 50. The "Use my music profile" Switch is outside the disabled fieldsets, so it can be toggled during a save.
   - When the save returns, `setP(res.data)` replaces the state and silently undoes the toggle.
4. **L: the "Saved." message goes stale.**
   - "Saved." stays visible after further edits; `msg` is never cleared on change.
5. **L: small tap targets.**
   - Chip remove buttons are 24 px (`h-6 w-6`, 149).

## settings/preferences-form.tsx (PreferencesForm)

1. **M: the button can stay stuck.**
   - Where: `save()` (259–265), no try/finally. On a throw "Save preferences" spins forever.
2. **L: the "Saved." message goes stale.**
   - "Saved." stays after later edits, so it reads as saved while the changes are not.

## settings/feedback-list.tsx (FeedbackList)

1. **M: the remove button gives no feedback and fails silently.**
   - Where: the remove button (97–102, 110).
   - It has no busy or pressed state, and the row stays until the reply arrives (which may be queued).
   - A double tap sends two deletes (harmless on the server). A throw is unhandled and shows nothing.
2. **L: small tap targets.**
   - The ✕ is 32 px.

## admin/action-button.tsx (ActionButton: Retry job, Revoke invite, Mark read, Reset limits)

1. **M: a lost request replaces the admin page with the error page.**
   - Where: 215–224. The action runs in a transition, so a lost request does this (X2) instead of showing the inline error.
2. **L: the confirm step stays armed on iOS.**
   - Where: 230. The two-tap confirm disarms on `onBlur`, but iOS Safari doesn't focus buttons on tap, so it stays armed indefinitely there.

## admin/flags-form.tsx, admin/usage-limits-form.tsx, admin/invite-form.tsx, admin/delete-user-form.tsx

1. **M: a network failure loses the draft.**
   - Each runs its action in a transition: FlagsForm 480, UsageLimitsForm 326, InviteForm 351, DeleteUserForm 333.
   - A network failure throws to `error.tsx` (X2) and discards the draft: flags, all 16 limit fields, and the label, uses and expiry.
   - Their busy and double-submit handling is otherwise correct; `router.push`/`refresh` inside the transition keeps `pending` true.
2. **L: a changed limit is shown by colour only.**
   - Where: usage-limits-form 347. The "changed from default" hint differs only by colour (`text-accent`).

## app/confirm-age/confirm-age-form.tsx (ConfirmAgeForm)

1. **M: Continue and Delete share one pending flag.**
   - Where: 73, 113, 127. Both use the same `pending`.
   - Tap Continue and then "I'm under 16" while it is pending: Continue loses its busy state and becomes clickable again, and "Delete my account" shows a spinner for a request it didn't start.
   - Fix: two transitions, or disable both while either is pending.
2. **M: a network failure shows the error page.**
   - Same as X2: a network failure shows "This page couldn't load" instead of an inline error.

## app/preview/invite-form.tsx (preview InviteForm)

1. **L: errors bypass the inline message.**
   - A network failure, or any DB error in `redeemInviteAction` (not wrapped in `run`, `account.ts:415`), throws to `error.tsx` (X2) instead of showing the inline message.

## ui/overlay.tsx (Dialog, Menu)

1. **L: dialogs can be dismissed while busy.**
   - Where: Dialog 497–504 and the ✕ at 520. Backdrop click, Esc and ✕ always close, even while the footer action is busy (affects DangerZone, DeletePlaylist, SyncButton). Fix: an `onClose` guard prop while busy.

## Clean (no defects found)

cost-estimator, admin-nav, nav-links, legal-nav, use-history, track-row (36 px targets; lock and pin are reachable through the menu on phones), error.tsx (aside from the known `reset()` point).

---

## 10. Read-only work done through server actions (move these to GET route handlers)

| Action | Called from | Why move it |
|---|---|---|
| `searchCatalogAction` | CatalogSearch | Typeahead: needs AbortController, parallelism and HTTP caching; today it queues behind every mutation. |
| `searchOpenArtistsAction` | CatalogSearch (v2) | The same; already cached for a week on the server, so it is ideal for GET with `Cache-Control`. |
| `suggestReplacementsAction` | Editor Replace and Fill | Pure computation plus allowance metering; it blocks and is blocked by the queue. Fill calls it three times in a row. A POST route handler would also do. |
| `proposeChangeAction` | ModesPanel | Read-only preview, apart from metering, and long; it blocks every other action on the page. |
| `markRunsSeenAction` | HistoryPanel (on mount) | A write, but fire-and-forget: send it with `navigator.sendBeacon` or a route handler so it doesn't take a queue slot. |
