import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  fetchAll,
  addSong,
  addComment,
  editSong,
  deleteSong,
  editComment,
  deleteComment,
  setInPlaylists,
  retryApple,
  listApplePlaylists,
  setPlaylistLinks,
  addUser,
  editUser,
  isMockMode,
} from './api'
import { ADMIN_USER_IDS, MONTHLY_NOTE_ENABLED, NOTIFY_TESTER_IDS } from './config'
import IdentityGate from './components/IdentityGate'
import MonthlyNoteAdmin from './components/MonthlyNoteAdmin'
import NotificationSettings from './components/NotificationSettings'
import ProfileForm from './components/ProfileForm'
import SongForm from './components/SongForm'
import SongList from './components/SongList'
import { byId } from './users'
import { holidaySeasonStart, isHolidaySeason, normalizeMonth } from './months'

const USER_KEY = 'fta-user-id'

// Holiday-page URL, relative to the site root (see vite.config.js).
const HOLIDAY_PATH = '/holiday/'

export default function App({ edition }) {
  const [userId, setUserId] = useState(() => localStorage.getItem(USER_KEY) || '')
  // The selected crate: a month on the main page, a year on the holiday page.
  // The main page opens on Active. The holiday page has no current crate outside the
  // holiday season, so it picks one once the songs load (see below).
  const [month, setMonth] = useState(
    () => edition.initialCrate?.() || edition.seedCrate() || 'all'
  )
  const [users, setUsers] = useState([])
  const [songs, setSongs] = useState([])
  const [comments, setComments] = useState([])
  const [playlists, setPlaylists] = useState([])
  // The backend's last Apple Music call: { state: ok | expired | error, at }, or
  // absent when Apple isn't set up (specs/003).
  const [apple, setApple] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editingProfile, setEditingProfile] = useState(false)
  // Which notification panel is open (specs/004): 'email', 'note' (admin), or ''.
  const [notifyPanel, setNotifyPanel] = useState('')
  // After a suggestion: explains why it isn't on Active yet. Cleared on crate switch.
  const [addNotice, setAddNotice] = useState('')

  useEffect(() => {
    fetchAll()
      .then((data) => {
        const loaded = data[edition.songsKey] || []
        setUsers(data.users || [])
        setSongs(loaded)
        if (!edition.seedCrate()) {
          const newest = loaded
            .map((s) => edition.crateKey(s.createdAt))
            .filter(Boolean)
            .sort()
            .pop()
          setMonth(newest || 'all')
        }
        setComments(data.comments)
        setPlaylists(data.playlists || [])
        setApple(data.apple || null)
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
  }, [edition])

  const usersById = useMemo(() => byId(users), [users])
  // A stored id that no longer exists (user row deleted) falls back to the gate.
  const currentUser = usersById[userId]
  const isAdmin = ADMIN_USER_IDS.includes(userId)
  // Trial (specs/004): only NOTIFY_TESTER_IDS see the email features for now.
  const showNotifications =
    edition.hasNotifications && (!NOTIFY_TESTER_IDS || NOTIFY_TESTER_IDS.includes(userId))
  const curatorAlias = ADMIN_USER_IDS.map((id) => usersById[id]?.alias).find(Boolean)

  function toggleNotifyPanel(panel) {
    setNotifyPanel((open) => (open === panel ? '' : panel))
  }

  function handleSelectUser(id) {
    localStorage.setItem(USER_KEY, id)
    setUserId(id)
    setNotifyPanel('')
  }

  async function handleRegister(fields) {
    const user = await addUser(fields)
    setUsers((prev) => [...prev, user])
    handleSelectUser(user.id)
  }

  async function handleEditProfile(fields) {
    const updated = await editUser({ id: userId, ...fields })
    setUsers((prev) => prev.map((a) => (a.id === userId ? updated : a)))
    setEditingProfile(false)
  }

  async function handleAddSong(fields) {
    const song = await addSong({ ...fields, userId, list: edition.list })
    setSongs((prev) => [...prev, song])
    setShowForm(false)
    // Jump to the new song's crate so the submission is always visible. On the main
    // page that's its month, not Active: songs join Active once they're in the playlists.
    setMonth(edition.crateKey(song.createdAt))
    if (edition.hasActive) {
      const curator = usersById[ADMIN_USER_IDS[0]]?.alias || 'the curator'
      setAddNotice(`Added! It’ll show up on Active once ${curator} adds it to the playlists.`)
    }
  }

  function handleSelectMonth(key) {
    setAddNotice('')
    setMonth(key)
  }

  // Fetches fresh data (not the page's loaded copy) so suggestions made by others
  // since the page loaded are caught too. Searches every month/year of this edition's
  // list. A song picked from Apple Music matches any stored song with the same appleId,
  // however it's spelled. Otherwise (or when no id matches) it's title AND artist: the
  // title must match exactly (ignoring case and punctuation), the artist loosely (see
  // artistsOverlap).
  const checkDuplicate = useCallback(
    async (song, artist, appleId) => {
      const data = await fetchAll()
      const stored = data[edition.songsKey] || []
      const wantSong = normalizeForMatch(song)
      const wantArtist = normalizeForMatch(artist)
      const sameId = appleId ? stored.filter((s) => String(s.appleId || '') === appleId) : []
      const matches = sameId.length
        ? sameId
        : stored.filter(
            (s) =>
              normalizeForMatch(s.song) === wantSong &&
              artistsOverlap(normalizeForMatch(s.artist), wantArtist)
          )
      if (!matches.length) return null
      return matches.reduce((latest, s) =>
        new Date(s.createdAt) > new Date(latest.createdAt) ? s : latest
      )
    },
    [edition]
  )

  async function handleAddComment(songId, text, { loaf, firstTimer }) {
    const comment = await addComment({ songId, userId, text, loaf, firstTimer })
    setComments((prev) => [...prev, comment])
  }

  async function handleEditSong(id, fields) {
    const updated = await editSong({ id, requester: userId, list: edition.list, ...fields })
    setSongs((prev) => prev.map((s) => (s.id === id ? updated : s)))
  }

  async function handleDeleteSong(id) {
    await deleteSong({ id, requester: userId, list: edition.list })
    setSongs((prev) => prev.filter((s) => s.id !== id))
    setComments((prev) => prev.filter((c) => c.songId !== id))
  }

  async function handleSetInPlaylists(songId, value) {
    const updated = await setInPlaylists({
      id: songId,
      requester: userId,
      list: edition.list,
      inPlaylists: value ? 'true' : 'false',
    })
    setSongs((prev) => prev.map((s) => (s.id === songId ? updated : s)))
  }

  async function handleRetryApple(songId) {
    const updated = await retryApple({ id: songId, requester: userId, list: edition.list })
    setSongs((prev) => prev.map((s) => (s.id === songId ? updated : s)))
  }

  const loadApplePlaylists = useCallback(
    () => listApplePlaylists({ requester: userId }),
    [userId]
  )

  async function handleSetPlaylistLinks(month, fields) {
    const updated = await setPlaylistLinks({ month, requester: userId, ...fields })
    setPlaylists((prev) => {
      const idx = prev.findIndex((p) => normalizeMonth(p.month) === normalizeMonth(updated.month))
      if (idx === -1) return [...prev, updated]
      const next = [...prev]
      next[idx] = updated
      return next
    })
  }

  async function handleEditComment(id, text) {
    const updated = await editComment({ id, requester: userId, text })
    setComments((prev) => prev.map((c) => (c.id === id ? updated : c)))
  }

  async function handleDeleteComment(id) {
    await deleteComment({ id, requester: userId })
    setComments((prev) => prev.filter((c) => c.id !== id))
  }

  if (!currentUser) {
    return (
      <IdentityGate
        title={edition.title}
        tagline={edition.tagline}
        users={users}
        loading={loading}
        error={error}
        onSelect={handleSelectUser}
        onRegister={handleRegister}
      />
    )
  }

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>{edition.title}</h1>
          <p className="tagline">{edition.tagline}</p>
        </div>
        <div className="whoami">
          <span className="whoami-identity">
            Signed in as <strong>{currentUser.alias}</strong>
          </span>
          <span className="whoami-actions">
            <button className="link-button" onClick={() => setEditingProfile((v) => !v)}>
              Edit profile
            </button>
            {showNotifications && (
              <>
                <span aria-hidden="true">·</span>
                <button className="link-button" onClick={() => toggleNotifyPanel('email')}>
                  Email updates
                </button>
              </>
            )}
            {showNotifications && isAdmin && MONTHLY_NOTE_ENABLED && (
              <>
                <span aria-hidden="true">·</span>
                <button className="link-button" onClick={() => toggleNotifyPanel('note')}>
                  Monthly note
                </button>
              </>
            )}
            <span aria-hidden="true">·</span>
            <button className="link-button" onClick={() => handleSelectUser('')}>
              Not you?
            </button>
          </span>
        </div>
      </header>

      {edition.id === 'main' && isHolidaySeason() && (
        <a className="edition-link holiday-banner" href={HOLIDAY_PATH}>
          🎄 The Holiday Edition is open — suggest Christmas songs →
        </a>
      )}
      {edition.id === 'holiday' && (
        <a className="edition-link" href="/">
          ← Back to Fight the Algorithm
        </a>
      )}

      {isMockMode && (
        <p className="mock-banner">
          Demo mode — no backend configured, data stays in this browser.
        </p>
      )}

      {isAdmin && edition.pushesToApple && apple?.state === 'expired' && (
        <p className="status error apple-expired">
          Apple Music connection expired. Paste a fresh token in Script Properties (see
          specs/003).
        </p>
      )}

      {editingProfile && (
        <ProfileForm
          initial={currentUser}
          submitLabel="Save profile"
          onSubmit={handleEditProfile}
          onCancel={() => setEditingProfile(false)}
        />
      )}

      {showNotifications && notifyPanel === 'email' && (
        <NotificationSettings
          requester={userId}
          curatorAlias={curatorAlias}
          onClose={() => setNotifyPanel('')}
        />
      )}
      {showNotifications && isAdmin && MONTHLY_NOTE_ENABLED && notifyPanel === 'note' && (
        <MonthlyNoteAdmin requester={userId} onClose={() => setNotifyPanel('')} />
      )}

      {edition.canSubmit() ? (
        <>
          <button className="primary toggle-form" onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Never mind' : edition.suggestLabel}
          </button>
          {showForm && (
            <SongForm
              onSubmit={handleAddSong}
              genrePlaceholder={edition.genrePlaceholder}
              checkDuplicate={checkDuplicate}
            />
          )}
        </>
      ) : (
        <p className="status submissions-closed">
          Holiday suggestions open {formatSeasonStart()} 🎄
        </p>
      )}

      {loading && <p className="status">Loading suggestions…</p>}
      {error && <p className="status error">Couldn’t load suggestions: {error}</p>}
      {addNotice && <p className="status add-notice">{addNotice}</p>}
      {!loading && !error && (
        <SongList
          edition={edition}
          songs={songs}
          comments={comments}
          playlists={playlists}
          usersById={usersById}
          month={month}
          onSelectMonth={handleSelectMonth}
          currentUserId={userId}
          isAdmin={isAdmin}
          onSetInPlaylists={handleSetInPlaylists}
          onRetryApple={handleRetryApple}
          onSetPlaylistLinks={handleSetPlaylistLinks}
          loadApplePlaylists={edition.pushesToApple ? loadApplePlaylists : null}
          onAddComment={handleAddComment}
          onEditSong={handleEditSong}
          onDeleteSong={handleDeleteSong}
          onEditComment={handleEditComment}
          onDeleteComment={handleDeleteComment}
        />
      )}
    </div>
  )
}

// Outside the season it's always before this year's start, since the season
// runs through December 31. e.g. "Friday, Nov 27".
function formatSeasonStart() {
  return holidaySeasonStart(new Date().getFullYear()).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
}

// Case-, accent- and punctuation-insensitive, so "Don’t Stop Me Now" matches "dont stop me now".
function normalizeForMatch(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

// Loose artist match on normalized names: equal, or one contains the other as whole
// words, so "Chick Corea" matches "Chick Corea & Return to Forever" (either way round)
// but "Corea" doesn't match "Coreander".
function artistsOverlap(a, b) {
  if (!a || !b) return false
  const padA = ` ${a} `
  const padB = ` ${b} `
  return padA.includes(padB) || padB.includes(padA)
}
