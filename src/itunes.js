// The iTunes Search API, called straight from the browser (CORS is open, no auth).
// Rate limit is about 20 calls/min per IP, so callers debounce and cache. See specs/002.

const SEARCH_URL = 'https://itunes.apple.com/search'
const MAX_RESULTS = 5

// Resolves to up to 5 { appleId, trackName, artistName, collectionName, artworkUrl,
// previewUrl, genre }. Rejects on network errors, rate limiting, or a bad response.
export async function searchSongs(term) {
  const params = new URLSearchParams({
    term,
    entity: 'song',
    limit: String(MAX_RESULTS),
    country: 'us',
  })
  const res = await fetch(`${SEARCH_URL}?${params}`)
  if (!res.ok) throw new Error(`Search failed (${res.status})`)
  const data = await res.json()
  return (data.results || [])
    .filter((r) => r.trackId && r.trackName)
    .slice(0, MAX_RESULTS)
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
