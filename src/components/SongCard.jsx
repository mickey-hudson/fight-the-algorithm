import { useState } from 'react'
import CommentSection from './CommentSection'
import ConfirmButton from './ConfirmButton'
import SongForm from './SongForm'
import { aliasOf } from '../users'
import { activeDaysLeft, activeUntil } from '../months'
import { appleMusicSongUrl } from '../itunes'

export default function SongCard({
  song,
  comments,
  usersById,
  currentUserId,
  isAdmin,
  pushesToApple = false,
  showActiveTag = false,
  onSetInPlaylists,
  onRetryApple,
  onAddComment,
  onEditSong,
  onDeleteSong,
  onEditComment,
  onDeleteComment,
  badgeIcons,
}) {
  const [showComments, setShowComments] = useState(false)
  const [editing, setEditing] = useState(false)
  // Admin playlist actions: 'adding' | 'removing' | 'retrying' while a request runs
  // (Apple Music pushes take a few seconds), and the last one's error.
  const [busy, setBusy] = useState('')
  const [actionError, setActionError] = useState('')
  const isOwner = song.userId === currentUserId
  const added = inPlaylists(song)
  // Matched to an Apple Music track (specs/002). Legacy rows have no matchStatus.
  const matched = song.matchStatus === 'matched' && /^\d+$/.test(song.appleId || '')

  async function runAction(kind, action) {
    setBusy(kind)
    setActionError('')
    try {
      await action()
    } catch (err) {
      setActionError(err.message)
    } finally {
      setBusy('')
    }
  }

  if (editing) {
    return (
      <li className="card song-card">
        <SongForm
          initial={song}
          submitLabel="Save changes"
          onCancel={() => setEditing(false)}
          onSubmit={async (fields) => {
            await onEditSong(song.id, fields)
            setEditing(false)
          }}
        />
      </li>
    )
  }

  return (
    <li className="card song-card">
      {/* Artwork top-left; title, then artist with the genre chip inline after it,
          stacked beside it. Long names wrap within that column, never under the art. */}
      <div className="song-heading">
        {song.artworkUrl && <img src={song.artworkUrl} alt="" className="song-art" />}
        <div className="song-heading-text">
          <h2>{song.song}</h2>
          <p className="song-artist">
            {song.artist}
            {/* A real space, not just margin: it vanishes when the chip wraps. */}
            {song.genre && (
              <>
                {' '}
                <span className="genre-chip">{song.genre}</span>
              </>
            )}
          </p>
        </div>
      </div>
      {song.notes && <p className="song-notes">“{song.notes}”</p>}
      <p className="song-meta">
        from <strong>{aliasOf(usersById, song.userId)}</strong> ·{' '}
        <span className="nowrap">{formatDate(song.createdAt)}</span>
        {showActiveTag && <ActiveTag song={song} />}
      </p>

      <div className="card-actions">
        <button className="link-button" onClick={() => setShowComments((v) => !v)}>
          {showComments
            ? 'Hide comments'
            : comments.length
              ? `Comments (${comments.length})`
              : 'Add a comment'}
        </button>
        {isOwner && (
          <>
            <button className="link-button" onClick={() => setEditing(true)}>
              Edit
            </button>
            <ConfirmButton
              label="Delete"
              confirmLabel="Delete song + comments?"
              onConfirm={() => onDeleteSong(song.id)}
            />
          </>
        )}
        {/* Admin only, kept together so the link stays beside the toggle when the
            row wraps. Chuck opens the exact track to add it; everyone else listens
            through the playlists, so there's no song link or preview for them. */}
        {isAdmin && (
          <span className="admin-actions">
            <button
              className={added ? 'playlist-toggle added' : 'playlist-toggle'}
              aria-pressed={added}
              disabled={!!busy}
              title={
                !pushesToApple
                  ? "Track whether you've added this song to the Spotify / Apple Music playlists"
                  : added
                    ? 'Take it back off (removes it from the Apple Music playlists; Spotify is by hand)'
                    : 'Adds it to the Apple Music playlists; Spotify is still by hand'
              }
              onClick={() =>
                runAction(added ? 'removing' : 'adding', () => onSetInPlaylists(song.id, !added))
              }
            >
              {busy === 'adding'
                ? 'Adding…'
                : busy === 'removing'
                  ? 'Removing…'
                  : added
                    ? '✓ In playlists'
                    : 'Add to playlists'}
            </button>
            <AppleState
              state={song.appleState}
              retrying={busy === 'retrying'}
              onRetry={() => runAction('retrying', () => onRetryApple(song.id))}
            />
            {matched && (
              <a
                className="apple-link"
                href={appleMusicSongUrl(song.appleId)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Apple Music ↗
              </a>
            )}
            {song.matchStatus === 'unmatched' && song.appleState !== 'manual' && (
              <span className="no-match-note" title="Add this one to the playlists by hand">
                no Apple match
              </span>
            )}
            {actionError && <span className="apple-state warn">Couldn’t save: {actionError}</span>}
          </span>
        )}
      </div>

      {showComments && (
        <CommentSection
          comments={comments}
          usersById={usersById}
          currentUserId={currentUserId}
          onAdd={(text, badges) => onAddComment(song.id, text, badges)}
          onEdit={onEditComment}
          onDelete={onDeleteComment}
          badgeIcons={badgeIcons}
        />
      )}
    </li>
  )
}

// The Apple Music push outcome (specs/003), admin only. Blank shows nothing.
function AppleState({ state, retrying, onRetry }) {
  if (state === 'pushed') return <span className="apple-state ok">✓ Apple</span>
  if (state === 'manual') return <span className="apple-state">Add to Apple by hand (no match)</span>
  const failed = /^failed:[^:]*:(.*)$/.exec(state || '')
  if (!failed) return null
  return (
    <span className="apple-state warn" title={failed[1]}>
      ⚠ Apple add failed{' '}
      <button className="link-button" disabled={retrying} onClick={onRetry}>
        {retrying ? 'Retrying…' : 'Retry'}
      </button>
    </span>
  )
}

// How long the song has left on the rolling Active list.
function ActiveTag({ song }) {
  const days = activeDaysLeft(song)
  if (!days) return null
  return (
    <span className="active-tag" title={`On Active until ${formatDate(activeUntil(song))}`}>
      {days === 1 ? 'last day on Active' : `${days} days left on Active`}
    </span>
  )
}

// Songs from before the inPlaylists column existed have a blank/missing value
// and are assumed to already be in the playlists; only an explicit false means
// "not added yet".
function inPlaylists(song) {
  return String(song.inPlaylists ?? '').toLowerCase() !== 'false'
}

function formatDate(iso) {
  const date = new Date(iso)
  if (isNaN(date)) return ''
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}
