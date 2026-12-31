// Groups the events feed for the desktop grid: what is on now, today, this week, next week, then month by month.
// Past events are returned separately (most recent first) so the grid can offer them behind a button instead of
// burying the upcoming ones under hundreds of old flyers. Pure, so it is unit-tested (src/lib/desktop/feedGroups.test.mjs).
import { dateKey, dayDiff, eventStatus, isMultiDate, nextDay, todayKey } from './eventTime.js'
import { orderOwnerNyeSections } from './ownerPriority.js'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// The day an event is next on (a multi-date event: its next date; otherwise its date).
function startKey(ev, today) {
  return isMultiDate(ev) ? nextDay(ev, today) : dateKey(ev.event_date)
}

export function groupFeed(events, now = new Date()) {
  const today = todayKey(undefined, now)
  const sections = []
  const byId = new Map()
  const put = (id, label, ev) => {
    let s = byId.get(id)
    if (!s) { s = { id, label, events: [] }; byId.set(id, s); sections.push(s) }
    s.events.push(ev)
  }
  const past = []
  const thisYear = Number(today.slice(0, 4))
  const upcoming = []
  for (const ev of events || []) {
    const st = eventStatus(ev, now)
    if (st === 'past') { past.push(ev); continue }
    upcoming.push({ ev, st, key: startKey(ev, today) })
  }
  upcoming.sort((a, b) => (a.st === 'live' ? 0 : 1) - (b.st === 'live' ? 0 : 1) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  for (const { ev, st, key } of upcoming) {
    const d = dayDiff(today, key)
    if (st === 'live') put('live', 'Happening now', ev)
    else if (d <= 0) put('today', 'Today', ev)
    else if (d === 1) put('tomorrow', 'Tomorrow', ev)
    else if (d < 7) put('week', 'This week', ev)
    else if (d < 14) put('next-week', 'Next week', ev)
    else {
      const y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7))
      put('m' + key.slice(0, 7), y === thisYear ? MONTHS[m - 1] : MONTHS[m - 1] + ' ' + y, ev)
    }
  }
  past.reverse()
  return { sections: orderOwnerNyeSections(sections, now), past }
}
