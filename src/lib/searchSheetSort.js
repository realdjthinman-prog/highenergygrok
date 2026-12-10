import { eventStatus, dateKey, isMultiDate, nextDay, todayKey } from './eventTime.js'

// Order for the search sheet: live and upcoming events first (soonest first), then past events (most recent first).
// The day an event is "at" is its next date for multi-date events, else its event_date. Past = eventStatus says 'past'.
const dayOf = (ev, today) => {
  if (isMultiDate(ev)) {
    const n = nextDay(ev, today)
    return n || dateKey(ev.event_date)
  }
  return dateKey(ev.event_date)
}

export function sortSearchResults(events, now = new Date()) {
  const today = todayKey('America/Detroit', now)
  const keyed = events.map((ev, i) => ({ ev, i, past: eventStatus(ev, now) === 'past' ? 1 : 0, day: dayOf(ev, today) || '' }))
  keyed.sort((a, b) => {
    if (a.past !== b.past) return a.past - b.past
    const c = a.day.localeCompare(b.day)
    if (c) return a.past ? -c : c // upcoming: soonest first; past: most recent first
    return a.i - b.i
  })
  return keyed.map(k => k.ev)
}
