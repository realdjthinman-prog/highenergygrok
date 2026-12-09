// Search-engine view of a public event page (/e/<id>): which events may be indexed, the schema.org Event JSON-LD, and the
// sitemap of public events. Pure helpers (no React, no Supabase client) so the Vercel middleware and /api/sitemap share them.
//
// Only what the event row itself says goes into the structured data: no invented venue, city, price, organizer or midnight
// start. A date with no printed start time stays a plain date ("2026-12-12").
import { addDays, dateParts, firstDay, hm, lastDay } from './eventTime.js'
import { entertainersOf } from './entertainers.js'
import { priceOf } from './tiers.js'
import { classifyTicketHref } from './ticketLink.js'

export const SITE_ORIGIN = 'https://highenergy.app'
const DEFAULT_TZ = 'America/Detroit'
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

// ---- which events Google may index ----
// The public feed's rules (src/lib/feed.js visibilityFilters): not hidden, not discontinued, main page approved, and the
// moderation status approved when that column exists. Plus: not removed, and not a memorial part (those live on
// /memorial/<group>, and the feed shows the group's banner instead of the event).
// Cancelled / postponed events stay indexable with eventStatus EventCancelled / EventPostponed: Google asks sites to keep
// the page and mark the status rather than remove it.
export function isIndexableEvent(ev) {
  if (!ev || !ev.id) return false
  if (ev.status === 'removed' || ev.removed_at) return false
  if (ev.is_hidden === true || ev.is_discontinued === true) return false
  if (ev.main_page_status !== 'approved') return false
  if (ev.moderation_status && ev.moderation_status !== 'approved') return false
  if (ev.memorial_group_id) return false
  return true
}

// PostgREST query for the same set (the sitemap). moderation_status is added by the caller when the column exists.
export function indexableEventsQuery({ withModeration = true } = {}) {
  const f = [
    'select=id,updated_at,main_page_status',
    'or=(is_hidden.is.null,is_hidden.eq.false)',
    'or=(is_discontinued.is.null,is_discontinued.eq.false)',
    'or=(status.is.null,status.neq.removed)',
    'removed_at=is.null',
    'main_page_status=eq.approved',
    'memorial_group_id=is.null',
  ]
  if (withModeration) f.push('moderation_status=eq.approved')
  return f.join('&')
}

// ---- absolute https URLs ----
// '' when the value can't be made into an absolute https URL (relative junk, data:, javascript:, ...).
export function absoluteHttps(url, origin = SITE_ORIGIN) {
  let s = String(url ?? '').trim()
  if (!s || /[\s"'<>]/.test(s)) return ''
  if (s.startsWith('//')) s = 'https:' + s
  else if (/^http:\/\//i.test(s)) s = 'https://' + s.slice(7)
  else if (s.startsWith('/')) s = String(origin || SITE_ORIGIN).replace(/\/+$/, '') + s
  else if (!/^https:\/\//i.test(s)) return ''
  try {
    const u = new URL(s)
    return u.protocol === 'https:' && u.hostname ? u.href : ''
  } catch { return '' }
}

// ---- dates and times with the venue's UTC offset ----
function validTz(tz) {
  const s = String(tz || '').trim()
  if (!s) return DEFAULT_TZ
  try { new Intl.DateTimeFormat('en-US', { timeZone: s }); return s } catch { return DEFAULT_TZ }
}

// Minutes east of UTC that `tz` has at the instant `ms`.
function offsetMinutes(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(new Date(ms)).map(x => [x.type, Number(x.value)]))
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000) / 60000)
}

const pad = (n) => String(n).padStart(2, '0')

// "2026-07-04" + "10:00 PM" + America/Detroit -> "2026-07-04T22:00:00-04:00" (DST-aware, unlike the original's fixed -05:00).
// No usable time -> the date alone.
export function zonedIso(day, time, tz = DEFAULT_TZ) {
  if (!DAY_RE.test(day || '')) return ''
  const mins = hm(time)
  if (mins === null) return day
  const zone = validTz(tz)
  const [y, m, d] = day.split('-').map(Number)
  const wall = Date.UTC(y, m - 1, d, Math.floor(mins / 60), mins % 60)
  let utc = wall - offsetMinutes(wall, zone) * 60000
  utc = wall - offsetMinutes(utc, zone) * 60000
  const off = offsetMinutes(utc, zone)
  const sign = off < 0 ? '-' : '+'
  return `${day}T${pad(Math.floor(mins / 60))}:${pad(mins % 60)}:00${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
}

// The end time printed for the last day of a multi-date event (its last printed part), else the event's own end time.
function endTimeOnLastDay(ev) {
  const last = lastDay(ev)
  const ps = dateParts(ev).filter(p => p.date === last && p.end_time)
  return ps.length ? ps[ps.length - 1].end_time : ev?.end_time
}
function startTimeOnFirstDay(ev) {
  const first = firstDay(ev)
  const ps = dateParts(ev).filter(p => p.date === first && p.start_time)
  return ps.length ? ps[0].start_time : ev?.start_time
}

// { startDate, endDate } for JSON-LD. endDate only when an end time or a later last day is printed. An end time at or
// before the start on a one-day event is an overnight event: the end is the next day (the original put it 19 hours early).
export function eventDatesIso(ev) {
  const tz = validTz(ev?.event_tz)
  const first = firstDay(ev), last = lastDay(ev)
  if (!first) return { startDate: '', endDate: '' }
  const st = startTimeOnFirstDay(ev), et = endTimeOnLastDay(ev)
  const startDate = zonedIso(first, st, tz)
  let endDate = ''
  if (last > first) endDate = zonedIso(last, et, tz)
  else if (hm(et) !== null) {
    const overnight = hm(st) !== null && hm(et) <= hm(st)
    endDate = zonedIso(overnight ? addDays(first, 1) : first, et, tz)
  }
  return { startDate, endDate }
}

// ---- JSON-LD ----
export function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

const STATUS = { cancelled: 'https://schema.org/EventCancelled', postponed: 'https://schema.org/EventPostponed' }

function promoterNames(ev) {
  const raw = [...(Array.isArray(ev?.organizers) ? ev.organizers : []), ...(typeof ev?.promoter === 'string' ? ev.promoter.split(/\s*[,;]\s*/) : [])]
  const out = [], seen = new Set()
  for (const r of raw) {
    const n = String(r ?? '').trim()
    if (!n || seen.has(n.toLowerCase())) continue
    seen.add(n.toLowerCase()); out.push(n)
  }
  return out
}

function ticketHref(ev) {
  const c = classifyTicketHref(ev?.ticket_url, SITE_ORIGIN)
  if (c.kind === 'external') return absoluteHttps(c.href)
  return ''
}

// Printed prices only (same rules as the card: a bare 0 in ticket_price is the old default, not "Free").
function printedPrices(ev) {
  const tiers = Array.isArray(ev?.ticket_pricing_tiers) ? ev.ticket_pricing_tiers.map(priceOf).filter(n => n !== null) : []
  if (tiers.length) return tiers
  const raw = ev?.ticket_price
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean' || !Number.isFinite(Number(raw)) || Number(raw) < 0) return []
  if (Number(raw) === 0) return /\bfree\b/i.test(String(ev?.ticket_price_raw || '')) ? [0] : []
  return [Number(raw)]
}

export function eventJsonLd(ev, { pageUrl, image, title }) {
  const name = title || String(ev?.title || '').trim()
  const { startDate, endDate } = eventDatesIso(ev)
  const ld = { '@context': 'https://schema.org', '@type': 'Event', name }
  if (startDate) ld.startDate = startDate
  if (endDate) ld.endDate = endDate
  ld.eventStatus = STATUS[ev?.status] || 'https://schema.org/EventScheduled'
  ld.eventAttendanceMode = 'https://schema.org/OfflineEventAttendanceMode'
  const venue = String(ev?.venue || '').trim()
  const address = String(ev?.venue_address || '').trim()
  if (venue || address) {
    ld.location = { '@type': 'Place', ...(venue ? { name: venue } : {}), ...(address ? { address } : {}) }
  }
  const img = absoluteHttps(image)
  if (img) ld.image = [img]
  const desc = String(ev?.description || '').replace(/\s+/g, ' ').trim()
  if (desc) ld.description = desc
  const performers = entertainersOf(ev).map(e => e.name).filter(Boolean)
  if (performers.length) ld.performer = performers.map(n => ({ '@type': 'PerformingGroup', name: n }))
  const orgs = promoterNames(ev)
  if (orgs.length) ld.organizer = orgs.map(n => ({ '@type': 'Organization', name: n }))
  const ticket = ticketHref(ev)
  const prices = printedPrices(ev)
  if (ticket || prices.length) {
    const offer = { '@type': 'Offer', url: ticket || pageUrl }
    if (prices.length) { offer.price = Math.min(...prices); offer.priceCurrency = 'USD' }
    ld.offers = offer
  }
  if (pageUrl) ld.url = pageUrl
  return ld
}

// ---- sitemap ----
const xmlEsc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))

export function sitemapXml(events, origin = SITE_ORIGIN) {
  const base = String(origin || SITE_ORIGIN).replace(/\/+$/, '')
  const seen = new Set()
  const urls = [{ loc: `${base}/`, lastmod: '' }]
  for (const ev of events || []) {
    if (!ev?.id || seen.has(ev.id)) continue
    seen.add(ev.id)
    const lm = ev.updated_at && !Number.isNaN(Date.parse(ev.updated_at)) ? new Date(ev.updated_at).toISOString().slice(0, 10) : ''
    urls.push({ loc: `${base}/e/${encodeURIComponent(ev.id)}`, lastmod: lm })
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(u => `  <url>\n    <loc>${xmlEsc(u.loc)}</loc>${u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : ''}\n  </url>`).join('\n') +
    `\n</urlset>\n`
}
