# Backend setup (Google Sheet + Apps Script)

One-time setup, ~5 minutes. You'll end up with a web app URL to paste into `src/config.js`.

## 1. Create the spreadsheet

1. Go to [sheets.new](https://sheets.new) and create a blank spreadsheet.
2. Name it something like **Fight the Algorithm — Songs**.

## 2. Add the script

1. In the spreadsheet, open **Extensions → Apps Script**.
2. Delete the placeholder code in `Code.gs` and paste in the full contents of
   [`Code.gs`](./Code.gs) from this folder. Add script files named `AppleMusic` and
   `Notify` (**+ → Script**) and paste in [`AppleMusic.gs`](./AppleMusic.gs) and
   [`Notify.gs`](./Notify.gs).
3. Save (⌘S), then in the function dropdown next to **Run**, select **`setup`** and click **Run**.
   - Grant the permissions it asks for (it's your own script accessing your own sheet).
   - This creates the **Users**, **Songs**, **ChristmasSongs**, **Comments**, and
     **Playlists**, **Subscriptions**, **Notes** and **Sends** tabs
     with headers. (Safe to re-run after updating the script — existing data is
     kept.)

## 3. Deploy as a web app

1. Click **Deploy → New deployment**.
2. Click the gear next to "Select type" and choose **Web app**.
3. Set:
   - **Execute as:** Me
   - **Who has access:** Anyone
4. Click **Deploy** and copy the **Web app URL** (ends in `/exec`).

## 4. Point the frontend at it

Paste the URL into `src/config.js`:

```js
export const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/…/exec'
```

## Updating the script later

Edits to the script do **not** go live automatically. After changing code:
**Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy.**
The URL stays the same.

## Migrating name-based rows to user ids

Sheets from before the Users tab hold plain names in the Songs/Comments/Meatloafs
author columns. To convert them, after updating the script and re-running `setup()`:

1. *(Optional but recommended)* Add rows to the **Users** tab yourself for each
   person first, with their real first/last name and DJ alias. Give each row an `id`
   (any unique string works). Skip this step and the migration invents users instead
   (see below).
2. Run **`migrateToUsers`** from the function dropdown. Every name found in the three
   tabs is matched case-insensitively against Users `firstName`, `alias`, and
   `"firstName lastName"`; matched names become that user's id. Unmatched names get a
   new user with `firstName` = `alias` = the old name — people can fix their profile
   in the app afterwards.
3. Safe to re-run: cells already holding a user id are left alone.

## Tracking which songs are in the playlists

The Songs tab has an `inPlaylists` column tracking whether the playlist curator
has copied the song into the Spotify / Apple Music playlists. The app writes it —
the curator (the user id in `ADMIN_USER_ID` at the top of `Code.gs`, mirrored in
`src/config.js`) gets a toggle on each song card.

Adding this to an existing sheet: update the script and re-run `setup()`, which
adds the `inPlaylists` header to the Songs tab. Existing rows stay blank, and
blank is treated as **already in the playlists** — only new songs (written with
`false`) show up as not-yet-added. To flag an old song as missing, set its cell
to `false` by hand.

## The rolling Active list (pushedAt)

The Songs tab's `pushedAt` column is when the curator marked a song as added to
the playlists. `setInPlaylists` stamps it when `inPlaylists` becomes `true` and
clears it when it goes back to `false`. The app's **Active** pill shows each song
for 30 days from `pushedAt` (`ACTIVE_DAYS`, in both `Code.gs` and `src/months.js`),
then it rolls off; it stays on its month and on All.

Adding this to an existing sheet:

1. Update the script and re-run `setup()`, which adds the `pushedAt` header.
2. Run **`backfillPushedAt`** once from the function dropdown. Songs marked
   `true` that were created in the last 30 days get `pushedAt = createdAt`, so
   Active isn't empty on launch. Older songs and blank (legacy) rows stay off
   Active. Safe to re-run.
3. Redeploy (**Manage deployments → Edit → New version**).
4. Add an `active` row to **Playlists** with the Active playlist's share links
   (or set them from the app on the Active pill).

## Apple Music matching (appleId, artworkUrl, matchStatus)

When someone suggests a song, the app searches Apple Music (the public iTunes
Search API, called from the browser) and they pick the exact track, or choose
"Can't find it". Songs and ChristmasSongs store the result in three columns:

| Column | Value |
|---|---|
| `appleId` | the iTunes `trackId`, digits only (also the Apple Music catalog id) |
| `artworkUrl` | the track's 100×100 artwork URL |
| `matchStatus` | `matched` or `unmatched`; blank on rows from before matching |

`addSong` and `editSong` validate them: a non-numeric `appleId` or a non-`https://`
`artworkUrl` is stored blank, `matched` without a valid `appleId` becomes
`unmatched`, and `unmatched` rows never keep an id or artwork. `editSong` leaves
the three alone when the request has no `matchStatus`. The script itself never
calls iTunes.

Adding this to an existing sheet: update the script, re-run `setup()` (which adds
the three headers to Songs and ChristmasSongs and formats `appleId` as plain text),
then redeploy (**Manage deployments → Edit → New version**). Existing rows stay
blank: no match, and no "no Apple match" note either.

## Apple Music push (appleState, appleLibraryId)

When the curator marks a song as added, the backend adds it to the Apple Music
playlists for its month, its year (`all-YYYY`), `all` and `active`, through the music.apple.com web
player's own (unofficial) API with the curator's token. The client is
[`AppleMusic.gs`](./AppleMusic.gs), a second file in the same Apps Script project;
the full design is in `specs/003-apple-music-push.md`.

- **Playlists.appleLibraryId** is the Apple *library* playlist id (`p.xxxx`, not
  the share link) for each row. The curator picks it in the app ("Edit … playlist
  links" → Apple Music playlist). A month with none gets a new playlist named
  "FTA Mon YYYY" the first time a song from it is pushed, and a year with none gets
  "FTA All YYYY".
- **Songs.appleState** is blank (not attempted), `pushed`, `manual` (no `appleId`:
  add by hand), or `failed:<targets>:<reason>` (the playlists still missing it; the
  card has a Retry link, and the daily job retries too).
- **`rotateActive`** runs daily: it removes songs from the Apple Active playlist 30
  days after `pushedAt`, leaves tracks the app doesn't know (hand adds) alone, then
  retries failed pushes.
- **Holiday songs** (ChristmasSongs) go only on their year's `christmas-YYYY`
  playlist (`appleState` target `holiday`), never a month, a year, `all` or `active`. That
  playlist is never created automatically: pick it on the holiday page.
- **Script Properties** (Project Settings → Script Properties):
  `APPLE_MUSIC_USER_TOKEN` is the curator's `media-user-token` cookie from
  music.apple.com (DevTools → Application → Cookies), pasted by the curator.
  Without it, all Apple work is skipped and marking works as before.
  `APPLE_WEB_TOKEN` and `APPLE_STATUS` are written by the script.
- When the token stops working, the curator sees "Apple Music connection expired"
  in the app: paste a fresh cookie value into `APPLE_MUSIC_USER_TOKEN`.

Adding this to an existing sheet:

1. Add a script file named `AppleMusic` (**+ → Script**) and paste in `AppleMusic.gs`;
   paste the updated `Code.gs`.
2. Re-run `setup()` (adds the `appleState` and `appleLibraryId` headers).
3. Run **`installTriggers`** once (creates the daily `rotateActive` trigger).
   Approve the external-request and trigger permissions when asked.
4. Redeploy (**Manage deployments → Edit → New version**).
5. In the app, set the Apple Music playlist for `all`, `active` and the current
   month.
6. Songs marked before this went live are on the app's Active list but have a
   blank `appleState`, so they never reached the Apple playlists. Run
   **`backfillApplePushDryRun`** and read the log, then **`backfillApplePush`**.
   It adds each one to its month, year, `all` and `active` playlists where it isn't
   already, sets `appleState`, and leaves `pushedAt` alone (so it still rolls off
   Active on its original date). A song whose month has no Apple playlist set is
   left blank and logged: set the playlist in the app and run it again. Safe to
   re-run.

## Yearly playlists (all-YYYY)

`specs/005`. Each year has an "All" playlist of the songs suggested that year, keyed
`all-YYYY` in **Playlists**, next to the `all` row for every song.

Adding this to an existing sheet:

1. Merge and deploy the frontend **first**: the older one misreads `all-YYYY` rows as
   January of that year.
2. Paste the updated `Code.gs` and `AppleMusic.gs`, then redeploy (**Manage deployments →
   Edit → New version**). No `setup()` needed.
3. Run **`seedAll2026DryRun`** and read the log, then **`seedAll2026`**. It copies the
   master playlist's tracks to the All 2026 playlist (created as "FTA All 2026" if none
   is picked in the app) and logs any it can't copy. If it stops part-way, wait a minute
   and run it again: it only adds what's missing.
4. Set the new playlist's share links from the app on the All 2026 pill.

## Email notifications (Subscriptions, Notes, Sends)

`specs/004`, code in [`Notify.gs`](./Notify.gs). A daily `sendNotifications`
trigger (about 8am, after `rotateActive`) sends:

- **Mondays:** the weekly digest (new on Active in the last 7 days, leaving it in the
  next 7, plus new holiday picks in holiday season). Skipped when there's nothing to say.
- **The 1st:** the curator's note for that month, if one is saved in **Notes**. Blank → no email.
  *Turned off for now:* `NOTIFY_MONTHLY_ENABLED = false` in `Notify.gs` (must match
  `MONTHLY_NOTE_ENABLED` in `src/config.js`) skips the note, refuses `saveNote` /
  `sendNoteNow`, and drops the note from the welcome email.
- **Any day:** a one-time welcome to rows seeded by hand.

Each person gets one email combining whatever is due. **Sends** logs every send by key
(`weekly-YYYY-MM-DD`, `monthly-YYYY-MM`), so re-running never sends twice. Emails go
from the account that owns the script, shown as "Fight the Algorithm".

**Seeding subscribers by hand:** add a **Subscriptions** row with just `address`
(and optionally `kinds`, default `weekly,monthly`). The script fills in `id`, `token`,
`channel = email` and `status = confirmed` the next time it reads the tab, and sends a
welcome email on the next morning run. If that person later signs up in the app with
the same address, their user claims the row.

Script Properties (all optional): `NOTIFY_REPLY_TO` (Reply-To on every email),
`NOTIFY_CURATOR_EMAIL` (where the copy of a "Send now" note goes; default: the
curator's own subscription, else the script owner). `NOTIFY_LAST_RUN` is set by the script.

**Rolling it out:**

1. Paste `Code.gs` and `Notify.gs`, then run **`setup()`** (creates the three tabs).
2. Run **`installTriggers()`** (adds the `sendNotifications` trigger) and approve the
   **send email as you** permission.
3. Redeploy (**Manage deployments → Edit → New version**).
4. Seed **Subscriptions**, then run **`previewDigest()`**: it emails today's digest
   and the next saved note to the script owner only, and changes nothing.

## L.O.A.F. / First Timer comment badges

Comments carry two badge columns, `loaf` ("Listener Obsessed, Absolute Fire") and
`firstTimer` (the song was new to the commenter), written as `true`/`false` when
the comment is posted.

Adding these to an existing sheet: update the script and re-run `setup()`, which
appends the two headers to the Comments tab, then redeploy. Rows from before the
columns existed stay blank, which the app treats as false.

This replaced the per-song meatloaf votes. An old **Meatloafs** tab is no longer
read or written — keep it as an archive or delete it, either is fine.

## Keeping text columns from turning into dates

Sheets parses anything parseable when a value is written, so a song titled
`7/11` lands in the sheet as a date and the app reads it back as
`2026-07-11T04:00:00.000Z`. `setup()` formats the columns holding typed text —
Users `firstName`/`lastName`/`alias`, Songs `song`/`artist`/`genre`/`notes`,
Comments `text`, and Playlists `month` — as plain text so the value is stored
exactly as written.

Adding this to an existing sheet: update the script and re-run `setup()`. It
only affects values written afterwards; anything already coerced has to be
fixed by hand (format the cell as **Format → Number → Plain text**, then retype
the value).

## Maintaining playlist links

The curator (the user id in `ADMIN_USER_ID`, mirrored in `src/config.js`) can set
the Spotify / Apple Music links for the selected month right from the app — a
"Set/Edit … playlist links" control appears under the month's playlist links for
that user only, backed by the `setPlaylistLinks` action.

The **Playlists** tab still works too, if you'd rather edit it by hand:

| month   | spotifyUrl                       | appleMusicUrl                   | appleLibraryId |
| ------- | -------------------------------- | ------------------------------- | -------------- |
| 2026-07 | https://open.spotify.com/…       | https://music.apple.com/…       | p.xxxx         |
| all     | https://open.spotify.com/…       | https://music.apple.com/…       | p.xxxx         |
| all-2026 | https://open.spotify.com/…      | https://music.apple.com/…       | p.xxxx         |
| active  |                                  | https://music.apple.com/…       | p.xxxx         |

- `month` is `YYYY-MM`; the single `all` row is the master playlist of every song,
  an `all-YYYY` row is the playlist of that year's songs,
  and the single `active` row is the rolling Active playlist.
- Leave a URL cell blank if that platform doesn't have the playlist.
- The app picks up changes on next load — no redeploy needed either way.

## Holiday edition (ChristmasSongs)

The app has a second page at `/holiday/` for Christmas suggestions, kept apart
from the normal monthly crates. Its songs live in the **ChristmasSongs** tab, which
has exactly the same columns as **Songs**. Comments on holiday songs go in the
shared **Comments** tab.

- Song actions (`addSong`, `editSong`, `deleteSong`, `setInPlaylists`) take an
  optional `list: 'christmas'` to target ChristmasSongs; without it they use Songs.
- `addSong` only accepts holiday songs from the day after US Thanksgiving through
  December 31 (script timezone). The page
  stays viewable year-round so past years can be browsed.
- Holiday playlist links are one Playlists row per year, keyed `christmas-YYYY`:

  | month          | spotifyUrl                 | appleMusicUrl             |
  | -------------- | -------------------------- | ------------------------- |
  | christmas-2026 | https://open.spotify.com/… | https://music.apple.com/… |

  The curator can set these from the holiday page, the same as monthly links.

Adding this to an existing sheet: update the script, re-run `setup()` (creates the
ChristmasSongs tab and formats its text columns), then redeploy a new version. Until
then, the app just shows an empty holiday page.

## Notes

- "Anyone" access means anyone with the URL can read/write via the API — acceptable for a
  private friend group; the URL is only discoverable through the app.
- The sheet itself stays private to your Google account and doubles as an admin UI:
  edit or delete rows directly and the app reflects it on next load.
- Free quota is ~20,000 requests/day — orders of magnitude above this app's usage.
