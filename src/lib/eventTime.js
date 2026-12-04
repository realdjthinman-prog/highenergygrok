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

const hm = (t) => {
  if (!t || !String(t).includes(':')) return null
  const [h, m] = String(t).split(':').map(Number)
  return Number.isNaN(h) ? null : h * 60 + (m || 0)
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
  if (key < today) return 'past'
  const start = hm(ev.start_time)
  if (start === null) return 'upcoming'
  let end = hm(ev.end_time)
  end = end === null ? start + LIVE_FALLBACK_HOURS * 60 : end
  if (end < start) end += 1440
  const cur = minutesNow(tz, now)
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


// Minutes until start (negative if it has already started). Null when there is no start time.
export function minutesUntilStart(ev, now = new Date()) {
  if (ev?.starts_at) {
    const s = Date.parse(ev.starts_at)
    if (!Number.isNaN(s)) return Math.round((s - now.getTime()) / 60000)
  }
  const key = dateKey(ev?.event_date)
  const start = hm(ev?.start_time)
  if (!key || start === null) return null
  const tz = ev.event_tz || DEFAULT_TZ
  return dayDiff(todayKey(tz, now), key) * 1440 + start - minutesNow(tz, now)
}

// A compact price for a glance: "Free", "$10", or a tier range "$20–40".
export function ticketPriceLabel(ev) {
  const tiers = Array.isArray(ev?.ticket_pricing_tiers)
    ? ev.ticket_pricing_tiers.map(t => Number(t?.price)).filter(n => Number.isFinite(n))
    : []
  if (tiers.length) {
    const lo = Math.min(...tiers), hi = Math.max(...tiers)
    if (lo === 0 && hi === 0) return 'Free'
    if (lo === hi) return formatPrice(lo)
    const top = formatPrice(hi)
    if (lo === 0) return `Free–${top}`
    return `${formatPrice(lo)}–${top.replace(/^\$/, '')}`
  }
  if (ev?.ticket_price != null && ev.ticket_price !== '') return formatPrice(ev.ticket_price)
  return ''
}

// The date line on a card: prefer Tonight/Tomorrow/Today/Yesterday (or Happening now / Starting soon)
// over the weekday date when that is more useful at a glance. Start time only, if we have one.
const SOON_MINUTES = 90
export function glanceWhen(ev, now = new Date()) {
  const status = eventStatus(ev, now)
  const start = formatTime(ev?.start_time)
  const until = minutesUntilStart(ev, now)
  const soon = status === 'upcoming' && until != null && until >= 0 && until <= SOON_MINUTES
  let rel = soon ? 'Starting soon' : relativeLabel(ev, status, now)
  // Same 8 PM cutoff as the date tabs: a 10 PM event reads as Tonight all day, not "Today" in the morning.
  const startMin = hm(ev?.start_time)
  const tz = ev?.event_tz || DEFAULT_TZ
  if (!soon && status !== 'past' && dateKey(ev?.event_date) === todayKey(tz, now) && startMin != null && startMin >= 20 * 60) {
    rel = 'Tonight'
  }
  const near = rel === 'Happening now' || rel === 'Starting soon' || rel === 'Tonight' || rel === 'Tomorrow' || rel === 'Today' || rel === 'Yesterday'
  const date = near ? '' : formatDay(ev?.event_date, now)
  const lead = soon ? 'Starting soon' : status === 'live' ? 'Happening now' : (near ? rel : date)
  return { status, lead, start, soon, near }
}

// ---- The original card's date line: "FRI, DEC 5 · 10PM–2AM" (uppercase in CSS), coloured by how close it is ----
// '10PM', '10:30PM' (no space, no :00), as in the original's formatTime12Hour.
export function formatTimeShort(t) {
  const v = hm(t)
  if (v === null) return ''
  const h = Math.floor(v / 60), m = v % 60
  return `${h % 12 === 0 ? 12 : h % 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'AM' : 'PM'}`
}

export function formatTimeRangeShort(start, end) {
  const s = formatTimeShort(start)
  if (!s) return ''
  const e = formatTimeShort(end)
  return e ? `${s}–${e}` : s
}

// 'Fri, Dec 5' (never relative, never a year): the original's formatShortDate.
export function formatShortDate(eventDate) {
  const key = dateKey(eventDate)
  if (!key) return ''
  const { y, m, d } = parts(key)
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d))).replace(/^(\w+) /, '$1, ')
}

// Proximity tone of the date (original getProximityColor): past muted, today orange, tomorrow amber, within a week yellow, later plain.
export function proximityTone(ev, now = new Date()) {
  const tz = ev?.event_tz || DEFAULT_TZ
  const diff = dayDiff(todayKey(tz, now), dateKey(ev?.event_date))
  if (eventStatus(ev, now) === 'past' || diff < 0) return 'past'
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  if (diff <= 7) return 'week'
  return 'later'
}

export function cardDateLine(ev, now = new Date()) {
  return [formatShortDate(ev?.event_date), formatTimeRangeShort(ev?.start_time, ev?.end_time)].filter(Boolean).join(' · ')
}
