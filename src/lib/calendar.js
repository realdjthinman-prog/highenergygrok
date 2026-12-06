import { dateKey, dateLines, dateParts, eventDays as eventDaysOf, formatTimeRange, isMultiDate } from './eventTime.js'
import { eventTitle } from './text.js'

const pad = (n) => String(n).padStart(2, '0')
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, m => '\\' + m)
const ymd = (k) => k.replace(/-/g, '')
const hm = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? { h: +m[1], m: +m[2] } : null }

// One VEVENT: a day, its start / end time and its label.
function vevent(ev, now, { uid, date, start, end, label, desc }) {
  const s = hm(start), e = hm(end)
  const title = label ? `${eventTitle(ev)} – ${label}` : eventTitle(ev)
  const lines = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d{3}/g, '')}`, `SUMMARY:${esc(title)}`]
  const next = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10) }
  if (s) {
    lines.push(`DTSTART:${ymd(date)}T${pad(s.h)}${pad(s.m)}00`)
    if (e) {
      const endDate = e.h * 60 + e.m <= s.h * 60 + s.m ? next(date) : date
      lines.push(`DTEND:${ymd(endDate)}T${pad(e.h)}${pad(e.m)}00`)
    } else lines.push(`DTEND:${ymd(date)}T${pad(Math.min(23, s.h + 4))}${pad(s.m)}00`)
  } else {
    lines.push(`DTSTART;VALUE=DATE:${ymd(date)}`, `DTEND;VALUE=DATE:${ymd(next(date))}`)
  }
  const where = [ev.venue, ev.venue_address].filter(Boolean).join(', ')
  if (where) lines.push(`LOCATION:${esc(where)}`)
  const url = typeof window !== 'undefined' ? `${window.location.origin}/e/${ev.id}` : ''
  const text = [desc, url].filter(Boolean).join('\n')
  if (text) lines.push(`DESCRIPTION:${esc(text)}`)
  if (url) lines.push(`URL:${url}`)
  lines.push('END:VEVENT')
  return lines
}

// A minimal .ics for one event. Times are "floating" local times (no zone), so the calendar shows the same wall
// clock the flyer does; events without a start time become all-day. Overnight events end the next day.
// A multi-date event is ONE calendar entry per printed date (its own time and label), or one all-day / timed entry per day of a plain range.
export function buildIcs(ev, now = new Date()) {
  const head = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//High Energy Events//EN', 'CALSCALE:GREGORIAN']
  let body
  if (isMultiDate(ev) && dateParts(ev).length) {
    const lines = dateLines(ev, now)
    body = dateParts(ev).flatMap((p, i) => vevent(ev, now, {
      uid: `${ev.id}-${i + 1}@highenergy`, date: p.date, start: p.start_time, end: p.end_time, label: p.label,
      desc: lines[i]?.text || formatTimeRange(p.start_time, p.end_time),
    }))
  } else if (isMultiDate(ev)) {
    // a plain range with no list: one entry per day, all with the event's printed time
    const days = eventDaysOf(ev)
    body = days.flatMap((d, i) => vevent(ev, now, { uid: `${ev.id}-${i + 1}@highenergy`, date: d, start: ev.start_time, end: ev.end_time, desc: formatTimeRange(ev.start_time, ev.end_time) }))
  } else {
    body = vevent(ev, now, { uid: `${ev.id}@highenergy`, date: dateKey(ev.event_date), start: ev.start_time, end: ev.end_time, desc: formatTimeRange(ev.start_time, ev.end_time) })
  }
  return [...head, ...body, 'END:VCALENDAR'].join('\r\n') + '\r\n'
}

export function downloadIcs(ev) {
  const blob = new Blob([buildIcs(ev)], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${eventTitle(ev).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'event'}.ics`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
