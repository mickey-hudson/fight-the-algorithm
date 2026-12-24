# Fight the Algorithm

Song suggestions from friends, not the feed. A small React app where a friend group
shares song recommendations and comments on each other's picks.

- **Frontend**: React + Vite, hosted on GitHub Pages
- **Backend**: Google Apps Script web app in front of a Google Sheet (free, no servers)
- **Identity**: honor system — pick yourself from the crew list (or register with your
  DJ alias) once; your user id is stored in your browser

## Features

- **DJ profiles** — first visit shows a type-ahead picker of existing users
  ("{first} {last} aka {alias}"); newcomers register with first name, optional last
  name, and a DJ alias (duplicates rejected). Songs and comments reference
  users by id, so editing your name or alias (via "edit profile" in the header) never
  orphans your stuff. Everything displays the DJ alias.
- **Song suggestions** — anyone can suggest a song (title, artist, genre, notes);
  only the person who suggested a song can edit or delete it. While typing, the form
  searches Apple Music (the iTunes Search API) and you pick the exact version, with a
  30-second preview to tell versions apart, show more results, or choose "Can't find it". A pick fills in
  the canonical title/artist, stores the Apple Music track id (`appleId`), and puts the
  album artwork on the card. Cards have no links or previews: listening happens
  through the playlists. The curator alone sees an Apple Music link on matched cards
  (to add the exact track) and a "no Apple match" note on unmatched ones.
- **Repeat check** — the form warns when a song was already suggested: same Apple
  Music track, or the same title and artist however it's spelled.
- **Comments** — comment on each other's picks; same creator-only edit/delete rule.
- **Monthly crates** — a pill strip filters suggestions by month, plus one
  view per year ("All 2026") and an "All" view; genre and recommender filters within each.
- **Active** — the first pill and the default view: a rolling list of songs added to
  the playlists in the last 30 days, newest first, each showing how many days it has
  left. A song joins when the curator marks it as in the playlists (stamping
  `pushedAt`), so a late-month suggestion gets its full 30 days. New suggestions
  land on their month until then.
- **Comment badges** — while writing a comment you can tag it **L.O.A.F.**
  ("Listener Obsessed, Absolute Fire" — the meatloaf icon with red letters) and/or
  **First Timer** (Scuba Steve — the song was new to you). Deliberately not scores:
  badges only exist inside comments, there are no counts, sums, or rankings anywhere,
  and there is no way to "like" a song without saying something about it.
- **The Loaf Log** — a view toggle switches from suggestions to a feed of loaf
  moments ("Sam meatloafed Pink Pony Club — a first listen, no less" plus the
  comment). Newest first with a shuffle button, because order means nothing. Derived
  on the client from data already fetched — no backend involvement.
- **Playlist links** — a links row under the month pills points to that month's
  Spotify / Apple Music playlist ("All" shows the master playlist, "All 2026"
  that year's, "Active" the rolling one). Links live in the
  hand-maintained **Playlists** sheet tab; months without a row simply show no links.
- **Apple Music push** — when the curator clicks "Add to playlists", the backend adds
  the song to that month's, that year's, the master and the Active Apple Music playlists itself,
  and a daily job takes it off Active after 30 days (`specs/003`, via the Apple Music
  web player's unofficial API and the curator's own token). If Apple fails, the song
  is still marked and its card says to retry or add it by hand. Spotify stays manual.
  Holiday songs go on that year's holiday playlist only.
- **Email updates** — people sign up under "Email updates" (confirmed by a link) or
  the curator seeds addresses in the sheet. A **weekly digest** on Mondays lists what's
  new on Active and what's leaving it (plus new holiday picks in season), and the
  curator's **monthly note** goes out on the 1st if one is saved (`specs/004`; the
  monthly note is **turned off for now**, `MONTHLY_NOTE_ENABLED`). Every
  email has a one-click unsubscribe; the app only ever shows a masked address.
  *In trial:* only the people in `NOTIFY_TESTER_IDS` (`src/config.js`) see it for now.

- **Holiday edition** — a separate red-and-green winter page at `/holiday/` for
  Christmas suggestions, stored in their own **ChristmasSongs** sheet tab with a
  yearly Spotify / Apple Music playlist (`christmas-YYYY` rows in Playlists). Crates
  are years ("Christmas 2026"); suggestions open the day after Thanksgiving through
  December 31, and the main page links to it during that window. Comments, badges, and the Loaf Log work the same.

## Local development

```sh
npm install
npm run dev
```

With no backend configured (`APPS_SCRIPT_URL` empty in `src/config.js`), the app runs in
**demo mode**: seeded sample data, changes persist only to your browser's localStorage.

## Setup

1. **Backend** — follow [`apps-script/README.md`](apps-script/README.md) to create the
   Google Sheet, deploy the Apps Script web app, and paste its URL into `src/config.js`.
2. **Hosting** — in the GitHub repo settings, under **Pages**, set the source to
   **GitHub Actions**. Every push to `main` then builds and deploys via
   [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

> The site is served from the custom domain **ftaplaylist.com**, set as the Pages custom
> domain in repo settings and kept across deploys by [`public/CNAME`](public/CNAME) (Vite
> copies `public/` into `dist/`, which is what the workflow uploads). Because the apex
> domain serves the site from the root, the Vite `base` in `vite.config.js` is `/`. Drop
> the custom domain and it would need to go back to `/fight-the-algorithm/`.

## How data is stored

Five tabs in the Google Sheet, which doubles as an admin UI (edit/delete rows directly):

| Tab       | Columns                                                     |
| --------- | ----------------------------------------------------------- |
| Users     | id, firstName, lastName, alias, createdAt                   |
| Songs     | id, song, artist, genre, userId, notes, createdAt, inPlaylists, pushedAt, appleId, artworkUrl, matchStatus, appleState |
| ChristmasSongs | same columns as Songs                                  |
| Comments  | id, songId, userId, text, createdAt, loaf, firstTimer       |
| Playlists | month, spotifyUrl, appleMusicUrl, appleLibraryId            |
| Subscriptions | id, userId, channel, address, status, token, kinds, createdAt, confirmedAt, welcomedAt |
| Notes     | month, text, updatedAt, sentAt                              |
| Sends     | key, kind, sentAt, recipients, result                       |

**Subscriptions**, **Notes** and **Sends** are the email notifications (`specs/004`,
`apps-script/Notify.gs`). They're never returned to the browser.

A **Meatloafs** tab (id, songId, userId, createdAt) may remain from the retired
per-song vote feature; the app no longer reads or writes it, but the rows are kept
as an archive.

The first three tabs are written by the app. **Playlists** is maintained by hand
(whoever curates the playlists): one row per monthly playlist with `month` as
`YYYY-MM` (e.g. `2026-07`), plus one row with `month` = `all` for the master
playlist of every song, one per year with `month` = `all-YYYY` (e.g. `all-2026`) for
that year's songs, and one with `month` = `active` for the rolling Active
playlist. Leave a URL cell blank if that platform has no playlist.
