import { useEffect, useState } from 'react'
import figrinIcon from '../assets/figrin-dan.png'

const EMPTY = { song: '', artist: '', genre: '', notes: '' }

// How long to wait after the last keystroke in Song/Artist before checking for a repeat.
const CHECK_DELAY_MS = 600

export default function SongForm({
  onSubmit,
  initial,
  submitLabel = 'Add suggestion',
  onCancel,
  genrePlaceholder = 'Pop, Jazz, Hyperpop…',
  // Optional async (song, artist) => the most recent matching suggestion, or null.
  // When given, the form warns before re-suggesting a song.
  checkDuplicate,
}) {
  const [fields, setFields] = useState(() =>
    initial
      ? {
          song: initial.song,
          artist: initial.artist,
          genre: initial.genre,
          notes: initial.notes,
        }
      : EMPTY
  )
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  // The duplicate check's result, tagged with the song/artist it was run for so a
  // result for stale input is never shown: { key, match } once settled.
  const [dupResult, setDupResult] = useState(null)

  const song = fields.song.trim()
  const artist = fields.artist.trim()
  const checkKey = checkDuplicate && song && artist ? `${song}\u0000${artist}` : ''

  useEffect(() => {
    if (!checkKey) return
    let cancelled = false
    const timer = setTimeout(() => {
      checkDuplicate(song, artist)
        .then((match) => !cancelled && setDupResult({ key: checkKey, match }))
        // A failed check shouldn't block suggesting; treat it as unique.
        .catch(() => !cancelled && setDupResult({ key: checkKey, match: null }))
    }, CHECK_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // song/artist are encoded in checkKey.
  }, [checkKey, checkDuplicate])

  const checking = Boolean(checkKey) && dupResult?.key !== checkKey
  const duplicate = checkKey && !checking ? dupResult.match : null

  function set(key) {
    return (e) => setFields((prev) => ({ ...prev, [key]: e.target.value }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      await onSubmit({
        song: fields.song.trim(),
        artist: fields.artist.trim(),
        genre: fields.genre.trim(),
        notes: fields.notes.trim(),
      })
      setFields(EMPTY)
      setDupResult(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const valid = song && artist

  return (
    <form className="card song-form" onSubmit={handleSubmit}>
      <label htmlFor="song">Song *</label>
      <input id="song" value={fields.song} onChange={set('song')} maxLength={200} autoFocus />

      <label htmlFor="artist">Artist *</label>
      <input id="artist" value={fields.artist} onChange={set('artist')} maxLength={200} />

      <label htmlFor="genre">Genre</label>
      <input
        id="genre"
        value={fields.genre}
        onChange={set('genre')}
        maxLength={50}
        placeholder={genrePlaceholder}
      />

      <label htmlFor="notes">Why this song?</label>
      <textarea
        id="notes"
        value={fields.notes}
        onChange={set('notes')}
        maxLength={2000}
        rows={3}
        placeholder="What makes it worth a listen?"
      />

      {error && <p className="status error">Couldn’t save: {error}</p>}
      {duplicate && (
        <p className="duplicate-warning" role="status">
          This song was already suggested on {formatDate(duplicate.createdAt)}, would you still
          like to suggest it?
        </p>
      )}
      <div className="form-actions">
        <button
          className={duplicate ? 'primary same-song-button' : 'primary'}
          type="submit"
          disabled={!valid || submitting || checking}
          aria-busy={checking}
        >
          {submitting ? (
            'Saving…'
          ) : checking ? (
            <>
              <span className="spinner" aria-hidden="true" /> Checking for repeats…
            </>
          ) : duplicate ? (
            <>
              <img src={figrinIcon} alt="" className="same-song-icon" /> Play That Same Song!
            </>
          ) : (
            submitLabel
          )}
        </button>
        {onCancel && (
          <button type="button" className="link-button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}

function formatDate(value) {
  const date = new Date(value)
  if (isNaN(date)) return 'an earlier date'
  return date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}
