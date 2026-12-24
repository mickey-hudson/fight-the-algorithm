import { APPS_SCRIPT_URL } from './config'
import { normalizeMonth } from './months'
import { createNotifyMock } from './mockNotify'

// POST bodies are sent as plain text (fetch's default for string bodies) rather than
// application/json: Apps Script can't answer CORS preflight OPTIONS requests, and
// text/plain keeps the request "simple" so no preflight happens.
async function post(payload) {
  const res = await fetch(APPS_SCRIPT_URL, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(`Request failed (${res.status})`)
  const data = await res.json()
  if (data.error) throw new Error(data.error)
  return data
}

async function get() {
  const res = await fetch(APPS_SCRIPT_URL)
  if (!res.ok) throw new Error(`Request failed (${res.status})`)
  const data = await res.json()
  if (data.error) throw new Error(data.error)
  return data
}

export const isMockMode = !APPS_SCRIPT_URL

export async function fetchAll() {
  if (isMockMode) return mockFetchAll()
  return get()
}

// Song calls take an optional `list` ('christmas' for the holiday edition);
// the backend uses it to pick the Songs or ChristmasSongs tab.
function songsCollection(list) {
  return list === 'christmas' ? 'christmasSongs' : 'songs'
}

export async function addSong({ list, ...fields }) {
  // The real backend defaults inPlaylists; the mock has to do it itself.
  if (isMockMode) return mockAdd(songsCollection(list), { inPlaylists: 'false', ...fields })
  const data = await post({ action: 'addSong', list, ...fields })
  return data.song
}

export async function addComment(fields) {
  if (isMockMode) return mockAdd('comments', fields)
  const data = await post({ action: 'addComment', ...fields })
  return data.comment
}

export async function editSong({ list, ...fields }) {
  if (isMockMode) return mockEdit(songsCollection(list), fields)
  const data = await post({ action: 'editSong', list, ...fields })
  return data.song
}

export async function deleteSong({ list, ...fields }) {
  if (isMockMode) return mockDelete(songsCollection(list), fields)
  return post({ action: 'deleteSong', list, ...fields })
}

export async function editComment(fields) {
  if (isMockMode) return mockEdit('comments', fields)
  const data = await post({ action: 'editComment', ...fields })
  return data.comment
}

export async function deleteComment(fields) {
  if (isMockMode) return mockDelete('comments', fields)
  return post({ action: 'deleteComment', ...fields })
}

export async function setInPlaylists({ list, ...fields }) {
  if (isMockMode) return mockSetInPlaylists(songsCollection(list), fields)
  const data = await post({ action: 'setInPlaylists', list, ...fields })
  return data.song
}

// Admin: push a song whose Apple Music add failed to the playlists still missing it.
export async function retryApple({ list, ...fields }) {
  if (isMockMode) return mockRetryApple(songsCollection(list), fields)
  const data = await post({ action: 'retryApple', list, ...fields })
  return data.song
}

// Admin: the Apple Music playlists the backend can write to, as [{ id, name }].
export async function listApplePlaylists(fields) {
  if (isMockMode) return mockListApplePlaylists()
  const data = await post({ action: 'listApplePlaylists', ...fields })
  return data.playlists
}

export async function setPlaylistLinks(fields) {
  if (isMockMode) return mockSetPlaylistLinks(fields)
  const data = await post({ action: 'setPlaylistLinks', ...fields })
  return data.playlist
}

export async function addUser(fields) {
  if (isMockMode) return mockAddUser(fields)
  const data = await post({ action: 'addUser', ...fields })
  return data.user
}

export async function editUser(fields) {
  if (isMockMode) return mockEditUser(fields)
  const data = await post({ action: 'editUser', ...fields })
  return data.user
}

// --- Email notifications (specs/004) ---
// Subscription calls return { status, kinds, maskedAddress } (or null): the backend
// never sends a full address back. Note calls return the monthly note box's state.

export async function getMySubscription(fields) {
  if (isMockMode) return notifyMock.getMySubscription(fields)
  const data = await post({ action: 'getMySubscription', ...fields })
  return data.subscription
}

// address: a new address, '' to stop all emails, or leave it out to keep the current one.
export async function setMySubscription(fields) {
  if (isMockMode) return notifyMock.setMySubscription(fields)
  const data = await post({ action: 'setMySubscription', ...fields })
  return data.subscription
}

export async function confirmSubscription(fields) {
  if (isMockMode) return notifyMock.confirmSubscription(fields)
  const data = await post({ action: 'confirmSubscription', ...fields })
  return data.subscription
}

export async function unsubscribe(fields) {
  if (isMockMode) return notifyMock.unsubscribe(fields)
  const data = await post({ action: 'unsubscribe', ...fields })
  return data.subscription
}

export async function getNote(fields) {
  if (isMockMode) return notifyMock.getNote(fields)
  const data = await post({ action: 'getNote', ...fields })
  return data.note
}

export async function saveNote(fields) {
  if (isMockMode) return notifyMock.saveNote(fields)
  const data = await post({ action: 'saveNote', ...fields })
  return data.note
}

export async function sendNoteNow(fields) {
  if (isMockMode) return notifyMock.sendNoteNow(fields)
  const data = await post({ action: 'sendNoteNow', ...fields })
  return data.note
}

// --- Mock backend (used until APPS_SCRIPT_URL is configured) ---

// v3: meatloafs became loaf/firstTimer badge flags on comments.
// v4: holiday edition (christmasSongs + christmas-YYYY playlist rows).
// v5: pushedAt + the rolling Active list (seed songs dated relative to today).
// v6: Apple Music matching (appleId / artworkUrl / matchStatus, specs/002).
// v7: Apple Music push (appleState, playlists' appleLibraryId, specs/003).
// v8: holiday songs push to their christmas-YYYY playlist too.
// v9: All <year> playlists (all-YYYY rows, specs/005) and a song from 2025.
const MOCK_KEY = 'fta-mock-data-v9'

// The simulated Apple Music connection: localStorage['fta-mock-apple'] = 'ok'
// (default) | 'fail' (pushes fail, e.g. a rate limit) | 'expired' (Chuck's token
// is dead: pushes fail with 401 and the admin banner shows).
const MOCK_APPLE_KEY = 'fta-mock-apple'

function mockAppleMode() {
  const mode = localStorage.getItem(MOCK_APPLE_KEY)
  return mode === 'fail' || mode === 'expired' ? mode : 'ok'
}

// Seed dates relative to when the seed is first loaded, so the Active list
// always has songs at the edges of its 30-day window.
function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
}

const MOCK_SEED = {
  users: [
    {
      id: 'seed-u1',
      firstName: 'Sam',
      lastName: '',
      alias: 'DJ Samwise',
      createdAt: '2026-06-01T12:00:00.000Z',
    },
    {
      id: 'seed-u2',
      firstName: 'Alex',
      lastName: 'Chen',
      alias: 'DJ Loaf',
      createdAt: '2026-06-01T12:00:00.000Z',
    },
    {
      id: 'seed-u3',
      firstName: 'Jordan',
      lastName: 'Rivera',
      alias: 'Moonchild',
      createdAt: '2026-06-01T12:00:00.000Z',
    },
  ],
  songs: [
    {
      id: 'seed-1',
      song: 'Pink Pony Club',
      artist: 'Chappell Roan',
      genre: 'Pop',
      userId: 'seed-u1',
      notes: 'The key change at the end gets me every time.',
      createdAt: '2026-07-01T12:00:00.000Z',
      appleId: '1675173768',
      artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/41/bc/fb/41bcfb43-91d5-931d-5747-fb381803143f/23UMGIM21715.rgb.jpg/100x100bb.jpg',
      matchStatus: 'matched',
    },
    {
      id: 'seed-2',
      song: 'Paranoid Android',
      artist: 'Radiohead',
      genre: 'Rock',
      userId: 'seed-u2',
      notes: 'Three songs in one. A classic for a reason.',
      createdAt: '2026-07-03T12:00:00.000Z',
      appleId: '1097861770',
      artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/07/60/ba/0760ba0f-148c-b18f-d0ff-169ee96f3af5/634904078164.png/100x100bb.jpg',
      matchStatus: 'matched',
    },
    {
      id: 'seed-3',
      song: 'Pink Moon',
      artist: 'Nick Drake',
      genre: 'Folk',
      userId: 'seed-u3',
      notes: 'Two minutes of perfect quiet.',
      createdAt: '2026-06-15T12:00:00.000Z',
    },
    // Active: pushed 1 and 29 days ago are on it; 31 and 40 days ago have rolled off.
    {
      id: 'seed-4',
      song: 'Espresso',
      artist: 'Sabrina Carpenter',
      genre: 'Pop',
      userId: 'seed-u2',
      notes: 'Pure sugar, no apologies.',
      createdAt: daysAgo(3),
      inPlaylists: 'true',
      pushedAt: daysAgo(1),
      appleId: '1752214923',
      artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/a1/1c/ca/a11ccab6-7d4c-e041-d028-998bcebeb709/24UMGIM61704.rgb.jpg/100x100bb.jpg',
      matchStatus: 'matched',
      appleState: 'pushed',
    },
    {
      id: 'seed-5',
      song: 'Archangel',
      artist: 'Burial',
      genre: 'Electronic',
      userId: 'seed-u3',
      notes: 'Night bus music.',
      createdAt: daysAgo(30),
      inPlaylists: 'true',
      pushedAt: daysAgo(29),
      appleId: '893175788',
      artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/9d/0f/1c/9d0f1c2b-2fae-d8ac-3920-ce9ec5bc85b5/7982.jpg/100x100bb.jpg',
      matchStatus: 'matched',
      // Made the month and All <year> playlists but not the other two.
      appleState: 'failed:all,active:HTTP 429',
    },
    {
      id: 'seed-6',
      song: 'Maps',
      artist: 'Yeah Yeah Yeahs',
      genre: 'Indie',
      userId: 'seed-u1',
      notes: 'Wait, they don’t love you like I love you.',
      createdAt: daysAgo(33),
      inPlaylists: 'true',
      pushedAt: daysAgo(31),
      // Marked after specs/003 with no Apple match: Chuck adds it by hand.
      appleState: 'manual',
    },
    {
      id: 'seed-7',
      song: 'Harvest Moon',
      artist: 'Neil Young',
      genre: 'Folk',
      userId: 'seed-u2',
      notes: 'For the slow dance at the end of the night.',
      createdAt: daysAgo(42),
      inPlaylists: 'true',
      pushedAt: daysAgo(40),
    },
    // Suggested recently but not added to the playlists yet: on its month, not Active.
    // Saved via "Can't find it", so admins see "no Apple match".
    {
      id: 'seed-8',
      song: 'Glue',
      artist: 'Bicep',
      genre: 'Electronic',
      userId: 'seed-u3',
      notes: '',
      createdAt: daysAgo(1),
      inPlaylists: 'false',
      appleId: '',
      artworkUrl: '',
      matchStatus: 'unmatched',
    },
    // From an earlier year: on All and All 2025, never All 2026.
    {
      id: 'seed-9',
      song: 'Dreams',
      artist: 'Fleetwood Mac',
      genre: 'Rock',
      userId: 'seed-u1',
      notes: 'Never gets old.',
      createdAt: '2025-12-15T12:00:00.000Z',
      inPlaylists: 'true',
    },
  ],
  christmasSongs: [
    {
      id: 'seed-x1',
      song: 'Christmas Wrapping',
      artist: 'The Waitresses',
      genre: 'New Wave',
      userId: 'seed-u2',
      notes: 'The only Christmas song about running out of cranberry sauce.',
      createdAt: '2025-12-03T12:00:00.000Z',
      inPlaylists: 'true',
      appleState: 'pushed',
      appleId: '793046501',
      artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/d5/f5/95/d5f59504-af8b-2d14-cec3-57f538674fe4/888608005777.jpg/100x100bb.jpg',
      matchStatus: 'matched',
    },
    {
      id: 'seed-x2',
      song: 'Christmas Time Is Here',
      artist: 'Vince Guaraldi Trio',
      genre: 'Jazz',
      userId: 'seed-u3',
      notes: 'Snow falling in audio form.',
      createdAt: '2025-12-10T12:00:00.000Z',
      inPlaylists: 'false',
    },
  ],
  comments: [
    {
      id: 'seed-c1',
      songId: 'seed-2',
      userId: 'seed-u1',
      text: 'Saw this live in 2019, unreal.',
      loaf: true,
      firstTimer: false,
      createdAt: '2026-07-04T12:00:00.000Z',
    },
    {
      id: 'seed-c2',
      songId: 'seed-1',
      userId: 'seed-u3',
      text: 'Never heard this before and now it lives in my head rent-free.',
      loaf: true,
      firstTimer: true,
      createdAt: '2026-07-05T12:00:00.000Z',
    },
    {
      id: 'seed-c3',
      songId: 'seed-x1',
      userId: 'seed-u1',
      text: 'Every December this goes on first.',
      loaf: true,
      firstTimer: false,
      createdAt: '2025-12-04T12:00:00.000Z',
    },
  ],
  // Jun 2026 intentionally has no playlist row, to exercise the "no links" case.
  playlists: [
    {
      month: 'all',
      spotifyUrl: 'https://open.spotify.com/playlist/master-demo',
      appleMusicUrl: 'https://music.apple.com/playlist/master-demo',
      appleLibraryId: 'p.mockAll',
    },
    {
      month: 'all-2026',
      spotifyUrl: '',
      appleMusicUrl: 'https://music.apple.com/playlist/all-2026-demo',
      appleLibraryId: 'p.mockAll2026',
    },
    {
      month: 'active',
      spotifyUrl: '',
      appleMusicUrl: 'https://music.apple.com/playlist/active-demo',
      appleLibraryId: 'p.mockActive',
    },
    {
      month: '2026-07',
      spotifyUrl: 'https://open.spotify.com/playlist/jul-demo',
      appleMusicUrl: '',
    },
    {
      month: 'christmas-2025',
      spotifyUrl: 'https://open.spotify.com/playlist/christmas-2025-demo',
      appleMusicUrl: 'https://music.apple.com/playlist/christmas-2025-demo',
      appleLibraryId: 'p.mockHoliday2025',
    },
  ],
}

// Email notifications (specs/004) keep their own localStorage key, so mockFetchAll
// never returns addresses, just like the real doGet.
const notifyMock = createNotifyMock(() => mockLoad())

function mockLoad() {
  try {
    const stored = localStorage.getItem(MOCK_KEY)
    // Merge with empty defaults so data saved before newer collections existed still works.
    if (stored)
      return {
        users: [],
        songs: [],
        christmasSongs: [],
        comments: [],
        playlists: [],
        ...JSON.parse(stored),
      }
  } catch {
    // fall through to seed
  }
  return structuredClone(MOCK_SEED)
}

async function mockFetchAll() {
  await new Promise((r) => setTimeout(r, 400))
  const mode = mockAppleMode()
  const state = { ok: 'ok', fail: 'error', expired: 'expired' }[mode]
  return { ...mockLoad(), apple: { state, at: new Date().toISOString() } }
}

async function mockAdd(collection, fields) {
  await new Promise((r) => setTimeout(r, 400))
  const data = mockLoad()
  const record = {
    ...fields,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  }
  data[collection].push(record)
  localStorage.setItem(MOCK_KEY, JSON.stringify(data))
  return record
}

async function mockEdit(collection, { id, requester, ...fields }) {
  await new Promise((r) => setTimeout(r, 400))
  const data = mockLoad()
  const record = data[collection].find((r) => r.id === id)
  if (!record) throw new Error('Not found')
  Object.assign(record, fields)
  localStorage.setItem(MOCK_KEY, JSON.stringify(data))
  return record
}

// Mirrors setInPlaylists in apps-script/Code.gs: marking a song added stamps
// pushedAt (unless it already has one) and pushes it to Apple Music (simulated,
// see mockAppleMode); unmarking clears both. Holiday songs go to their holiday
// playlist only.
async function mockSetInPlaylists(collection, { inPlaylists, ...fields }) {
  const data = mockLoad()
  const song = data[collection].find((r) => r.id === fields.id)
  const added = inPlaylists === 'true'
  const pushedAt = added ? song?.pushedAt || new Date().toISOString() : ''
  let appleState = ''
  if (added) {
    const targets = collection === 'christmasSongs' ? ['holiday'] : ['month', 'year', 'all', 'active']
    // A state already set means a repeat click: it's been handled.
    appleState = song?.appleState || mockPushState(song, targets)
    await new Promise((r) => setTimeout(r, 1200)) // pushes take a few seconds for real
  }
  return mockEdit(collection, {
    ...fields,
    inPlaylists: added ? 'true' : 'false',
    pushedAt,
    appleState,
  })
}

// appleState after pushing a song to the given targets, as Code.gs's applePush sets it.
function mockPushState(song, targets) {
  if (!/^\d+$/.test(song?.appleId || '')) return 'manual'
  const mode = mockAppleMode()
  if (mode === 'ok') return 'pushed'
  return `failed:${targets.join(',')}:${mode === 'expired' ? 'HTTP 401' : 'HTTP 500'}`
}

async function mockRetryApple(collection, { id }) {
  const data = mockLoad()
  const song = data[collection].find((r) => r.id === id)
  if (!song) throw new Error('Song not found')
  const match = /^failed:([a-z,]+):/.exec(song.appleState || '')
  if (!match) return song
  await new Promise((r) => setTimeout(r, 1200))
  return mockEdit(collection, { id, appleState: mockPushState(song, match[1].split(',')) })
}

async function mockListApplePlaylists() {
  await new Promise((r) => setTimeout(r, 600))
  const mode = mockAppleMode()
  if (mode === 'expired') throw new Error('Apple Music: HTTP 401')
  if (mode === 'fail') throw new Error('Apple Music: HTTP 500')
  return [
    { id: 'p.mockActive', name: 'Fight the Algorithm' },
    { id: 'p.mockAll', name: 'FTA - All' },
    { id: 'p.mockAll2026', name: 'FTA All 2026' },
    { id: 'p.mockJul', name: 'FTA: July 2026' },
    { id: 'p.mockNow', name: 'FTA: This Month' },
    { id: 'p.mockHoliday2025', name: 'FTA 2025 Holidays' },
    { id: 'p.mockHoliday2026', name: 'FTA 2026 Holidays' },
  ]
}

function mockAliasTaken(data, alias, excludeId) {
  const wanted = alias.trim().toLowerCase()
  return data.users.some(
    (a) => a.id !== excludeId && a.alias.toLowerCase() === wanted
  )
}

async function mockAddUser(fields) {
  const data = mockLoad()
  if (mockAliasTaken(data, fields.alias, null)) {
    await new Promise((r) => setTimeout(r, 400))
    throw new Error('That DJ alias is already taken')
  }
  return mockAdd('users', fields)
}

async function mockEditUser({ id, ...fields }) {
  const data = mockLoad()
  if (mockAliasTaken(data, fields.alias, id)) {
    await new Promise((r) => setTimeout(r, 400))
    throw new Error('That DJ alias is already taken')
  }
  return mockEdit('users', { id, ...fields })
}

async function mockSetPlaylistLinks({ month, requester, spotifyUrl, appleMusicUrl, appleLibraryId }) {
  await new Promise((r) => setTimeout(r, 400))
  const data = mockLoad()
  const idx = data.playlists.findIndex((p) => normalizeMonth(p.month) === month)
  const record = {
    month,
    spotifyUrl: spotifyUrl || '',
    appleMusicUrl: appleMusicUrl || '',
    // Like the backend: a request without the field keeps the stored id.
    appleLibraryId: appleLibraryId ?? data.playlists[idx]?.appleLibraryId ?? '',
  }
  if (idx === -1) data.playlists.push(record)
  else data.playlists[idx] = record
  localStorage.setItem(MOCK_KEY, JSON.stringify(data))
  return record
}

async function mockDelete(collection, { id }) {
  await new Promise((r) => setTimeout(r, 400))
  const data = mockLoad()
  data[collection] = data[collection].filter((r) => r.id !== id)
  if (collection === 'songs' || collection === 'christmasSongs') {
    data.comments = data.comments.filter((c) => c.songId !== id)
  }
  localStorage.setItem(MOCK_KEY, JSON.stringify(data))
  return { ok: true, deletedId: id }
}
