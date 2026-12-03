// "Calm case": flyers are often typed in ALL CAPS. We stop the shouting without touching anything the
// organizer deliberately mixed: fully-uppercase words become Capitalized, known acronyms and numbers stay.
const ACRONYMS = new Set(['DJ', 'MC', 'NYC', 'NYE', 'USA', 'VIP', 'ATL', 'DMV', 'DC', 'LA', 'UK', 'BBQ', 'EP', 'LP', 'TBA', 'AM', 'PM', 'II', 'III', 'IV', 'RNB'])
const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with'])

export function calmTitle(title) {
  const s = String(title ?? '').trim().replace(/\s+/g, ' ')
  if (!s) return ''
  let first = true
  return s.replace(/[A-Za-z][A-Za-z']*/g, (w, offset) => {
    const isFirst = first && offset === 0
    first = false
    if (w.length === 1) return isFirst ? w.toUpperCase() : w // "A", "X", "I"
    if (w !== w.toUpperCase()) return w // already mixed / lower: leave as typed
    if (ACRONYMS.has(w)) return w
    const lower = w.toLowerCase()
    if (!isFirst && SMALL.has(lower)) return lower
    return lower[0].toUpperCase() + lower.slice(1)
  })
}
