import { eventStatus } from './eventTime.js'

// /door (the Door hub opened from the main menu): which events to list, and in what order.
// Coming up / happening now: soonest first (tonight's event at the top). Earlier: the last 30 days, most recent first, so a host can
// still open last night's guest list. Removed events are left out.
const dayKey = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? m[1] + '-' + m[2] + '-' + m[3] : '' }
const shift = (key, n) => { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const endKey = (ev) => { const s = dayKey(ev?.event_date); const e = dayKey(ev?.end_date); return e > s ? e : s }

export function splitDoorEvents(rows, now = new Date(), recentDays = 30) {
  const seen = new Set()
  const upcoming = [], earlier = []
  const today = new Date(now).toISOString().slice(0, 10)
  const cutoff = shift(today, -recentDays - 1)
  for (const ev of Array.isArray(rows) ? rows : []) {
    if (!ev?.id || seen.has(ev.id) || ev.removed_at || ev.status === 'removed' || !dayKey(ev.event_date)) continue
    seen.add(ev.id)
    if (eventStatus(ev, new Date(now)) !== 'past') upcoming.push(ev)
    else if (endKey(ev) >= cutoff) earlier.push(ev)
  }
  upcoming.sort((a, b) => dayKey(a.event_date).localeCompare(dayKey(b.event_date)) || String(a.title || '').localeCompare(String(b.title || '')))
  earlier.sort((a, b) => endKey(b).localeCompare(endKey(a)) || String(a.title || '').localeCompare(String(b.title || '')))
  return { upcoming, earlier }
}

// Who sees "Door" in the menu: a signed-in admin, or a signed-in account that owns at least one event (the same people who saw the
// old Door pill on their own event cards), once the ticket engine is on. Door-link staff use their own /d/<token> link instead.
export function showDoorMenu({ user = null, isAdmin = false, owned = null, engine = true } = {}) {
  if (!user || !engine) return false
  return isAdmin === true || !!(owned && owned.size > 0)
}
