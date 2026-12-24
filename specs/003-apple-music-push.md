# 003: Apple Music auto-push and Active rotation

**Status:** Done for the main page (live Dec 5, 2026); holiday push implemented (rollout pending)
**Depends on:** 001 (`pushedAt`, the Active crate), 002 (`appleId` on songs)
**Extended by:** 005, which adds a fourth target, `year` (the All \<year\> playlist). Where
this spec says three playlists, it's now four.

## Why

Chuck adds every song to the Apple Music playlists by hand, and with spec 001 he also
has to remove songs from "FTA Active" by hand after 30 days. We decided against paying for
the Apple Developer Program ($99/yr) or Spotify Premium. The **official** Apple Music
API also can't remove songs from playlists.

On Dec 4, 2026 we proved a free route from Apps Script. The music.apple.com web player
talks to its own backend, `amp-api.music.apple.com`. That backend accepts Apple's
**public** web-player token plus a signed-in user's cookie, and it supports create, add,
**remove** and delete. The approach is ported from
[applemusic-mcp](https://github.com/epheterson/applemusic-mcp) (MIT; `amp_api.py`,
`auth.py`).

**Spotify stays manual** (its API needs the app owner to have Premium).

## Pre-step: backfill `appleId` (Dec 5, 2026)

Songs from before spec 002 have no `appleId`, so this spec could neither push nor rotate
them. `apps-script/AppleMusicTest.gs` (throwaway, same Apps Script project) fills them
in from Chuck's playlists before the build:

- `readFtaPlaylists()` (read-only) resolves the Playlists tab's `2026-11`, `2026-12`,
  `all` and `active` rows to Apple library playlists, by the `pl.u-…` id in the share
  link (`attributes.playParams.globalId`), falling back to an exact name. The Active
  playlist is named **"Fight the Algorithm"**. It logs each playlist's `p.xxxx` id
  (the future `appleLibraryId`) and its tracks.
- `backfillAppleIdsDryRun()` / `backfillAppleIds()`: for Songs rows with a blank
  `appleId` that were created in Nov/Dec 2026, are on Active, or match a track on the
  month/Active playlists: (1) the `catalogId` of a matching track on those playlists
  (or, for a typo, the one track on the song's own month playlist with the same title
  ignoring spaces); else (2) an exact title + artist iTunes Search hit (only for
  legacy rows with blank `matchStatus`); else reported. Writes `appleId`,
  `artworkUrl`, `matchStatus = matched`. Never overwrites an `appleId`; safe to re-run.
- Ran Dec 5, 2026: 25 songs got an `appleId` (15 from the playlists, 2 by the typo
  fallback, 8 from iTunes). The throwaway script was then deleted (never committed).

## Behaviour

| Step | Apple Music (automatic) | Spotify (manual) | App |
|---|---|---|---|
| A user suggests a song | Nothing | Nothing | Month + All, not Active (as in 001) |
| Chuck clicks **"Add to playlists"** | Backend adds the song to the **month**, **All** and **Active** playlists | Chuck adds it by hand | `inPlaylists = true`, `pushedAt` = now, `appleState` records the result |
| Chuck clicks "✓ In playlists" to undo | Backend removes it from all three (best effort) | Chuck removes it by hand | `pushedAt` and `appleState` cleared |
| 30 days after `pushedAt` | Daily `rotateActive()` removes it from **Active**; it stays on month and All | Chuck prunes by hand, if he keeps a Spotify Active | Drops off Active |

**Holiday songs** (`/holiday/`, the ChristmasSongs tab; added Dec 5, 2026) work the same
way with a single target: the **`christmas-YYYY`** playlist of the song's `createdAt` year
(script timezone). They never go on a month, All or Active playlist, and never rotate.
Unmarking removes them from that playlist. In `appleState` the target is called
`holiday` (e.g. `failed:holiday:HTTP 500`). The holiday playlist is never created
automatically: Chuck picks it in the holiday page's playlist links form.

**When Apple fails** (expired cookie, Apple changes something, rate limit, or no
`appleId`), the click **still records the song as added**, exactly as in spec 001. The card
tells Chuck the Apple add didn't happen, and he retries or adds it by hand. Nothing else in the
app depends on Apple succeeding.

## The web-player API (verified Dec 4, 2026)

Host: `https://amp-api.music.apple.com/v1`. Every request sends:

```
Authorization: Bearer <public AMPWebPlay developer token>
Music-User-Token: <Chuck's media-user-token cookie>
Origin: https://music.apple.com          (required; UrlFetchApp sends it fine)
Content-Type: application/json           (on POST)
```

| Need | Call | Result |
|---|---|---|
| List playlists | `GET /me/library/playlists?limit=100`, follow `next` (a path starting `/v1/…`) | `data[].id` (`p.xxxx`), `attributes.name`, `attributes.canEdit` |
| Create | `POST /me/library/playlists` `{"attributes":{"name":"…"}}` | 201, `data[0].id` |
| Add | `POST /me/library/playlists/{id}/tracks` `{"data":[{"id":"<appleId>","type":"songs"}]}` | 204 |
| Read tracks | `GET /me/library/playlists/{id}/tracks?limit=100`, follow `next` | entry `id` (`i.xxxx`) and `attributes.playParams.catalogId` (= `appleId`). **404 means an empty playlist**, not an error |
| Remove | `DELETE /me/library/playlists/{id}/tracks?ids%5Blibrary-songs%5D=<i.xxxx>&mode=all` | 204 |

- **`canEdit`**: `true` for the user's own regular playlists, **including ones made in
  the Music app** (tested on "FTA scratch"). `false` for Apple-curated, smart/system
  ("Favorite Songs", "Purchased Music") and, apparently, other people's saved playlists.
  Only offer `canEdit` playlists.
- A brand-new playlist can take a few seconds before it accepts adds. Retry an add up to
  ~5 times with a 5 s pause, but only right after creating the playlist.
- Reads can lag a few seconds behind writes.
- Adding a catalog song to a playlist also adds it to Chuck's library.
- Rate limit: one shared quota for everyone using the public token, over a rolling ~60
  min, with no `Retry-After` header. Our volume is tiny. Treat 429 as a normal failure.

**Getting the public developer token** (no account needed):
1. `GET https://music.apple.com/us/browse` with a desktop browser `User-Agent`.
2. Find the main bundle path: `/\/assets\/index~[A-Za-z0-9]+\.js/`.
3. `GET` that file and pull out the JWT:
   `/eyJ0eXAiOiJKV1Q[A-Za-z0-9_-]+\.eyJpc3MiOiJBTVBXZWJQbGF5[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/`
   (issuer `AMPWebPlay`).
4. Decode the payload (base64url, re-pad to a multiple of 4) for `exp`. The Dec 4
   token expires Feb 9, 2027.

## Credentials (Script Properties only, never sent to the browser)

| Property | What | Who sets it |
|---|---|---|
| `APPLE_MUSIC_USER_TOKEN` | Chuck's `media-user-token` cookie (music.apple.com → DevTools → Application → Cookies) | **Chuck, in the Apps Script editor** (Project Settings → Script Properties). No in-app field while admin is honor-system |
| `APPLE_WEB_TOKEN` | `{"token": "...", "exp": <unix s>}` cached developer token | The backend |
| `APPLE_STATUS` | `{"state": "ok" \| "expired" \| "error", "at": <ISO>, "reason": "..."}` from the most recent Apple call | The backend |

- Reuse the cached developer token until it's within **15 days** of `exp`, then fetch a new one.
- On a **401/403**, re-fetch the developer token once and retry. If it's still 401/403, the
  user token is bad: set `APPLE_STATUS.state = expired`.
- How long Chuck's cookie lasts is **unknown** (it's opaque, with no readable expiry; signing out of
  music.apple.com probably kills it). We react to the expiry instead of scheduling for it.
- If `APPLE_MUSIC_USER_TOKEN` is missing, all Apple work is skipped
  (`appleState` stays blank), and the app behaves exactly like spec 001.

## Data

**Songs** (append after the 002 columns):
- `appleState`:
  - blank: not attempted (no token, or song not marked)
  - `pushed`: on all three playlists
  - `manual`: no `appleId`, so Chuck adds it by hand
  - `failed:<targets>:<reason>`: e.g. `failed:active,all:HTTP 401`. `<targets>`
    lists the playlists **still missing** the song, so a retry only adds those
    (this avoids duplicate entries; Apple allows the same song twice in a playlist).

**Playlists** (append):
- `appleLibraryId`: the `p.xxxx` library ID (not the share link) for the row's month,
  `all` or `active`.

## Backend

New file **`apps-script/AppleMusic.gs`** (same Apps Script project), the client.
*As built,* every name carries an `apple` prefix (`appleRequest`, `appleAddTrack`,
`appleRemoveTrack`, …): all files in an Apps Script project share one global scope, and
`Code.gs` already has an `addSong`.
- `amp(method, path, payload)` (built as `appleRequest`): sets the headers, `muteHttpExceptions`, handles the 401 retry,
  updates `APPLE_STATUS`, and returns `{ok, code, json, reason}`. **Never throws** into
  request handlers; wrap every `UrlFetchApp` call.
- `appleWebToken()`: the cache and fetch logic above.
- `listEditablePlaylists()`, `createPlaylist(name)`, `addSong(playlistId, appleId)`,
  `findEntry(playlistId, appleId)` (paginates and returns the `i.xxxx` or null),
  `removeSong(playlistId, appleId)` (findEntry, then DELETE; true if already absent).

**`Code.gs` changes:**
- `setInPlaylists`, `true`: do the spec 001 update **first and write it**, then
  `pushToApple(song)`:
  - no token: do nothing; no `appleId`: `manual`;
  - else resolve the three targets (month = the song's `createdAt` month in the
    **script timezone**, plus `all` and `active`). If the month row has no `appleLibraryId`,
    create a playlist named **"FTA \<Mon YYYY\>"** (e.g. "FTA Dec 2026"), save its ID to
    the row (creating the row if needed, with blank URLs), and use the post-create retry;
  - add to each target, collecting failures, and set `appleState`.
  - Hold `LockService.getScriptLock()` (wait up to 30 s) around Apple work, so double
    clicks don't add twice. *As built:* the Apple actions (`setInPlaylists`,
    `retryApple`, `listApplePlaylists`) skip `doPost`'s request-wide script lock. They
    hold the script lock only around their own sheet reads and writes, and serialize
    Apple work on the **document lock** (30 s, then `failed:…:Busy`). Otherwise a
    push lasting several seconds would block every other request, and a new month's
    playlist retries for up to 25 s.
  - The response is `{ song }` as today; the song carries `appleState`.
- `setInPlaylists`, `false`: if `appleState` is `pushed` or `failed:…`, call `removeSong` on each
  target that has an `appleLibraryId` (best effort, failures ignored), then clear
  `pushedAt` and `appleState`. *As built:* `inPlaylists` / `pushedAt` are written first,
  and `appleState` is cleared once the removals are done.
- **`retryApple`** (admin, `{id, requester, list}`): for a song in `failed:` state,
  push to the listed targets only. Returns `{ song }`.
- **`listApplePlaylists`** (admin, `{requester}`): `{ playlists: [{id, name}] }`, from
  `canEdit` playlists only. Returns `{ error }` if there's no token or the call fails.
- `setPlaylistLinks` also accepts and stores `appleLibraryId` (it must look like `p.` +
  `[A-Za-z0-9]+`, or blank). A request without the field (an older frontend) keeps the
  stored id.
- `doGet` adds `apple: { state, at }` from `APPLE_STATUS` (no request to Apple; omit if
  there's no token). There's nothing secret in it.
- **`rotateActive()`**: a daily time-driven trigger, installed once from the editor
  (`installTriggers()` creates it if it's missing):
  - read the Active playlist's tracks;
  - remove each entry whose `catalogId` equals the `appleId` of a song whose `pushedAt`
    is more than `ACTIVE_DAYS` old (or blank, i.e. unmarked);
  - **leave entries the app doesn't recognise alone** (songs Chuck added by hand);
  - then retry every `failed:` song;
  - log a one-line summary. Running it twice is harmless.
- Every Apple path checks the requester against `ADMIN_USER_ID`, like the existing admin
  actions. Apple work only ever touches playlist IDs stored in the Playlists tab,
  plus month playlists it creates. There are no delete-playlist or library actions.
- Holiday songs (`list: 'christmas'`): the same push / unpush / retry against the one
  `holiday` target (see Behaviour). `rotateActive` retries their failed pushes too.

## Frontend

- **`SongCard`** (admin only):
  - button: **"Add to playlists"** ↔ "✓ In playlists" (the action is the same);
  - next to it, the Apple state: `pushed` → "✓ Apple"; `manual` → "Add to Apple by hand
    (no match)"; `failed:` → "⚠ Apple add failed" plus a **Retry** link (calls `retryApple`)
    and the reason as a tooltip. Blank → nothing.
  - Show the button as busy while the request runs, because pushes take a few seconds.
- **`App.jsx`**: when `apple.state === 'expired'` and the user is an admin, show a banner:
  "Apple Music connection expired. Paste a fresh token in Script Properties (see
  specs/003)." For `error`, show nothing (individual cards show the failure).
- **`PlaylistLinksAdmin`**: add an **Apple Music playlist** dropdown, filled on open from
  `listApplePlaylists` and saved as `appleLibraryId` with the links. If the list can't load,
  show the reason and keep the rest of the form working.
- **`src/api.js`**: `retryApple`, `listApplePlaylists`, and mock versions. The mock
  simulates Apple via `localStorage['fta-mock-apple']` = `ok` (default) | `fail` |
  `expired`, sets `appleState` like the backend, and returns `apple` in
  `fetchAll`. Bump `MOCK_KEY`; seed one song of each `appleState`.

## Risks (accepted)

- **Honor-system admin.** Anyone can pick Chuck in the identity picker. Before this spec
  that only exposed a toggle. After it, a spoof could add or remove songs on
  Chuck's FTA playlists. Mitigations: the token never reaches the browser; only listed
  playlists are touched; there are no destructive library or playlist actions. **This gets fixed
  properly with real auth when we move to a hosted platform.**
- **Unofficial API.** Apple can change or block it at any time, and it's a gray area under
  Apple's terms. The manual fallback above is the mitigation.
- **Unknown cookie lifetime.** Handled by the expired banner.
- **Library side effect.** Added songs also land in Chuck's library.

## Resolved decisions

- No paid services. Apple automation uses the free web-player API, and the unofficial
  risk is accepted.
- **Push trigger: Chuck's "Add to playlists" click**, so he stays the curator. We'll
  revisit auto-push-on-suggest once the API has proven reliable.
- Active on Apple is a normal playlist managed by the app, not a smart playlist.
- Chuck pastes his token into Script Properties himself.
- Chuck can point the app at his existing playlists (the picker); new ones are only
  created for months with no `appleLibraryId`.
- **Holiday songs push to their `christmas-YYYY` playlist only** (decided Dec 5, 2026),
  never to a month, All or Active.
- **Month target = the song's `createdAt` month** (the app's rule). Before automation,
  Chuck sometimes filed end-of-month suggestions on the next month's playlist (Oct 28–29
  songs on "FTA: November 2026"); those past outliers are left as they are (decided
  Dec 5, 2026).

## Open questions (none block the build)

- **Spotify Active:** does Chuck keep a manual Spotify Active playlist, or is Active Apple-only?
- **Share links for created playlists:** the library playlist's
  `attributes.playParams.globalId` (`pl.u-…`) might let us build the public share URL
  once Chuck shares the playlist. Untested; until then he pastes the link.

## Verification

**Before building, on Chuck's account:** Chuck pastes his token and runs the read-only
`testAppleMusic` function from the prototype, which is already in the Apps Script project (see
"Prototype" below). His FTA month, All and Active playlists show
`canEdit=true`.

**Dry run on Mickey's account** (a copy of the Sheet, `appleLibraryId` pointing at
scratch playlists):
- [ ] Marking a matched song adds it to the scratch month, All and Active playlists; `appleState = pushed`.
- [ ] Unmarking removes it from all three.
- [ ] Marking a month with no `appleLibraryId` creates "FTA \<Mon YYYY\>" and saves its ID.
- [ ] An unmatched song gets `manual`; the card says to add it by hand.
- [ ] A junk `APPLE_MUSIC_USER_TOKEN`: marking still records `inPlaylists` / `pushedAt`;
  the card shows "⚠ Apple add failed"; the banner shows "expired". After restoring the token, Retry
  works and adds only the missing targets.
- [ ] A song with `pushedAt` set 31 days ago: `rotateActive()` removes it from Active only;
  a hand-added track on Active stays; a second run changes nothing.
- [ ] With no `APPLE_MUSIC_USER_TOKEN` at all, behaviour is identical to spec 001.

**Mock mode (`/verify`):** the ok / fail / expired states render correctly on cards, the
banner and the playlist picker.
- [x] Checked Dec 5, 2026: seeded pushed / failed / manual cards; Retry → pushed; with
  `expired`, the banner shows, marking a matched song gives "⚠ Apple add failed" (tooltip
  HTTP 401), and the picker shows its load error but the form still saves; with `ok`,
  the picker lists playlists and saves `appleLibraryId`; an unmatched song gives
  `manual`; buttons show Adding… / Removing… / Retrying…; non-admins see none of it;
  the holiday page has no picker and its songs get no `appleState`.
- [x] Holiday push, checked Dec 5, 2026: the holiday page has the picker (saves the
  `christmas-YYYY` row's `appleLibraryId`); marking gives `pushed` / `manual`, and a
  failure is `failed:holiday:…` only; Retry pushes it; the tooltip names the holiday
  playlist.
- [ ] Live: mark a holiday song → it's on the holiday playlist only (not Dec 2026,
  All or Active); unmark → removed.

## Rollout

1. Chuck's `canEdit` check (above). **Done** Dec 5, 2026: FTA: November 2026, FTA:
   December 2026, FTA - All of 2026 and Fight the Algorithm are all `canEdit=true`.
2. Paste `Code.gs` + `AppleMusic.gs`, re-run `setup()`, run `installTriggers()`, deploy
   a new version. Approve the external-request permission when asked. **Done** Dec 5, 2026.
3. Chuck pastes `APPLE_MUSIC_USER_TOKEN` and picks his Apple playlists for `all`,
   `active` and the current month in the app.
4. Merge the PR. **Done** Dec 5, 2026 (#8); add and remove tested live.
5. Holiday push: paste `Code.gs`, deploy a new version (no `setup()` needed: ChristmasSongs
   already has `appleState`), merge, then pick the Apple playlist on the Christmas 2026
   pill.
6. **Catch-up for songs marked before step 2** (added Dec 6, 2026). They were on the
   app's Active list with a blank `appleState`, so they weren't on the Apple Active
   playlist. One-off editor functions in `Code.gs`, `backfillApplePushDryRun()` then
   `backfillApplePush()`: for Songs rows marked `true`, with `pushedAt` within
   `ACTIVE_DAYS` and a blank `appleState`, add the song to each of month, All and Active
   **only where it isn't already** (Chuck added some by hand, and Apple allows
   duplicates), then set `appleState` (`pushed`, `manual`, or `failed:…` for the daily
   retry). `pushedAt` is never changed, so each song rolls off Active on its original
   date. A target with no `appleLibraryId` leaves the song blank and is logged, rather
   than marked failed, so the daily retry doesn't create a new month playlist.
   - [x] Ran Dec 6, 2026: 9 songs (Nov 6–15) were already on their month and All
     playlists; each was added to Active only and set to `pushed`.

## Prototype and test results (Dec 4, 2026)

A throwaway Apps Script prototype (kept locally, not in the repo) ran on Mickey's account:
1. **Read:** fetched the public token (exp Feb 9, 2027) and listed 68 playlists with `canEdit`.
2. **Writes**, with "Bat Out of Hell" (`trackId` 991385384 from iTunes Search):
   - API-created playlist: create → add (204) → visible → remove (204) → gone → delete. **Passed.**
   - Music-app playlist "FTA scratch" (`canEdit=true`): add (204) → still there after
     30 s → remove (204) → gone. **Passed.** (applemusic-mcp says adds to Music-app
     playlists fail with a 500; on this account they didn't.)

## Appendix: other routes we ruled out

- **Official Apple Music API:** needs the $99/yr Developer Program for a MusicKit key.
  The ES256 developer token can't be signed in Apps Script. The Music User Token comes from
  MusicKit JS and lasts about 6 months. Above all, it **can't remove songs, reorder, rename or delete
  playlists** (Apple staff confirmed on the developer forums).
- **Spotify Web API** (Feb 2026 rules): Development Mode needs the **app owner to have
  Premium** and allows 5 allowlisted users. It would otherwise work: `GET /search` (max 10
  results, supports `isrc:`), `POST /me/playlists`, `POST`/`DELETE
  /playlists/{id}/items`, with Chuck logging in once via PKCE and the refresh token kept in
  Script Properties.

Sources: [applemusic-mcp](https://github.com/epheterson/applemusic-mcp) ·
[Apple: add tracks to a library playlist](https://developer.apple.com/documentation/applemusicapi/add-tracks-to-a-library-playlist.md) ·
[Apple forums: removing tracks](https://developer.apple.com/forums/thread/707759) ·
[Apple forums: DELETE/PUT](https://developer.apple.com/forums/thread/107807) ·
[Spotify Feb 2026 migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide) ·
[Spotify quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes)
