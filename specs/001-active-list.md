# 001: Rolling Active list

**Status:** Implemented (rollout pending), branch `feature/active-playlist`
**Depends on:** nothing

## Why

People stop suggesting songs near the end of each month, because a late
suggestion only spends a few days on that month's playlist. We want one entry
point: a rolling **Active** list where each song stays for **30 days from when
the curator (Chuck) added it to the playlists**, whatever day of the month that
was. Songs still belong to their **month** (from `createdAt`) and to **All**.

## Behaviour

| Step | Apple Music / Spotify | App |
|---|---|---|
| A user suggests a song | Not on any playlist yet | Shows straight away on its **month** and **All**, **not on Active** |
| Chuck adds it to the playlists by hand and clicks the card's playlist button | Chuck adds it to month, All and the "FTA Active" playlist | `inPlaylists = true`, `pushedAt` = now. The song shows on **Active** |
| 30 days after `pushedAt` | Chuck removes it from "FTA Active" by hand, using the app's Active list as the checklist (until spec 003 automates this) | Drops off Active; stays on its month and All |

The Apple "FTA Active" playlist is a **normal playlist**, not a smart playlist.
A smart playlist's "Date Added" is when the song entered Chuck's *library*,
which is wrong for songs he already owned.

## Backend (`apps-script/Code.gs`)

- `SONGS_HEADERS` gains `pushedAt` after `inPlaylists`. Old rows read as blank.
  ChristmasSongs shares the headers; `pushedAt` has no effect on the holiday page.
- `ACTIVE_DAYS = 30` (must match `src/months.js`).
- `setInPlaylists`:
  - `true`: set `pushedAt = now` **only if it's blank** (repeat clicks keep the
    original stamp).
  - `false`: clear `pushedAt`. This undoes a mis-click; marking again starts a fresh 30 days.
- `addSong` writes `pushedAt: ''`.
- `setPlaylistLinks` accepts `active` as a key (alongside `all`, `YYYY-MM`,
  `christmas-YYYY`).
- `backfillPushedAt()` (one-time, run from the editor after `setup()`): for Songs
  rows with `inPlaylists === 'true'`, a blank `pushedAt` and `createdAt` within the last
  30 days, set `pushedAt = createdAt`. Throws if the `pushedAt` header is missing.
  Safe to re-run.

## Frontend

- `src/months.js`: `ACTIVE = 'active'`, `ACTIVE_DAYS`, `activeUntil(song)`,
  `isActive(song, now)`, `activeDaysLeft(song, now)` (rounded up), and
  `inCrate(song, crate, crateKey, now)`, the single filter for `all` / `active` /
  month / year crates. `normalizeMonth` accepts `active`.
- `src/editions.js` (main edition): `hasActive: true`; `initialCrate: () => 'active'`
  so the page opens on Active. `seedCrate` still returns the current month, which keeps
  that month's pill showing when it's empty. `crateLabel('active')` = "Active",
  `playlistKey('active')` = `'active'`, `playlistLabel('active')` = "Active playlist".
  Holiday edition: `hasActive: false`.
- `MonthPills`: **Active** pill first (with its count), then months, then All.
  Hidden when `activeCount` is null.
- `SongList`: filters with `inCrate`. On Active, sorts by `pushedAt` (the
  newest/oldest toggle still applies) and shows an empty-state line explaining how
  songs get there. Passes `showActiveTag` to cards.
- `SongCard`: on Active, a tag: "N days left on Active" / "last day on Active",
  with the end date as a tooltip.
- `loafLog` (`src/loaf.js`) uses `inCrate`, so the Loaf Log works on Active.
- `App.jsx`: after suggesting a song, still jump to its month and show "Added!
  It'll show up on Active once \<curator alias\> adds it to the playlists." The note
  clears when the user switches pills.
- Mock backend (`src/api.js`): `MOCK_KEY` v5. `setInPlaylists` sets/clears
  `pushedAt` like the backend. Seed songs are dated relative to first load: pushed 1, 29,
  31 and 40 days ago, plus one suggested yesterday and not yet added. There's an `active`
  playlists row.

## Out of scope

- The holiday page: no Active pill, and it keeps its per-year crates.
- Automated playlist adds and removals (spec 003).

## Resolved decisions

- The window is 30 days from `pushedAt`, not from `createdAt`.
- Legacy rows (blank `inPlaylists`, blank `pushedAt`) never appear on Active.
- New suggestions land on their month, not on Active.

## Verification

- [x] Mock mode (`/verify`): Active shows only the songs pushed 1 and 29 days ago; the 31/40-day songs
  appear only on their months and All; the unpushed song appears on its month and All, not Active.
- [x] Marking the unpushed song stamps `pushedAt`, puts it on Active with "30 days left",
  and raises the pill count. Unmarking clears `pushedAt` and removes it.
- [x] A new suggestion lands on its month with the notice; the notice clears on pill switch.
- [x] The Loaf Log on Active filters correctly; the holiday page has no Active pill or tags.
- [x] `backfillPushedAt()` ran on Dec 4, 2026: 12 songs set.

## Rollout

1. [x] Paste the new `Code.gs`, re-run `setup()`, run `backfillPushedAt()`.
2. [ ] Deploy a new web-app version (Manage deployments → Edit → New version).
3. [ ] Merge the PR (GitHub Pages deploys the frontend).
4. [ ] Chuck creates the normal "FTA Active" Apple Music playlist and sets its link from
   the Active pill ("Edit Active playlist links").
