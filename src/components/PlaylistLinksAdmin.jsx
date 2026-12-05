import { useEffect, useState } from 'react'
import { normalizeMonth } from '../months'

// Admin-only control (see App's isAdmin) for setting the Spotify / Apple Music
// links for the selected crate's playlist (a month, the master playlist, or a
// christmas-YYYY holiday playlist), replacing the need to edit the Playlists
// sheet by hand. With loadApplePlaylists (main page only, specs/003) it also picks
// the Apple Music library playlist the backend pushes songs to (appleLibraryId).
export default function PlaylistLinksAdmin({
  playlists,
  playlistKey,
  label,
  onSave,
  loadApplePlaylists,
}) {
  const entry = playlists.find((p) => normalizeMonth(p.month) === playlistKey)
  const [editing, setEditing] = useState(false)
  const [fields, setFields] = useState(() => draftFrom(entry))
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  // Chuck's writable Apple playlists, fetched each time the form opens.
  const [applePlaylists, setApplePlaylists] = useState(null)
  const [appleError, setAppleError] = useState('')

  // Switching crates should always start from that playlist's saved links, not
  // whatever was left over in the form.
  useEffect(() => {
    setFields(draftFrom(entry))
    setEditing(false)
    setError('')
  }, [playlistKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!editing || !loadApplePlaylists) return
    let cancelled = false
    setApplePlaylists(null)
    setAppleError('')
    loadApplePlaylists()
      .then((list) => !cancelled && setApplePlaylists(list))
      .catch((err) => !cancelled && setAppleError(err.message))
    return () => {
      cancelled = true
    }
  }, [editing, loadApplePlaylists])

  function set(key) {
    return (e) => setFields((prev) => ({ ...prev, [key]: e.target.value }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      await onSave(playlistKey, {
        spotifyUrl: fields.spotifyUrl.trim(),
        appleMusicUrl: fields.appleMusicUrl.trim(),
        // Without the picker, leave the field out so the backend keeps the stored id.
        ...(loadApplePlaylists ? { appleLibraryId: fields.appleLibraryId } : {}),
      })
      setEditing(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  // Mid-sentence, "Master playlist" reads better lowercased; month and holiday
  // labels start with proper nouns and stay as they are.
  const buttonLabel = label === 'Master playlist' ? 'master playlist' : label

  if (!editing) {
    return (
      <button className="link-button playlist-admin-toggle" onClick={() => setEditing(true)}>
        {entry ? `Edit ${buttonLabel} links` : `Set ${buttonLabel} links`}
      </button>
    )
  }

  return (
    <form className="card playlist-admin-form" onSubmit={handleSubmit}>
      <label htmlFor="spotifyUrl">Spotify URL</label>
      <input
        id="spotifyUrl"
        type="url"
        value={fields.spotifyUrl}
        onChange={set('spotifyUrl')}
        placeholder="https://open.spotify.com/playlist/…"
      />

      <label htmlFor="appleMusicUrl">Apple Music URL</label>
      <input
        id="appleMusicUrl"
        type="url"
        value={fields.appleMusicUrl}
        onChange={set('appleMusicUrl')}
        placeholder="https://music.apple.com/playlist/…"
      />

      {loadApplePlaylists && (
        <>
          <label htmlFor="appleLibraryId">Apple Music playlist (songs are added here)</label>
          <select
            id="appleLibraryId"
            value={fields.appleLibraryId}
            onChange={set('appleLibraryId')}
            disabled={!applePlaylists && !appleError}
          >
            <option value="">
              {applePlaylists || appleError ? 'None' : 'Loading your playlists…'}
            </option>
            {/* Keep the saved choice selectable even if the list is missing it or failed. */}
            {fields.appleLibraryId &&
              !applePlaylists?.some((p) => p.id === fields.appleLibraryId) && (
                <option value={fields.appleLibraryId}>Current ({fields.appleLibraryId})</option>
              )}
            {(applePlaylists || []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {appleError && (
            <p className="status error">Couldn’t load Apple Music playlists: {appleError}</p>
          )}
        </>
      )}

      {error && <p className="status error">Couldn’t save: {error}</p>}
      <div className="form-actions">
        <button className="primary" type="submit" disabled={submitting}>
          {submitting ? 'Saving…' : 'Save links'}
        </button>
        <button type="button" className="link-button" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function draftFrom(entry) {
  return {
    spotifyUrl: entry?.spotifyUrl || '',
    appleMusicUrl: entry?.appleMusicUrl || '',
    appleLibraryId: entry?.appleLibraryId || '',
  }
}
