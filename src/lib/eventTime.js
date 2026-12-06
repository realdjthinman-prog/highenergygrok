import { priceOf } from './tiers.js'
// Event date/time helpers for the chronological swipe view.
//
// Why this exists: `event_date` is a calendar date (YYYY-MM-DD, or midnight-UTC ISO from older rows).
// `new Date('2026-12-12')` parses as UTC midnight, which renders as Dec 11 in America/Detroit
// (the off-by-one bug). Everything here reads the Y-M-D parts straight off the string instead.

const DEFAULT_TZ = 'America/Detroit'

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

// 'past' | 'live' | 'upcoming'. DATE ONLY, as in the original site (isEventPastInDetroit): the calendar date is compared with
// today's date in America/Detroit, so tonight's event stays current until midnight Detroit time. The end time is NOT used.
// 'live' is only a label for "today and the start time has passed"; it never turns an event into 'past' early.
export function eventStatus(ev, now = new Date()) {
  const key = dateKey(ev.event_date)
  const today = todayKey(DEFAULT_TZ, now)
  if (key > today) return 'upcoming'
  if (key < today) return 'past'
  const start = hm(ev.start_time)
  if (start === null) return 'upcoming'
  return minutesNow(DEFAULT_TZ, now) >= start ? 'live' : 'upcoming'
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
  if (p === null || p === undefined || p === '' || typeof p === 'boolean') return '' // no price is not "Free"
  const n = Number(p)
  if (!Number.isFinite(n)) return ''
  if (n === 0) return 'Free'
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`
}

// Prices an event prints: tier prices (null = none printed, never 0), else the single ticket_price column. A bare 0 in the
// single column is the old site's default for "no price", so it counts only when the flyer's own text says FREE.
function printedPrices(ev) {
  const tiers = Array.isArray(ev?.ticket_pricing_tiers) ? ev.ticket_pricing_tiers.map(priceOf).filter(n => n !== null) : []
  if (tiers.length) return tiers
  const raw = ev?.ticket_price
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean' || !Number.isFinite(Number(raw)) || Number(raw) < 0) return []
  if (Number(raw) === 0) return /\bfree\b/i.test(String(ev?.ticket_price_raw || '')) ? [0] : []
  return [Number(raw)]
}

// The price to show on a card: the MINIMUM price whenever the event has one, with or without a ticket link. Nothing at all
// when the flyer printed no price (never "Free" for a missing price).
//   one price -> "$20"   several tiers -> "From $20"   all free -> "Free"   a free tier plus paid ones -> "Free–$40"
export function minPriceLabel(ev) {
  const prices = printedPrices(ev)
  if (!prices.length) return ''
  const lo = Math.min(...prices), hi = Math.max(...prices)
  if (hi === 0) return 'Free'
  if (lo === 0) return `Free–${formatPrice(hi)}`
  return lo === hi ? formatPrice(lo) : `From ${formatPrice(lo)}`
}

// Compact label for the Tickets pill: only the cheapest printed price ("$10" or "Free").
// Same printed-price rules as minPriceLabel (never "Free" when the flyer printed no price).
export function ticketPillLabel(ev) {
  const prices = printedPrices(ev)
  if (!prices.length) return ''
  return formatPrice(Math.min(...prices))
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
  const prices = printedPrices(ev)
  if (!prices.length) return ''
  const lo = Math.min(...prices), hi = Math.max(...prices)
  if (lo === 0 && hi === 0) return 'Free'
  if (lo === hi) return formatPrice(lo)
  const top = formatPrice(hi)
  if (lo === 0) return `Free–${top}`
  return `${formatPrice(lo)}–${top.replace(/^\$/, '')}`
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
