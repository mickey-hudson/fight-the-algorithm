// Case-, accent- and punctuation-insensitive, so "Don’t Stop Me Now" matches "dont stop me now".
export function normalizeForMatch(value) {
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
export function artistsOverlap(a, b) {
  if (!a || !b) return false
  const padA = ` ${a} `
  const padB = ` ${b} `
  return padA.includes(padB) || padB.includes(padA)
}
