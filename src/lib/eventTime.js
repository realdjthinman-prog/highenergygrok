import { packageOf } from './partyPackage.js'
import { priceOf, flyerSaysFree, tierZeroIsFree, rsvpTierIsFreeEntry, textSaysFreeEntry, withRsvpCondition } from './tiers.js'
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

// ---- Multi-date events: ONE event that spans several printed dates (a funeral program: viewing Sun, service Mon) ----
// events.event_date = the EARLIEST date, events.end_date = the LATEST, events.event_dates = every printed part
// [{date, start_time, end_time, label}] (label exactly as printed, '' when none). Both are null on an ordinary event, and then
// none of this applies: every helper falls back to the single event_date, so single-date events behave exactly as before.
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_RANGE_DAYS = 366

// The printed parts, earliest first (invalid rows dropped). [] for an ordinary event.
export function dateParts(ev) {
  const list = Array.isArray(ev?.event_dates) ? ev.event_dates : []
  return list
    .map(p => ({ date: dateKey(p?.date), start_time: p?.start_time || null, end_time: p?.end_time || null, label: p?.label ? String(p.label).trim() : '' }))
    .filter(p => DAY_RE.test(p.date))
    .sort((a, b) => a.date.localeCompare(b.date) || (hm(a.start_time) ?? 99999) - (hm(b.start_time) ?? 99999))
}

// First and last calendar day (YYYY-MM-DD). For an ordinary event both are event_date.
export function firstDay(ev) {
  const own = dateKey(ev?.event_date)
  const p = dateParts(ev)[0]
  return own && (!p || own <= p.date) ? own : (p?.date || own)
}
export function lastDay(ev) {
  const first = firstDay(ev)
  const end = dateKey(ev?.end_date)
  const ps = dateParts(ev)
  let last = first
  if (DAY_RE.test(end) && end > last) last = end
  if (ps.length && ps[ps.length - 1].date > last) last = ps[ps.length - 1].date
  return last
}
export const isMultiDate = (ev) => { const f = firstDay(ev); return !!f && lastDay(ev) > f }

// Every calendar day the event is on: each listed date, or every day from first to last when only a range was printed.
export function eventDays(ev) {
  const f = firstDay(ev), l = lastDay(ev)
  if (!f) return []
  if (l === f) return [f]
  const ps = dateParts(ev)
  if (ps.length) return [...new Set([f, ...ps.map(p => p.date), l])].sort()
  const out = []
  for (let d = f, n = 0; d <= l && n < MAX_RANGE_DAYS; d = addDays(d, 1), n++) out.push(d)
  return out
}

// The parts on one day; a day with none listed (plain range) uses the event's own start / end time.
function partsOn(ev, day) {
  const on = dateParts(ev).filter(p => p.date === day)
  if (on.length) return on
  return day >= firstDay(ev) && day <= lastDay(ev) ? [{ date: day, start_time: ev.start_time || null, end_time: ev.end_time || null, label: '' }] : []
}
// The earliest printed start time on a day (the string), or null.
export function startOn(ev, day) {
  let best = null
  for (const p of partsOn(ev, day)) { const v = hm(p.start_time); if (v !== null && (best === null || v < hm(best))) best = p.start_time }
  return best
}

// The day the event is "at" right now: the earliest of its days that has not passed (today counts), else its last day.
// Today / Tonight / Tomorrow and the date tabs count to this day. An ordinary event is just its event_date.
export function nextDay(ev, today) {
  if (!isMultiDate(ev)) return dateKey(ev?.event_date)
  return eventDays(ev).find(d => d >= today) ?? lastDay(ev)
}

// Events that are on a given day (a multi-date event shows on each of its days). For a calendar / day picker.
export function eventsOnDay(events, day) {
  return (events || []).filter(ev => eventDays(ev).includes(day))
}

// 'past' | 'live' | 'upcoming'. DATE ONLY, as in the original site (isEventPastInDetroit): the calendar date is compared with
// today's date in America/Detroit, so tonight's event stays current until midnight Detroit time. The end time is NOT used.
// 'live' is only a label for "today and the start time has passed"; it never turns an event into 'past' early.
export function eventStatus(ev, now = new Date()) {
  const key = dateKey(ev.event_date)
  const today = todayKey(DEFAULT_TZ, now)
  if (isMultiDate(ev)) {
    // stays current until the LAST date has passed; on a day it is on, 'live' once that day's first start time has passed
    if (lastDay(ev) < today) return 'past'
    if (nextDay(ev, today) > today) return 'upcoming'
    const st = hm(startOn(ev, today))
    if (st === null) return 'upcoming'
    return minutesNow(DEFAULT_TZ, now) >= st ? 'live' : 'upcoming'
  }
  if (key > today) return 'upcoming'
  if (key < today) return 'past'
  const start = hm(ev.start_time)
  if (start === null) return 'upcoming'
  return minutesNow(DEFAULT_TZ, now) >= start ? 'live' : 'upcoming'
}

// Oldest -> newest, so swiping right goes back in time. Same-day events order by start time.
// With `now`, a multi-date event sorts at the day it is at (see nextDay; its last day once over), so the order matches the date tabs.
export function sortChronological(events, now) {
  const today = now ? todayKey(DEFAULT_TZ, now) : ''
  const at = (ev) => {
    if (!today || !isMultiDate(ev)) return { k: dateKey(ev.event_date), t: ev.start_time }
    const k = lastDay(ev) < today ? lastDay(ev) : nextDay(ev, today)
    return { k, t: startOn(ev, k) }
  }
  return [...events].sort((a, b) => {
    const x = at(a), y = at(b)
    const k = x.k.localeCompare(y.k)
    if (k) return k
    return String(x.t || '99:99').localeCompare(String(y.t || '99:99'))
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

// 'Sun, Dec 6 – Mon, Dec 7' (the earliest to the latest date). Just the one day when the event is on one day.
export function formatDateRange(ev, now = new Date()) {
  const f = firstDay(ev), l = lastDay(ev)
  if (!f) return ''
  return l > f ? `${formatDay(f, now)} – ${formatDay(l, now)}` : formatDay(f, now)
}

const COMPACT_MONTH_DAY = { month: 'short', day: 'numeric', timeZone: 'UTC' }

// 'Dec 18' (+ ', 2027' when not the current year). Short date without weekday or time, for link preview cards.
export function formatShortDay(eventDate, now = new Date()) {
  const key = dateKey(eventDate)
  if (!key) return ''
  const { y, m, d } = parts(key)
  const dt = new Date(Date.UTC(y, m - 1, d))
  let s = new Intl.DateTimeFormat('en-US', COMPACT_MONTH_DAY).format(dt)
  if (y !== now.getFullYear()) s += `, ${y}`
  return s
}

// 'Dec 18 – Dec 20' (or just 'Dec 18' on one day).
export function formatShortDateRange(ev, now = new Date()) {
  const f = firstDay(ev), l = lastDay(ev)
  if (!f) return ''
  return l > f ? `${formatShortDay(f, now)} – ${formatShortDay(l, now)}` : formatShortDay(f, now)
}

// One line per printed part: "Sun, Dec 6 · Viewing · 4 PM – 7 PM". [] unless the flyer printed two or more dated parts.
export function dateLines(ev, now = new Date()) {
  const ps = dateParts(ev)
  if (ps.length < 2) return []
  return ps.map(p => {
    const day = formatDay(p.date, now), time = formatTimeRange(p.start_time, p.end_time)
    return { date: p.date, day, label: p.label, time, text: [day, p.label, time].filter(Boolean).join(' · ') }
  })
}

// Relative badge text: 'Tonight', 'Tomorrow', 'In 3 days', 'Yesterday', '2 weeks ago', ...
export function relativeLabel(ev, status, now = new Date()) {
  if (status === 'live') return 'Happening now'
  const tz = ev.event_tz || DEFAULT_TZ
  const today = todayKey(tz, now)
  const diff = dayDiff(today, nextDay(ev, today))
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
// single column is the old site's default for "no price", so it counts only when the flyer's own text says the event is free or
// has no cost (flyerSaysFree: "reserve your spot for free" does not count). A $0 tier counts as Free unless it is the app's own
// RSVP tier or its wording only says the reservation is free (tierZeroIsFree).
function printedPrices(ev) {
  const rows = Array.isArray(ev?.ticket_pricing_tiers) ? ev.ticket_pricing_tiers.filter(t => t && typeof t === 'object' && priceOf(t) !== null) : []
  // A birthday / party package is not an entry price: it never stands in for the entry price.
  const entry = rows.filter(t => !packageOf(t))
  if (rows.length) {
    const prices = entry.filter(t => priceOf(t) !== 0 || tierZeroIsFree(t) || rsvpTierIsFreeEntry(t, ev)).map(priceOf)
    if (prices.length) return prices
    // only packages, or only an RSVP tier: free entry only when the event's own text says entry is free
    return textSaysFreeEntry(ev?.description) || flyerSaysFree(ev?.ticket_price_raw) ? [0] : []
  }
  const raw = ev?.ticket_price
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean' || !Number.isFinite(Number(raw)) || Number(raw) < 0) return []
  if (Number(raw) === 0) return flyerSaysFree(ev?.ticket_price_raw) ? [0] : []
  return [Number(raw)]
}

// The price to show on a card: the MINIMUM price whenever the event has one, with or without a ticket link. Nothing at all
// when the flyer printed no price (never "Free" for a missing price).
//   one price -> "$20"   several tiers -> "From $20"   all free -> "Free"   a free tier plus paid ones -> "Free–$40"
export function minPriceLabel(ev) {
  const prices = printedPrices(ev)
  if (!prices.length) return ''
  const lo = Math.min(...prices), hi = Math.max(...prices)
  if (hi === 0) return withRsvpCondition('Free', ev)
  if (lo === 0) return withRsvpCondition(`Free–${formatPrice(hi)}`, ev)
  return lo === hi ? formatPrice(lo) : `From ${formatPrice(lo)}`
}

// Compact label for the Tickets pill: only the cheapest printed price ("$10" or "Free").
// Same printed-price rules as minPriceLabel (never "Free" when the flyer printed no price).
export function ticketPillLabel(ev) {
  const prices = printedPrices(ev)
  if (!prices.length) return ''
  return withRsvpCondition(formatPrice(Math.min(...prices)), ev)
}

export function mapsUrl(venue, address, city, state) {
  const q = [venue, address, city, state].filter(Boolean).join(', ')
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
}


// Minutes until start (negative if it has already started). Null when there is no start time.
export function minutesUntilStart(ev, now = new Date()) {
  if (isMultiDate(ev)) {
    // starts_at is the FIRST date's start; count to the day the event is at instead
    const tz = ev.event_tz || DEFAULT_TZ
    const today = todayKey(tz, now)
    const day = nextDay(ev, today)
    const st = hm(startOn(ev, day))
    return st === null ? null : dayDiff(today, day) * 1440 + st - minutesNow(tz, now)
  }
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
  if (lo === 0 && hi === 0) return withRsvpCondition('Free', ev)
  if (lo === hi) return formatPrice(lo)
  const top = formatPrice(hi)
  if (lo === 0) return withRsvpCondition(`Free–${top}`, ev)
  return `${formatPrice(lo)}–${top.replace(/^\$/, '')}`
}

// The date line on a card: prefer Tonight/Tomorrow/Today/Yesterday (or Happening now / Starting soon)
// over the weekday date when that is more useful at a glance. Start time only, if we have one.
const SOON_MINUTES = 90
export function glanceWhen(ev, now = new Date()) {
  const status = eventStatus(ev, now)
  const tz = ev?.event_tz || DEFAULT_TZ
  const multi = isMultiDate(ev)
  const day = multi ? nextDay(ev, todayKey(tz, now)) : dateKey(ev?.event_date)
  const startStr = multi ? startOn(ev, day) : ev?.start_time
  const start = formatTime(startStr)
  const until = minutesUntilStart(ev, now)
  const soon = status === 'upcoming' && until != null && until >= 0 && until <= SOON_MINUTES
  let rel = soon ? 'Starting soon' : relativeLabel(ev, status, now)
  // Same 8 PM cutoff as the date tabs: a 10 PM event reads as Tonight all day, not "Today" in the morning.
  const startMin = hm(startStr)
  if (!soon && status !== 'past' && day === todayKey(tz, now) && startMin != null && startMin >= 20 * 60) {
    rel = 'Tonight'
  }
  const near = rel === 'Happening now' || rel === 'Starting soon' || rel === 'Tonight' || rel === 'Tomorrow' || rel === 'Today' || rel === 'Yesterday'
  const date = near ? '' : (multi ? formatDateRange(ev, now) : formatDay(ev?.event_date, now))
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
  const today = todayKey(tz, now)
  const diff = dayDiff(today, nextDay(ev, today))
  if (eventStatus(ev, now) === 'past' || diff < 0) return 'past'
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  if (diff <= 7) return 'week'
  return 'later'
}

// A multi-date event reads 'SUN, DEC 6 – MON, DEC 7' (earliest to latest). A start time follows only when the flyer printed ONE
// time for the range (no per-date times); per-date times are listed by dateLines() on the slide instead of being mixed here.
export function cardDateLine(ev, now = new Date()) {
  if (isMultiDate(ev)) {
    const range = `${formatShortDate(firstDay(ev))} – ${formatShortDate(lastDay(ev))}`
    return [range, dateParts(ev).length ? '' : formatTimeRangeShort(ev?.start_time, ev?.end_time)].filter(Boolean).join(' · ')
  }
  return [formatShortDate(ev?.event_date), formatTimeRangeShort(ev?.start_time, ev?.end_time)].filter(Boolean).join(' · ')
}
