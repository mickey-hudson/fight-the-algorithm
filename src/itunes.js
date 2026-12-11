import { normalizeForMatch } from './match'

// The iTunes Search API, called straight from the browser (CORS is open, no auth).
// Rate limit is about 20 calls/min per IP, so callers debounce and cache. See specs/002.

const SEARCH_URL = 'https://itunes.apple.com/search'
const LOOKUP_URL = 'https://itunes.apple.com/lookup'
// Fetched in one call and paged through in the form: the API ignores `offset`.
const MAX_RESULTS = 50
const MAX_ARTISTS = 3
const MAX_CATALOG_SONGS = 200 // per artist; the API's maximum
// A huge catalog can take 6 seconds.
const TIMEOUT_MS = 10000

// Resolves to up to 50 { appleId, trackName, artistName, collectionName, artworkUrl,
// previewUrl, genre }. Rejects on network errors, rate limiting, or a bad response.
export async function searchSongs(term) {
  const results = await getResults(SEARCH_URL, { term, entity: 'song', limit: MAX_RESULTS })
  return toSongs(results)
}

// The artist's own songs with this title, exact titles first. Search leaves some songs
// out however deep you page ("Got You Right" by GoldFord), but the artist's catalog has
// them. Costs two calls, so it's only run when someone asks for more results.
export async function searchArtistCatalog(song, artist) {
  // Titles may carry "(feat. …)" or "[Remix]" on either side: ignore what was typed there.
  const title = normalizeForMatch(song.replace(/[([].*$/, '')) || normalizeForMatch(song)
  if (!title || !artist) return []
  const artists = await getResults(SEARCH_URL, {
    term: artist,
    entity: 'musicArtist',
    limit: MAX_ARTISTS,
  })
  const ids = artists.map((a) => a.artistId).filter(Boolean)
  if (!ids.length) return []
  const songs = toSongs(
    await getResults(LOOKUP_URL, {
      id: ids.join(','),
      entity: 'song',
      limit: MAX_CATALOG_SONGS,
    })
  ).map((s) => ({ ...s, title: normalizeForMatch(s.trackName) }))
  const exact = songs.filter((s) => s.title === title)
  const partial = songs.filter((s) => s.title !== title && ` ${s.title} `.includes(` ${title} `))
  return [...exact, ...partial].map(({ title: _, ...s }) => s)
}

async function getResults(url, params) {
  const res = await fetch(`${url}?${new URLSearchParams({ ...params, country: 'us' })}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`Search failed (${res.status})`)
  const data = await res.json()
  return data.results || []
}

// Lookups also return the artists themselves; those have no trackId. The same track can
// come back twice, so keep the first of each.
function toSongs(results) {
  const seen = new Set()
  return results
    .filter((r) => r.trackId && r.trackName && !seen.has(r.trackId) && seen.add(r.trackId))
    .map((r) => ({
      appleId: String(r.trackId),
      trackName: r.trackName,
      artistName: r.artistName || '',
      collectionName: r.collectionName || '',
      artworkUrl: r.artworkUrl100 || '',
      previewUrl: r.previewUrl || '',
      genre: r.primaryGenreName || '',
    }))
}

// Same catalog page for everyone in the group (US storefront; see the spec's open
// questions). Shown to admins only, so Chuck can add the exact track by hand.
export function appleMusicSongUrl(appleId) {
  return `https://music.apple.com/us/song/${appleId}`
}
