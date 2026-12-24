# 005: "All <year>" playlists

**Status:** Implemented (rollout pending), branch `feature/all-year-playlists`
**Depends on:** 003 (Apple Music push)

## Why

A new year is coming. We're keeping **All** (every song ever suggested), and adding a
playlist per year next to it: **All 2026** for everything suggested in 2026, **All 2027**
from January 2027, and so on.

## Behaviour

| Step | App | Apple Music (automatic) | Spotify (manual) |
|---|---|---|---|
| A user suggests a song | Shows on its **month**, **All \<year\>** and **All** | Nothing | Nothing |
| Chuck clicks "Add to playlists" | Joins **Active** for 30 days, as today | Added to its month, **All \<year\>**, All and Active | Chuck adds it by hand |
| Chuck undoes it | Leaves Active | Removed from all four | Chuck removes it by hand |
| 30 days later | Leaves Active | Removed from Active only | Chuck prunes by hand |

- The year is the **suggestion's `createdAt` year**, the same rule as months. A song suggested on
  Dec 30, 2026 and added on Jan 2, 2027 goes on Dec 2026 and All 2026. (The app uses
  the viewer's timezone, the backend the script's, as for months.)
- Nothing needs doing at New Year: the "All 2027" pill appears on January 1, and the Apple
  playlist **"FTA All 2027"** is created by the first 2027 song Chuck adds, like a new
  month's. Chuck then pastes its share link in the app.
- The holiday edition is unchanged: its songs stay on `christmas-YYYY` only.

## Data

No new columns. **Playlists** gets one row per year with `month` = **`all-YYYY`**.
In `Songs.appleState` the new target is called `year` (e.g. `failed:year,all:HTTP 500`).

## Backend

- `APPLE_TARGETS` is `month, year, all, active`. `appleTargetPlaylist` resolves `year` to
  the `all-YYYY` row and creates the playlist if none is set.
- `setPlaylistLinks` accepts `all-YYYY`.
- A push adds a song once per Apple playlist, even if two rows (say `all` and `all-2026`)
  point at the same one.
- `seedAll2026DryRun()` / `seedAll2026()` (one-time, from the editor) fill All 2026 by
  **copying the master playlist's tracks**. As of Dec 24, 2026 the sheet has 465 songs, all
  suggested in 2026, but only 33 have an `appleId`, so they can't be pushed from the
  sheet. Tracks the app knows are only from another year are skipped. Adds only what's
  missing, 25 per request, so it can be re-run. Tracks it can't copy are logged by name.

## Frontend

- `months.js`: `allYearKey`, `allYearOf`; `inCrate` and `normalizeMonth` know `all-YYYY`.
- "All \<year\>" pills sit between the months and All, newest first. The current year
  always shows. Links, the playlist picker, filters and the Loaf Log work as on any pill.
- Mock: `MOCK_KEY` v9, with an `all-2026` row and a song from 2025.

## Resolved decisions

- All stays, alongside the yearly playlists.
- Adding stays manual for now: nothing goes on a playlist until Chuck clicks, and the
  click also starts the 30 days on Active.

## Verification

- [x] `Code.gs` + `AppleMusic.gs` run in Node against stubbed Sheets / Apple services:
  push, undo, retry, year boundary, holiday songs, a shared playlist, and the seed
  (dry run, stopped part-way, re-run, a refused track).
- [x] Mock mode (`/verify`), Dec 24, 2026: pills, counts, links and the picker; a 2025 song is on
  All and All 2025 only; failed push and Retry; with the clock set to Jan 5, 2027, "All 2027"
  shows empty; the holiday page has no year pills.
- [ ] Live: `seedAll2026DryRun()` then `seedAll2026()`. Adding several songs in one request
  hasn't been tried on the real API yet (spec 003 only tested one at a time).
- [ ] Live: add a song → on its month, All 2026, All and Active; undo → off all four.

## Rollout

**The frontend goes first.** The previous frontend misreads `all-2027` as January 2027 and
could show the wrong links, so it must be replaced before the backend can create that row.

1. Merge the PR (GitHub Pages deploys). Until step 2, saving links on an All \<year\> pill
   gives an error; everything else works.
2. Paste `Code.gs` and `AppleMusic.gs`, and deploy a new version. No `setup()` needed.
3. The current All playlist is named **"FTA - All of 2026"** in Apple Music. Chuck renames it
   (e.g. "FTA - All") so it isn't confused with the new one. The app finds it by id.
4. Run `seedAll2026DryRun()`, read the log, then `seedAll2026()`. It creates "FTA All 2026"
   unless one is already picked on the All 2026 pill. Wait a minute and run it again: it
   should report nothing left to copy.
5. Chuck shares the new playlist and pastes its link on the All 2026 pill, and makes the
   Spotify one by hand.
6. In January, paste the share link for "FTA All 2027" the same way.
