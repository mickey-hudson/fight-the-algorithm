// Web app URL from deploying apps-script/Code.gs (see apps-script/README.md).
// Leave empty to run in local mock mode (data persisted to localStorage only).
export const APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbznimTA_Ej3TOELdYGmzxXXCOx-AkN0cXNNszAlmpfRVrsEMoxZGNjK9Lkd1n-1Q4P1/exec";

// Chuck curates the Spotify / Apple Music playlists; signing in as him unlocks
// the admin-only "in playlists" toggle on song cards. Identity is honor system,
// same as the rest of the app. Must match ADMIN_USER_ID in apps-script/Code.gs.
export const ADMIN_USER_IDS = [
  '70327eee-132f-4381-8aac-aaec1effa461',
  'seed-u1', // mock-mode Sam, so the admin UI is testable without a backend
];

// The curator's monthly note (specs/004) is off for now: the emails come from the
// site owner's address, not Chuck's, so only the weekly digest goes out. Off hides the
// "Monthly note" box and the monthly checkbox in Email updates. The code stays, ready
// to turn back on. Must match NOTIFY_MONTHLY_ENABLED in apps-script/Notify.gs.
export const MONTHLY_NOTE_ENABLED = false

// Email updates (specs/004) are in a trial: only these people
// see them in the app (DJ Chunk, the curator, and DJ Mildred). Set to null to show them to
// everyone. Frontend-only: the backend accepts anyone's requests either way.
export const NOTIFY_TESTER_IDS = [
  '70327eee-132f-4381-8aac-aaec1effa461', // DJ Chunk (curator)
  'd5cba64c-d2dd-435a-bdb2-da6a4dea2b83', // DJ Mildred
  'seed-u1', // mock-mode Sam (admin), so the trial UI is testable without a backend
  'seed-u2', // mock-mode Alex (non-admin)
];
