# Automated refreshes

Automated playlists are refreshed on the server on a schedule; nobody needs the site open. The code is in `src/server/jobs/` (`tick.ts`, `queue.ts`, `refresh.ts`).

## Settings per playlist

- On/off, pause/resume, and "refresh now".
- Frequency: weekly on chosen days, or daily (if the usage limits allow it; members can by default), at a local time in the user's timezone.
- Rotation: the share of unlocked, unpinned tracks replaced each time (default 15%, range 5–60%).
- When the playlist was edited outside AFTERIMAGE: keep those edits as the new starting point (default), or skip that refresh.
- Locked tracks are never removed; pinned tracks never move.

## How a refresh runs (15 steps)

1. **Tick.** An external scheduler calls `/api/cron/tick` every 5 minutes with `Authorization: Bearer $CRON_SECRET` (compared in constant time; refused without a 32+ character secret). Locally, `pnpm jobs:worker` does the same.
2. **Interrupted runs.** Runs still "running" after 7 minutes (longer than any function may run, plus the job lease) are marked failed, so their playlists can be refreshed again.
3. **Due automations.** If the owner's global automation switch is on, automations that are enabled, not paused and due are selected with `FOR UPDATE SKIP LOCKED`, so overlapping ticks never take the same one.
4. **Enqueue, idempotently.** Each becomes a job keyed by automation and time slot (`refresh:<id>:<slot>`), so a slot is queued once however many ticks see it. The next run time is computed in the user's timezone (daylight-saving aware). A slot missed while the scheduler was down runs once, then the schedule continues.
5. **Claim.** Workers lease jobs (`FOR UPDATE SKIP LOCKED`, with a lease that expires if a worker dies).
6. **Run slot.** A partial unique index allows only one running refresh per playlist; a second attempt is retried in 2 minutes.
7. **Eligibility.** The account must exist, automation must still be on for the playlist and globally, and the schedule must still fit the current usage limits (frequency, days, number of automated playlists). If the owner lowered a limit so it no longer fits, the automation is paused with the reason, and resuming requires a schedule that fits.
8. **Resume.** If an earlier attempt saved its new version but failed to write it to Spotify, only the write is retried.
9. **Read Spotify.** The current playlist is read with the user's token (refreshed when it expires). If the playlist was deleted on Spotify, the automation is turned off and the user told.
10. **External changes.** A different snapshot with different tracks means it was edited elsewhere: those edits are kept as a new version (or the run is skipped, per the setting).
11. **Context.** The stored identity, locks, pins, disliked tracks and artists, and rotation memory are loaded.
12. **Rotate.** About N% of eligible tracks are replaced with tracks that fit the identity, keeping the length within tolerance, the artist cap and the order (`refreshPlaylist`). If nothing suitable is found, the playlist is left as it was and the run says so.
13. **Save first.** The result is saved as a new version in AFTERIMAGE (older versions pruned to the versions limit).
14. **Write.** Just before writing, the playlist's snapshot is checked again; if it changed during the refresh, nothing is overwritten and the run is retried later. Otherwise the tracks are written as a full replacement, which is idempotent.
15. **Record.** The run (added, removed, versions, external change), track history, usage, the automation's status and the next run are recorded. The user sees the result in the playlist's history and as an unread count in the navigation.

## Failures

| Situation | What happens |
|---|---|
| Spotify rate limit (429), outage or quota | Retried after `Retry-After` or with backoff (1, 4, 16, 64 minutes…); the run says it will retry. |
| Token revoked or expired beyond refresh (`invalid_grant`) | The run fails, the user's automations pause with "Reconnect Spotify", and nothing retries until they reconnect. |
| Write failed after saving | The job retries only the write of that saved version. |
| Repeated failures | After the last attempt (5 for scheduled, 3 for manual) the job is "dead", the automation pauses with the reason, and the owner sees it under Jobs, where it can be retried. |
| Unexpected error | Recorded in app errors (redacted), retried with backoff. |

"Refresh now" is collapsed to one job per playlist per minute, capped at 20 per user per hour, and runs straight away within the request; only the caller's own job is worked on there (everyone else's waits for the scheduler).

## Housekeeping

Roughly once an hour a tick also deletes expired sessions and rate-limit windows, applies the retention periods (`src/server/retention.ts`), and re-encrypts any Spotify tokens still written with a previous encryption key (docs/SECURITY.md, "Key rotation").

## Scheduler

See DEPLOYMENT.md, "Scheduler". GitHub Actions cron is deliberately not used: it is delayed and dropped under load, and would bill Actions minutes.

## Verification status

The queue, idempotency, concurrency guard, retries and refresh logic are covered by the database tests (`tests/db/`) against the demo provider. Real Spotify behaviour (token refresh, 429s, snapshot ids, writes) is not verified yet.
