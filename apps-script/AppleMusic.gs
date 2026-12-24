/**
 * Apple Music client for specs/003: adds and removes songs on Chuck's FTA
 * playlists through the music.apple.com web player's own backend
 * (amp-api.music.apple.com), with Apple's public web-player token plus Chuck's
 * media-user-token cookie. Unofficial: Apple can change or block it at any time,
 * so every caller treats failure as normal and falls back to a manual add.
 * Approach ported from github.com/epheterson/applemusic-mcp (MIT).
 *
 * Same Apps Script project as Code.gs, so one global scope: everything here is
 * prefixed apple / APPLE_ to stay clear of Code.gs (which has its own addSong)
 * and of the throwaway AppleMusicTest.gs.
 *
 * Script Properties (never sent to the browser):
 *   APPLE_MUSIC_USER_TOKEN  Chuck's media-user-token cookie. Chuck pastes it in
 *                           Project Settings → Script Properties. Missing → all
 *                           Apple work is skipped and the app behaves as in spec 001.
 *   APPLE_WEB_TOKEN         {"token", "exp"}: the cached public developer token.
 *   APPLE_STATUS            {"state": ok|expired|error, "at", "reason"}: the most
 *                           recent Apple call's outcome; doGet shows state and at.
 *
 * Nothing in this file throws: every call returns a result the caller checks.
 */

var APPLE_API = 'https://amp-api.music.apple.com/v1';
var APPLE_ORIGIN = 'https://music.apple.com';
var APPLE_BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
// Refresh the cached developer token this long before it expires.
var APPLE_TOKEN_REFRESH_SECONDS = 15 * 24 * 60 * 60;
// A brand-new playlist can take a few seconds before it accepts adds.
var APPLE_NEW_PLAYLIST_ATTEMPTS = 5;
var APPLE_NEW_PLAYLIST_PAUSE_MS = 5000;
// Songs per request when copying a whole playlist (seedAllYearRun in Code.gs).
var APPLE_ADD_BATCH = 25;

function appleUserToken() {
  return PropertiesService.getScriptProperties().getProperty('APPLE_MUSIC_USER_TOKEN') || '';
}

function appleConfigured() {
  return !!appleUserToken();
}

/** { state, at, reason } from the last Apple call, or null if there's never been one. */
function appleStatus() {
  var raw = PropertiesService.getScriptProperties().getProperty('APPLE_STATUS');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function appleSetStatus(state, reason) {
  PropertiesService.getScriptProperties().setProperty(
    'APPLE_STATUS',
    JSON.stringify({ state: state, at: new Date().toISOString(), reason: reason || '' })
  );
}

/**
 * One call to the web-player API: { ok, code, json, reason }. Sends the auth
 * headers, re-fetches the developer token once on a 401/403, and records the
 * outcome in APPLE_STATUS. Never throws. code is 0 when no request was made.
 */
function appleRequest(method, path, payload) {
  var userToken = appleUserToken();
  if (!userToken) return { ok: false, code: 0, json: null, reason: 'No Apple Music token' };

  var res = appleFetch(method, path, payload, userToken, false);
  if (res.code === 401 || res.code === 403) {
    // Maybe Apple rotated the public token; maybe Chuck's cookie is dead. A fresh
    // developer token tells the two apart.
    res = appleFetch(method, path, payload, userToken, true);
    if (res.code === 401 || res.code === 403) {
      appleSetStatus('expired', res.reason);
      return res;
    }
  }
  if (res.ok) appleSetStatus('ok', '');
  // 404 on a track list just means the playlist is empty: not an Apple problem.
  else if (res.code !== 404) appleSetStatus('error', res.reason);
  return res;
}

function appleFetch(method, path, payload, userToken, freshToken) {
  var devToken = appleWebToken(freshToken);
  if (!devToken) return { ok: false, code: 0, json: null, reason: 'Could not get the Apple web-player token' };
  var opts = {
    method: method,
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + devToken,
      'Music-User-Token': userToken,
      Origin: APPLE_ORIGIN,
    },
  };
  if (payload) {
    opts.contentType = 'application/json';
    opts.payload = JSON.stringify(payload);
  }
  try {
    var res = UrlFetchApp.fetch(APPLE_API + path, opts);
    var code = res.getResponseCode();
    var text = res.getContentText();
    var json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (e) {}
    return { ok: code >= 200 && code < 300, code: code, json: json, reason: code >= 200 && code < 300 ? '' : 'HTTP ' + code };
  } catch (err) {
    return { ok: false, code: 0, json: null, reason: 'Network error: ' + String(err.message || err).slice(0, 200) };
  }
}

/**
 * The public AMPWebPlay developer token, cached in APPLE_WEB_TOKEN until it's
 * within 15 days of expiring. force skips the cache. '' if it can't be fetched.
 */
function appleWebToken(force) {
  var props = PropertiesService.getScriptProperties();
  if (!force) {
    try {
      var cached = JSON.parse(props.getProperty('APPLE_WEB_TOKEN') || 'null');
      if (cached && cached.token && cached.exp - Date.now() / 1000 > APPLE_TOKEN_REFRESH_SECONDS) {
        return cached.token;
      }
    } catch (e) {}
  }
  var token = appleHarvestWebToken();
  if (!token) return '';
  props.setProperty('APPLE_WEB_TOKEN', JSON.stringify({ token: token, exp: appleTokenExp(token) }));
  return token;
}

// Apple embeds the token in the web player's main JS file: find that file on the
// browse page, then pull the JWT (issuer AMPWebPlay) out of it.
function appleHarvestWebToken() {
  try {
    var opts = { headers: { 'User-Agent': APPLE_BROWSER_UA }, muteHttpExceptions: true };
    var page = UrlFetchApp.fetch(APPLE_ORIGIN + '/us/browse', opts).getContentText();
    var bundlePath = page.match(/\/assets\/index~[A-Za-z0-9]+\.js/);
    if (!bundlePath) return '';
    var bundle = UrlFetchApp.fetch(APPLE_ORIGIN + bundlePath[0], opts).getContentText();
    var token = bundle.match(
      /eyJ0eXAiOiJKV1Q[A-Za-z0-9_-]+\.eyJpc3MiOiJBTVBXZWJQbGF5[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/
    );
    return token ? token[0] : '';
  } catch (err) {
    return '';
  }
}

// exp (unix seconds) from the JWT payload; 0 if unreadable, which just means
// the token is fetched again next time.
function appleTokenExp(token) {
  try {
    var part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (part.length % 4) part += '=';
    var payload = JSON.parse(Utilities.newBlob(Utilities.base64Decode(part)).getDataAsString());
    return Number(payload.exp) || 0;
  } catch (e) {
    return 0;
  }
}

/** { ok, playlists: [{id, name}] } of Chuck's playlists the API can write to, or { ok: false, reason }. */
function appleListEditablePlaylists() {
  var out = [];
  var path = '/me/library/playlists?limit=100';
  while (path) {
    var res = appleRequest('get', path);
    if (!res.ok) return { ok: false, reason: res.reason };
    ((res.json && res.json.data) || []).forEach(function (pl) {
      var a = pl.attributes || {};
      if (a.canEdit) out.push({ id: pl.id, name: a.name || '' });
    });
    path = appleNextPath(res.json);
  }
  out.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return { ok: true, playlists: out };
}

/** { ok, id } of a new library playlist, or { ok: false, reason }. */
function appleCreatePlaylist(name) {
  var res = appleRequest('post', '/me/library/playlists', { attributes: { name: name } });
  var id = res.ok && res.json && res.json.data && res.json.data[0] && res.json.data[0].id;
  if (!id) return { ok: false, reason: res.reason || 'Create returned no playlist id' };
  return { ok: true, id: id };
}

/**
 * Adds a catalog song to a library playlist: { ok, reason }. newPlaylist retries
 * a few times, for a playlist created moments ago that isn't ready yet.
 */
function appleAddTrack(playlistId, appleId, newPlaylist) {
  return appleAddTracks(playlistId, [appleId], newPlaylist);
}

/** appleAddTrack for several songs in one request, in order: { ok, code, reason }. */
function appleAddTracks(playlistId, appleIds, newPlaylist) {
  var attempts = newPlaylist ? APPLE_NEW_PLAYLIST_ATTEMPTS : 1;
  var res;
  for (var i = 1; i <= attempts; i++) {
    res = appleRequest('post', '/me/library/playlists/' + playlistId + '/tracks', {
      data: appleIds.map(function (id) { return { id: String(id), type: 'songs' }; }),
    });
    if (res.ok || res.code === 401 || res.code === 403) break;
    if (i < attempts) Utilities.sleep(APPLE_NEW_PLAYLIST_PAUSE_MS);
  }
  return { ok: res.ok, code: res.code, reason: res.reason };
}

/**
 * Every entry on a library playlist: { ok, tracks: [{entryId, catalogId, name}] } or
 * { ok: false, reason }. A 404 is an empty playlist.
 */
function appleReadTracks(playlistId) {
  var out = [];
  var path = '/me/library/playlists/' + playlistId + '/tracks?limit=100';
  while (path) {
    var res = appleRequest('get', path);
    if (res.code === 404) break;
    if (!res.ok) return { ok: false, reason: res.reason };
    ((res.json && res.json.data) || []).forEach(function (t) {
      var a = t.attributes || {};
      var pp = a.playParams || {};
      out.push({
        entryId: t.id,
        catalogId: pp.catalogId ? String(pp.catalogId) : '',
        name: (a.name || '?') + ' by ' + (a.artistName || '?'),
      });
    });
    path = appleNextPath(res.json);
  }
  return { ok: true, tracks: out };
}

/** { ok, entryId } of the song's first entry on the playlist (entryId '' if absent), or { ok: false, reason }. */
function appleFindEntry(playlistId, appleId) {
  var read = appleReadTracks(playlistId);
  if (!read.ok) return read;
  for (var i = 0; i < read.tracks.length; i++) {
    if (read.tracks[i].catalogId === String(appleId)) return { ok: true, entryId: read.tracks[i].entryId };
  }
  return { ok: true, entryId: '' };
}

/** Removes one playlist entry (i.xxxx): { ok, reason }. */
function appleRemoveEntry(playlistId, entryId) {
  var res = appleRequest(
    'delete',
    '/me/library/playlists/' + playlistId + '/tracks?' +
      encodeURIComponent('ids[library-songs]') + '=' + encodeURIComponent(entryId) + '&mode=all'
  );
  return { ok: res.ok, reason: res.reason };
}

/**
 * Removes a catalog song from a playlist: { ok, reason }. ok when it was already
 * absent. mode=all on the DELETE removes every copy of that entry.
 */
function appleRemoveTrack(playlistId, appleId) {
  var found = appleFindEntry(playlistId, appleId);
  if (!found.ok) return found;
  if (!found.entryId) return { ok: true, reason: '' };
  return appleRemoveEntry(playlistId, found.entryId);
}

// The API's next page link is a full path starting /v1; APPLE_API already ends in /v1.
function appleNextPath(json) {
  return json && json.next ? json.next.replace(/^\/v1/, '') : null;
}
