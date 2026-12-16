// When the host's own event page / card shows a "Door" button: the day before the event through 10 AM the morning after its last night
// (the door session window ends 6 h after the event; supabase/deploy/door-links/door_links.sql door_ctx_ends). Dates are the event's
// calendar days (event_date / end_date as printed on the flyer), compared in the event's time zone (America/Detroit by default).
const dayKey = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? m[1] + '-' + m[2] + '-' + m[3] : '' }
const shift = (key, n) => { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
function localParts(now, tz) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(now)).map((x) => [x.type, x.value]))
    return { key: p.year + '-' + p.month + '-' + p.day, hour: Number(p.hour) }
  } catch { return null }
}
export function doorDay(ev, now = Date.now(), tz) {
  const start = dayKey(ev?.event_date)
  if (!start) return false
  const end = dayKey(ev?.end_date) > start ? dayKey(ev.end_date) : start
  const t = localParts(now, tz || ev?.event_tz || 'America/Detroit')
  if (!t) return false
  if (t.key < shift(start, -1)) return false
  if (t.key <= end) return true
  return t.key === shift(end, 1) && t.hour < 10
}
