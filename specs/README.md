# Specs

Each spec describes one feature to build: why we want it, what to build, how
to check it, and what's still undecided. Claude builds against these (see
`CLAUDE.md`).

## Conventions

- Name files `NNN-short-name.md`, numbered in the order they were written.
- Every spec starts with **Status** and **Depends on**:
  - `Draft`: still being worked out; don't build yet.
  - `Ready`: agreed and buildable.
  - `In progress` / `Implemented (rollout pending)` / `Done`.
- **Resolved decisions** are settled; don't reopen them without the user.
  **Open questions** are for the user to answer, and a spec can't be `Ready`
  while one blocks the build.
- When the build has to differ from the spec, update the spec in the same PR.

## Index

| Spec | Status | Summary |
|---|---|---|
| [001 Active list](001-active-list.md) | Implemented (rollout pending) | Rolling 30-day **Active** crate driven by `pushedAt` |
| [002 Song matching](002-song-matching.md) | Done | Pick the exact song from the iTunes Search API when suggesting, store its Apple catalog ID |
| [003 Apple Music push](003-apple-music-push.md) | Done (main); holiday push rollout pending | Free, unofficial Apple Music web-player API: add songs to the playlists and rotate Active automatically |
| [004 Email notifications](004-email-notifications.md) | Implemented (rollout pending) | Weekly Active digest and Chuck's monthly note by email; groundwork for wider notifications |
| [005 All \<year\> playlists](005-all-year-playlists.md) | Implemented (rollout pending) | A yearly **All 2026**, **All 2027**, … playlist and pill alongside All |
