/**
 * Fight the Algorithm — Google Apps Script backend.
 *
 * Bound to a Google Sheet with these tabs (created by setup()):
 *   Users:          id | firstName | lastName | alias | createdAt
 *   Songs:          id | song | artist | genre | userId | notes | createdAt | inPlaylists | pushedAt
 *                   | appleId | artworkUrl | matchStatus | appleState
 *   ChristmasSongs: same columns as Songs (the holiday edition's suggestions)
 *   Comments:  id | songId | userId | text | createdAt | loaf | firstTimer
 *   Playlists: month | spotifyUrl | appleMusicUrl | appleLibraryId
 *   Subscriptions: id | userId | channel | address | status | token | kinds
 *                  | createdAt | confirmedAt | welcomedAt
 *   Notes:     month | text | updatedAt | sentAt
 *   Sends:     key | kind | sentAt | recipients | result
 *
 * Subscriptions / Notes / Sends are the email notifications (specs/004, code in
 * Notify.gs): who gets the weekly Active digest and the curator's monthly note,
 * the notes themselves, and a log of what went out. doGet never returns them:
 * addresses are personal and doGet is public. sendNotifications(), a daily
 * trigger set up by installTriggers(), does the sending.
 *
 * Comments.loaf / Comments.firstTimer are the L.O.A.F. ("Listener Obsessed,
 * Absolute Fire") and First Timer badges, set when the comment is posted.
 * Deliberately not scores: never counted, summed, or ranked. The columns sit
 * after createdAt so sheets from before the badges existed keep working —
 * old rows read as blank, which the app treats as false.
 *
 * A retired Meatloafs tab (id | songId | userId | createdAt) may still exist
 * from the old per-song vote feature. It is no longer read or written, but is
 * kept as an archive; migrateToUsers() still knows about it.
 *
 * Songs.inPlaylists tracks whether the playlist curator has copied the song
 * into the Spotify / Apple Music playlists. New songs get 'false'; rows from
 * before the column existed are blank, which the app treats as already added.
 * Only the curator (ADMIN_USER_ID) may change it, via the setInPlaylists
 * action.
 *
 * Songs.pushedAt is when the curator marked the song as added: set when
 * inPlaylists becomes 'true', cleared when it goes back to 'false'. The app's
 * rolling Active list shows songs for ACTIVE_DAYS from pushedAt. Blank on new
 * songs and on rows from before the column existed (so those are never on
 * Active); run backfillPushedAt() once to seed Active from recent songs.
 *
 * Songs.appleId / artworkUrl / matchStatus link a suggestion to the exact
 * Apple Music track the suggester picked in the app (specs/002). appleId is the
 * iTunes trackId (digits only), artworkUrl its artworkUrl100, and matchStatus
 * 'matched' or 'unmatched' ("Can't find it", or the search was down). All three
 * are blank on rows from before matching existed. addSong / editSong validate
 * them (see matchFields); editSong leaves them alone when the request carries
 * no matchStatus, so an older frontend's edit doesn't wipe a match.
 *
 * Songs.appleState / Playlists.appleLibraryId are the Apple Music push
 * (specs/003, client in AppleMusic.gs). When the curator marks a song added,
 * the backend adds it to the Apple playlists for its month and its year (createdAt,
 * script timezone; the year's is all-YYYY, specs/005), all, and active, found by each row's appleLibraryId (p.xxxx, the
 * library id, not the share link). Holiday songs (ChristmasSongs) go only on
 * their year's christmas-YYYY playlist (target 'holiday'), never month, year, all
 * or active. appleState is blank (not attempted: no
 * APPLE_MUSIC_USER_TOKEN, or not marked), 'pushed', 'manual' (no appleId, so the
 * curator adds it by hand), or 'failed:<targets>:<reason>' where <targets> are
 * the playlists still missing the song (month, year, all, active or holiday), so a
 * retry adds only those. Apple failing never stops the mark itself. rotateActive(), a daily
 * trigger set up by installTriggers(), removes songs from the Apple Active
 * playlist ACTIVE_DAYS after pushedAt, and retries failed pushes on both tabs.
 *
 * Songs, comments, and meatloafs reference their user by id, so renaming a
 * person (or changing their DJ alias) never orphans their rows. Sheets created
 * before Users existed hold plain names in those columns — run
 * migrateToUsers() once from the editor to convert them (see README.md).
 *
 * ChristmasSongs backs the holiday edition (/holiday/ in the app). Song
 * actions take an optional list: 'christmas' to target it instead of Songs;
 * anything else means Songs. New holiday songs are only accepted during the
 * holiday season: the day after US Thanksgiving through December 31.
 * Comments on holiday songs live in the shared Comments tab — song ids are
 * UUIDs, so they never collide.
 *
 * Playlists: one row per monthly playlist (month = YYYY-MM, e.g. 2026-07)
 * plus one row with month = all for the master playlist, one row per year for that
 * year's "All" playlist (month = all-YYYY, e.g. all-2026), one row with
 * month = active for the rolling Active playlist, and one row per
 * year for the holiday playlist (month = christmas-YYYY, e.g. christmas-2026). Leave a URL cell
 * blank if that platform has no playlist. The curator (ADMIN_USER_ID) sets
 * these from the app via the setPlaylistLinks action; editing the sheet
 * directly still works too.
 *
 * The columns holding typed text are formatted as plain text by setup() — see
 * TEXT_COLUMNS. Without that, Sheets parses on write and a song called "7/11"
 * is stored as a date, which the app then reads back as an ISO timestamp.
 *
 * Deployed as a web app (Execute as: Me, Access: Anyone). See README.md.
 */

var USERS_SHEET = 'Users';
var SONGS_SHEET = 'Songs';
var CHRISTMAS_SONGS_SHEET = 'ChristmasSongs';
var COMMENTS_SHEET = 'Comments';
var MEATLOAFS_SHEET = 'Meatloafs';
var PLAYLISTS_SHEET = 'Playlists';

var USERS_HEADERS = ['id', 'firstName', 'lastName', 'alias', 'createdAt'];
var SONGS_HEADERS = [
  'id', 'song', 'artist', 'genre', 'userId', 'notes', 'createdAt', 'inPlaylists', 'pushedAt',
  'appleId', 'artworkUrl', 'matchStatus', 'appleState',
];
var COMMENTS_HEADERS = ['id', 'songId', 'userId', 'text', 'createdAt', 'loaf', 'firstTimer'];
var PLAYLISTS_HEADERS = ['month', 'spotifyUrl', 'appleMusicUrl', 'appleLibraryId'];

var MAX_FIELD_LENGTH = 2000;

// Columns holding text people typed. Sheets parses anything parseable on write,
// so without an explicit plain-text format a song called "7/11" is stored as a
// date and read back as 2026-07-11T04:00:00.000Z. setup() formats these columns
// as text; re-run it after adding a tab or column.
var TEXT_COLUMNS = {};
TEXT_COLUMNS[USERS_SHEET] = ['firstName', 'lastName', 'alias'];
// appleId too: it's all digits, and as a number Sheets would drop it into
// scientific notation or round it.
TEXT_COLUMNS[SONGS_SHEET] = ['song', 'artist', 'genre', 'notes', 'appleId'];
TEXT_COLUMNS[CHRISTMAS_SONGS_SHEET] = ['song', 'artist', 'genre', 'notes', 'appleId'];
TEXT_COLUMNS[COMMENTS_SHEET] = ['text'];
TEXT_COLUMNS[PLAYLISTS_SHEET] = ['month'];
// Notify.gs's tabs. The names are spelled out because Notify.gs's globals
// (SUBSCRIPTIONS_SHEET, ...) may not be defined yet when this line runs.
TEXT_COLUMNS['Subscriptions'] = ['address', 'kinds'];
TEXT_COLUMNS['Notes'] = ['month', 'text'];
TEXT_COLUMNS['Sends'] = ['key'];

// Chuck — curates the Spotify / Apple Music playlists and sets the monthly
// playlist links. Identity is honor system like everywhere else; this just
// keeps the toggle/form off everyone else's cards.
var ADMIN_USER_ID = '70327eee-132f-4381-8aac-aaec1effa461';

// Days a song stays on the rolling Active list, counted from pushedAt. Must
// match ACTIVE_DAYS in src/months.js.
var ACTIVE_DAYS = 30;

// Playlists.month is YYYY-MM, the literal "all" for the master playlist,
// all-YYYY for the playlist of everything suggested that year (specs/005),
// "active" for the rolling Active playlist, or christmas-YYYY for that year's
// holiday playlist.
var MONTH_PATTERN = /^\d{4}-\d{2}$/;
var ALL_YEAR_PATTERN = /^all-\d{4}$/;
var CHRISTMAS_PLAYLIST_PATTERN = /^christmas-\d{4}$/;

/** Run this once from the editor to create the tabs with headers. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet(ss, USERS_SHEET, USERS_HEADERS);
  ensureSheet(ss, SONGS_SHEET, SONGS_HEADERS);
  ensureSheet(ss, CHRISTMAS_SONGS_SHEET, SONGS_HEADERS);
  ensureSheet(ss, COMMENTS_SHEET, COMMENTS_HEADERS);
  ensureSheet(ss, PLAYLISTS_SHEET, PLAYLISTS_HEADERS);
  ensureSheet(ss, SUBSCRIPTIONS_SHEET, SUBSCRIPTIONS_HEADERS);
  ensureSheet(ss, NOTES_SHEET, NOTES_HEADERS);
  ensureSheet(ss, SENDS_SHEET, SENDS_HEADERS);
}

function ensureSheet(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sheet.setFrozenRows(1);

  var textColumns = TEXT_COLUMNS[name] || [];
  for (var i = 0; i < textColumns.length; i++) {
    var col = headers.indexOf(textColumns[i]) + 1;
    // Row 2 down, so the bold header keeps its own formatting.
    if (col > 0) sheet.getRange(2, col, sheet.getMaxRows() - 1, 1).setNumberFormat('@');
  }
}

function doGet() {
  var data = {
    users: readAll(USERS_SHEET, USERS_HEADERS),
    songs: readAll(SONGS_SHEET, SONGS_HEADERS),
    christmasSongs: readAll(CHRISTMAS_SONGS_SHEET, SONGS_HEADERS),
    comments: readAll(COMMENTS_SHEET, COMMENTS_HEADERS),
    playlists: readAll(PLAYLISTS_SHEET, PLAYLISTS_HEADERS),
  };
  // The outcome of the last Apple call, from Script Properties (no request to
  // Apple). Nothing secret: just ok / expired / error and when.
  var status = appleConfigured() ? appleStatus() : null;
  if (status) data.apple = { state: status.state, at: status.at };
  return jsonResponse(data);
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonResponse({ error: 'Request body must be JSON' });
  }

  // These talk to Apple for seconds at a time, so instead of holding the lock for
  // the whole request they take it only around their own sheet reads and writes
  // (withSheetLock), and serialize the Apple work on a second lock (withAppleLock).
  switch (body.action) {
    case 'setInPlaylists':
      return jsonResponse(setInPlaylists(body));
    case 'retryApple':
      return jsonResponse(retryApple(body));
    case 'listApplePlaylists':
      return jsonResponse(listApplePlaylists(body));
    // These send email, so they too take the lock only around their sheet work.
    case 'setMySubscription':
      return jsonResponse(setMySubscription(body));
    case 'sendNoteNow':
      return jsonResponse(sendNoteNow(body));
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    switch (body.action) {
      case 'addUser':
        return jsonResponse(addUser(body));
      case 'editUser':
        return jsonResponse(editUser(body));
      case 'addSong':
        return jsonResponse(addSong(body));
      case 'addComment':
        return jsonResponse(addComment(body));
      case 'editSong':
        return jsonResponse(editSong(body));
      case 'deleteSong':
        return jsonResponse(deleteSong(body));
      case 'editComment':
        return jsonResponse(editComment(body));
      case 'deleteComment':
        return jsonResponse(deleteComment(body));
      case 'setPlaylistLinks':
        return jsonResponse(setPlaylistLinks(body));
      case 'importLegacy':
        return jsonResponse(importLegacy(body));
      case 'getMySubscription':
        return jsonResponse(getMySubscription(body));
      case 'confirmSubscription':
        return jsonResponse(confirmSubscription(body));
      case 'unsubscribe':
        return jsonResponse(unsubscribe(body));
      case 'getNote':
        return jsonResponse(getNote(body));
      case 'saveNote':
        return jsonResponse(saveNote(body));
      default:
        return jsonResponse({ error: 'Unknown action: ' + body.action });
    }
  } finally {
    lock.releaseLock();
  }
}

function addUser(body) {
  var missing = requireFields(body, ['firstName', 'alias']);
  if (missing) return missing;

  var taken = findUserByAlias(body.alias, null);
  if (taken) return { error: 'That DJ alias is already taken' };

  var record = {
    id: Utilities.getUuid(),
    firstName: clean(body.firstName),
    lastName: clean(body.lastName),
    alias: clean(body.alias),
    createdAt: new Date().toISOString(),
  };
  appendRecord(USERS_SHEET, USERS_HEADERS, record);
  return { user: record };
}

function editUser(body) {
  var missing = requireFields(body, ['id', 'firstName', 'alias']);
  if (missing) return missing;

  var found = findRowById(USERS_SHEET, USERS_HEADERS, body.id);
  if (!found) return { error: 'User not found' };

  var taken = findUserByAlias(body.alias, body.id);
  if (taken) return { error: 'That DJ alias is already taken' };

  var record = found.record;
  record.firstName = clean(body.firstName);
  record.lastName = clean(body.lastName);
  record.alias = clean(body.alias);
  writeRecord(found, USERS_HEADERS, record);
  return { user: record };
}

function findUserByAlias(alias, excludeId) {
  var wanted = clean(alias).toLowerCase();
  var users = readAll(USERS_SHEET, USERS_HEADERS);
  for (var i = 0; i < users.length; i++) {
    if (users[i].id !== excludeId && users[i].alias.toLowerCase() === wanted) {
      return users[i];
    }
  }
  return null;
}

function userExists(id) {
  return findRowById(USERS_SHEET, USERS_HEADERS, clean(id)) !== null;
}

// Whitelist: only 'christmas' selects the holiday tab; anything else is Songs.
function songsSheetFor(body) {
  return clean(body.list) === 'christmas' ? CHRISTMAS_SONGS_SHEET : SONGS_SHEET;
}

// Day after US Thanksgiving (fourth Thursday of November) through Dec 31, in
// the script's timezone. Must match holidaySeasonStart() in src/months.js.
function isHolidaySeason() {
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var year = Number(today.slice(0, 4));
  var nov1 = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  var thanksgiving = 1 + ((4 - nov1 + 7) % 7) + 21;
  var start = year + '-11-' + (thanksgiving + 1);
  return today >= start;
}

function addSong(body) {
  var missing = requireFields(body, ['song', 'artist', 'userId']);
  if (missing) return missing;
  if (!userExists(body.userId)) return { error: 'Unknown user' };
  var sheetName = songsSheetFor(body);
  if (sheetName === CHRISTMAS_SONGS_SHEET && !isHolidaySeason()) {
    return { error: 'Holiday suggestions open the day after Thanksgiving' };
  }

  var record = {
    id: Utilities.getUuid(),
    song: clean(body.song),
    artist: clean(body.artist),
    genre: clean(body.genre),
    userId: clean(body.userId),
    notes: clean(body.notes),
    createdAt: new Date().toISOString(),
    inPlaylists: 'false',
    pushedAt: '',
  };
  var match = matchFields(body);
  record.appleId = match.appleId;
  record.artworkUrl = match.artworkUrl;
  record.matchStatus = match.matchStatus;
  appendRecord(sheetName, SONGS_HEADERS, record);
  return { song: record };
}

// The Apple Music match fields from a request, validated: anything malformed is
// stored blank, and 'matched' without a valid appleId becomes 'unmatched'. A
// request with no matchStatus (an older frontend) gives all blanks.
function matchFields(body) {
  var appleId = clean(body.appleId);
  var artworkUrl = clean(body.artworkUrl);
  var matchStatus = clean(body.matchStatus);
  if (!/^\d+$/.test(appleId)) appleId = '';
  if (artworkUrl.indexOf('https://') !== 0) artworkUrl = '';
  if (matchStatus !== 'matched' && matchStatus !== 'unmatched') matchStatus = '';
  if (matchStatus === 'matched' && !appleId) matchStatus = 'unmatched';
  // Only a match carries an id and artwork.
  if (matchStatus !== 'matched') {
    appleId = '';
    artworkUrl = '';
  }
  return { appleId: appleId, artworkUrl: artworkUrl, matchStatus: matchStatus };
}

function setInPlaylists(body) {
  var missing = requireFields(body, ['id', 'requester']);
  if (missing) return missing;
  if (clean(body.requester) !== ADMIN_USER_ID) {
    return { error: 'Only the playlist curator can do that' };
  }

  var sheetName = songsSheetFor(body);
  var marking = clean(body.inPlaylists) === 'true';
  // Nothing touches Apple without a token: then this is exactly spec 001.
  var apple = appleConfigured();

  // The spec 001 update comes first and is written whatever Apple does next.
  var result = withSheetLock(function () {
    var found = findRowById(sheetName, SONGS_HEADERS, body.id);
    if (!found) return { error: 'Song not found' };
    var record = found.record;
    record.inPlaylists = marking ? 'true' : 'false';
    // Marking added starts the song's time on Active (a repeat click keeps the
    // original stamp); unmarking undoes a mis-click, and re-marking starts fresh.
    if (marking) {
      if (!record.pushedAt) record.pushedAt = new Date().toISOString();
    } else {
      record.pushedAt = '';
      // With Apple, appleUnpush reads appleState to know what to remove, then clears it.
      if (!apple) record.appleState = '';
    }
    writeRecord(found, SONGS_HEADERS, record);
    return { song: record };
  });
  if (result.error || !apple) return result;

  if (marking) {
    // A state already set means this is a repeat click: it's been handled.
    return result.song.appleState ? result : applePush(sheetName, body.id, appleTargetsFor(sheetName));
  }
  return appleUnpush(sheetName, body.id);
}

// ---------------------------------------------------------------- Apple Music (specs/003)

// The playlists a song goes on. 'month' is the playlist of the song's createdAt
// month (script timezone), 'year' the all-YYYY playlist of its createdAt year
// (specs/005), 'holiday' the christmas-YYYY playlist of that year; the others are
// the Playlists rows of the same name.
var APPLE_TARGETS = ['month', 'year', 'all', 'active'];
var APPLE_HOLIDAY_TARGETS = ['holiday'];

// Holiday songs go on their year's holiday playlist only (specs/003).
function appleTargetsFor(sheetName) {
  return sheetName === CHRISTMAS_SONGS_SHEET ? APPLE_HOLIDAY_TARGETS : APPLE_TARGETS;
}

/** Admin: push a song in failed:<targets>:<reason> state to those targets only. */
function retryApple(body) {
  var missing = requireFields(body, ['id', 'requester']);
  if (missing) return missing;
  if (clean(body.requester) !== ADMIN_USER_ID) {
    return { error: 'Only the playlist curator can do that' };
  }
  if (!appleConfigured()) return { error: 'No Apple Music token in Script Properties' };

  var sheetName = songsSheetFor(body);
  var found = findRowById(sheetName, SONGS_HEADERS, clean(body.id));
  if (!found) return { error: 'Song not found' };
  var targets = appleFailedTargets(found.record.appleState, sheetName);
  if (!targets) return { song: found.record }; // nothing to retry
  return applePush(sheetName, found.record.id, targets);
}

/** Admin: the Apple playlists the app can write to, for the playlist picker. */
function listApplePlaylists(body) {
  var missing = requireFields(body, ['requester']);
  if (missing) return missing;
  if (clean(body.requester) !== ADMIN_USER_ID) {
    return { error: 'Only the playlist curator can do that' };
  }
  if (!appleConfigured()) return { error: 'No Apple Music token in Script Properties' };
  var res = appleListEditablePlaylists();
  if (!res.ok) return { error: 'Apple Music: ' + res.reason };
  return { playlists: res.playlists };
}

// Adds the song (on sheetName: Songs or ChristmasSongs) to the given targets and
// records appleState. Returns { song }.
function applePush(sheetName, songId, targets) {
  return withAppleLock(
    function () {
      return applePushLocked(sheetName, songId, targets);
    },
    function () {
      return appleSaveState(sheetName, songId, appleFailedState(targets, 'Busy, try again'));
    }
  );
}

// applePush for a caller that already holds the Apple lock.
function applePushLocked(sheetName, songId, targets) {
  var found = findRowById(sheetName, SONGS_HEADERS, songId);
  if (!found) return { error: 'Song not found' };
  var song = found.record;
  if (song.inPlaylists !== 'true') return { song: song }; // unmarked while waiting

  if (!/^\d+$/.test(song.appleId)) return appleSaveState(sheetName, songId, 'manual');

  var stillMissing = [];
  var reason = '';
  // Playlist id → its add's result, so two rows pointing at the same Apple playlist
  // (e.g. all and all-2026) don't put the song on it twice.
  var addedTo = {};
  targets.forEach(function (target) {
    // A dead token fails every target, slowly (each try re-fetches the web token).
    if (/^HTTP 40[13]$/.test(reason)) return stillMissing.push(target);
    var playlist = appleTargetPlaylist(target, song, true);
    var added = playlist;
    if (playlist.ok) {
      added = addedTo[playlist.id] || appleAddTrack(playlist.id, song.appleId, playlist.isNew);
      addedTo[playlist.id] = added;
    }
    if (!added.ok) {
      stillMissing.push(target);
      if (!reason) reason = added.reason;
    }
  });
  return appleSaveState(sheetName, songId, stillMissing.length ? appleFailedState(stillMissing, reason) : 'pushed');
}

// After an unmark: takes the song off every target it was pushed to (best
// effort, failures ignored), then clears appleState. Returns { song }.
function appleUnpush(sheetName, songId) {
  return withAppleLock(
    function () {
      var found = findRowById(sheetName, SONGS_HEADERS, songId);
      if (!found) return { error: 'Song not found' };
      var song = found.record;
      if (song.inPlaylists === 'true') return { song: song }; // re-marked while waiting
      var state = song.appleState;
      if ((state === 'pushed' || appleFailedTargets(state, sheetName)) && /^\d+$/.test(song.appleId)) {
        appleTargetsFor(sheetName).forEach(function (target) {
          var playlist = appleTargetPlaylist(target, song, false);
          if (playlist.ok) appleRemoveTrack(playlist.id, song.appleId);
        });
      }
      return appleSaveState(sheetName, songId, '');
    },
    function () {
      return appleSaveState(sheetName, songId, '');
    }
  );
}

// { ok, id, isNew } for a target's Apple playlist, or { ok: false, reason }.
// With create, a month or year with no appleLibraryId gets a new "FTA <Mon YYYY>"
// or "FTA All <YYYY>" playlist, saved to its Playlists row (created with blank
// links if missing).
// all, active and holiday playlists are never created: the curator picks those.
function appleTargetPlaylist(target, song, create) {
  var tz = Session.getScriptTimeZone();
  var created = new Date(song.createdAt);
  var key =
    target === 'month' ? Utilities.formatDate(created, tz, 'yyyy-MM')
    : target === 'year' ? 'all-' + Utilities.formatDate(created, tz, 'yyyy')
    : target === 'holiday' ? 'christmas-' + Utilities.formatDate(created, tz, 'yyyy')
    : target;
  var row = findPlaylistRow(key);
  if (row && row.record.appleLibraryId) return { ok: true, id: row.record.appleLibraryId, isNew: false };
  if (!create || (target !== 'month' && target !== 'year')) return { ok: false, reason: 'No Apple playlist set for ' + key };

  var made = appleCreatePlaylist(target === 'year'
    ? 'FTA All ' + Utilities.formatDate(created, tz, 'yyyy')
    : 'FTA ' + Utilities.formatDate(created, tz, 'MMM yyyy'));
  if (!made.ok) return made;
  withSheetLock(function () {
    var current = findPlaylistRow(key);
    if (current) {
      current.record.month = key; // the cell may have been read back as a Date
      current.record.appleLibraryId = made.id;
      writeRecord(current, PLAYLISTS_HEADERS, current.record);
    } else {
      appendRecord(PLAYLISTS_SHEET, PLAYLISTS_HEADERS, {
        month: key, spotifyUrl: '', appleMusicUrl: '', appleLibraryId: made.id,
      });
    }
  });
  return { ok: true, id: made.id, isNew: true };
}

// Writes appleState on a song (re-read under the sheet lock). Returns { song }.
function appleSaveState(sheetName, songId, state) {
  return withSheetLock(function () {
    var found = findRowById(sheetName, SONGS_HEADERS, songId);
    if (!found) return { error: 'Song not found' };
    found.record.appleState = state;
    writeRecord(found, SONGS_HEADERS, found.record);
    return { song: found.record };
  });
}

function appleFailedState(targets, reason) {
  // Colons separate the parts, so keep them out of the reason.
  return 'failed:' + targets.join(',') + ':' + String(reason || 'unknown').replace(/:/g, ' -').slice(0, 120);
}

// The targets still missing a song in failed:<targets>:<reason> state, or null.
// Only targets valid for the song's tab count, so a holiday song never retries
// onto month, year, all or active.
function appleFailedTargets(state, sheetName) {
  var m = /^failed:([a-z,]+):/.exec(String(state || ''));
  if (!m) return null;
  var valid = appleTargetsFor(sheetName);
  var targets = m[1].split(',').filter(function (t) { return valid.indexOf(t) !== -1; });
  return targets.length ? targets : null;
}

/**
 * Daily (see installTriggers): takes songs off the Apple Active playlist once
 * they've been on Active for ACTIVE_DAYS (they stay on their month, year and all), then
 * retries every failed push. Only removes tracks whose catalog id belongs to an
 * app song that's no longer on Active, so anything Chuck added by hand stays.
 * Holiday songs are never on Active; their failed pushes are retried too.
 * Running it twice is harmless.
 */
function rotateActive() {
  if (!appleConfigured()) {
    Logger.log('rotateActive: no APPLE_MUSIC_USER_TOKEN; skipped');
    return;
  }
  var summary = withAppleLock(
    function () {
      var parts = [];
      var cutoff = Date.now() - ACTIVE_DAYS * 24 * 60 * 60 * 1000;
      var songs = readAll(SONGS_SHEET, SONGS_HEADERS);

      var active = findPlaylistRow('active');
      var activeId = active && active.record.appleLibraryId;
      if (!activeId) {
        parts.push('no Apple playlist set for active');
      } else {
        // appleId → still on Active? (true if any song with that id is)
        var onActive = {};
        songs.forEach(function (s) {
          if (!/^\d+$/.test(s.appleId)) return;
          var on = !!s.pushedAt && new Date(s.pushedAt).getTime() >= cutoff;
          onActive[s.appleId] = onActive[s.appleId] || on;
        });
        var read = appleReadTracks(activeId);
        if (!read.ok) {
          parts.push('could not read Active (' + read.reason + ')');
        } else {
          var removed = 0, kept = 0, untouched = 0, errors = 0, done = {};
          read.tracks.forEach(function (t) {
            if (!t.catalogId || !(t.catalogId in onActive)) return untouched++;
            if (onActive[t.catalogId]) return kept++;
            if (done[t.catalogId]) return; // mode=all already took its duplicates
            done[t.catalogId] = true;
            if (appleRemoveEntry(activeId, t.entryId).ok) removed++;
            else errors++;
          });
          parts.push('Active: removed ' + removed + ', kept ' + kept + ', left ' + untouched +
            ' not from the app' + (errors ? ', ' + errors + ' removal(s) failed' : ''));
        }
      }

      var retried = 0, fixed = 0;
      [SONGS_SHEET, CHRISTMAS_SONGS_SHEET].forEach(function (sheetName) {
        var list = sheetName === SONGS_SHEET ? songs : readAll(sheetName, SONGS_HEADERS);
        list.forEach(function (s) {
          var targets = appleFailedTargets(s.appleState, sheetName);
          if (!targets || s.inPlaylists !== 'true') return;
          retried++;
          var res = applePushLocked(sheetName, s.id, targets);
          if (res.song && res.song.appleState === 'pushed') fixed++;
        });
      });
      parts.push('retried ' + retried + ' failed push(es), ' + fixed + ' now pushed');
      return parts.join('; ');
    },
    function () {
      return 'skipped: another Apple update was running';
    }
  );
  Logger.log('rotateActive: %s', summary);
}

/**
 * Run once from the editor: creates the daily rotateActive (about 5am) and
 * sendNotifications (about 8am, Notify.gs) triggers if they're missing.
 */
function installTriggers() {
  installDailyTrigger('rotateActive', 5);
  installDailyTrigger('sendNotifications', NOTIFY_TRIGGER_HOUR);
}

function installDailyTrigger(handler, hour) {
  var exists = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === handler;
  });
  if (!exists) ScriptApp.newTrigger(handler).timeBased().everyDays(1).atHour(hour).create();
  Logger.log(exists
    ? handler + ' trigger already installed'
    : 'Installed a daily ' + handler + ' trigger (around ' + hour + ':00)');
}

// Runs fn holding the script lock, which guards every sheet write (doPost takes
// the same lock for the other actions). Held only briefly, never across Apple calls.
function withSheetLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// Runs fn holding a second lock (the document lock) that serializes Apple work,
// so a double click can't add a song twice while sheet writes carry on. If it
// can't get the lock within 30 s, runs onBusy instead.
function withAppleLock(fn, onBusy) {
  var lock = LockService.getDocumentLock();
  if (!lock || !lock.tryLock(30000)) return onBusy();
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function setPlaylistLinks(body) {
  var missing = requireFields(body, ['month', 'requester']);
  if (missing) return missing;
  if (clean(body.requester) !== ADMIN_USER_ID) {
    return { error: 'Only the playlist curator can do that' };
  }

  var month = clean(body.month);
  if (
    month !== 'all' &&
    month !== 'active' &&
    !MONTH_PATTERN.test(month) &&
    !ALL_YEAR_PATTERN.test(month) &&
    !CHRISTMAS_PLAYLIST_PATTERN.test(month)
  ) {
    return { error: 'Month must be "all", "active", YYYY-MM, all-YYYY, or christmas-YYYY' };
  }

  // An older frontend doesn't send appleLibraryId: keep the stored one then.
  var hasAppleId = body.appleLibraryId !== undefined && body.appleLibraryId !== null;
  var appleLibraryId = clean(body.appleLibraryId);
  if (hasAppleId && appleLibraryId && !/^p\.[A-Za-z0-9]+$/.test(appleLibraryId)) {
    return { error: 'Apple playlist id must look like p.xxxx' };
  }

  var found = findPlaylistRow(month);
  var record = {
    month: month,
    spotifyUrl: clean(body.spotifyUrl),
    appleMusicUrl: clean(body.appleMusicUrl),
    appleLibraryId: hasAppleId ? appleLibraryId : found ? found.record.appleLibraryId : '',
  };

  if (found) {
    writeRecord(found, PLAYLISTS_HEADERS, record);
  } else {
    appendRecord(PLAYLISTS_SHEET, PLAYLISTS_HEADERS, record);
  }
  return { playlist: record };
}

// Matches by month like findRowById, but tolerates a month cell Sheets parsed
// into a real Date before the column was formatted as plain text — otherwise
// editing such a row from the app would append a duplicate instead of fixing it.
function findPlaylistRow(month) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PLAYLISTS_SHEET);
  if (!sheet) return null;
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (normalizeMonthCell(values[r][0]) === month) {
      return { sheet: sheet, rowIndex: r + 1, record: rowToRecord(values[r], PLAYLISTS_HEADERS) };
    }
  }
  return null;
}

function normalizeMonthCell(value) {
  if (value instanceof Date) {
    var m = String(value.getMonth() + 1);
    if (m.length < 2) m = '0' + m;
    return value.getFullYear() + '-' + m;
  }
  return String(value || '').trim();
}

function addComment(body) {
  var missing = requireFields(body, ['songId', 'userId', 'text']);
  if (missing) return missing;
  if (!userExists(body.userId)) return { error: 'Unknown user' };

  var record = {
    id: Utilities.getUuid(),
    songId: clean(body.songId),
    userId: clean(body.userId),
    text: clean(body.text),
    createdAt: new Date().toISOString(),
    loaf: clean(body.loaf) === 'true' ? 'true' : 'false',
    firstTimer: clean(body.firstTimer) === 'true' ? 'true' : 'false',
  };
  appendRecord(COMMENTS_SHEET, COMMENTS_HEADERS, record);
  return { comment: record };
}

function editSong(body) {
  var missing = requireFields(body, ['id', 'requester', 'song', 'artist']);
  if (missing) return missing;

  var found = findRowById(songsSheetFor(body), SONGS_HEADERS, body.id);
  if (!found) return { error: 'Song not found' };
  if (found.record.userId !== clean(body.requester)) {
    return { error: 'Only the person who suggested a song can edit it' };
  }

  var record = found.record;
  record.song = clean(body.song);
  record.artist = clean(body.artist);
  record.genre = clean(body.genre);
  record.notes = clean(body.notes);
  if (clean(body.matchStatus)) {
    var match = matchFields(body);
    record.appleId = match.appleId;
    record.artworkUrl = match.artworkUrl;
    record.matchStatus = match.matchStatus;
  }
  writeRecord(found, SONGS_HEADERS, record);
  return { song: record };
}

function deleteSong(body) {
  var missing = requireFields(body, ['id', 'requester']);
  if (missing) return missing;

  var found = findRowById(songsSheetFor(body), SONGS_HEADERS, body.id);
  if (!found) return { error: 'Song not found' };
  if (found.record.userId !== clean(body.requester)) {
    return { error: 'Only the person who suggested a song can delete it' };
  }

  found.sheet.deleteRow(found.rowIndex);
  deleteRowsBySongId(COMMENTS_SHEET, body.id);
  return { ok: true, deletedId: body.id };
}

function editComment(body) {
  var missing = requireFields(body, ['id', 'requester', 'text']);
  if (missing) return missing;

  var found = findRowById(COMMENTS_SHEET, COMMENTS_HEADERS, body.id);
  if (!found) return { error: 'Comment not found' };
  if (found.record.userId !== clean(body.requester)) {
    return { error: 'Only the person who wrote a comment can edit it' };
  }

  var record = found.record;
  record.text = clean(body.text);
  writeRecord(found, COMMENTS_HEADERS, record);
  return { comment: record };
}

function deleteComment(body) {
  var missing = requireFields(body, ['id', 'requester']);
  if (missing) return missing;

  var found = findRowById(COMMENTS_SHEET, COMMENTS_HEADERS, body.id);
  if (!found) return { error: 'Comment not found' };
  if (found.record.userId !== clean(body.requester)) {
    return { error: 'Only the person who wrote a comment can delete it' };
  }

  found.sheet.deleteRow(found.rowIndex);
  return { ok: true, deletedId: body.id };
}

function deleteRowsBySongId(sheetName, songId) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return;
  var values = sheet.getDataRange().getValues();
  // Bottom-up so earlier deletions don't shift the rows still to check.
  for (var r = values.length - 1; r >= 1; r--) {
    if (String(values[r][1]) === songId) {
      sheet.deleteRow(r + 1);
    }
  }
}

function findRowById(sheetName, headers, id) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return null;
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0]) === id) {
      return { sheet: sheet, rowIndex: r + 1, record: rowToRecord(values[r], headers) };
    }
  }
  return null;
}

function writeRecord(found, headers, record) {
  found.sheet
    .getRange(found.rowIndex, 1, 1, headers.length)
    .setValues([headers.map(function (h) { return record[h]; })]);
}

function requireFields(body, fields) {
  for (var i = 0; i < fields.length; i++) {
    if (!clean(body[fields[i]])) {
      return { error: 'Missing required field: ' + fields[i] };
    }
  }
  return null;
}

function clean(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim().slice(0, MAX_FIELD_LENGTH);
}

function appendRecord(sheetName, headers, record) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error('Sheet "' + sheetName + '" not found — run setup() first');
  sheet.appendRow(headers.map(function (h) { return record[h]; }));
}

function readAll(sheetName, headers) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var records = [];
  for (var r = 1; r < values.length; r++) {
    var record = rowToRecord(values[r], headers);
    // Skip blank rows: the first column (id, or month for Playlists) is required.
    if (record[headers[0]]) records.push(record);
  }
  return records;
}

function rowToRecord(row, headers) {
  var record = {};
  for (var c = 0; c < headers.length; c++) {
    // Columns added after the sheet was created may not exist yet on old
    // sheets; read them as blank until setup() is re-run.
    var cell = c < row.length ? row[c] : '';
    record[headers[c]] = cell instanceof Date ? cell.toISOString() : String(cell);
  }
  return record;
}

/**
 * Bulk append for the one-time legacy CSV import (scripts/migrate-legacy.mjs).
 * Append-only and idempotent: records whose id already exists are skipped, so
 * the script can be re-run safely. Records arrive with their own ids and
 * historical createdAt values (that's the point — the app's month crates come
 * from createdAt). All userIds must exist in the Users tab.
 */
function importLegacy(body) {
  var result = {
    songs: appendLegacyRecords(SONGS_SHEET, SONGS_HEADERS, body.songs || []),
    comments: appendLegacyRecords(COMMENTS_SHEET, COMMENTS_HEADERS, body.comments || []),
  };
  return result;
}

function appendLegacyRecords(sheetName, headers, records) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error('Sheet "' + sheetName + '" not found — run setup() first');

  var existingIds = {};
  readAll(sheetName, headers).forEach(function (r) {
    existingIds[r.id] = true;
  });
  var userIds = {};
  readAll(USERS_SHEET, USERS_HEADERS).forEach(function (u) {
    userIds[u.id] = true;
  });

  var rows = [];
  var skipped = 0;
  var errors = [];
  records.forEach(function (record) {
    if (!record.id || existingIds[record.id]) {
      skipped++;
      return;
    }
    if (!userIds[record.userId]) {
      errors.push('Unknown userId for record ' + record.id);
      return;
    }
    rows.push(headers.map(function (h) { return clean(record[h]); }));
    existingIds[record.id] = true;
  });

  if (rows.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  }
  return { imported: rows.length, skipped: skipped, errors: errors };
}

/**
 * One-time migration for sheets that predate the Users tab, where songs,
 * comments, and meatloafs held plain names instead of user ids.
 *
 * Run from the editor AFTER setup(). Optionally pre-create Users rows with
 * real names/aliases first — existing names are matched (case-insensitively)
 * against firstName, alias, and "firstName lastName"; anything unmatched gets
 * an user created with firstName = alias = the old name (people can fix
 * their profile in the app afterwards). Safe to re-run: cells that already
 * hold an user id are left alone.
 */
function migrateToUsers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var users = readAll(USERS_SHEET, USERS_HEADERS);
  var userIds = {};
  var idByName = {};

  function index(user) {
    userIds[user.id] = true;
    idByName[user.firstName.toLowerCase()] = user.id;
    idByName[user.alias.toLowerCase()] = user.id;
    var full = (user.firstName + ' ' + user.lastName).trim().toLowerCase();
    idByName[full] = user.id;
  }
  users.forEach(index);

  // sheet name → 1-based column that holds the user reference
  var targets = [
    [SONGS_SHEET, 5],
    [COMMENTS_SHEET, 3],
    [MEATLOAFS_SHEET, 3],
  ];

  targets.forEach(function (target) {
    var sheet = ss.getSheetByName(target[0]);
    if (!sheet) return;
    var col = target[1];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return;
    var range = sheet.getRange(2, col, lastRow - 1, 1);
    var values = range.getValues();
    for (var r = 0; r < values.length; r++) {
      var value = String(values[r][0]).trim();
      if (!value || userIds[value]) continue; // blank or already migrated
      var key = value.toLowerCase();
      var id = idByName[key];
      if (!id) {
        var record = {
          id: Utilities.getUuid(),
          firstName: value,
          lastName: '',
          alias: value,
          createdAt: new Date().toISOString(),
        };
        appendRecord(USERS_SHEET, USERS_HEADERS, record);
        index(record);
        id = record.id;
      }
      values[r][0] = id;
    }
    range.setValues(values);
  });
}

/**
 * One-time backfill so the Active list isn't empty on launch. Run from the
 * editor after re-running setup() (which adds the pushedAt header). For songs
 * marked 'true' that were created in the last ACTIVE_DAYS days and have no
 * pushedAt, sets pushedAt = createdAt. Older songs and legacy blank rows stay
 * off Active. Safe to re-run: songs that already have a pushedAt are skipped.
 */
function backfillPushedAt() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SONGS_SHEET);
  var header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  if (header.indexOf('pushedAt') === -1) throw new Error('No pushedAt column — run setup() first');

  var cutoff = Date.now() - ACTIVE_DAYS * 24 * 60 * 60 * 1000;
  var values = sheet.getDataRange().getValues();
  var updated = 0;
  for (var r = 1; r < values.length; r++) {
    var record = rowToRecord(values[r], SONGS_HEADERS);
    if (!record.id || record.pushedAt || record.inPlaylists !== 'true') continue;
    var created = new Date(record.createdAt).getTime();
    if (isNaN(created) || created < cutoff) continue;
    record.pushedAt = record.createdAt;
    writeRecord({ sheet: sheet, rowIndex: r + 1 }, SONGS_HEADERS, record);
    updated++;
  }
  Logger.log('backfillPushedAt: set pushedAt on %s song(s)', String(updated));
}

/**
 * One-time Apple catch-up (specs/003) for songs marked before the Apple push went
 * live: they're on the app's Active list (pushedAt within ACTIVE_DAYS) with a
 * blank appleState, so they never reached the Apple playlists the app manages.
 * For each, adds it to its month, year, all and active playlists where it isn't
 * already (the curator added some by hand, and Apple allows duplicates), then
 * sets appleState. pushedAt is never touched, so each song still rolls off
 * Active on its original date (rotateActive does that on Apple too).
 *
 * - No appleId: appleState = manual.
 * - A target with no Apple playlist set in the app: the song is left blank and
 *   reported (marking it failed would make the daily retry create a new month
 *   playlist). Set the playlist, then run this again.
 * - An add that fails: failed:<targets>:<reason>, which the daily job retries.
 *
 * Run backfillApplePushDryRun first: it logs what would change and writes
 * nothing. Safe to re-run: only songs with a blank appleState are looked at.
 */
function backfillApplePushDryRun() {
  backfillApplePushRun(true);
}

function backfillApplePush() {
  backfillApplePushRun(false);
}

function backfillApplePushRun(dryRun) {
  var tag = dryRun ? 'backfillApplePush (dry run)' : 'backfillApplePush';
  if (!appleConfigured()) {
    Logger.log('%s: no APPLE_MUSIC_USER_TOKEN; nothing to do', tag);
    return;
  }
  var summary = withAppleLock(
    function () {
      var cutoff = Date.now() - ACTIVE_DAYS * 24 * 60 * 60 * 1000;
      var candidates = readAll(SONGS_SHEET, SONGS_HEADERS).filter(function (s) {
        var pushed = new Date(s.pushedAt).getTime();
        return s.inPlaylists === 'true' && !s.appleState && !isNaN(pushed) && pushed >= cutoff;
      });

      var tracksByPlaylist = {}; // playlist id → { catalogId: true }, read once each
      function onPlaylist(playlistId, appleId) {
        if (!tracksByPlaylist[playlistId]) {
          var read = appleReadTracks(playlistId);
          if (!read.ok) return read;
          var ids = {};
          read.tracks.forEach(function (t) { if (t.catalogId) ids[t.catalogId] = true; });
          tracksByPlaylist[playlistId] = ids;
        }
        return { ok: true, present: !!tracksByPlaylist[playlistId][appleId] };
      }

      var counts = { pushed: 0, manual: 0, failed: 0, blank: 0, added: 0 };
      candidates.forEach(function (song) {
        var label = '"' + song.song + '" by ' + song.artist + ' (pushedAt ' + song.pushedAt + ')';
        if (!/^\d+$/.test(song.appleId)) {
          counts.manual++;
          Logger.log('%s: %s: no appleId → manual', tag, label);
          if (!dryRun) appleSaveState(SONGS_SHEET, song.id, 'manual');
          return;
        }

        var added = [], already = [], unset = [], failed = [], reason = '';
        APPLE_TARGETS.forEach(function (target) {
          var playlist = appleTargetPlaylist(target, song, false);
          if (!playlist.ok) return unset.push(target);
          var check = onPlaylist(playlist.id, song.appleId);
          if (!check.ok) {
            failed.push(target);
            if (!reason) reason = check.reason;
            return;
          }
          if (check.present) return already.push(target);
          if (!dryRun) {
            var res = appleAddTrack(playlist.id, song.appleId, false);
            if (!res.ok) {
              failed.push(target);
              if (!reason) reason = res.reason;
              return;
            }
            tracksByPlaylist[playlist.id][song.appleId] = true;
          }
          added.push(target);
        });
        counts.added += added.length;

        var state = unset.length ? '' : failed.length ? appleFailedState(failed, reason) : 'pushed';
        if (unset.length) counts.blank++;
        else if (failed.length) counts.failed++;
        else counts.pushed++;
        Logger.log('%s: %s: %s%s%s%s → %s', tag, label,
          added.length ? (dryRun ? 'would add to ' : 'added to ') + added.join(',') + '; ' : '',
          already.length ? 'already on ' + already.join(',') + '; ' : '',
          unset.length ? 'NO PLAYLIST SET for ' + unset.join(',') + '; ' : '',
          failed.length ? 'failed ' + failed.join(',') + ' (' + reason + '); ' : '',
          state || 'left blank');
        if (!dryRun && state) appleSaveState(SONGS_SHEET, song.id, state);
      });

      return candidates.length + ' song(s): ' + counts.pushed + ' pushed, ' + counts.manual +
        ' manual, ' + counts.failed + ' failed, ' + counts.blank + ' left blank; ' +
        counts.added + ' playlist add(s)' + (dryRun ? ' would be made' : '');
    },
    function () {
      return 'skipped: another Apple update was running';
    }
  );
  Logger.log('%s: %s', tag, summary);
}

/**
 * One-time (specs/005): fills the All 2026 Apple playlist by copying the master
 * (all) playlist's tracks. It copies instead of pushing the Songs rows because
 * most 2026 songs have no appleId; every song in the app so far is from 2026, so
 * the master playlist is the 2026 list. Tracks that belong only to songs from
 * another year are skipped, in case this runs after January 1.
 *
 * Uses the playlist picked for all-2026 in the app, or creates "FTA All 2026".
 * Never changes the master playlist or any Songs row. Run seedAll2026DryRun
 * first: it logs what would be copied and writes nothing. Only adds what's
 * missing, so it's safe to re-run (after a failure, or to check nothing is left),
 * but wait a minute first: Apple's reads can lag its writes.
 */
function seedAll2026DryRun() {
  seedAllYearRun('2026', true);
}

function seedAll2026() {
  seedAllYearRun('2026', false);
}

function seedAllYearRun(year, dryRun) {
  var tag = 'seedAll' + year + (dryRun ? ' (dry run)' : '');
  if (!appleConfigured()) {
    Logger.log('%s: no APPLE_MUSIC_USER_TOKEN; nothing to do', tag);
    return;
  }
  var summary = withAppleLock(
    function () {
      var master = findPlaylistRow('all');
      var masterId = master && master.record.appleLibraryId;
      if (!masterId) return 'no Apple playlist set for all';
      var source = appleReadTracks(masterId);
      if (!source.ok) return 'could not read the master playlist (' + source.reason + ')';

      // appleId → suggested in this year? (true if any song with that id was)
      var tz = Session.getScriptTimeZone();
      var inYear = {};
      readAll(SONGS_SHEET, SONGS_HEADERS).forEach(function (s) {
        if (!/^\d+$/.test(s.appleId)) return;
        var match = Utilities.formatDate(new Date(s.createdAt), tz, 'yyyy') === year;
        inYear[s.appleId] = inYear[s.appleId] || match;
      });

      // Mid-year, so the timezone can't move it into another year.
      var target = appleTargetPlaylist('year', { createdAt: year + '-07-01T12:00:00.000Z' }, !dryRun);
      if (!target.ok && !dryRun) return 'could not create the playlist (' + target.reason + ')';
      if (target.id === masterId) {
        return 'all-' + year + ' and all are the same Apple playlist: pick a separate one for All ' + year;
      }
      var present = {};
      if (target.ok && !target.isNew) {
        var existing = appleReadTracks(target.id);
        if (!existing.ok) return 'could not read All ' + year + ' (' + existing.reason + ')';
        existing.tracks.forEach(function (t) { present[t.catalogId] = true; });
      }

      var names = {}, toAdd = [], already = 0, otherYear = 0, byHand = 0;
      source.tracks.forEach(function (t) {
        if (!t.catalogId) {
          byHand++;
          Logger.log('%s: not in the Apple Music catalog, add by hand: %s', tag, t.name);
        } else if (inYear[t.catalogId] === false) {
          otherYear++;
        } else if (present[t.catalogId]) {
          already++;
        } else {
          present[t.catalogId] = true; // a repeat on the master is copied once
          names[t.catalogId] = t.name;
          toAdd.push(t.catalogId);
        }
      });

      var added = 0, failure = '';
      for (var i = 0; !dryRun && i < toAdd.length; i += APPLE_ADD_BATCH) {
        var batch = toAdd.slice(i, i + APPLE_ADD_BATCH);
        var res = appleAddTracks(target.id, batch, target.isNew && i === 0);
        if (res.ok) {
          added += batch.length;
          continue;
        }
        // Apple refused the request itself (not the token, a rate limit or an
        // outage): perhaps one track has left the catalog, so go one by one.
        if (res.code < 400 || res.code >= 500 || [401, 403, 429].indexOf(res.code) !== -1) {
          failure = res.reason;
          break;
        }
        batch.forEach(function (id) {
          if (appleAddTracks(target.id, [id], false).ok) added++;
          else Logger.log('%s: Apple refused, add by hand: %s', tag, names[id]);
        });
      }
      return source.tracks.length + ' track(s) on the master playlist: ' +
        (dryRun ? toAdd.length + ' would be copied' : added + ' of ' + toAdd.length + ' copied') +
        ', ' + already + ' already there or repeated, ' + otherYear + ' from another year, ' +
        byHand + ' to add by hand' +
        (failure ? '; STOPPED (' + failure + '): wait a minute and run it again' : '');
    },
    function () {
      return 'skipped: another Apple update was running';
    }
  );
  Logger.log('%s: %s', tag, summary);
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON
  );
}
