import { useEffect, useRef, useState } from 'react'
import figrinIcon from '../assets/figrin-dan.png'
import { searchSongs } from '../itunes'

const EMPTY = { song: '', artist: '', genre: '', notes: '' }

// How long to wait after the last keystroke in Song/Artist before checking for a
// repeat and searching Apple Music.
const CHECK_DELAY_MS = 600

// Song characters needed before searching Apple Music.
const MIN_SEARCH_LENGTH = 2

// Where the form is in picking the exact Apple Music track (specs/002):
//   choosing  — showing search results; submitting needs a pick or "Can't find it"
//   matched   — a result was picked
//   unmatched — "Can't find it", or an edited song that was saved that way
//   legacy    — editing a song from before matching existed; saving leaves it as is
function initialMatch(initial) {
  if (!initial) return { state: 'choosing', match: null }
  if (initial.matchStatus === 'matched' && initial.appleId) {
    return {
      state: 'matched',
      match: {
        appleId: initial.appleId,
        artworkUrl: initial.artworkUrl || '',
        trackName: initial.song,
        artistName: initial.artist,
        collectionName: '',
      },
    }
  }
  if (initial.matchStatus === 'unmatched') return { state: 'unmatched', match: null }
  return { state: 'legacy', match: null }
}

export default function SongForm({
  onSubmit,
  initial,
  submitLabel = 'Add suggestion',
  onCancel,
  genrePlaceholder = 'Pop, Jazz, Hyperpop…',
  // Optional async (song, artist, appleId) => the most recent matching suggestion, or
  // null. When given, the form warns before re-suggesting a song.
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
  const [{ state: matchState, match }, setMatchInfo] = useState(() => initialMatch(initial))
  // The latest Apple Music search: { term, results, error }. Kept while a newer
  // search runs, so the list doesn't flicker on every keystroke.
  const [searchResult, setSearchResult] = useState(null)
  const searchCache = useRef(new Map())
  // One shared player: starting a preview stops whichever was playing.
  const audioRef = useRef(null)
  const [playingId, setPlayingId] = useState('')

  const song = fields.song.trim()
  const artist = fields.artist.trim()
  const appleId = matchState === 'matched' ? match.appleId : ''
  const checkKey =
    checkDuplicate && song && artist ? `${song}\u0000${artist}\u0000${appleId}` : ''
  const searchTerm =
    matchState === 'choosing' && song.length >= MIN_SEARCH_LENGTH
      ? `${song} ${artist}`.trim()
      : ''

  useEffect(() => {
    if (!searchTerm) return
    let cancelled = false
    const timer = setTimeout(() => {
      const cached = searchCache.current.get(searchTerm)
      const search = cached ? Promise.resolve(cached) : searchSongs(searchTerm)
      search
        .then((results) => {
          searchCache.current.set(searchTerm, results)
          if (!cancelled) setSearchResult({ term: searchTerm, results, error: '' })
        })
        .catch(
          (err) =>
            !cancelled &&
            setSearchResult((prev) => ({
              term: searchTerm,
              results: prev?.results || [],
              error: err.message || 'Search failed',
            }))
        )
    }, CHECK_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [searchTerm])

  // Stop any preview when the form goes away.
  useEffect(() => () => audioRef.current?.pause(), [])

  useEffect(() => {
    if (!checkKey) return
    let cancelled = false
    const timer = setTimeout(() => {
      checkDuplicate(song, artist, appleId)
        .then((match) => !cancelled && setDupResult({ key: checkKey, match }))
        // A failed check shouldn't block suggesting; treat it as unique.
        .catch(() => !cancelled && setDupResult({ key: checkKey, match: null }))
    }, CHECK_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // song/artist/appleId are encoded in checkKey.
  }, [checkKey, checkDuplicate])

  const checking = Boolean(checkKey) && dupResult?.key !== checkKey
  const duplicate = checkKey && !checking ? dupResult.match : null

  const searching = Boolean(searchTerm) && searchResult?.term !== searchTerm
  // A broken search never blocks a suggestion: it's saved as unmatched instead.
  const searchFailed = matchState === 'choosing' && Boolean(searchResult?.error)
  const needsPick = matchState === 'choosing' && !searchFailed

  function set(key) {
    return (e) => {
      setFields((prev) => ({ ...prev, [key]: e.target.value }))
      // Retyping the song or artist means it's a different song: choose again.
      if ((key === 'song' || key === 'artist') && matchState !== 'choosing') {
        setMatchInfo({ state: 'choosing', match: null })
      }
    }
  }

  function stopPreview() {
    audioRef.current?.pause()
    setPlayingId('')
  }

  function togglePreview(result) {
    if (playingId === result.appleId) {
      stopPreview()
      return
    }
    if (!audioRef.current) {
      audioRef.current = new Audio()
      audioRef.current.addEventListener('ended', () => setPlayingId(''))
    }
    const audio = audioRef.current
    audio.src = result.previewUrl
    audio.play().catch(() => setPlayingId(''))
    setPlayingId(result.appleId)
  }

  function pick(result) {
    stopPreview()
    setFields((prev) => ({
      ...prev,
      song: result.trackName.slice(0, 200),
      artist: result.artistName.slice(0, 200),
      genre: prev.genre.trim() ? prev.genre : result.genre.slice(0, 50),
    }))
    setMatchInfo({ state: 'matched', match: result })
  }

  function cantFindIt() {
    stopPreview()
    setMatchInfo({ state: 'unmatched', match: null })
  }

  function searchAgain() {
    setMatchInfo({ state: 'choosing', match: null })
  }

  // The Apple Music fields to save, or none to leave a legacy song as it was.
  function matchFields() {
    if (matchState === 'matched') {
      return { appleId: match.appleId, artworkUrl: match.artworkUrl, matchStatus: 'matched' }
    }
    if (matchState === 'legacy') return {}
    return { appleId: '', artworkUrl: '', matchStatus: 'unmatched' }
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
        ...matchFields(),
      })
      stopPreview()
      setFields(EMPTY)
      setDupResult(null)
      setMatchInfo(initialMatch(null))
      setSearchResult(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const valid = song && artist && !needsPick

  return (
    <form className="card song-form" onSubmit={handleSubmit}>
      <label htmlFor="song">Song *</label>
      <input id="song" value={fields.song} onChange={set('song')} maxLength={200} autoFocus />

      <label htmlFor="artist">Artist *</label>
      <input id="artist" value={fields.artist} onChange={set('artist')} maxLength={200} />

      {matchState === 'matched' && (
        <div className="match-row">
          {match.artworkUrl && <img src={match.artworkUrl} alt="" className="match-art" />}
          <div className="match-text">
            <span className="match-title">✓ {fields.song}</span>
            <span className="match-sub">{fields.artist}</span>
          </div>
          <button type="button" className="link-button" onClick={searchAgain}>
            Change
          </button>
        </div>
      )}
      {(matchState === 'unmatched' || matchState === 'legacy') && (
        <p className="match-note">
          {matchState === 'unmatched'
            ? 'No Apple Music match. That’s fine, it’ll be added by hand.'
            : 'Not matched to Apple Music.'}{' '}
          <button type="button" className="link-button" onClick={searchAgain}>
            Search Apple Music
          </button>
        </p>
      )}
      {matchState === 'choosing' && song && (
        <div className="match-picker" aria-busy={searching}>
          <p className="match-hint" role="status">
            {searchFailed
              ? 'Song search isn’t working right now. You can still suggest it; it’ll be saved without an Apple Music match.'
              : searching
                ? 'Searching Apple Music…'
                : searchResult?.results.length
                  ? 'Pick the exact version:'
                  : searchResult
                    ? 'No matches on Apple Music.'
                    : song.length < MIN_SEARCH_LENGTH
                      ? 'Keep typing to search Apple Music.'
                      : 'Searching Apple Music…'}
          </p>
          {searchResult?.results.length > 0 && (
            <ul className="match-results">
              {searchResult.results.map((r) => (
                <li key={r.appleId} className="match-result">
                  {r.previewUrl ? (
                    <button
                      type="button"
                      className="preview-button"
                      aria-label={
                        playingId === r.appleId
                          ? `Stop preview of ${r.trackName}`
                          : `Play preview of ${r.trackName}`
                      }
                      aria-pressed={playingId === r.appleId}
                      onClick={() => togglePreview(r)}
                    >
                      {playingId === r.appleId ? '■' : '▶'}
                    </button>
                  ) : (
                    <span className="preview-button placeholder" aria-hidden="true" />
                  )}
                  <button type="button" className="match-pick" onClick={() => pick(r)}>
                    {r.artworkUrl && <img src={r.artworkUrl} alt="" className="match-art" />}
                    <span className="match-text">
                      <span className="match-title">{r.trackName}</span>
                      <span className="match-sub">
                        {r.artistName}
                        {r.collectionName && ` · ${r.collectionName}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!searchFailed && (
            <button type="button" className="link-button" onClick={cantFindIt}>
              Can’t find it
            </button>
          )}
        </div>
      )}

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
