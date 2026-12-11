// The rails under the full-screen event card: events related to the one on screen, built only from data the feed already holds
// (no extra queries, no categories). Each rail is one reason, in this order, and an event appears in the first rail it fits:
//   venue    - same venue (venue_id, else the same venue name)
//   promoter - shares a promoter on the byline (organizersOf)
//   weekend  - the same Fri-Sun weekend (a weekday event: that day and the 3 after it)
// Only events dated within WINDOW_DAYS either side of the event's own date (user, 2026-12-11: "14 days backward and forward").
// Empty rails are left out. Each rail is in date order and capped at `max` cards.
import { dateKey, dayDiff } from './eventTime.js'
import { organizersOf } from './organizer.js'
import { calmTitle } from './text.js'

export const WINDOW_DAYS = 14

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const utc = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
const addDays = (k, n) => { const d = utc(k); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const short = (k) => utc(k).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

// [first, last] day keys of the weekend an event belongs to.
export function weekendWindow(k) {
  const dow = utc(k).getUTCDay() // 0 Sun .. 6 Sat
  if (dow === 5) return [k, addDays(k, 2)]
  if (dow === 6) return [addDays(k, -1), addDays(k, 1)]
  if (dow === 0) return [addDays(k, -2), k]
  return [k, addDays(k, 3)]
}

// "Dec 11 – 13", or "Dec 30 – Jan 1" across a month
export function rangeLabel(a, b) {
  const [ma, mb] = [utc(a).getUTCMonth(), utc(b).getUTCMonth()]
  return ma === mb ? `${short(a)} – ${utc(b).getUTCDate()}` : `${short(a)} – ${short(b)}`
}

export function relatedRails(events, ev, { max = 10, windowDays = WINDOW_DAYS } = {}) {
  const k = ev ? dateKey(ev.event_date) : ''
  if (!k) return []
  const pool = (events || [])
    .filter(e => e && e.id !== ev.id)
    .map(e => ({ e, d: dateKey(e.event_date) }))
    .filter(x => x.d && Math.abs(dayDiff(k, x.d)) <= windowDays)
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
  const used = new Set()
  const take = (test) => {
    const out = []
    for (const x of pool) { if (out.length >= max) break; if (!used.has(x.e.id) && test(x)) out.push(x.e) }
    out.forEach(e => used.add(e.id))
    return out
  }
  const rails = []
  const venue = norm(calmTitle(ev.venue || ''))
  if (venue || ev.venue_id) {
    const items = take(({ e }) => (ev.venue_id && e.venue_id === ev.venue_id) || (venue && norm(calmTitle(e.venue || '')) === venue))
    if (items.length) rails.push({ key: 'venue', icon: 'pin', label: calmTitle(ev.venue || '') || 'Same venue', items })
  }
  const orgs = organizersOf(ev)
  const mine = new Set(orgs.map(norm).filter(Boolean))
  if (mine.size) {
    const items = take(({ e }) => organizersOf(e).some(o => mine.has(norm(o))))
    if (items.length) rails.push({ key: 'promoter', icon: 'user', label: orgs[0], items })
  }
  const [a, b] = weekendWindow(k)
  const items = take(({ d }) => d >= a && d <= b)
  if (items.length) rails.push({ key: 'weekend', icon: 'cal', label: rangeLabel(a, b), items })
  return rails
}
