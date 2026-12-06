// Calendar data helpers (pure): which days have events, filter chips (venue / DJ / promoter) and suggestions from
// the people the user follows. Every event here is one row (series are NOT collapsed: each date is its own day).
import { eventDays, eventStatus, sortChronological } from './eventTime.js'
import { entertainersOf, normalizeName } from './entertainers.js'
import { organizersOf } from './organizer.js'

// day key -> events on that day (multi-date events appear on each of their days). Events in chronological order.
export function eventsByDay(events) {
  const map = new Map()
  for (const ev of events || []) for (const d of eventDays(ev)) {
    const list = map.get(d) || []
    list.push(ev)
    map.set(d, list)
  }
  return map
}

const venueOf = (ev) => String(ev?.venue || '').trim()
export const FILTER_KINDS = [
  { kind: 'venue', label: 'Venue' },
  { kind: 'dj', label: 'DJ' },
  { kind: 'promoter', label: 'Promoter' },
]
function namesFor(ev, kind) {
  if (kind === 'venue') { const v = venueOf(ev); return v ? [{ key: normalizeName(v), name: v }] : [] }
  if (kind === 'dj') return entertainersOf(ev)
  return organizersOf(ev).map(name => ({ key: normalizeName(name), name }))
}

// Options for each chip, most events first (ties by name). Only names that are on at least one event.
export function filterOptions(events) {
  const out = {}
  for (const { kind } of FILTER_KINDS) {
    const m = new Map()
    for (const ev of events || []) for (const n of namesFor(ev, kind)) {
      if (!n.key) continue
      const cur = m.get(n.key) || { key: n.key, name: n.name, count: 0 }
      cur.count++
      m.set(n.key, cur)
    }
    out[kind] = [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }
  return out
}

// filters: { venue?: key, dj?: key, promoter?: key }; every set filter must match (AND).
export function applyFilters(events, filters = {}) {
  const active = FILTER_KINDS.filter(({ kind }) => filters[kind])
  if (!active.length) return events
  return (events || []).filter(ev => active.every(({ kind }) => namesFor(ev, kind).some(n => n.key === filters[kind])))
}

// Upcoming events featuring someone the user follows, not already saved. `follows`: { djs?, venues?, promoters? }
// (Sets of normalized keys). Returns [{ ev, why }] in date order.
export function suggestions(events, savedIds, follows = {}, now = new Date()) {
  const out = []
  for (const ev of sortChronological(events || [], now)) {
    if (savedIds?.has(ev.id) || eventStatus(ev, now) === 'past') continue
    const dj = follows.djs?.size ? entertainersOf(ev).find(e => follows.djs.has(e.key)) : null
    const venue = !dj && follows.venues?.size && follows.venues.has(normalizeName(venueOf(ev))) ? venueOf(ev) : ''
    const promo = !dj && !venue && follows.promoters?.size ? organizersOf(ev).find(n => follows.promoters.has(normalizeName(n))) : ''
    const why = dj?.name || venue || promo
    if (why) out.push({ ev, why })
  }
  return out
}
