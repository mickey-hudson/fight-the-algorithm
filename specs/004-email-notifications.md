# 004: Email notifications: weekly Active digest and Chuck's monthly note

**Status:** Implemented (rollout pending; the monthly note is turned off, see below)

**Trial (Dec 6, 2026):** for the first few weeks only DJ Chunk (the curator) and DJ
Mildred see "Email updates" and "Monthly note" in the app (`NOTIFY_TESTER_IDS` in
`src/config.js`; set it to `null` to open it to everyone). This is frontend-only.
During the trial, seed only their two addresses in Subscriptions, because the trigger
emails every confirmed row.

**Monthly note turned off (Dec 7, 2026):** the emails come from the script owner's
address, not Chuck's, so for now only the weekly digest (and the welcome) go out.
`MONTHLY_NOTE_ENABLED` in `src/config.js` hides the **Monthly note** box and the
monthly checkbox in **Email updates**; `NOTIFY_MONTHLY_ENABLED` in `Notify.gs` (must
match) skips the note in the daily run and `previewDigest`, makes `saveNote` /
`sendNoteNow` return an error, and drops the note line from the welcome email. The
code stays in place: set both to `true` to turn it back on. Subscriptions keep their
`monthly` kind, so no data changes are needed either way. **Email updates** itself
stays limited to the trial group above for this week, then opens to everyone.

**Depends on:** 001 (`pushedAt`, the Active window)

## Why

Right now people only hear what's happening on Active, or get Chuck's start-of-month push to
post and comment, when Chuck emails everyone by hand. We want the app to send two
emails on a regular but not too frequent schedule:

1. A **weekly digest** listing the songs that are new on Active this week and the songs
   rolling off Active in the next 7 days.
2. **Chuck's monthly note** on the 1st. It contains only his own text. **If the note is blank on the
   1st, nothing is sent.**

This is email only for now. The design leaves room for a general notification system later
(someone added a song, someone commented on your song) and for text messages (see
[Future](#future-not-built)), without building either yet.

## Behaviour

| When | Who gets it | What |
|---|---|---|
| **Monday** morning (see open questions) | Confirmed subscribers with `weekly` | **New on Active this week** (`pushedAt` in the last 7 days) and **Leaving Active this week** (`pushedAt + ACTIVE_DAYS` in the next 7 days). Each line: title, artist, DJ alias, and an Apple Music link if the song has an `appleId`. Links to ftaplaylist.com and the Active playlist. **Skipped if both lists are empty.** |
| **1st of the month**, morning | Confirmed subscribers with `monthly` | Chuck's note for that month, as he wrote it. **Not sent if the note is blank.** |
| A Monday that is also the 1st | Each subscriber | **One email**: the note on top, then the digest. If someone is subscribed to only one of the two, they get only that part. |
| Monday in **holiday season** (day after US Thanksgiving through Dec 31) | Subscribers with `weekly` | The digest gets an extra **New holiday picks** section: ChristmasSongs suggested (`createdAt`) in the last 7 days. It counts toward "not empty", so a week with only holiday picks still sends. |
| The first run after Chuck seeds a row | That seeded subscriber | A one-time **welcome** email ("you're on the list", with an unsubscribe link). Sets `welcomedAt`. |

- Main page only. Active is the **Songs** tab; holiday songs appear only in the
  in-season **New holiday picks** section (decided Dec 6, 2026; this spec is the
  exception CLAUDE.md allows). The holiday page has no notification UI.
- Product principles apply to the emails: DJ aliases only, never real names. No counts,
  scores or rankings.
- Every email carries that recipient's own **unsubscribe** link. Each email goes to one
  recipient (no shared To or BCC), so no one sees anyone else's address.

## Data

New tabs, created by `setup()`. **`doGet` never returns them**: it is public, and
addresses are personal.

**Subscriptions**: `id | userId | channel | address | status | token | kinds | createdAt | confirmedAt | welcomedAt`
- `channel`: `email` for now. Text messages later would use the same row shape with `sms`.
- `status`: `pending` (waiting for the confirm link), `confirmed`, or `unsubscribed`.
- `token`: a UUID used in the confirm and unsubscribe links. A new token is made whenever the address changes.
- `kinds`: a comma list, `weekly,monthly` for now. Later kinds would be names like `song-added` or
  `comment-on-my-song`.
- `userId` may be blank on rows Chuck seeds by hand (see below).
- `welcomedAt`: when the one-time welcome went out. Confirming through the app's link
  sets it too (the confirmation email is the welcome), so only seeded rows get the
  welcome email.

**Notes**: `month | text | updatedAt | sentAt`
- One row per target month (`YYYY-MM`). `sentAt` is set once that month's note has gone out.

**Sends**: `key | kind | sentAt | recipients | result`
- A log that also prevents duplicates. Keys are `weekly-YYYY-MM-DD` and `monthly-YYYY-MM`. A send
  whose key is already logged doesn't happen again, so running the trigger twice is harmless.
  `recipients` is an operations number for the editor only. It is never shown in the app.

`address` and `text` are plain-text columns (`TEXT_COLUMNS`).

### Getting addresses in (both ways)

- **Seeded by Chuck:** he pastes rows into Subscriptions with `channel = email`,
  `address`, `status = confirmed` and `kinds = weekly,monthly`. He can leave `id`, `token`
  and `userId` blank, and the backend fills in `id` and `token` the first time it reads the row.
- **In the app:** anyone can open **Email updates**, enter an address, and pick which
  emails they want. A new or changed address starts out `pending` and gets a confirmation email.
  If the address is already on a seeded row with no `userId`, that row is claimed (it gets
  the person's `userId`) instead of a second row being created. A claimed seeded row
  stays `confirmed`, since Chuck already put it on the list.

## Backend

New file **`apps-script/Notify.gs`** in the same Apps Script project. Like
`AppleMusic.gs`, every name carries a prefix (`notify…`), because all files in the
project share one global scope.

- **Portability:** a move to a hosted platform with Postgres is planned (its own
  spec). Keep the parts that decide *what* to send (digest contents, which month a note
  is for, who gets what) as plain functions over arrays of records, separate from the
  Sheet reads and writes and from `MailApp`, so they port with little change.
- **The channel layer:** `notifySend(sub, message)` looks at `sub.channel` and calls
  `notifyEmail(sub, message)`, which uses `MailApp.sendEmail` with
  `name: 'Fight the Algorithm'`. Text messages would plug in here later. The weekly and
  monthly emails are built once and then personalised per recipient (the unsubscribe link).
  Before sending, `MailApp.getRemainingDailyQuota()` is checked. If the quota is too short
  for the run, the run sends nothing and logs why.
- **The look (Dec 7, 2026):** the HTML emails (digest, welcome, note, confirmation)
  use the app's dark theme: the `:root` colours from `src/styles.css` live in
  `NOTIFY_THEME` in `Notify.gs`, with the app title and tagline at the top. Each song is a
  card with its Apple Music artwork (`artworkUrl`; a ♪ tile when there's none), title,
  artist, and the DJ alias in the accent colour. Playlist links and "Suggest a song" are
  pill buttons, and there's hidden inbox preview text (e.g. "New on Active: Espresso by
  Sabrina Carpenter."). Inline styles and tables only, since Gmail drops `<style>`
  blocks in some clients. The plain-text part is unchanged.
- **`sendNotifications()`**: a daily time trigger at about 8am (script timezone),
  after `rotateActive` at about 5am, so "Leaving Active" matches the playlist. It decides
  for itself what's due today (welcomes for seeded rows, Monday → weekly, the 1st →
  monthly), combines
  them per recipient, logs each `Sends` key, and sets the note's `sentAt`. Sheet writes
  take `withSheetLock`.
- **`installTriggers()`** also installs `sendNotifications` if it's missing.
- **Send now** also clears the saved upcoming note if it has the same text, so it
  doesn't go out twice.
- **`previewDigest()`** (an editor helper) emails today's digest, or a note-plus-digest
  sample, **only to the script owner** (`Session.getEffectiveUser()`), so it's safe to try
  on live data. It writes nothing.

**New `doPost` actions.** An older frontend never calls them, and an older backend answers
`Unknown action`, which the new frontend handles.

| Action | Who | Does |
|---|---|---|
| `getMySubscription {requester}` | anyone (honor system) | `{ subscription: { status, kinds, maskedAddress } }` or `{ subscription: null }`. **Never the full address**, since anyone can pick anyone in the identity picker |
| `setMySubscription {requester, address, kinds}` | anyone | A new or changed address → `pending`, plus a confirmation email. A blank address → `unsubscribed`. Only `kinds` changed → applied at once. Returns the same shape as above |
| `confirmSubscription {token}` | holder of the link | `pending` → `confirmed` |
| `unsubscribe {token}` | holder of the link | → `unsubscribed` |
| `getNote {requester}` | admin | `{ note: { month, scheduledFor, text, updatedAt, sentAt, sentMonth, sentAtLast } }` for the next note that will go out |
| `saveNote {requester, text}` | admin | Saves the text for that month (blank clears it). Returns the same shape |
| `sendNoteNow {requester, text}` | admin | Sends right away as this month's note (key `monthly-YYYY-MM`), **at most once per month**. **Chuck always gets a copy**, even if he isn't subscribed |

**Which month a saved note is for** (computed on the backend, so the UI never guesses):
if today is the 1st and this month's note hasn't gone out yet, the note is for **this
month** and goes out this morning, or at the next trigger run if that has already
passed. Otherwise it's for **next month's 1st**. After this month's note has gone out,
saving always targets next month.

## Frontend

- **Confirm and unsubscribe page:** the email links point to
  `https://ftaplaylist.com/?email=confirm&token=…` (or `email=unsubscribe`). The app sees
  the parameter and shows a small page with a **button** that sends the action. It
  doesn't need an identity. Using a button instead of acting on page load means mail
  scanners that pre-open links can't confirm or unsubscribe anyone.
- **`NotificationSettings`** opens from an **Email updates** link next to "Signed in
  as". *As built:* the address field is left blank to keep the current address
  (`setMySubscription` without `address` changes only `kinds`), and **Stop all emails**
  sends `address: ''`. The curator is named by DJ alias, never by real name. It has an address field, checkboxes for **Weekly Active digest** and **Chuck's
  monthly note**, and a status line: "Check your inbox to confirm", "Sending to
  m•••@gmail.com", "Unsubscribed", or "Not signed up".
- **`MonthlyNoteAdmin`** (admin only; *as built*, opened from a **Monthly note** link in the header) has a text box and a
  status line that is always visible, so it's clear when the text goes out:
  - "Saved. Goes out **Fri, Jan 1** in the morning to everyone subscribed."
  - "Saved. Goes out **this morning** (Dec 1)."
  - "Nothing saved, so no email goes out on Jan 1."
  - On the 1st after the morning run: "This morning's send has already run, so saving
    holds the note for Feb 1. Use Send now to send it today." *As built:* the backend
    knows whether the morning run happened from the `NOTIFY_LAST_RUN` Script Property.
  - After a send: "December's note went out Dec 1 at 8:04."
  - Buttons: **Save for Jan 1** (the label always carries the date), **Send now** (asks to confirm:
    "Email this to everyone subscribed now?"), and **Clear**.
- **`src/api.js`**: client calls and a mock version of each. In mock mode, emails are
  "sent" to `localStorage['fta-mock-outbox']` and logged to the console. The mock also
  exposes `window.ftaMockRunNotifications('2027-01-01')`, which runs the trigger's logic for
  a given date. *As built:* the mock lives in `src/mockNotify.js` under its own key,
  `fta-mock-notify-v1` (so `fetchAll` never returns addresses, like the real `doGet`),
  instead of bumping `MOCK_KEY`. It seeds one hand-seeded subscription.
  `localStorage['fta-mock-today']` moves the app's "today" for testing the note box.

## Risks (accepted)

- **Honor-system identity.** Anyone can pick anyone in the identity picker. They can see only a
  masked address, and changing an address needs a click in that inbox. Anyone can pick Chuck, though,
  and **Send now** lets a spoof email the whole list. Mitigations: once a month at most,
  and Chuck always gets a copy. **This gets fixed properly with real login on a hosted platform.**
- **Gmail sending limits.** A consumer account can send to about 100 recipients a day through
  Apps Script. A friend group is well under that, and the quota check stops a run before it
  goes over.
- **Spam folders.** Mail from a personal Gmail through Apps Script can land in spam or
  Promotions at first. The confirmation email asks people to mark it as not spam.

## Future (not built)

- **Event notifications** (`song-added`, `comment-on-my-song`): `addSong` /
  `addComment` would append to an `Outbox` tab, and `sendNotifications` would send it as one
  daily roll-up per person, so it stays infrequent. People opt in per kind through `kinds`.
- **Text messages:** `Subscriptions` rows with `channel = sms`, and a `notifySms` adapter.
  The free route is carrier email-to-SMS gateways, which are unreliable and being retired by some carriers.
  Twilio and similar services cost money, which runs against the no-paid-services decision.
- **Real auth** later removes the need for masked addresses and the copy to Chuck.

## Resolved decisions (Dec 6, 2026)

- **Sender:** the script owner's Gmail, shown as "Fight the Algorithm". The sender moves
  with the planned migration to a hosted platform (follow-on spec).
- **Weekly:** Monday at about 8am, script timezone.
- **Holiday season:** the digest adds a **New holiday picks** section.
- **Seeded subscribers** get a one-time welcome email.
- Cadence: weekly plus monthly. If both are due the same day, they go out as one email.
- The monthly email is **Chuck's note only**, with no automatic recap. A blank note means no email.
- The admin box always says whether the note goes out now or is saved for the next 1st.
- Addresses come in **both ways**: Chuck seeds the sheet, and people opt in and change their settings in the app.

## Open questions

None block the build.

- **Reply-To:** should replies go to Chuck? He'd need to give an address for the
  `NOTIFY_REPLY_TO` Script Property. Until then, replies go to the sender.

## Verification

**Mock mode (`/verify`), checked Dec 6, 2026:**
- [x] Opt in → pending, with a confirmation email in the mock outbox → the confirm link's
  button → confirmed, with the address masked.
- [x] Unsubscribe by token → unsubscribed; a bad token gets a clear error.
- [x] Claiming a seeded row by its address (case-insensitive) keeps it confirmed.
- [x] As admin, the note box says "Nothing saved, so no email goes out on Fri, Jan 1",
  then "Saved. Goes out Fri, Jan 1…"; Send now asks to confirm, mails every `monthly`
  subscriber plus a copy to the curator, clears the matching January note, and is then
  disabled for the month. With today set to Feb 1 before the run: "Save for this
  morning" / "Goes out this morning". Non-admins see no Monthly note link, and
  `getNote` refuses them. The holiday page shows neither link.
- [x] `ftaMockRunNotifications`: Monday Dec 7 sends the digest (Espresso new, Archangel
  leaving) and the seeded row's welcome in the same email; running it again, or on Tuesday,
  sends nothing; Monday Feb 1 sends one email combining note and digest.
- [x] Backend logic in a Node harness with stubbed Apps Script globals: the same cases,
  plus the holiday section in season only, an empty week sending nothing, and HTML escaping.
- [ ] Not exercised in the UI: Clear, and unchecking both boxes (the plan skips
  subscriptions with no kinds).

**Live:**
- [ ] `previewDigest()` arrives in the owner's inbox and looks right.
- [ ] After the first scheduled run, check its `Sends` row and the execution log.

## Rollout

1. Paste `Code.gs` + `Notify.gs` into the Apps Script project, run `setup()` (new tabs),
   run `installTriggers()`, approve the new **send email as you** permission, and deploy
   a new version.
2. Chuck seeds Subscriptions.
3. Run `previewDigest()`.
4. Merge the PR (the frontend deploys on push to `main`).
