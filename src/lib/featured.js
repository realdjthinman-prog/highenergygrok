// Featured events: the pure rules (no network, no React), shared by the swiper, the calendar, the landing pages, the feature sheet
// and api/_lib/featuredActions.js. Plan: featured-events PLAN.md (owner decisions, Dec 14 2026).
//   * Billing is per FULL calendar day in America/Detroit: days = last - first + 1 (no partial days; buying today counts today).
//   * Caps: at most 2 pinned swiper cards and 3 highlighted calendar rows per day; when more are featured they rotate (a new pick
//     each time the app opens: the seed).
//   * Pins are COPIES placed just before today's card (the card the swiper used to open on); the swiper opens on the first pin. The
//     events keep their normal date spot too, so nothing is hidden or reordered. A shared ?focus=<id> link still opens its own event.
import { addDays, eventStatus, initialIndex, todayKey } from './eventTime.js'
import { OWNER_NYE_PRIORITY, isNyeEvent } from './ownerPriority.js'

export const SWIPER_CAP = 2
export const CALENDAR_DAY_CAP = 3
export const MAX_DAYS = 60
export const FEATURED_TAB_ID = 'featured'
const DAY = /^\d{4}-\d{2}-\d{2}$/
const utc = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d) }

export const detroitToday = (now = new Date()) => todayKey('America/Detroit', now)

// Whole Detroit days from first to last, both included. 0 when the range is not valid.
export function featureDays(first, last) {
  if (!DAY.test(String(first || '')) || !DAY.test(String(last || ''))) return 0
  const n = Math.round((utc(last) - utc(first)) / 86400000) + 1
  return n >= 1 ? n : 0
}

// What a range costs: price per day x whole days. free = nothing to pay (no Stripe).
export function featureQuote(first, last, pricePerDayCents = 0) {
  const days = featureDays(first, last)
  const price = Math.max(0, Math.round(Number(pricePerDayCents) || 0))
  return { days, pricePerDayCents: price, totalCents: days * price, free: days * price === 0 }
}

// '' when the range can be bought, else what to fix (the database checks the same rules again).
export function rangeProblem(first, last, { today, eventLastDay } = {}) {
  if (!DAY.test(String(first || '')) || !DAY.test(String(last || ''))) return 'Pick a first and last day'
  if (last < first) return 'The last day is before the first day'
  if (today && first < today) return 'The first day can’t be in the past'
  if (eventLastDay && last > eventLastDay) return 'The last day can’t be after the event'
  if (featureDays(first, last) > MAX_DAYS) return `Feature at most ${MAX_DAYS} days at a time`
  return ''
}

// The default range for the sheet: today (or the event's first day if later) through the event's last day, at most MAX_DAYS.
export function defaultRange(today, eventFirstDay, eventLastDay) {
  const first = eventFirstDay && eventFirstDay > today ? eventFirstDay : today
  let last = eventLastDay && eventLastDay >= first ? eventLastDay : first
  if (featureDays(first, last) > MAX_DAYS) last = addDays(first, MAX_DAYS - 1)
  return { first, last }
}

export const formatMoney = (cents, currency = 'usd') => {
  const v = (Number(cents) || 0) / 100
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: String(currency || 'usd').toUpperCase() }).format(v) } catch { return `$${v.toFixed(2)}` }
}

// A small seeded shuffle (mulberry32), so a rotation is stable for one app open and testable.
function rng(seed) {
  let a = (Math.floor(Number(seed) * 4294967296) || Number(seed) || 1) >>> 0
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
// At most cap of the ids, rotating by seed when there are more. Input order does not matter (sorted first).
export function rotatePick(ids, cap, seed = 0) {
  const list = [...new Set(ids || [])].sort()
  if (list.length <= cap) return list
  const r = rng(seed)
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [list[i], list[j]] = [list[j], list[i]] }
  return list.slice(0, cap)
}

const asSet = (ids) => (ids instanceof Set ? ids : new Set(ids || []))

// Swiper: -> { list, pinStart, pinCount }. Pins are copies { ...ev, __pin: true } of featured events that are not over, in date order,
// inserted just before today's card (initialIndex: the live event, else the next upcoming one). The originals stay where they are.
export function insertPins(events, featuredIds, { now = new Date(), cap = SWIPER_CAP, seed = 0 } = {}) {
  const ids = asSet(featuredIds)
  const list = events || []
  if (!ids.size || !list.length) return { list, pinStart: -1, pinCount: 0 }
  const candidates = list.filter(e => ids.has(e.id) && eventStatus(e, now) !== 'past')
  const chosen = new Set(rotatePick(candidates.map(e => e.id), cap, seed))
  const pins = candidates.filter(e => chosen.has(e.id)).map(e => ({ ...e, __pin: true }))
  if (!pins.length) return { list, pinStart: -1, pinCount: 0 }
  const at = initialIndex(list, now)
  return { list: [...list.slice(0, at), ...pins, ...list.slice(at)], pinStart: at, pinCount: pins.length }
}

export const slideKey = (ev) => (ev?.__pin ? `pin-${ev.id}` : ev?.id)

// Where the swiper opens: a shared ?focus=<id> link (or a search jump) -> that event's own card (never a pin copy); else the first pin;
// else today's card as before.
export function openingIndex(list, { focusId = null, now = new Date() } = {}) {
  if (focusId) {
    const f = list.findIndex(e => e.id === focusId && !e.__pin)
    if (f >= 0) return f
  }
  const pin = list.findIndex(e => e.__pin)
  if (pin >= 0) return pin
  const initial = initialIndex(list, now)
  // An earlier NYE party may already be live: still open on the owner-selected NYE event placed ahead of it.
  const owner = list.findIndex(e => !e.__pin && OWNER_NYE_PRIORITY.includes(e.id) && eventStatus(e, now) !== 'past' && e.status !== 'cancelled' && e.status !== 'postponed')
  if (owner >= 0 && owner < initial && isNyeEvent(list[initial])) return owner
  return initial
}
// The real (non-pin) card for an id, for search jumps.
export const realIndexOf = (list, id) => list.findIndex(e => e.id === id && !e.__pin)

// Headings over a list with pins: tabs were built on the list WITHOUT pins; shift every index at / after pinStart by pinCount and add a
// "featured" heading for the pins, placed in index order. The heading bar shows the ★ FEATURED pill while that heading is current.
export function tabsWithPins(tabs, pinStart, pinCount) {
  if (!(pinCount > 0) || pinStart < 0) return tabs
  const shift = (i) => (i >= pinStart ? i + pinCount : i)
  const out = (tabs || []).map(t => ({ ...t, first: shift(t.first), items: t.items.map(shift) }))
  const items = Array.from({ length: pinCount }, (_, k) => pinStart + k)
  const feat = { id: FEATURED_TAB_ID, label: 'Featured', section: 'now', count: pinCount, first: pinStart, items }
  let at = out.findIndex(t => t.id !== 'upcoming' && t.first > pinStart)
  if (at < 0) at = out.length
  out.splice(at, 0, feat)
  return out
}

// Calendar: which rows of ONE day get the Featured pill (at most cap, rotating). The day's list order is never changed.
export function calendarFeatured(dayEvents, featuredIds, { cap = CALENDAR_DAY_CAP, seed = 0 } = {}) {
  const ids = asSet(featuredIds)
  if (!ids.size) return new Set()
  return new Set(rotatePick((dayEvents || []).filter(e => ids.has(e.id)).map(e => e.id), cap, seed))
}
