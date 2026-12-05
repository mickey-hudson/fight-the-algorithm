/**
 * Fight the Algorithm — Google Apps Script backend.
 *
 * Bound to a Google Sheet with five tabs (created by setup()):
 *   Users:          id | firstName | lastName | alias | createdAt
 *   Songs:          id | song | artist | genre | userId | notes | createdAt | inPlaylists | pushedAt
 *                   | appleId | artworkUrl | matchStatus
 *   ChristmasSongs: same columns as Songs (the holiday edition's suggestions)
 *   Comments:  id | songId | userId | text | createdAt | loaf | firstTimer
 *   Playlists: month | spotifyUrl | appleMusicUrl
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
 * plus one row with month = all for the master playlist, one row with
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
  'appleId', 'artworkUrl', 'matchStatus',
];
var COMMENTS_HEADERS = ['id', 'songId', 'userId', 'text', 'createdAt', 'loaf', 'firstTimer'];
var PLAYLISTS_HEADERS = ['month', 'spotifyUrl', 'appleMusicUrl'];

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

// Chuck — curates the Spotify / Apple Music playlists and sets the monthly
// playlist links. Identity is honor system like everywhere else; this just
// keeps the toggle/form off everyone else's cards.
var ADMIN_USER_ID = '70327eee-132f-4381-8aac-aaec1effa461';

// Days a song stays on the rolling Active list, counted from pushedAt. Must
// match ACTIVE_DAYS in src/months.js.
var ACTIVE_DAYS = 30;

// Playlists.month is YYYY-MM, the literal "all" for the master playlist,
// "active" for the rolling Active playlist, or christmas-YYYY for that year's
// holiday playlist.
var MONTH_PATTERN = /^\d{4}-\d{2}$/;
var CHRISTMAS_PLAYLIST_PATTERN = /^christmas-\d{4}$/;

/** Run this once from the editor to create the tabs with headers. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet(ss, USERS_SHEET, USERS_HEADERS);
  ensureSheet(ss, SONGS_SHEET, SONGS_HEADERS);
  ensureSheet(ss, CHRISTMAS_SONGS_SHEET, SONGS_HEADERS);
  ensureSheet(ss, COMMENTS_SHEET, COMMENTS_HEADERS);
  ensureSheet(ss, PLAYLISTS_SHEET, PLAYLISTS_HEADERS);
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
  return jsonResponse({
    users: readAll(USERS_SHEET, USERS_HEADERS),
    songs: readAll(SONGS_SHEET, SONGS_HEADERS),
    christmasSongs: readAll(CHRISTMAS_SONGS_SHEET, SONGS_HEADERS),
    comments: readAll(COMMENTS_SHEET, COMMENTS_HEADERS),
    playlists: readAll(PLAYLISTS_SHEET, PLAYLISTS_HEADERS),
  });
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonResponse({ error: 'Request body must be JSON' });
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
      case 'setInPlaylists':
        return jsonResponse(setInPlaylists(body));
      case 'setPlaylistLinks':
        return jsonResponse(setPlaylistLinks(body));
      case 'importLegacy':
        return jsonResponse(importLegacy(body));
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

  var found = findRowById(songsSheetFor(body), SONGS_HEADERS, body.id);
  if (!found) return { error: 'Song not found' };

  var record = found.record;
  record.inPlaylists = clean(body.inPlaylists) === 'true' ? 'true' : 'false';
  // Marking added starts the song's time on Active (a repeat click keeps the
  // original stamp); unmarking undoes a mis-click, and re-marking starts fresh.
  if (record.inPlaylists === 'true') {
    if (!record.pushedAt) record.pushedAt = new Date().toISOString();
  } else {
    record.pushedAt = '';
  }
  writeRecord(found, SONGS_HEADERS, record);
  return { song: record };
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
    !CHRISTMAS_PLAYLIST_PATTERN.test(month)
  ) {
    return { error: 'Month must be "all", "active", YYYY-MM, or christmas-YYYY' };
  }

  var record = {
    month: month,
    spotifyUrl: clean(body.spotifyUrl),
    appleMusicUrl: clean(body.appleMusicUrl),
  };

  var found = findPlaylistRow(month);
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

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON
  );
}
