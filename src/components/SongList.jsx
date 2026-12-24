import { useMemo, useState } from 'react'
import SongCard from './SongCard'
import MonthPills from './MonthPills'
import LoafLog from './LoafLog'
import PlaylistLinks from './PlaylistLinks'
import PlaylistLinksAdmin from './PlaylistLinksAdmin'
import { aliasOf } from '../users'
import { ACTIVE, allYearKey, inCrate, isActive } from '../months'

export default function SongList({
  edition,
  songs,
  comments,
  playlists,
  usersById,
  month,
  onSelectMonth,
  currentUserId,
  isAdmin,
  onSetInPlaylists,
  onRetryApple,
  onSetPlaylistLinks,
  loadApplePlaylists,
  onAddComment,
  onEditSong,
  onDeleteSong,
  onEditComment,
  onDeleteComment,
}) {
  const [genre, setGenre] = useState('')
  const [recommenderId, setRecommenderId] = useState('')
  const [view, setView] = useState('songs') // 'songs' | 'loaf' — sticky across month switches
  const [newestFirst, setNewestFirst] = useState(true)

  // Genre/recommender choices are scoped to a month's songs, so they reset on switch.
  function handleSelectMonth(key) {
    setGenre('')
    setRecommenderId('')
    onSelectMonth(key)
  }

  const { crateKey, crateLabel } = edition

  // Crates are months on the main page and years on the holiday page.
  const months = useMemo(
    () => cratePills(songs, crateKey, crateLabel, edition.seedCrate()),
    [songs, edition, crateKey, crateLabel]
  )
  // Like the current month, the current year always shows, even when it's empty.
  const years = useMemo(
    () =>
      edition.hasAllYears
        ? cratePills(songs, allYearKey, crateLabel, allYearKey(new Date()))
        : [],
    [songs, edition, crateLabel]
  )

  const activeCount = useMemo(
    () => (edition.hasActive ? songs.filter((s) => isActive(s)).length : null),
    [songs, edition]
  )

  const inMonth = useMemo(
    () => songs.filter((s) => inCrate(s, month, crateKey)),
    [songs, month, crateKey]
  )
  const onActive = month === ACTIVE

  const playlistKey = edition.playlistKey(month)
  const playlistLabel = playlistKey ? edition.playlistLabel(month) : ''


  const genres = useMemo(() => unique(inMonth.map((s) => s.genre)), [inMonth])
  const recommenders = useMemo(() => {
    const ids = [...new Set(inMonth.map((s) => s.userId).filter(Boolean))]
    return ids
      .map((id) => ({ id, alias: aliasOf(usersById, id) }))
      .sort((a, b) => a.alias.localeCompare(b.alias))
  }, [inMonth, usersById])

  const visible = inMonth
    .filter((s) => !genre || s.genre === genre)
    .filter((s) => !recommenderId || s.userId === recommenderId)
    .slice()
    // Active is ordered by when songs joined it; everything else by when they were suggested.
    .sort((a, b) => (sortDate(b, onActive) - sortDate(a, onActive)) * (newestFirst ? 1 : -1))

  if (songs.length === 0) {
    return <p className="status">No suggestions yet — be the first!</p>
  }

  return (
    <section>
      <MonthPills
        months={months}
        years={years}
        total={songs.length}
        activeCount={activeCount}
        selected={month}
        onSelect={handleSelectMonth}
      />

      {playlistKey && (
        <PlaylistLinks playlists={playlists} playlistKey={playlistKey} label={playlistLabel} />
      )}
      {playlistKey && isAdmin && (
        <PlaylistLinksAdmin
          playlists={playlists}
          playlistKey={playlistKey}
          label={playlistLabel}
          onSave={onSetPlaylistLinks}
          loadApplePlaylists={loadApplePlaylists}
        />
      )}

      <div className="view-toggle" role="tablist" aria-label="View">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'songs'}
          className={view === 'songs' ? 'view-tab active' : 'view-tab'}
          onClick={() => setView('songs')}
        >
          Suggestions
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'loaf'}
          className={view === 'loaf' ? 'view-tab active' : 'view-tab'}
          onClick={() => setView('loaf')}
        >
          Loaf Log
        </button>
      </div>

      {view === 'loaf' && (
        <LoafLog
          songs={songs}
          comments={comments}
          usersById={usersById}
          month={month}
          crateKey={crateKey}
          crateLabel={crateLabel}
        />
      )}

      {view === 'songs' && (
        <>
          <div className="filters">
            <select value={genre} onChange={(e) => setGenre(e.target.value)} aria-label="Filter by genre">
              <option value="">All genres</option>
              {genres.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
            <select
              value={recommenderId}
              onChange={(e) => setRecommenderId(e.target.value)}
              aria-label="Filter by recommender"
            >
              <option value="">Everyone</option>
              {recommenders.map((r) => (
                <option key={r.id} value={r.id}>{r.alias}</option>
              ))}
            </select>
            <button
              type="button"
              className="sort-toggle"
              onClick={() => setNewestFirst((v) => !v)}
              title={newestFirst ? 'Newest first' : 'Oldest first'}
              aria-label={newestFirst ? 'Sorted newest first; switch to oldest first' : 'Sorted oldest first; switch to newest first'}
            >
              <span className={newestFirst ? 'sort-arrow active' : 'sort-arrow'} aria-hidden="true">↓</span>
              <span className={newestFirst ? 'sort-arrow' : 'sort-arrow active'} aria-hidden="true">↑</span>
            </button>
          </div>

          {inMonth.length === 0 && (
            <p className="status">
              {onActive
                ? 'Nothing on Active right now. Songs land here once they’re added to the playlists.'
                : `No suggestions in ${crateLabel(month)} yet — be the first!`}
            </p>
          )}
          {inMonth.length > 0 && visible.length === 0 && (
            <p className="status">Nothing matches those filters.</p>
          )}
          <ul className="song-list">
            {visible.map((song) => (
              <SongCard
                key={song.id}
                song={song}
                comments={comments.filter((c) => c.songId === song.id)}
                usersById={usersById}
                currentUserId={currentUserId}
                isAdmin={isAdmin}
                appleTargetsLabel={edition.pushesToApple ? edition.appleTargetsLabel : ''}
                showActiveTag={onActive}
                onSetInPlaylists={onSetInPlaylists}
                onRetryApple={onRetryApple}
                onAddComment={onAddComment}
                onEditSong={onEditSong}
                onDeleteSong={onDeleteSong}
                onEditComment={onEditComment}
                onDeleteComment={onDeleteComment}
                badgeIcons={edition.badgeIcons}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

// One pill per crate that has songs, newest first. seed is a crate to show even when empty.
function cratePills(songs, keyOf, labelOf, seed) {
  const counts = new Map(seed ? [[seed, 0]] : [])
  for (const s of songs) {
    const key = keyOf(s.createdAt)
    if (key) counts.set(key, (counts.get(key) || 0) + 1)
  }
  return [...counts.keys()]
    .sort()
    .reverse()
    .map((key) => ({ key, label: labelOf(key), count: counts.get(key) }))
}

function sortDate(song, onActive) {
  return new Date(onActive ? song.pushedAt : song.createdAt)
}

function unique(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b))
}
