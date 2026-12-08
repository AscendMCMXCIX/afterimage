# Owner acceptance test (Phase 2)

One sitting on your iPhone, about 30 minutes. It covers what the automated tests cannot:
- a real iPhone;
- iOS suspending and killing the app;
- your real Spotify account.

Everything that writes to Spotify happens on **one new playlist this test creates**. None of your existing playlists is changed. Importing only reads.

Write down anything that looks wrong: the step number, what you saw, and the time. An error reference (the short code in an error message) is the most useful thing to note. Admin → Errors shows what went wrong without showing anyone's data.

## Before you start

- Check you're on the latest deployment: `/api/health` in Safari shows its commit, which should match the one in the release report.
- Have AFTERIMAGE on your Home Screen, added from **https://afterimage-playlists.vercel.app** (since 8 December the old address forwards there, and an icon belongs to the address it was added from: remove an old icon and add it again). Steps marked **(Safari)** are done in a Safari tab, the rest in the Home Screen app.
- Wi-Fi is fine. Step 7 asks you to switch to mobile data for a moment.

## 0. Starting again on the Sydney database

The database moved to Sydney on 8 December 2026. The Tokyo project was deleted with everything in it, so AFTERIMAGE starts empty. Your playlists on Spotify were not touched.

1. Sign in with Spotify again, from the Home Screen app. Confirm you're 16 or older when asked.
   - Expect: you're signed in as the owner. Admin appears in the menu.
2. Owner → Settings → Features.
   - Expect: the defaults: guest mode, new accounts, scheduled refreshes and deleting inactive accounts on, "Curation engine v2" off. Switch on v2 again if you had it on (owner action 24).
3. Admin → Invites: create a new invite for each friend. Old invite links don't work any more, and friends' accounts were deleted with the old database.
4. Steps 2 and 5 below import your playlists again. Turn automatic refresh back on for the playlists that had it, once they're imported.

## 1. Opening

1. Open the Home Screen app from cold: swipe it away first, then tap the icon.
   - Expect: your playlists within a few seconds, with no blank screen and no "Something went wrong".
2. **(Safari)** Open the same address in Safari and sign in if asked.
   - Expect: the same playlists.

## 2. Importing several playlists, interrupted

1. Import → choose **four or more** of your playlists, including your longest one, and start the import.
2. While it runs, press the Home button (or swipe up) and stay in another app for about 30 seconds. Come back.
   - Expect: the queue is still there and carries on, or has finished.
3. Start another import of two or three playlists. While it runs, swipe AFTERIMAGE away completely from the app switcher, then open it again and go to Import.
   - Expect: the queue resumes where it stopped, and each playlist is imported once. Check Playlists for duplicates: there should be none.
4. **(Safari)** With an import running in the Home Screen app, open Import in Safari.
   - Expect: Safari shows the progress without sending the imports a second time.

## 3. Generating, interrupted

1. Create → set up a playlist and press Generate playlist. While it is generating, lock the phone for about 20 seconds, then unlock.
   - Expect: the playlist appears, or appears once you are back on the page.
2. Generate another. While it is generating, swipe the app away, then reopen it.
   - Expect: the playlist you asked for appears without your pressing Generate again. Settings → Usage counts it once under "Generations today".

## 4. A long playlist

1. Open your longest imported playlist.
   - Expect: it opens and scrolls smoothly.
2. Drag a track to a new place, remove two tracks, and press Save.
   - Expect: "Saved" without a long wait.
3. Reload (pull down in Safari, or swipe away and reopen the app).
   - Expect: your changes are there.

Saving here keeps a new version in AFTERIMAGE only. It does not change the playlist on Spotify.

## 5. Writing to Spotify: the test playlist

1. Create → generate a playlist of **10 hours**, which gives well over 100 tracks, so Spotify receives it in several parts. Name it **AFTERIMAGE test**.
2. Press **Save to Spotify**.
   - Expect: success, and in the Spotify app a new playlist "AFTERIMAGE test" with the same number of tracks, in the same order.
3. Back in AFTERIMAGE, remove three tracks from that playlist, press Save, then **Sync to Spotify**.
   - Expect: the Spotify app shows the three tracks gone, and nothing else changed.

## 6. Two writers at once (test playlist only)

1. On **AFTERIMAGE test**, turn on automatic refresh and save the settings.
2. Press **Refresh now**, then straight away press **Sync to Spotify**.
   - Expect one of two things: either both finish one after the other, or Sync says "Busy right now … try again in a minute". If you see "Busy", wait a minute and press Sync again: it should go through.
   - Either way, the Spotify playlist ends up matching what AFTERIMAGE shows, with no tracks doubled and none missing.
3. Turn automatic refresh off again (or delete the playlist at the end).

## 7. A poor connection

1. Turn on mobile data and turn off Wi-Fi. Open a playlist and make one small change, then Save.
   - Expect: it saves. On a slow connection it may say it is still working, then finish.
2. Turn on Airplane mode, then press Save on another small change.
   - Expect: a clear message that it couldn't reach AFTERIMAGE, not an endless spinner. Turn Airplane mode off and press Save again: it saves once.

## 8. The ChatGPT handoff

1. Create → **Use ChatGPT instead** (under Generate). Fill in a few words, then **Share** → ChatGPT. Send the request in ChatGPT and copy its whole answer.
   - Expect: the share sheet offers the ChatGPT app; "What ChatGPT will see" shows the request, with nothing from your Spotify library in it.
2. Back in AFTERIMAGE (switching apps loses nothing), tap **Paste**, then **Build playlist from answer**.
   - Expect: a draft in the usual editor; "How this playlist was made" lists any suggestions that weren't found. Don't save it to Spotify unless you want to.
3. Open **AFTERIMAGE test** → **Refresh** tab → **Refresh with ChatGPT**. Share and Paste as above, then **Preview changes**.
   - Expect: a proposed swap to review. Apply it or leave it; either is fine.

## 9. Afterwards

1. Admin → Errors.
   - Expect: no new errors from your session. Any errors that do appear show where they came from (the operation and its place in the code), with no names, e-mail addresses or tokens. Note any reference that matches something you saw.
2. Admin → Jobs.
   - Expect: no failed or dead jobs. A refresh that met your Sync shows as put back or skipped, which is expected.
3. You can delete "AFTERIMAGE test" in the Spotify app and in AFTERIMAGE.

## What to send back

Send one message:
- "All as expected"; or
- the step numbers that weren't, each with what you saw and any error reference.

A failure in steps 0, 2, 3, 5 or 8 is a release blocker. A failure in 1, 4, 6 or 7 depends on what it is.
