import { dateKey, formatTimeRange } from './eventTime.js'
import { eventTitle } from './text.js'

const pad = (n) => String(n).padStart(2, '0')
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, m => '\\' + m)
const ymd = (k) => k.replace(/-/g, '')
const hm = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? { h: +m[1], m: +m[2] } : null }

// A minimal .ics for one event. Times are "floating" local times (no zone), so the calendar shows the same wall
// clock the flyer does; events without a start time become all-day. Overnight events end the next day.
export function buildIcs(ev, now = new Date()) {
  const date = dateKey(ev.event_date)
  const s = hm(ev.start_time), e = hm(ev.end_time)
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//High Energy Events//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${ev.id}@highenergy`, `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d{3}/g, '')}`, `SUMMARY:${esc(eventTitle(ev))}`]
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
  const desc = [formatTimeRange(ev.start_time, ev.end_time), url].filter(Boolean).join('\n')
  if (desc) lines.push(`DESCRIPTION:${esc(desc)}`)
  if (url) lines.push(`URL:${url}`)
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.join('\r\n') + '\r\n'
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
