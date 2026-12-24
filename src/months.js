// Month grouping uses the viewer's local timezone — the friend group shares one.

export function monthKey(value) {
  const d = value instanceof Date ? value : new Date(value)
  if (isNaN(d)) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function monthLabel(key) {
  const [year, month] = key.split('-').map(Number)
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
  })
}

export function currentMonthKey() {
  return monthKey(new Date())
}

// The rolling Active crate: a song is on it for ACTIVE_DAYS from pushedAt, the
// moment the curator marked it as added to the playlists. Must match
// ACTIVE_DAYS in apps-script/Code.gs.
export const ACTIVE = 'active'
export const ACTIVE_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

export function activeUntil(song) {
  const pushed = new Date(song.pushedAt || '')
  return isNaN(pushed) ? null : new Date(pushed.getTime() + ACTIVE_DAYS * DAY_MS)
}

export function isActive(song, now = new Date()) {
  const until = activeUntil(song)
  return Boolean(until) && now < until
}

// Whole days left on Active, rounded up: 1 on the last day, 0 once it's off.
export function activeDaysLeft(song, now = new Date()) {
  const until = activeUntil(song)
  return until ? Math.max(0, Math.ceil((until - now) / DAY_MS)) : 0
}

// The main page's "All <year>" crates (specs/005), keyed all-YYYY: every song
// suggested that year. The key is also its Playlists row's month value; must match
// ALL_YEAR_PATTERN in apps-script/Code.gs.
export function allYearKey(value) {
  const key = monthKey(value)
  return key && `all-${key.slice(0, 4)}`
}

// The year in an all-YYYY key, or '' for any other crate.
export function allYearOf(crate) {
  return /^all-(\d{4})$/.exec(crate)?.[1] || ''
}

// Whether a song belongs in a crate: 'all', 'active', all-YYYY, or a crateKey value
// (a month on the main page, a year on the holiday page).
export function inCrate(song, crate, crateKey = monthKey, now = new Date()) {
  if (crate === 'all') return true
  if (crate === ACTIVE) return isActive(song, now)
  if (allYearOf(crate)) return allYearKey(song.createdAt) === crate
  return crateKey(song.createdAt) === crate
}

// The holiday season runs from the day after US Thanksgiving (the fourth
// Thursday of November) through December 31. Must match holidaySeasonStart()
// in apps-script/Code.gs.
export function holidaySeasonStart(year) {
  const nov1 = new Date(year, 10, 1).getDay()
  const thanksgiving = 1 + ((4 - nov1 + 7) % 7) + 21
  return new Date(year, 10, thanksgiving + 1)
}

export function isHolidaySeason(now = new Date()) {
  return now >= holidaySeasonStart(now.getFullYear())
}

// Sheets sometimes turns a typed "2026-07" into a real date, which the backend
// serializes as an ISO string — normalize either form to a month key.
// Yearly (all-YYYY) and holiday (christmas-YYYY) playlist keys pass through as-is.
export function normalizeMonth(value) {
  const v = String(value || '').trim()
  if (v.toLowerCase() === 'all') return 'all'
  if (v.toLowerCase() === ACTIVE) return ACTIVE
  if (/^(all|christmas)-\d{4}$/i.test(v)) return v.toLowerCase()
  if (/^\d{4}-\d{2}$/.test(v)) return v
  return monthKey(v)
}
