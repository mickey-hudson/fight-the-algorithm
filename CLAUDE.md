# Fight the Algorithm

Song suggestions from friends, not the feed. A small friend-group app at **ftaplaylist.com**:
people suggest songs, comment on each other's picks, and the curator (Chuck) copies the
suggestions into monthly Spotify / Apple Music playlists. See `README.md` for the
feature tour.

## Stack

- **Frontend:** React 19 + Vite 6, plain JS (no TypeScript, no test runner, no linter).
  Two HTML entries: the main app at `/` and the holiday edition at `/holiday/`
  (`vite.config.js`). Hosted on GitHub Pages; every push to `main` deploys via
  `.github/workflows/deploy.yml`.
- **Backend:** one Google Apps Script web app (`apps-script/Code.gs`) in front of a
  Google Sheet. `doGet` returns everything; `doPost` dispatches on `action`. No
  servers, no scheduled jobs (yet), no secrets in the repo.
- **Identity:** honor system. People pick themselves from a list; the user id lives in
  `localStorage`. The admin/curator check (`ADMIN_USER_IDS` in `src/config.js`,
  `ADMIN_USER_ID` in `Code.gs`) only hides UI and rejects requests whose `requester`
  doesn't match. It is **not** real auth: a known, accepted risk until we move to a
  hosted platform with login.

## Commands

```sh
npm install
npm run dev      # http://localhost:5173/ and /holiday/
npm run build    # the only automated check: it must build
```

## Layout

| Path | What's there |
|---|---|
| `src/App.jsx` | Top-level state, data loading, every action handler, the dupe check |
| `src/api.js` | Backend calls, plus the **mock backend** (localStorage) used when `APPS_SCRIPT_URL` is empty |
| `src/editions.js` | Everything that differs between the main and holiday pages; components read from the edition instead of branching |
| `src/months.js` | Crates (month / year keys), the Active window, holiday season dates |
| `src/components/` | `SongList` (pills, filters, list), `SongCard`, `SongForm`, `CommentSection`, `LoafLog`, playlist links |
| `apps-script/Code.gs` | The backend. `apps-script/README.md` covers setup and one-off migrations |
| `apps-script/AppleMusic.gs` | The Apple Music web-player client used by `Code.gs` (spec 003); same Apps Script project |
| `specs/` | Specs to implement against (see below) |
| `legacy-data/`, `scripts/` | One-time CSV import of the pre-app history |

## Working rules

- **Specs drive features.** Before building a feature, read its spec in `specs/`. Build
  to it; if the code needs to differ, change the spec in the same PR and say why.
  Update the spec's **Status** and checklist when work lands. Open questions in a spec
  are for the user to answer. Don't settle them yourself.
- **Frontend and backend move together.** A new field means: the header list in
  `Code.gs` (columns are appended at the end so old rows read as blank), the header
  comment at the top of `Code.gs`, `apps-script/README.md`, the mock backend and seed
  data in `src/api.js`, and the tab table in `README.md`. Constants shared by both sides
  (e.g. `ACTIVE_DAYS`, the holiday season start) carry a "must match" comment on each side.
- **Backend changes don't deploy themselves.** Editing `Code.gs` in the repo changes
  nothing live. Someone pastes it into the Apps Script editor, re-runs `setup()` if
  headers changed, and deploys a new version. Call out these steps in the PR.
  Write backend changes so the old frontend keeps working and vice versa, because
  the two go live at different times.
- **Mock mode is the test bed.** Set `APPS_SCRIPT_URL` to `""` in `src/config.js` to run
  on seeded localStorage data, and **revert it before committing**. Use the `/verify`
  skill (`.claude/skills/verify/SKILL.md`) to check changes in a real browser. Bump
  `MOCK_KEY` in `src/api.js` when the seed's shape changes.
- **Product principles:** badges (L.O.A.F., First Timer) live only inside comments.
  There are no counts, scores, likes or rankings anywhere. The UI displays DJ aliases,
  never real names.
- **Holiday edition** (`/holiday/`, the ChristmasSongs tab) stays separate from the
  monthly crates and the Active list unless a spec says otherwise.
- **Credentials** (e.g. Apple Music tokens) live only in Apps Script Script Properties
  and are never sent to the browser or committed.
- Branch from `main` and open a PR; `@mickey-hudson` owns the repo.
