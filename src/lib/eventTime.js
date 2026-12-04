// Event date/time helpers for the chronological swipe view.
//
// Why this exists: `event_date` is a calendar date (YYYY-MM-DD, or midnight-UTC ISO from older rows).
// `new Date('2026-12-12')` parses as UTC midnight, which renders as Dec 11 in America/Detroit
// (the off-by-one bug). Everything here reads the Y-M-D parts straight off the string instead.

const DEFAULT_TZ = 'America/Detroit'
const LIVE_FALLBACK_HOURS = 5 // same default as the original site when there is no end time

export function dateKey(eventDate) {
  return eventDate ? String(eventDate).slice(0, 10) : ''
}

function parts(key) {
  const [y, m, d] = key.split('-').map(Number)
  return { y, m, d }
}

// Whole days between two YYYY-MM-DD keys (b - a), DST-safe because both are pinned to UTC midnight.
export function dayDiff(aKey, bKey) {
  const a = parts(aKey), b = parts(bKey)
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000)
}

// YYYY-MM-DD plus n days (calendar arithmetic, no zone involved).
export function addDays(key, n) {
  const { y, m, d } = parts(key)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

// Today's calendar date (YYYY-MM-DD) in a given IANA zone.
export function todayKey(tz = DEFAULT_TZ, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  } catch {
    return todayKey(DEFAULT_TZ, now)
  }
}

function minutesNow(tz, now) {
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: 'numeric', minute: 'numeric' })
        .formatToParts(now).map(x => [x.type, Number(x.value)])
    )
    return p.hour * 60 + p.minute
  } catch {
    return minutesNow(DEFAULT_TZ, now)
  }
}

// Minutes after midnight from '22:00', '9:00 PM', '10pm', '12 am', 'noon'. null for 'TBD' or a bare '9'.
// Same rules as public.he_parse_time() in supabase/migrations/20261204120000_series_visibility.sql.
export function hm(t) {
  if (t == null) return null
  const s = String(t).trim().toLowerCase()
  if (s === 'noon') return 12 * 60
  if (s === 'midnight') return 0
  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?\s*m?\.?$/)
  if (!m) return null
  let h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  if (min > 59) return null
  if (m[3]) {
    if (h < 1 || h > 12) return null
    h = m[3] === 'a' ? (h === 12 ? 0 : h) : (h === 12 ? 12 : h + 12)
  } else {
    if (!m[2]) return null
    if (h === 24 && min === 0) h = 0
    if (h > 23) return null
  }
  return h * 60 + min
}

// 'past' | 'live' | 'upcoming'.
//  - Uses the real instants (starts_at / ends_at) when the row has them.
//  - Otherwise falls back to the venue-local wall clock using start_time/end_time.
//  - An event with no start time stays 'upcoming' for its whole day and turns 'past' the next day (as the original does).
//  - With times, it turns 'past' once it has ended (the original keeps it 'upcoming' until midnight).
export function eventStatus(ev, now = new Date()) {
  const tz = ev.event_tz || DEFAULT_TZ
  if (ev.starts_at) {
    const s = Date.parse(ev.starts_at)
    if (!Number.isNaN(s)) {
      const e = ev.ends_at ? Date.parse(ev.ends_at) : s + LIVE_FALLBACK_HOURS * 3600000
      const t = now.getTime()
      if (t >= s && t <= e) return 'live'
      return t < s ? 'upcoming' : 'past'
    }
  }
  const key = dateKey(ev.event_date)
  const today = todayKey(tz, now)
  if (key > today) return 'upcoming'
  const start = hm(ev.start_time)
  let end = start === null ? null : hm(ev.end_time)
  if (start !== null) {
    end = end === null ? start + LIVE_FALLBACK_HOURS * 60 : end
    if (end < start) end += 1440
  }
  const cur = minutesNow(tz, now)
  if (key < today) {
    // Last night's show that runs past midnight (10 PM - 2 AM) is still live until it ends.
    if (start !== null && end > 1440 && dayDiff(key, today) === 1 && cur <= end - 1440) return 'live'
    return 'past'
  }
  if (start === null) return 'upcoming'
  if (cur < start) return 'upcoming'
  return cur <= end ? 'live' : 'past'
}

// Oldest -> newest, so swiping right goes back in time. Same-day events order by start time.
export function sortChronological(events) {
  return [...events].sort((a, b) => {
    const k = dateKey(a.event_date).localeCompare(dateKey(b.event_date))
    if (k) return k
    return String(a.start_time || '99:99').localeCompare(String(b.start_time || '99:99'))
  })
}

// Where the swiper opens: the event happening now, else the next one coming up, else the most recent.
export function initialIndex(events, now = new Date()) {
  if (!events.length) return 0
  const live = events.findIndex(e => eventStatus(e, now) === 'live')
  if (live >= 0) return live
  const next = events.findIndex(e => eventStatus(e, now) === 'upcoming')
  return next >= 0 ? next : events.length - 1
}

const SHORT_MONTH_DAY = { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }

// 'Sat, Dec 12' (+ ', 2025' when not the current year). Formatted in UTC from a UTC-pinned date so no zone shift.
export function formatDay(eventDate, now = new Date()) {
  const key = dateKey(eventDate)
  if (!key) return ''
  const { y, m, d } = parts(key)
  const dt = new Date(Date.UTC(y, m - 1, d))
  let s = new Intl.DateTimeFormat('en-US', SHORT_MONTH_DAY).format(dt).replace(/^(\w+) /, '$1, ')
  if (y !== now.getFullYear()) s += `, ${y}`
  return s
}

export function formatTime(t) {
  const v = hm(t)
  if (v === null) return ''
  const h = Math.floor(v / 60), m = v % 60
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`
}

export function formatTimeRange(start, end) {
  const s = formatTime(start)
  if (!s) return ''
  const e = formatTime(end)
  return e ? `${s} – ${e}` : s
}

// Relative badge text: 'Tonight', 'Tomorrow', 'In 3 days', 'Yesterday', '2 weeks ago', ...
export function relativeLabel(ev, status, now = new Date()) {
  if (status === 'live') return 'Happening now'
  const tz = ev.event_tz || DEFAULT_TZ
  const diff = dayDiff(todayKey(tz, now), dateKey(ev.event_date))
  if (diff === 0) return minutesNow(tz, now) >= 17 * 60 ? 'Tonight' : 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (diff > 1 && diff < 14) return `In ${diff} days`
  if (diff >= 14 && diff < 60) return `In ${Math.round(diff / 7)} weeks`
  if (diff < -1 && diff > -14) return `${-diff} days ago`
  if (diff <= -14 && diff > -60) return `${Math.round(-diff / 7)} weeks ago`
  return ''
}

export function formatPrice(p) {
  const n = Number(p)
  if (!Number.isFinite(n)) return ''
  if (n === 0) return 'Free'
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`
}

export function mapsUrl(venue, address, city, state) {
  const q = [venue, address, city, state].filter(Boolean).join(', ')
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// 'Every Friday · 33 dates' / 'Monthly · 14 dates' / '3 dates' for a series card from events_feed; '' for a one-off.
export function seriesLabel(ev) {
  const n = Number(ev?.series_count) || 0
  if (n < 2) return ''
  const dates = `${n} dates`
  const freq = String(ev.recurring_frequency || '').toLowerCase()
  if (freq === 'weekly') {
    const key = dateKey(ev.event_date)
    const day = key ? WEEKDAY_NAMES[new Date(`${key}T00:00:00Z`).getUTCDay()] : ''
    return day ? `Every ${day} · ${dates}` : `Weekly · ${dates}`
  }
  if (freq === 'monthly') return `Monthly · ${dates}`
  return dates
}
