/**
 * Email notifications for specs/004: the weekly Active digest, the curator's
 * monthly note, and a one-time welcome for subscribers seeded by hand.
 *
 * Same Apps Script project as Code.gs, so one global scope: everything here is
 * prefixed notify / NOTIFY_.
 *
 * The parts that decide WHAT to send (notifyDigest, notifyPlan, notifyNoteTarget,
 * notifyCompose) are plain functions over arrays of records, kept apart from the
 * Sheet reads/writes and from MailApp, so they port to the planned hosted
 * backend with little change.
 *
 * Tabs (created by setup(); never returned by doGet, which is public):
 *   Subscriptions: id | userId | channel | address | status | token | kinds
 *                  | createdAt | confirmedAt | welcomedAt
 *   Notes:         month | text | updatedAt | sentAt
 *   Sends:         key | kind | sentAt | recipients | result
 *
 * Script Properties (optional):
 *   NOTIFY_REPLY_TO        Reply-To address for every email (blank: the sender).
 *   NOTIFY_CURATOR_EMAIL   Where the copy of a "Send now" note goes. Blank: the
 *                          curator's own subscription address, else the script owner.
 *   NOTIFY_LAST_RUN        yyyy-MM-dd of the last sendNotifications run (set here).
 */

var SUBSCRIPTIONS_SHEET = 'Subscriptions';
var NOTES_SHEET = 'Notes';
var SENDS_SHEET = 'Sends';

var SUBSCRIPTIONS_HEADERS = [
  'id', 'userId', 'channel', 'address', 'status', 'token', 'kinds',
  'createdAt', 'confirmedAt', 'welcomedAt',
];
var NOTES_HEADERS = ['month', 'text', 'updatedAt', 'sentAt'];
var SENDS_HEADERS = ['key', 'kind', 'sentAt', 'recipients', 'result'];

// The kinds a person can choose today. Later: song-added, comment-on-my-song, ...
var NOTIFY_KINDS = ['weekly', 'monthly'];
var NOTIFY_DEFAULT_KINDS = 'weekly,monthly';

// The curator's monthly note is off for now (the emails come from the script owner's
// address, not the curator's): while false, no note goes out, saveNote / sendNoteNow
// refuse, and the welcome email mentions only the weekly digest. Subscriptions keep
// their 'monthly' kind, so turning this back on needs no data changes.
// Must match MONTHLY_NOTE_ENABLED in src/config.js.
var NOTIFY_MONTHLY_ENABLED = false;

// Where the confirm / unsubscribe links and the "open the app" link point.
var NOTIFY_APP_URL = 'https://ftaplaylist.com/';
var NOTIFY_FROM_NAME = 'Fight the Algorithm';
// ISO weekday (1 = Monday) the weekly digest goes out.
var NOTIFY_WEEKLY_DAY = 1;
var NOTIFY_TRIGGER_HOUR = 8;

var NOTIFY_DAY_MS = 24 * 60 * 60 * 1000;
var NOTIFY_ADDRESS_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------------------------------------------------------------------------
// The daily trigger
// ---------------------------------------------------------------------------

/**
 * Daily, about 8am (installTriggers()), after rotateActive at about 5am. Works
 * out what's due today: welcomes for seeded rows, Monday → weekly digest, the 1st
 * → the month's note. One email per person combining whatever is due for them.
 * Every send is claimed in Sends / Notes / welcomedAt under the lock before
 * mailing, so a second run (or a duplicate trigger) sends nothing.
 */
function sendNotifications() {
  var now = new Date();
  var today = notifyToday(now);
  var plan = withSheetLock(function () {
    var plan = notifyPlan(today, now, notifyLoadContext());
    notifyClaim(plan, today);
    PropertiesService.getScriptProperties().setProperty('NOTIFY_LAST_RUN', today.ymd);
    return plan;
  });
  var result = notifyDeliver(plan.messages);
  withSheetLock(function () {
    plan.sends.forEach(function (s) {
      notifySetSendResult(s.key, result.sentByKind[s.kind] || 0, result.summary);
    });
  });
  Logger.log('sendNotifications %s: due %s; %s', today.ymd,
    plan.sends.map(function (s) { return s.key; }).concat(
      plan.welcomed.length ? [plan.welcomed.length + ' welcome(s)'] : []
    ).join(', ') || 'nothing',
    result.summary);
}

/**
 * Editor helper: emails what today's run WOULD send (the digest, and this month's
 * or the next saved note) only to the script owner. Writes nothing.
 */
function previewDigest() {
  var now = new Date();
  var today = notifyToday(now);
  var ctx = notifyLoadContext();
  var digest = notifyDigest(now, ctx);
  var target = notifyNoteTarget(today, ctx);
  var note = notifyFindNote(ctx.notes, target.month);
  var owner = Session.getEffectiveUser().getEmail();
  var parts = {
    note: NOTIFY_MONTHLY_ENABLED && note && note.text ? note.text : '',
    digest: digest,
  };
  var message = notifyCompose(parts, ctx.curatorAlias, '#preview');
  message.subject = '[Preview] ' + message.subject;
  MailApp.sendEmail({
    to: owner,
    subject: message.subject,
    body: message.text,
    htmlBody: message.html,
    name: NOTIFY_FROM_NAME,
  });
  Logger.log('previewDigest: sent to %s (new %s, leaving %s, holiday %s, note for %s: %s)',
    owner, digest.added.length, digest.leaving.length, digest.holiday.length, target.month,
    note && note.text ? 'yes' : 'none');
}

// ---------------------------------------------------------------------------
// Planning (pure: records in, decisions out)
// ---------------------------------------------------------------------------

/** { ymd: 'yyyy-MM-dd', month: 'yyyy-MM', day: 1-31, weekday: 1 (Mon)-7 } in the script timezone. */
function notifyToday(now) {
  var tz = Session.getScriptTimeZone();
  var ymd = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  return {
    ymd: ymd,
    month: ymd.slice(0, 7),
    day: Number(ymd.slice(8, 10)),
    weekday: Number(Utilities.formatDate(now, tz, 'u')),
  };
}

function notifyNextMonth(month) {
  var y = Number(month.slice(0, 4));
  var m = Number(month.slice(5, 7)) + 1;
  if (m > 12) { m = 1; y++; }
  return y + '-' + (m < 10 ? '0' : '') + m;
}

/**
 * Which month a note saved now is for. This month only on the 1st, before this
 * morning's run and before this month's note went out; otherwise next month.
 */
function notifyNoteTarget(today, ctx) {
  var currentSent = notifySendFor(ctx.sends, 'monthly-' + today.month);
  var thisMonth =
    today.day === 1 && !currentSent && ctx.lastRun !== today.ymd;
  var month = thisMonth ? today.month : notifyNextMonth(today.month);
  return {
    month: month,
    scheduledFor: month + '-01',
    sendsThisMorning: thisMonth,
    currentMonth: today.month,
    currentSentAt: currentSent ? currentSent.sentAt : '',
    // On the 1st after the morning run: the note can only go out now (Send now) or next month.
    missedThisMorning: today.day === 1 && !currentSent && ctx.lastRun === today.ymd,
  };
}

/** Songs that joined Active in the last 7 days, leave it in the next 7, and new holiday picks. */
function notifyDigest(now, ctx) {
  var t = now.getTime();
  var week = 7 * NOTIFY_DAY_MS;
  var activeMs = ACTIVE_DAYS * NOTIFY_DAY_MS;
  var added = [], leaving = [], holiday = [];
  ctx.songs.forEach(function (s) {
    if (!s.pushedAt) return;
    var pushed = new Date(s.pushedAt).getTime();
    if (isNaN(pushed)) return;
    if (pushed <= t && pushed > t - week) added.push(s);
    var until = pushed + activeMs;
    if (until > t && until <= t + week) leaving.push(s);
  });
  if (ctx.holidaySeason) {
    ctx.christmasSongs.forEach(function (s) {
      var created = new Date(s.createdAt).getTime();
      if (!isNaN(created) && created <= t && created > t - week) holiday.push(s);
    });
  }
  added.sort(function (a, b) { return a.pushedAt < b.pushedAt ? 1 : -1; });
  leaving.sort(function (a, b) { return a.pushedAt < b.pushedAt ? -1 : 1; });
  holiday.sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
  var withAlias = function (s) {
    return {
      song: s.song,
      artist: s.artist,
      alias: (ctx.usersById[s.userId] && ctx.usersById[s.userId].alias) || 'unknown DJ',
      appleId: /^\d+$/.test(s.appleId || '') ? s.appleId : '',
      artworkUrl: s.artworkUrl || '',
      leavesOn: s.pushedAt ? new Date(new Date(s.pushedAt).getTime() + activeMs) : null,
    };
  };
  return {
    added: added.map(withAlias),
    leaving: leaving.map(withAlias),
    holiday: holiday.map(withAlias),
    activePlaylist: ctx.activePlaylist,
  };
}

function notifyDigestEmpty(digest) {
  return !digest.added.length && !digest.leaving.length && !digest.holiday.length;
}

/**
 * What today's run sends: { messages: [{ sub, parts }], sends: [{ key, kind }],
 * noteMonth, welcomed: [sub] }.
 */
function notifyPlan(today, now, ctx) {
  var plan = { messages: [], sends: [], noteMonth: '', welcomed: [] };

  var weekly = null;
  var weeklyKey = 'weekly-' + today.ymd;
  if (today.weekday === NOTIFY_WEEKLY_DAY && !notifySendFor(ctx.sends, weeklyKey)) {
    var digest = notifyDigest(now, ctx);
    if (!notifyDigestEmpty(digest)) {
      weekly = digest;
      plan.sends.push({ key: weeklyKey, kind: 'weekly' });
    }
  }

  var note = '';
  var monthlyKey = 'monthly-' + today.month;
  if (NOTIFY_MONTHLY_ENABLED && today.day === 1 && !notifySendFor(ctx.sends, monthlyKey)) {
    var row = notifyFindNote(ctx.notes, today.month);
    if (row && row.text && !row.sentAt) {
      note = row.text;
      plan.noteMonth = today.month;
      plan.sends.push({ key: monthlyKey, kind: 'monthly' });
    }
  }

  ctx.subs.forEach(function (sub) {
    if (sub.status !== 'confirmed' || sub.channel !== 'email') return;
    var kinds = notifyKindsOf(sub);
    if (!kinds.length) return;
    var parts = {};
    if (!sub.welcomedAt) {
      parts.welcome = true;
      plan.welcomed.push(sub);
    }
    if (note && kinds.indexOf('monthly') !== -1) parts.note = note;
    if (weekly && kinds.indexOf('weekly') !== -1) parts.digest = weekly;
    if (parts.welcome || parts.note || parts.digest) plan.messages.push({ sub: sub, parts: parts });
  });
  return plan;
}

function notifyKindsOf(sub) {
  return String(sub.kinds || '')
    .split(',')
    .map(function (k) { return k.trim(); })
    .filter(function (k) { return NOTIFY_KINDS.indexOf(k) !== -1; });
}

function notifySendFor(sends, key) {
  for (var i = 0; i < sends.length; i++) if (sends[i].key === key) return sends[i];
  return null;
}

function notifyFindNote(notes, month) {
  for (var i = 0; i < notes.length; i++) if (notes[i].month === month) return notes[i];
  return null;
}

// ---------------------------------------------------------------------------
// Composing (pure)
// ---------------------------------------------------------------------------

/**
 * { subject, text, html } for one recipient. parts: { welcome?, note?, digest? }.
 * unsubscribeUrl is that recipient's own link.
 */
function notifyCompose(parts, curatorAlias, unsubscribeUrl) {
  var curator = curatorAlias || 'the curator';
  var subject;
  if (parts.note) subject = 'A note from ' + curator;
  else if (parts.digest) subject = 'This week on Active';
  else subject = 'You’re on the list';
  subject = 'Fight the Algorithm: ' + subject;

  var c = NOTIFY_THEME;
  var text = [];
  var html = [];
  var preheader = '';

  if (parts.welcome) {
    var noteLine = NOTIFY_MONTHLY_ENABLED ? ', plus a note from ' + curator + ' at the start of each month' : '';
    var noteHtml = NOTIFY_MONTHLY_ENABLED
      ? ', plus a note from ' + notifyEscape(curator) + ' at the start of each month' : '';
    text.push('You’re on the Fight the Algorithm email list: a weekly roundup of what’s ' +
      'new on Active and leaving it' + noteLine + '. If this landed in spam, please mark it “not spam”.');
    html.push(notifyCard('<p style="margin:0">You’re on the list: a weekly roundup of what’s new ' +
      'on Active and leaving it' + noteHtml + '.</p>' +
      '<p style="margin:8px 0 0;color:' + c.muted + ';font-size:13px">If this landed in spam, please ' +
      'mark it “not spam” so the next one reaches you.</p>'));
    preheader = 'You’re on the Fight the Algorithm list.';
  }

  if (parts.note) {
    text.push('A note from ' + curator + ':\n\n' + parts.note);
    html.push(notifyHeading('A note from ' + curator, c.accent) +
      notifyCard('<div style="white-space:pre-wrap;line-height:1.55">' + notifyEscape(parts.note) + '</div>'));
    preheader = 'A note from ' + curator + '.';
  }

  if (parts.digest) {
    var d = parts.digest;
    var section = function (title, list, leaving, color) {
      if (!list.length) return;
      text.push(title + '\n' + list.map(function (s) {
        return '- ' + s.song + ' by ' + s.artist + ' (' + s.alias + ')' +
          (leaving && s.leavesOn ? ', leaves ' + notifyShortDate(s.leavesOn) : '') +
          (s.appleId ? '\n  ' + notifyAppleSongUrl(s.appleId) : '');
      }).join('\n'));
      html.push(notifyHeading(title, color) + list.map(function (s) {
        return notifySongRow(s, leaving);
      }).join(''));
    };
    section('New on Active this week', d.added, false, c.accent);
    section('Leaving Active this week', d.leaving, true, c.muted);
    section('New holiday picks', d.holiday, false, c.holiday);
    if (!parts.note) preheader = notifyDigestSummary(d) || preheader;

    var links = [];
    if (d.activePlaylist && d.activePlaylist.appleMusicUrl) links.push(['Active on Apple Music', d.activePlaylist.appleMusicUrl]);
    if (d.activePlaylist && d.activePlaylist.spotifyUrl) links.push(['Active on Spotify', d.activePlaylist.spotifyUrl]);
    if (links.length) {
      text.push(links.map(function (l) { return l[0] + ': ' + l[1]; }).join('\n'));
      html.push('<div style="margin:24px 0 0">' + links.map(function (l) {
        return notifyButton(l[0], l[1], false);
      }).join(' ') + '</div>');
    }
  }

  text.push('Suggest a song or comment on a pick: ' + NOTIFY_APP_URL);
  text.push('Unsubscribe: ' + unsubscribeUrl);
  html.push('<div style="margin:24px 0 0">' +
    notifyButton('Suggest a song or comment on a pick →', NOTIFY_APP_URL, true) + '</div>');

  var footer = 'You’re getting this because you signed up for Fight the Algorithm emails. ' +
    '<a href="' + notifyEscape(unsubscribeUrl) + '" style="color:' + c.muted + ';text-decoration:underline">' +
    'Unsubscribe</a> or change what you get under “Email updates” in the app.';

  return {
    subject: subject,
    text: text.join('\n\n'),
    html: notifyHtmlPage(preheader, html.join(''), footer),
  };
}

function notifyConfirmMessage(confirmUrl) {
  var c = NOTIFY_THEME;
  return {
    subject: 'Fight the Algorithm: confirm your email',
    text: 'Someone (hopefully you) asked for Fight the Algorithm emails at this address.\n\n' +
      'Confirm here: ' + confirmUrl + '\n\nIf it wasn’t you, ignore this email and nothing will be sent. ' +
      'If this landed in spam, please mark it “not spam” so the updates reach you.',
    html: notifyHtmlPage(
      'Confirm your email for Fight the Algorithm.',
      notifyCard('<p style="margin:0 0 16px">Someone (hopefully you) asked for Fight the Algorithm ' +
        'emails at this address.</p>' + notifyButton('Confirm your email →', confirmUrl, true)),
      'If it wasn’t you, ignore this email and nothing will be sent. If this landed in spam, ' +
        'please mark it “not spam” so the updates reach you.'),
  };
}

// ---------------------------------------------------------------------------
// Email look (pure). Mirrors the app's dark theme (the :root colours in
// src/styles.css). Inline styles and tables only: Gmail drops <style> blocks in
// some clients, and Outlook ignores most CSS layout.
// ---------------------------------------------------------------------------

var NOTIFY_THEME = {
  bg: '#12141d',        // --bg
  surface: '#1c1f2b',   // --surface
  raised: '#252938',    // --surface-raised
  text: '#eceef4',      // --text
  muted: '#9aa0b4',     // --text-muted
  accent: '#f4b942',    // --accent
  accentText: '#1a1405', // --accent-text
  border: '#323649',    // --border
  holiday: '#d63c3c',   // the holiday page's --accent
  font: '-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif',
};

/** The whole HTML document: dark page, app title and tagline, content, footer. */
function notifyHtmlPage(preheader, contentHtml, footerHtml) {
  var c = NOTIFY_THEME;
  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">' +
    '</head><body style="margin:0;padding:0;background:' + c.bg + '">' +
    // Preview text shown next to the subject in the inbox, hidden in the email itself.
    (preheader ? '<div style="display:none;max-height:0;overflow:hidden;opacity:0">' +
      notifyEscape(preheader) + '</div>' : '') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + c.bg +
    '" style="background:' + c.bg + '"><tr><td align="center" style="padding:24px 12px 40px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ' +
    'style="max-width:560px;font-family:' + c.font + ';font-size:15px;line-height:1.5;color:' + c.text + '">' +
    '<tr><td style="padding:0 4px 20px;border-bottom:1px solid ' + c.border + '">' +
    '<a href="' + NOTIFY_APP_URL + '" style="color:' + c.text + ';text-decoration:none;font-size:24px;' +
    'font-weight:700;letter-spacing:-0.02em">Fight the Algorithm</a>' +
    // Must match the main edition's tagline in src/editions.js.
    '<div style="color:' + c.muted + ';font-size:14px;margin-top:2px">Songs from friends, not the feed.</div>' +
    '</td></tr>' +
    '<tr><td style="padding:8px 4px 0">' + contentHtml + '</td></tr>' +
    '<tr><td style="padding:32px 4px 0;color:' + c.muted + ';font-size:12px;line-height:1.5">' +
    footerHtml + '</td></tr>' +
    '</table></td></tr></table></body></html>';
}

function notifyHeading(title, color) {
  return '<div style="margin:28px 0 10px;font-size:12px;font-weight:700;letter-spacing:0.08em;' +
    'text-transform:uppercase;color:' + color + '">' + notifyEscape(title) + '</div>';
}

function notifyCard(innerHtml) {
  var c = NOTIFY_THEME;
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' +
    c.surface + '" style="background:' + c.surface + ';border:1px solid ' + c.border +
    ';border-radius:12px;margin:16px 0 0"><tr><td style="padding:16px 18px;color:' + c.text + '">' +
    innerHtml + '</td></tr></table>';
}

/** One song, styled like the app's song cards: artwork, title, artist, the DJ. */
function notifySongRow(s, leaving) {
  var c = NOTIFY_THEME;
  var url = s.appleId ? notifyAppleSongUrl(s.appleId) : '';
  var title = '<span style="color:' + c.text + ';font-weight:600;font-size:16px">' + notifyEscape(s.song) + '</span>';
  if (url) title = '<a href="' + url + '" style="color:' + c.text + ';text-decoration:none">' + title + '</a>';
  var art = /^https:\/\//.test(s.artworkUrl || '')
    ? '<img src="' + notifyEscape(s.artworkUrl) + '" width="56" height="56" alt="" ' +
      'style="display:block;width:56px;height:56px;border-radius:6px;border:0">'
    : '<div style="width:56px;height:56px;border-radius:6px;background:' + c.raised +
      ';color:' + c.muted + ';font-size:22px;line-height:56px;text-align:center">♪</div>';
  if (url) art = '<a href="' + url + '">' + art + '</a>';
  var meta = 'from <span style="color:' + c.accent + '">' + notifyEscape(s.alias) + '</span>';
  if (leaving && s.leavesOn) meta += ' · leaves ' + notifyShortDate(s.leavesOn);
  if (url) meta += ' · <a href="' + url + '" style="color:' + c.muted + '">Apple Music</a>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' +
    c.surface + '" style="background:' + c.surface + ';border:1px solid ' + c.border +
    ';border-radius:12px;margin:0 0 8px"><tr>' +
    '<td width="56" valign="top" style="padding:12px 0 12px 12px;width:56px">' + art + '</td>' +
    '<td valign="middle" style="padding:12px 14px">' + title +
    '<div style="color:' + c.muted + ';font-size:14px">' + notifyEscape(s.artist) + '</div>' +
    '<div style="color:' + c.muted + ';font-size:12px;margin-top:2px">' + meta + '</div>' +
    '</td></tr></table>';
}

function notifyButton(label, href, primary) {
  var c = NOTIFY_THEME;
  var style = primary
    ? 'background:' + c.accent + ';color:' + c.accentText + ';border:1px solid ' + c.accent
    : 'background:' + c.raised + ';color:' + c.text + ';border:1px solid ' + c.border;
  return '<a href="' + notifyEscape(href) + '" style="display:inline-block;margin:0 6px 8px 0;padding:9px 16px;' +
    'border-radius:999px;font-weight:600;font-size:14px;text-decoration:none;' + style + '">' +
    notifyEscape(label) + '</a>';
}

/** Inbox preview line for a digest. Plain words, no counts (product principle). */
function notifyDigestSummary(d) {
  var first = d.added[0] || d.holiday[0] || d.leaving[0];
  if (!first) return '';
  var lead = d.added[0] ? 'New on Active: ' : d.holiday[0] ? 'New holiday pick: ' : 'Last call on Active: ';
  return lead + first.song + ' by ' + first.artist + '.';
}

function notifyAppleSongUrl(appleId) {
  // Must match appleMusicSongUrl in src/itunes.js.
  return 'https://music.apple.com/us/song/' + appleId;
}

function notifyLink(action, token) {
  return NOTIFY_APP_URL + '?email=' + action + '&token=' + encodeURIComponent(token);
}

function notifyShortDate(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), 'EEE MMM d');
}

function notifyEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** m•••@gmail.com: enough to recognise your own address, never the whole thing. */
function notifyMask(address) {
  var at = String(address).indexOf('@');
  if (at < 1) return '•••';
  return address.charAt(0) + '•••' + address.slice(at);
}

// ---------------------------------------------------------------------------
// Sheet access
// ---------------------------------------------------------------------------

function notifyLoadContext() {
  var users = readAll(USERS_SHEET, USERS_HEADERS);
  var usersById = {};
  users.forEach(function (u) { usersById[u.id] = u; });
  var active = findPlaylistRow('active');
  return {
    subs: notifyReadSubs(),
    notes: readAll(NOTES_SHEET, NOTES_HEADERS).map(function (n) {
      n.month = normalizeMonthCell(n.month);
      return n;
    }),
    sends: readAll(SENDS_SHEET, SENDS_HEADERS),
    songs: readAll(SONGS_SHEET, SONGS_HEADERS),
    christmasSongs: readAll(CHRISTMAS_SONGS_SHEET, SONGS_HEADERS),
    usersById: usersById,
    curatorAlias: usersById[ADMIN_USER_ID] ? usersById[ADMIN_USER_ID].alias : '',
    activePlaylist: active ? active.record : null,
    holidaySeason: isHolidaySeason(),
    lastRun: PropertiesService.getScriptProperties().getProperty('NOTIFY_LAST_RUN') || '',
  };
}

/**
 * Every Subscriptions row with an address, as records carrying their rowIndex.
 * Rows Chuck seeded by hand may lack id, token, channel, status or kinds: those
 * are filled in (and written back) here, so the caller must hold the script lock.
 */
function notifyReadSubs() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SUBSCRIPTIONS_SHEET);
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  var subs = [];
  for (var r = 1; r < values.length; r++) {
    var rec = rowToRecord(values[r], SUBSCRIPTIONS_HEADERS);
    if (!rec.address.trim()) continue;
    var before = JSON.stringify(rec);
    rec.address = rec.address.trim().toLowerCase();
    if (!rec.id) rec.id = Utilities.getUuid();
    if (!rec.token) rec.token = Utilities.getUuid();
    if (!rec.channel) rec.channel = 'email';
    if (!rec.status) rec.status = 'confirmed';
    if (!rec.kinds && rec.status === 'confirmed' && !rec.userId) rec.kinds = NOTIFY_DEFAULT_KINDS;
    if (!rec.createdAt) rec.createdAt = new Date().toISOString();
    if (JSON.stringify(rec) !== before) {
      writeRecord({ sheet: sheet, rowIndex: r + 1 }, SUBSCRIPTIONS_HEADERS, rec);
    }
    rec.rowIndex = r + 1;
    subs.push(rec);
  }
  return subs;
}

function notifyWriteSub(sub) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SUBSCRIPTIONS_SHEET);
  if (!sheet) throw new Error('Sheet "' + SUBSCRIPTIONS_SHEET + '" not found — run setup() first');
  if (sub.rowIndex) {
    writeRecord({ sheet: sheet, rowIndex: sub.rowIndex }, SUBSCRIPTIONS_HEADERS, sub);
  } else {
    appendRecord(SUBSCRIPTIONS_SHEET, SUBSCRIPTIONS_HEADERS, sub);
    sub.rowIndex = sheet.getLastRow();
  }
}

function notifyDeleteSub(sub) {
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SUBSCRIPTIONS_SHEET).deleteRow(sub.rowIndex);
}

function notifySaveNoteRow(month, fields) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(NOTES_SHEET);
  if (!sheet) throw new Error('Sheet "' + NOTES_SHEET + '" not found — run setup() first');
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (normalizeMonthCell(values[r][0]) === month) {
      var rec = rowToRecord(values[r], NOTES_HEADERS);
      rec.month = month;
      for (var k in fields) rec[k] = fields[k];
      writeRecord({ sheet: sheet, rowIndex: r + 1 }, NOTES_HEADERS, rec);
      return rec;
    }
  }
  var created = { month: month, text: '', updatedAt: '', sentAt: '' };
  for (var f in fields) created[f] = fields[f];
  appendRecord(NOTES_SHEET, NOTES_HEADERS, created);
  return created;
}

function notifySetSendResult(key, recipients, result) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SENDS_SHEET);
  var values = sheet.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0]) === key) {
      sheet.getRange(r + 1, 4, 1, 2).setValues([[recipients, result]]);
      return;
    }
  }
}

/** Marks today's sends, the note and the welcomes as done before any mail goes out. */
function notifyClaim(plan, today) {
  var nowIso = new Date().toISOString();
  plan.sends.forEach(function (s) {
    appendRecord(SENDS_SHEET, SENDS_HEADERS, {
      key: s.key, kind: s.kind, sentAt: nowIso, recipients: '', result: 'sending',
    });
  });
  if (plan.noteMonth) notifySaveNoteRow(plan.noteMonth, { sentAt: nowIso });
  plan.welcomed.forEach(function (sub) {
    sub.welcomedAt = nowIso;
    notifyWriteSub(sub);
  });
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

/**
 * Sends each { sub, parts } through its channel. Stops before starting if the
 * daily mail quota can't cover the whole run.
 */
function notifyDeliver(messages) {
  var out = { sent: 0, failed: 0, sentByKind: {}, summary: '' };
  if (!messages.length) {
    out.summary = 'nothing to send';
    return out;
  }
  var quota = MailApp.getRemainingDailyQuota();
  if (quota < messages.length) {
    out.summary = 'skipped: daily mail quota ' + quota + ' < ' + messages.length + ' recipients';
    Logger.log('notifyDeliver: %s', out.summary);
    return out;
  }
  var curatorAlias = notifyCuratorAlias();
  messages.forEach(function (m) {
    var message = notifyCompose(m.parts, curatorAlias, notifyLink('unsubscribe', m.sub.token));
    if (notifySend(m.sub, message)) {
      out.sent++;
      if (m.parts.note) out.sentByKind.monthly = (out.sentByKind.monthly || 0) + 1;
      if (m.parts.digest) out.sentByKind.weekly = (out.sentByKind.weekly || 0) + 1;
    } else {
      out.failed++;
    }
  });
  out.summary = 'sent ' + out.sent + (out.failed ? ', ' + out.failed + ' failed' : '');
  return out;
}

/** The channel switch. Text messages would add an sms case here. */
function notifySend(sub, message) {
  if (sub.channel === 'email') return notifyEmail(sub.address, message);
  Logger.log('notifySend: no adapter for channel %s', sub.channel);
  return false;
}

function notifyEmail(address, message) {
  try {
    var options = {
      to: address,
      subject: message.subject,
      body: message.text,
      htmlBody: message.html,
      name: NOTIFY_FROM_NAME,
    };
    var replyTo = PropertiesService.getScriptProperties().getProperty('NOTIFY_REPLY_TO');
    if (replyTo) options.replyTo = replyTo;
    MailApp.sendEmail(options);
    return true;
  } catch (err) {
    Logger.log('notifyEmail to %s failed: %s', notifyMask(address), err);
    return false;
  }
}

function notifyCuratorAlias() {
  var found = findRowById(USERS_SHEET, USERS_HEADERS, ADMIN_USER_ID);
  return found ? found.record.alias : '';
}

// ---------------------------------------------------------------------------
// doPost actions
// ---------------------------------------------------------------------------

function notifyPublicSub(sub) {
  if (!sub) return null;
  return {
    status: sub.status,
    kinds: notifyKindsOf(sub),
    maskedAddress: notifyMask(sub.address),
  };
}

function notifyUserSub(subs, userId) {
  for (var i = 0; i < subs.length; i++) if (subs[i].userId === userId) return subs[i];
  return null;
}

function getMySubscription(body) {
  var missing = requireFields(body, ['requester']);
  if (missing) return missing;
  var subs = notifyReadSubs();
  return { subscription: notifyPublicSub(notifyUserSub(subs, clean(body.requester))) };
}

/**
 * { requester, address?, kinds }. A new or changed address is pending until its
 * confirm link is clicked. address '' unsubscribes. No address (absent or null)
 * keeps the current one and only changes kinds (re-confirming if it had
 * unsubscribed). An address on a seeded row with no userId claims that row.
 * Runs outside doPost's request-wide lock (it sends an email), taking the lock
 * only for the sheet work.
 */
function setMySubscription(body) {
  var missing = requireFields(body, ['requester']);
  if (missing) return missing;
  var userId = clean(body.requester);
  if (!userExists(userId)) return { error: 'Unknown user' };
  var keepAddress = body.address === undefined || body.address === null;
  var address = clean(body.address).toLowerCase();
  if (address && !NOTIFY_ADDRESS_PATTERN.test(address)) {
    return { error: 'That doesn’t look like an email address' };
  }
  var wanted = Array.isArray(body.kinds) ? body.kinds : String(body.kinds || '').split(',');
  var kinds = NOTIFY_KINDS.filter(function (k) { return wanted.indexOf(k) !== -1; }).join(',');

  var result = withSheetLock(function () {
    var subs = notifyReadSubs();
    var mine = notifyUserSub(subs, userId);
    var nowIso = new Date().toISOString();

    if (keepAddress) {
      if (!mine) return { error: 'Enter your email address first' };
      address = mine.address;
    }

    if (!address) {
      if (mine) {
        mine.status = 'unsubscribed';
        notifyWriteSub(mine);
      }
      return { sub: mine };
    }

    var other = null;
    for (var i = 0; i < subs.length; i++) {
      if (subs[i].address === address && subs[i] !== mine) other = subs[i];
    }
    if (other && other.userId) return { error: 'Someone else already signed up with that address' };

    if (other) {
      // A row Chuck seeded: claim it. It stays confirmed, and they know about the
      // list already, so no welcome email.
      if (mine) notifyDeleteSub(mine);
      if (mine && mine.rowIndex < other.rowIndex) other.rowIndex--;
      other.userId = userId;
      other.kinds = kinds;
      if (other.status === 'unsubscribed') {
        other.status = 'pending';
        other.token = Utilities.getUuid();
      }
      if (!other.welcomedAt && other.status === 'confirmed') other.welcomedAt = nowIso;
      notifyWriteSub(other);
      return { sub: other, confirm: other.status === 'pending' };
    }

    if (mine && mine.address === address && mine.status === 'confirmed') {
      mine.kinds = kinds;
      notifyWriteSub(mine);
      return { sub: mine };
    }

    // New, changed, re-subscribing, or still pending (resend the confirm link).
    var sub = mine || {
      id: Utilities.getUuid(), userId: userId, channel: 'email', createdAt: nowIso,
      confirmedAt: '', welcomedAt: '',
    };
    if (sub.address !== address || sub.status !== 'pending') sub.token = Utilities.getUuid();
    sub.address = address;
    sub.kinds = kinds;
    sub.status = 'pending';
    sub.confirmedAt = '';
    notifyWriteSub(sub);
    return { sub: sub, confirm: true };
  });
  if (result.error) return result;

  if (result.confirm) {
    var sent = notifyEmail(result.sub.address, notifyConfirmMessage(notifyLink('confirm', result.sub.token)));
    if (!sent) return { error: 'Saved, but the confirmation email couldn’t be sent. Try again later.' };
  }
  return { subscription: notifyPublicSub(result.sub) };
}

function notifyByToken(body, apply) {
  var missing = requireFields(body, ['token']);
  if (missing) return missing;
  var token = clean(body.token);
  var subs = notifyReadSubs();
  for (var i = 0; i < subs.length; i++) {
    if (subs[i].token === token) {
      apply(subs[i]);
      notifyWriteSub(subs[i]);
      return { subscription: notifyPublicSub(subs[i]) };
    }
  }
  return { error: 'That link is no longer valid. Open “Email updates” in the app to sign up again.' };
}

function confirmSubscription(body) {
  return notifyByToken(body, function (sub) {
    if (sub.status === 'confirmed') return;
    var nowIso = new Date().toISOString();
    sub.status = 'confirmed';
    sub.confirmedAt = nowIso;
    // The confirmation email already told them what they signed up for.
    if (!sub.welcomedAt) sub.welcomedAt = nowIso;
  });
}

function unsubscribe(body) {
  return notifyByToken(body, function (sub) {
    sub.status = 'unsubscribed';
  });
}

function notifyRequireAdmin(body) {
  var missing = requireFields(body, ['requester']);
  if (missing) return missing;
  if (clean(body.requester) !== ADMIN_USER_ID) return { error: 'Only the playlist curator can do that' };
  return null;
}

/** The note box's state: the month the next saved note is for, and this month's send. */
function notifyNoteState(ctx) {
  var today = notifyToday(new Date());
  var target = notifyNoteTarget(today, ctx);
  var row = notifyFindNote(ctx.notes, target.month) || {};
  return {
    note: {
      month: target.month,
      scheduledFor: target.scheduledFor,
      sendsThisMorning: target.sendsThisMorning,
      missedThisMorning: target.missedThisMorning,
      text: row.text || '',
      updatedAt: row.updatedAt || '',
      today: today.ymd,
      currentMonth: target.currentMonth,
      currentSentAt: target.currentSentAt,
    },
  };
}

function notifyNoteContext() {
  return {
    notes: readAll(NOTES_SHEET, NOTES_HEADERS).map(function (n) {
      n.month = normalizeMonthCell(n.month);
      return n;
    }),
    sends: readAll(SENDS_SHEET, SENDS_HEADERS),
    lastRun: PropertiesService.getScriptProperties().getProperty('NOTIFY_LAST_RUN') || '',
  };
}

function getNote(body) {
  var denied = notifyRequireAdmin(body);
  if (denied) return denied;
  return notifyNoteState(notifyNoteContext());
}

function saveNote(body) {
  var denied = notifyRequireAdmin(body);
  if (denied) return denied;
  if (!NOTIFY_MONTHLY_ENABLED) return { error: 'The monthly note is turned off for now' };
  var ctx = notifyNoteContext();
  var target = notifyNoteTarget(notifyToday(new Date()), ctx);
  notifySaveNoteRow(target.month, { text: clean(body.text), updatedAt: new Date().toISOString() });
  return notifyNoteState(notifyNoteContext());
}

/**
 * Sends { text } now as this month's note: at most once a month (Sends key
 * monthly-YYYY-MM), and the curator always gets a copy, so a spoofed admin can't
 * mail the list unseen. If the saved upcoming note has the same text, it's
 * cleared so it doesn't go out twice.
 */
function sendNoteNow(body) {
  var denied = notifyRequireAdmin(body);
  if (denied) return denied;
  if (!NOTIFY_MONTHLY_ENABLED) return { error: 'The monthly note is turned off for now' };
  var text = clean(body.text);
  if (!text) return { error: 'Write the note first' };

  var plan = withSheetLock(function () {
    var ctx = notifyNoteContext();
    var today = notifyToday(new Date());
    var key = 'monthly-' + today.month;
    if (notifySendFor(ctx.sends, key)) return { error: 'This month’s note has already gone out' };
    var target = notifyNoteTarget(today, ctx);
    var upcoming = notifyFindNote(ctx.notes, target.month);
    var nowIso = new Date().toISOString();
    appendRecord(SENDS_SHEET, SENDS_HEADERS, {
      key: key, kind: 'monthly', sentAt: nowIso, recipients: '', result: 'sending',
    });
    notifySaveNoteRow(today.month, { text: text, updatedAt: nowIso, sentAt: nowIso });
    if (upcoming && target.month !== today.month && upcoming.text === text) {
      notifySaveNoteRow(target.month, { text: '', updatedAt: nowIso });
    }
    var subs = notifyReadSubs();
    var messages = subs
      .filter(function (s) {
        return s.status === 'confirmed' && s.channel === 'email' && notifyKindsOf(s).indexOf('monthly') !== -1;
      })
      .map(function (s) { return { sub: s, parts: { note: text } }; });
    return { key: key, messages: messages, curatorCopy: notifyCuratorCopyAddress(subs, messages) };
  });
  if (plan.error) return plan;

  var result = notifyDeliver(plan.messages);
  if (plan.curatorCopy) {
    var copy = notifyCompose({ note: text }, notifyCuratorAlias(), NOTIFY_APP_URL);
    copy.subject = '[Copy] ' + copy.subject;
    notifyEmail(plan.curatorCopy, copy);
  }
  withSheetLock(function () {
    notifySetSendResult(plan.key, result.sentByKind.monthly || 0, result.summary + ' (send now)');
  });
  return notifyNoteState(notifyNoteContext());
}

/** Where the curator's copy goes, or '' if they already got it as a subscriber. */
function notifyCuratorCopyAddress(subs, messages) {
  for (var i = 0; i < messages.length; i++) {
    if (messages[i].sub.userId === ADMIN_USER_ID) return '';
  }
  var prop = PropertiesService.getScriptProperties().getProperty('NOTIFY_CURATOR_EMAIL');
  if (prop) return prop;
  var mine = notifyUserSub(subs, ADMIN_USER_ID);
  if (mine) return mine.address;
  return Session.getEffectiveUser().getEmail();
}
