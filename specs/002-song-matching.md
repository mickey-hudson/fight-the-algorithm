# 002: Pick the exact song when suggesting

**Status:** Done (backend deployed and live-tested Dec 5, 2026)
**Depends on:** 001 (only for the `MOCK_KEY` / seed shape it leaves behind)

## Why

Right now a suggestion is whatever someone typed in Song and Artist. Linking each
suggestion to the exact Apple Music track gives us:
- **The Apple catalog ID that spec 003 needs** to add songs to playlists automatically.
  The iTunes `trackId` *is* that ID: the Dec 4, 2026 write test added
  `trackId` 991385384 to a playlist unchanged.
- Canonical title/artist spelling and artwork on the card, plus a 30-second preview
  while picking the version in the form.
- A dupe check that catches the same track under a different spelling.
- An admin-only Apple Music link on each matched card, so Chuck can open the exact
  track and add it to the playlists in one click.

## The iTunes Search API

- `GET https://itunes.apple.com/search?term=<song artist>&entity=song&limit=50&country=us`.
  `offset` is ignored (checked Dec 11, 2026), so fetch 50 at once and page in the form.
- Search leaves some songs out entirely: "Got You Right" by GoldFord isn't in any
  search, at any depth. The artist's catalog does list it, via
  `/search?term=<artist>&entity=musicArtist&limit=3` then
  `/lookup?id=<artistIds>&entity=song&limit=200` (also CORS open).
- Free, no auth, **CORS open** (`access-control-allow-origin: *`, checked Dec 4,
  2026), so the browser calls it directly. The rate limit is about **20 calls/min per IP**.
- Fields we use from each `results[]` item: `trackId`, `trackName`, `artistName`,
  `collectionName`, `artworkUrl100`, `previewUrl`, `primaryGenreName`. The admin
  link is built from `trackId`, so we don't store `trackViewUrl`.
  It doesn't return an ISRC.
- Artwork at other sizes: replace `100x100bb` in `artworkUrl100` (e.g. `300x300bb`).

## Form behaviour (`SongForm.jsx`)

1. The user types Song (and optionally Artist) as today. After the existing
   600 ms debounce (`CHECK_DELAY_MS`), once Song has at least 2 characters, search
   with `term = song + ' ' + artist`. Keep earlier results visible while a new search
   runs, and cache results per term for the life of the form.
2. Show the first **5 matches** under the inputs: artwork thumbnail, title, artist, album,
   and a ▶ button that plays `previewUrl` in a single shared `<audio>` element
   (starting one preview stops the other; never autoplay).
   **Show more results** reveals 10 more per click. With an Artist typed, the first
   click also looks up the top 3 matching artists' catalogs and puts songs whose title
   contains the typed one (exact titles first) ahead of the remaining search results.
   That's on click, not on every search, to stay under the rate limit. If the lookup
   fails, the plain results still page. The button goes away when nothing is left.
3. The user **picks one**. The form then:
   - replaces Song and Artist with `trackName` / `artistName` and shows the pick as a
     compact "matched" row (artwork + names) with a **Change** link that reopens the
     results;
   - pre-fills Genre from `primaryGenreName` only if Genre is empty;
   - stores `appleId` (`String(trackId)`), `artworkUrl` (`artworkUrl100`) and
     `matchStatus: 'matched'`.
4. Or the user clicks **"Can't find it"**: free-typed fields are kept and the song is
   saved with `matchStatus: 'unmatched'` and blank `appleId` / `artworkUrl`.
5. Submitting needs a pick or "Can't find it". If the search **fails**
   (network, rate limit), say so in one line and let the user submit as
   `unmatched`. A broken search must never block a suggestion.
6. **Editing a song** (`SongForm` with `initial`) shows the existing match row. Editing
   Song/Artist text by hand clears the match (back to choosing). Saving without
   touching them keeps it. A legacy song (blank `matchStatus`) shows "Not matched to
   Apple Music" with a **Search Apple Music** link; saving it untouched leaves the
   three fields blank, so fixing a note never forces a pick.

## Data

New Songs columns, appended after `pushedAt` (shared by ChristmasSongs):

| Column | Value |
|---|---|
| `appleId` | iTunes `trackId` as a string, digits only; blank if unmatched or legacy |
| `artworkUrl` | `artworkUrl100`; blank if unmatched or legacy |
| `matchStatus` | `matched` / `unmatched`; blank for legacy rows |

**Backend (`Code.gs`):**
- Append the three columns to `SONGS_HEADERS`; update the header comment and
  `apps-script/README.md`. Re-running `setup()` adds the headers.
- `addSong` / `editSong` accept the three fields. `editSong` leaves them alone when
  the request has no `matchStatus`, so an older frontend's edit doesn't wipe a match. Validate them: `appleId` must match
  `/^\d+$/`, `artworkUrl` must start with `https://`, and `matchStatus` must be one of the two
  values. Anything else is stored blank. `matchStatus = matched` requires a valid
  `appleId`, or it's stored as `unmatched`.
- No server-side calls to iTunes in this spec.

## Elsewhere in the app

- **`SongCard`**: when `artworkUrl` is set, show a small artwork thumbnail by the title.
  No preview player on the card, and no Apple Music link for non-admins: previewing
  is for picking the right version in the form, and after that all listening happens
  through the playlists. Nothing changes for unmatched or legacy songs.
- **Admin link**: admins (`ADMIN_USER_IDS`) see an "Apple Music" link on matched
  cards, next to the playlist toggle, to `https://music.apple.com/us/song/<appleId>`
  (new tab). It's there so Chuck can open the exact track to add it by hand.
- **Dupe check** (`checkDuplicate` in `App.jsx`): if the candidate has an `appleId`, a
  stored song with the same `appleId` is a duplicate. Otherwise, or when no ID matches,
  fall back to today's title/artist fuzzy match (`normalizeForMatch` /
  `artistsOverlap`). The warning and "Play That Same Song!" button don't change.
- **Admin view**: unmatched songs show a small "no Apple match" note to admins only,
  so Chuck knows those need a manual add.
- **Mock backend** (`src/api.js`): store the new fields. Bump `MOCK_KEY`. Give some
  seed songs real `appleId` / `artworkUrl` values and one `unmatched`. The browser
  still calls the real iTunes API in mock mode; that's fine, since it's public.
- **Both editions** use the matcher. The holiday page benefits the same way.

## Out of scope

- Backfilling `appleId` for existing songs (see open questions).
- Any Apple Music account access; that's spec 003.
- Links out to Apple Music (or any service) from song cards for non-admins, and
  previews outside the form.

## Resolved decisions

- **Backfill (decided Dec 5, 2026, as the pre-step for spec 003):** songs from Nov
  and Dec 2026 plus everything on Active get an `appleId`, taken first from the
  track Chuck put on the FTA Apple playlists, then from an exact-title-and-artist
  iTunes hit. Ambiguous songs and songs with no match are reported, not guessed. See
  spec 003, "Pre-step".
- Use the iTunes Search API, called from the browser with no proxy.
- The user's pick is authoritative. We never auto-pick the top result for them.
- Unmatched songs are allowed. Matching never blocks a suggestion.
- Cards don't play previews, and only admins see the Apple Music link. Listening
  happens through the playlists; previews exist only to help pick the version, and
  the admin link exists only to help Chuck add songs.

## Open questions (none block the build)

- **Storefront:** search and the admin link use `country=us` / `/us/`. Fine unless someone
  in the group is outside the US.

## Verification (mock mode, `/verify`)

- [x] Typing "bat out of hell" / "meat loaf" shows 5 results with artwork; ▶ plays a
  preview and a second ▶ stops the first.
- [x] "Got You Right" / "Goldford": Show more results surfaces the GoldFord track, and
  picking it saves as matched.
- [x] Picking a result rewrites Song/Artist to the canonical names, fills an empty
  Genre, and saves `appleId`, `artworkUrl`, `matchStatus = matched`.
- [x] "Can't find it" saves `matchStatus = unmatched` with blank `appleId`.
- [x] With the network to itunes.apple.com blocked, the form says search is unavailable
  and still submits as unmatched.
- [x] The dupe check flags a song with the same `appleId` even when the title is
  spelled differently (stored as "Bat Outta Hell!!" / "Meatloaf", which the fuzzy
  match alone misses; picking Bat Out of Hell flags it).
- [x] Editing a matched song without touching Song/Artist keeps the match; changing
  the text clears it.
- [x] Cards show artwork for matched songs only, with no preview. Admins see the
  Apple Music link on matched cards and "no Apple match" on unmatched ones;
  non-admins see neither.
- [x] The holiday page form behaves the same.
- [x] Backend: after `setup()`, a live add stores the three columns; junk values
  (`appleId: "abc"`) are stored blank.

## Rollout

1. Paste `Code.gs`, re-run `setup()`, deploy a new version.
2. Merge the PR.
