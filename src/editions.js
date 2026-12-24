import { ACTIVE, allYearOf, currentMonthKey, isHolidaySeason, monthKey, monthLabel } from './months'
import meatloafIcon from './assets/meatloaf.png'
import scubaIcon from './assets/scuba-steve.png'
import meatloafSantaIcon from './assets/meatloaf-santa.png'
import scubaSantaIcon from './assets/scuba-steve-santa.png'

// The two pages of the app. Everything that differs between the normal monthly
// suggestions and the holiday edition lives here, so components read
// from the edition instead of branching on which page they're on.
//
// A "crate" is the unit the pill strip filters by: a month (YYYY-MM) on the
// main page, a year (YYYY) on the holiday page, or 'all' on either. The main
// page also has 'active', the rolling list of songs added to the playlists in
// the last 30 days (see isActive in months.js), and 'all-YYYY', everything
// suggested in one year (specs/005).

function mainCrateLabel(crate) {
  if (crate === ACTIVE) return 'Active'
  const year = allYearOf(crate)
  return year ? `All ${year}` : monthLabel(crate)
}

export const EDITIONS = {
  main: {
    id: 'main',
    list: undefined, // backend default: the Songs tab
    songsKey: 'songs',
    title: 'Fight the Algorithm',
    tagline: 'Songs from friends, not the feed.',
    hasActive: true,
    // "All 2026", "All 2027", … pills between the months and All.
    hasAllYears: true,
    // Email updates and the curator's monthly note (specs/004) live on the main page only.
    hasNotifications: true,
    // Marking a song added pushes it to the Apple Music playlists (specs/003, 005):
    // its month, All <year>, All and Active.
    pushesToApple: true,
    appleTargetsLabel: 'its month, All <year>, All and Active Apple Music playlists',
    crateKey: monthKey,
    crateLabel: mainCrateLabel,
    // Always show the current month, even before anyone has suggested anything.
    seedCrate: () => currentMonthKey(),
    // Open on the rolling Active list rather than the seed month.
    initialCrate: () => ACTIVE,
    // Playlists are keyed by month; 'all' is the master playlist, 'all-YYYY' a
    // year's, and 'active' the rolling one.
    playlistKey: (crate) => crate,
    playlistLabel: (crate) =>
      crate === 'all' ? 'Master playlist' : `${mainCrateLabel(crate)} playlist`,
    canSubmit: () => true,
    suggestLabel: '+ Suggest a song',
    genrePlaceholder: 'Pop, Jazz, Hyperpop…',
    // Images for the L.O.A.F. and First Timer comment badges.
    badgeIcons: { loaf: meatloafIcon, firstTimer: scubaIcon },
  },
  holiday: {
    id: 'holiday',
    list: 'christmas', // backend: the ChristmasSongs tab
    songsKey: 'christmasSongs',
    hasActive: false,
    hasAllYears: false,
    hasNotifications: false,
    // Pushes to that year's holiday playlist only, never a month, All or Active.
    pushesToApple: true,
    appleTargetsLabel: 'this year’s holiday Apple Music playlist',
    title: 'Fight the Algorithm: Holiday Edition',
    tagline: 'Songs from friends, not the mall speakers.',
    crateKey: (value) => {
      const d = new Date(value)
      return isNaN(d) ? '' : String(d.getFullYear())
    },
    crateLabel: (year) => `Christmas ${year}`,
    // Only the holiday season has a "current" crate worth showing empty.
    seedCrate: () => (isHolidaySeason() ? String(new Date().getFullYear()) : null),
    // One holiday playlist per year; there's no holiday master playlist.
    playlistKey: (crate) => (crate === 'all' ? null : `christmas-${crate}`),
    playlistLabel: (crate) => `Christmas ${crate} playlist`,
    canSubmit: () => isHolidaySeason(),
    suggestLabel: '+ Suggest a holiday song',
    genrePlaceholder: 'Classic, Jazz, Mariah…',
    badgeIcons: { loaf: meatloafSantaIcon, firstTimer: scubaSantaIcon },
  },
}
