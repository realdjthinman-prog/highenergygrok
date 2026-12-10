import { eventTitle } from './text.js'
import { entertainersOf } from './entertainers.js'
import { organizersOf } from './organizer.js'

// What the card itself shows: title, venue, address / city and the "Presented by" names.
const visibleText = (ev) => [eventTitle(ev), ev.venue, ev.venue_address, ev.city, ...organizersOf(ev)].filter(Boolean).join(' ').toLowerCase()
const words = (q) => String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean)

// Every word of the query must be somewhere in the event: card text, lineup or description.
export function matches(ev, q) {
  const hay = [visibleText(ev), ev.description, ...entertainersOf(ev).map(e => e.name)].filter(Boolean).join(' ').toLowerCase()
  return words(q).every(w => hay.includes(w))
}

// Why a result came up when the card does not show it: the lineup names (kept in the "more" sheet) or the description.
// null when the title, venue, address or "Presented by" line already shows the match, or when there is no text query.
export function matchNote(ev, q) {
  const ws = words(q)
  if (!ws.length) return null
  const seen = visibleText(ev)
  const rest = ws.filter(w => !seen.includes(w))
  if (!rest.length) return null
  const names = entertainersOf(ev).map(e => e.name).filter(n => rest.some(w => n.toLowerCase().includes(w)))
  if (names.length) return `Matched: ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2} more` : ''}`
  if (rest.some(w => String(ev.description || '').toLowerCase().includes(w))) return 'Matched in the description'
  return null
}
