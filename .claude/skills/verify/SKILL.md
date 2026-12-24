---
name: verify
description: How to run and verify fight-the-algorithm changes in a real browser.
---

# Verifying fight-the-algorithm

## Launch

1. Temporarily blank `APPS_SCRIPT_URL` in `src/config.js` (set to `""`) so the app
   runs in **demo mode** — deterministic seeded data, no writes to the real Google
   Sheet. **Revert before commit.**
2. `npm run dev` (background). Serves the main page at `http://localhost:5173/` and
   the holiday edition at `http://localhost:5173/holiday/`.

## Drive

- Use the claude-in-chrome tools against the localhost URL.
- Skip the identity gate and reset to seed data in one shot:
  `localStorage.removeItem('fta-mock-data-v9'); localStorage.setItem('fta-user-id','seed-u1'); location.reload()`
  (seed-u1 = Sam aka DJ Samwise, who is also an admin in mock mode — see
  `ADMIN_USER_IDS` in `src/config.js` — so the playlist toggle shows; use seed-u2
  to see a non-admin. Or clear `fta-user-id` to exercise the picker.)
- Seed data (see `MOCK_SEED` in `src/api.js`): 3 users, 3 songs — Paranoid Android
  (Jul, 1 L.O.A.F. comment), Pink Pony Club (Jul, 1 L.O.A.F. + First Timer comment),
  Pink Moon (Jun, none) — dates fixed in 2026. Plus five songs dated relative to the
  first seed load for the rolling **Active** list (the main page's default pill):
  Espresso and Archangel (pushed 1 and 29 days ago, on Active), Maps and Harvest Moon
  (pushed 31 and 40 days ago, rolled off), and Glue (suggested yesterday,
  `inPlaylists: 'false'`, not on Active). Dreams (Dec 2025) is on All and All 2025 but
  not All 2026 (specs/005). Apple Music matching (specs/002): Pink Pony
  Club, Paranoid Android, Espresso, Archangel and Christmas Wrapping are `matched` (real
  `appleId` / artwork), Glue is `unmatched`, the rest are legacy (blank). The song form
  calls the real iTunes Search API even in mock mode. Holiday page (`christmasSongs`):
  Christmas Wrapping (1 L.O.A.F. comment) and Christmas Time Is Here, both Dec 2025,
  plus a `christmas-2025` playlist row.
- Apple Music push (specs/003), simulated by the mock: `localStorage['fta-mock-apple']`
  = `ok` (default) | `fail` | `expired` decides what "Add to playlists" and Retry
  produce, the admin banner (expired) and the playlist picker in "Edit … playlist
  links" (fails to load unless ok). Seeded states: Espresso `pushed`, Archangel
  `failed:all,active:HTTP 429`, Maps `manual`, Christmas Wrapping `pushed`; the `all`,
  `all-2026`, `active` and `christmas-2025` playlist rows have an `appleLibraryId`. Holiday songs
  push to the `holiday` target only.
- Email notifications (specs/004), mocked in `src/mockNotify.js` under its own key
  `fta-mock-notify-v1` (seed: one hand-seeded row, `loaf@example.com`, confirmed, not
  yet welcomed). "Sent" emails land in `localStorage['fta-mock-outbox']`; read them
  with `ftaMockOutbox()`. `ftaMockRunNotifications('2027-02-01')` runs the daily
  trigger for that date (Feb 1, 2027 is a Monday and the 1st, so the email combines
  note and digest). `localStorage['fta-mock-today'] = 'YYYY-MM-DD'` changes the app's
  "today" for the Monthly note box (admin only, under "Monthly note" in the header).
  Confirm / unsubscribe links are `/?email=confirm&token=…`.
- Holiday submissions (and the main-page link) only show from the day after
  Thanksgiving through Dec 31. To test them at another time, run
  this before the app script loads (or stub `isHolidaySeason` in `src/months.js`
  temporarily): override `Date` so it falls in that window.
- To test volume behavior, write a custom `fta-mock-data-v9` blob to localStorage
  and reload (shape: `{ users, songs, christmasSongs, comments, playlists }`; comments carry
  boolean `loaf` / `firstTimer` badge flags — see `MOCK_SEED`).

## Cleanup

- `['fta-mock-data-v9','fta-mock-apple','fta-user-id','fta-mock-notify-v1','fta-mock-outbox','fta-mock-today'].forEach(k => localStorage.removeItem(k))`
- Kill the vite process, restore `src/config.js`, confirm with `git status` that
  only intended files are dirty.

## Gotchas

- Component state (selected month, view toggle) resets on reload — re-click after
  any `location.reload()`.
- Month grouping uses the viewer's local timezone (`src/months.js`).
