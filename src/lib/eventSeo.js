// Search-engine view of a public event page (/e/<id>): which events may be indexed, the schema.org Event JSON-LD, and the
// sitemap of public events. Pure helpers (no React, no Supabase client) so the Vercel middleware and /api/sitemap share them.
//
// Only what the event row itself says goes into the structured data: no invented venue, city, price, organizer or midnight
// start. A date with no printed start time stays a plain date ("2026-12-12").
import { addDays, dateParts, firstDay, formatDateRange, formatShortDateRange, formatTimeRange, hm, lastDay, ticketPillLabel, todayKey } from './eventTime.js'
import { entertainersOf } from './entertainers.js'
import { primaryGenre, genresOf } from './genres.js'
import { packageOf } from './partyPackage.js'
import { priceOf, flyerSaysFree, tierZeroIsFree, rsvpTierIsFreeEntry, textSaysFreeEntry, tierDisplayName } from './tiers.js'
import { classifyTicketHref } from './ticketLink.js'

export const SITE_ORIGIN = 'https://highenergy.app'
const DEFAULT_TZ = 'America/Detroit'
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
export const SITE_NAME = 'High Energy Events'

// Columns the crawler pages read with the public key. An explicit list (never select=*): owner / creator / legacy / payout
// columns are not public and may be closed to the anon role at any time, and select=* would then fail as a whole.
export const EVENT_PUBLIC_COLUMNS = [
  'id', 'title', 'description', 'flyer_url', 'venue', 'venue_address', 'event_date', 'start_time', 'end_time', 'ticket_price',
  'ticket_url', 'category', 'promoter', 'performers', 'special_details', 'slug', 'status', 'updated_at', 'event_tz', 'starts_at',
  'ends_at', 'is_hidden', 'is_discontinued', 'removed_at', 'main_page_status', 'moderation_status', 'memorial_group_id', 'venue_id',
  'flyer_width', 'flyer_height', 'flyer_media_type', 'flyer_media_url', 'video_url', 'primary_media_id', 'end_date', 'event_dates',
  'ticket_pricing_tiers', 'ticket_price_raw', 'recurring_group_id', 'status_changed_at', 'rsvp_enabled',
].join(',')
// The venue row, embedded through events.venue_id (no phone: not public).
export const VENUE_EMBED = 'venue_info:venues(id,name,address,city,state,zip,lat,lng,logo_url,website,socials)'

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
    'select=id,updated_at,main_page_status,event_date,end_date,event_dates,event_tz',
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
  // No printed time: the stored instant (starts_at / ends_at, already in UTC) in the event's own zone, when there is one.
  const fromInstant = (v) => { const ms = Date.parse(v || ''); return Number.isFinite(ms) ? instantIso(ms, tz) : '' }
  const s2 = DAY_RE.test(startDate) && ev?.starts_at ? fromInstant(ev.starts_at) : ''
  const e2 = (!endDate || DAY_RE.test(endDate)) && ev?.ends_at ? fromInstant(ev.ends_at) : ''
  return { startDate: s2 && s2.slice(0, 10) === first ? s2 : startDate, endDate: e2 && e2 >= (s2 || startDate) ? e2 : endDate }
}

// A UTC instant -> "2026-12-12T22:00:00-05:00" in `tz`.
export function instantIso(ms, tz = DEFAULT_TZ) {
  const zone = validTz(tz)
  const off = offsetMinutes(ms, zone)
  const local = new Date(ms + off * 60000)
  const sign = off < 0 ? '-' : '+'
  return `${local.toISOString().slice(0, 19)}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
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

// ---- venue / place ----
const CA_REGIONS = /^(on|ontario|qc|quebec|bc|ab|mb|sk|ns|nb|nl|pe)$/i
// The joined venue row (events.venue_id -> venues), when the event has one.
export const venueOf = (ev) => (ev?.venue_info && typeof ev.venue_info === 'object' && !Array.isArray(ev.venue_info) ? ev.venue_info : null)
export function cityOf(ev) {
  return String(venueOf(ev)?.city || ev?.city || '').trim()
}

// schema.org Place: the venue name, a PostalAddress (street, city, state, zip, country) and geo when the venue row has them.
// Without a venue row: the printed venue name and address line only (nothing invented).
export function placeLd(ev, { venueUrl = '' } = {}) {
  const v = venueOf(ev)
  const name = String(ev?.venue || v?.name || '').trim()
  const street = String(v?.address || ev?.venue_address || '').trim()
  const city = String(v?.city || '').trim()
  const region = String(v?.state || '').trim()
  const zip = String(v?.zip || '').trim()
  if (!name && !street && !city) return null
  const place = { '@type': 'Place' }
  if (name) place.name = name
  const addr = { '@type': 'PostalAddress' }
  if (street) addr.streetAddress = street
  if (city) addr.addressLocality = city
  if (region) addr.addressRegion = region
  if (zip) addr.postalCode = zip
  if (city || region) addr.addressCountry = CA_REGIONS.test(region) ? 'CA' : 'US'
  if (Object.keys(addr).length > 1) place.address = addr
  const lat = Number(v?.lat), lng = Number(v?.lng)
  if (v && v.lat != null && v.lng != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng)) {
    place.geo = { '@type': 'GeoCoordinates', latitude: lat, longitude: lng }
  }
  if (venueUrl) place.url = venueUrl
  return place
}

// ---- past / upcoming ----
// An event is past once its last day is before today in its own zone (the feed's rule: the whole day still counts).
export function isPastEvent(ev, now = new Date()) {
  const last = lastDay(ev)
  if (!last) return false
  return last < todayKey(validTz(ev?.event_tz), now)
}

// ---- titles and descriptions for search results ----
// "Black & White I Love My Life · Dancehall · Club Caribbean, Detroit" (parts that aren't known are left out).
export function seoTitle(ev, title = '') {
  const name = String(title || ev?.title || '').trim()
  const genre = primaryGenre(ev)?.name || ''
  const where = [String(ev?.venue || venueOf(ev)?.name || '').trim(), cityOf(ev)].filter(Boolean).join(', ')
  return [name, genre, where].filter(Boolean).join(' · ')
}

// "Past event · Sat, Nov 16, 2019 at 9 PM · Club Caribbean, Detroit · Dancehall & Reggae · With DJ A, DJ B and 2 more"
export function seoDescription(ev, now = new Date()) {
  const when = [formatDateRange(ev, now), formatTimeRange(ev?.start_time, ev?.end_time)].filter(Boolean).join(' at ')
  const where = [String(ev?.venue || venueOf(ev)?.name || '').trim(), cityOf(ev)].filter(Boolean).join(', ')
  const genres = genresOf(ev).map(g => g.name)
  const names = entertainersOf(ev).map(e => e.name)
  const who = names.length ? `With ${names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', ')}` : ''
  const status = ev?.status === 'cancelled' ? 'Cancelled' : ev?.status === 'postponed' ? 'Postponed' : isPastEvent(ev, now) ? 'Past event' : ''
  return [status, when, where, genres.length ? genres.join(' & ') : '', who].filter(Boolean).join(' · ')
}

// Short link-preview description for og:description / twitter:description (search-engine <meta name="description"> keeps seoDescription):
//   "Dec 18 · CLUB CARIBBEAN"   or   "Dec 19 · $10 · The Village"
// Date only (no weekday/time), cheapest stored ticket price when printed (never invents Free), and venue name (or venue address if no name).
export function sharePreviewDescription(ev, now = new Date()) {
  const when = formatShortDateRange(ev, now)
  const price = ticketPillLabel(ev)
  const venueName = String(ev?.venue || venueOf(ev)?.name || '').trim()
  const venueAddr = String(ev?.venue_address || venueOf(ev)?.address || '').trim()
  const where = venueName || venueAddr
  return [when, price, where].filter(Boolean).join(' · ')
}

export function eventJsonLd(ev, { pageUrl, image, images = [], title, now = new Date(), venueUrl = '', performerUrl = null }) {
  const name = title || String(ev?.title || '').trim()
  const { startDate, endDate } = eventDatesIso(ev)
  const ld = { '@context': 'https://schema.org', '@type': 'Event', name }
  if (startDate) ld.startDate = startDate
  if (endDate) ld.endDate = endDate
  ld.eventStatus = STATUS[ev?.status] || 'https://schema.org/EventScheduled'
  ld.eventAttendanceMode = 'https://schema.org/OfflineEventAttendanceMode'
  const place = placeLd(ev, { venueUrl })
  if (place) ld.location = place
  // Google likes several pictures (different crops / sizes) of the same flyer: the compressed preview first, then the full flyer.
  const imgs = [...new Set([image, ...(images || [])].map(u => absoluteHttps(u)).filter(Boolean))]
  if (imgs.length) ld.image = imgs
  const desc = String(ev?.description || '').replace(/\s+/g, ' ').trim()
  if (desc) ld.description = desc
  const performers = entertainersOf(ev).map(e => e.name).filter(Boolean)
  if (performers.length) ld.performer = performers.map(n => { const u = performerUrl ? performerUrl(n) : ''; return { '@type': 'PerformingGroup', name: n, ...(u ? { url: u } : {}) } })
  const orgs = promoterNames(ev)
  if (orgs.length) ld.organizer = orgs.map(n => ({ '@type': 'Organization', name: n }))
  const offers = offersLd(ev, { pageUrl, past: isPastEvent(ev, now) })
  if (offers) ld.offers = offers
  if (pageUrl) ld.url = pageUrl
  return ld
}

// schema.org offers. Only what the event says: printed tier prices, or a reservation (RSVP on and no outside ticket link:
// the same rule as the app's Reserve button, src/lib/rsvp.js rsvpOffered) with nothing printed = an offer named "RSVP" with NO price
// (reserving a spot is not free entry; price 0 would tell search engines the event is free).
// Availability: InStock while the event is upcoming, Discontinued once cancelled, left out for past events (Google ignores those).
function offersLd(ev, { pageUrl, past }) {
  const ticket = ticketHref(ev)
  const tiers = (Array.isArray(ev?.ticket_pricing_tiers) ? ev.ticket_pricing_tiers : []).map(t => ({ n: String(tierDisplayName(t?.name ?? t?.label) ?? '').trim(), p: priceOf(t), free: tierZeroIsFree(t) })).filter(t => t.p !== null && !(t.p === 0 && !t.free))
  const prices = printedPrices(ev)
  const rsvpOnly = !prices.length && !ticket && ev?.rsvp_enabled === true
  if (!ticket && !prices.length && !rsvpOnly) return null
  const availability = ev?.status === 'cancelled' ? 'https://schema.org/Discontinued' : !past ? 'https://schema.org/InStock' : ''
  const make = (price, offerName = '') => {
    const o = { '@type': 'Offer', url: ticket || pageUrl }
    if (offerName) o.name = offerName
    if (price !== undefined) { o.price = price; o.priceCurrency = 'USD' }
    if (availability) o.availability = availability
    return o
  }
  if (rsvpOnly) return make(undefined, 'RSVP')
  // Several different priced tiers -> one offer each (labelled); otherwise one offer at the lowest printed price.
  const seen = new Set(), distinct = []
  for (const t of tiers) { const k = t.n.toLowerCase() + '|' + t.p; if (!seen.has(k)) { seen.add(k); distinct.push(t) } }
  if (distinct.length > 1) return distinct.map(t => make(t.p, t.n))
  return make(prices.length ? Math.min(...prices) : undefined)
}

// ---- sitemap ----
const xmlEsc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))

// Upcoming events first (soonest first), then the archive (most recent first).
export function orderForSitemap(events, now = new Date()) {
  const list = (events || []).filter(ev => ev?.id)
  const up = list.filter(ev => !isPastEvent(ev, now)).sort((a, b) => String(firstDay(a)).localeCompare(String(firstDay(b))))
  const past = list.filter(ev => isPastEvent(ev, now)).sort((a, b) => String(lastDay(b)).localeCompare(String(lastDay(a))))
  return { upcoming: up, archive: past }
}

const lastmodOf = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString().slice(0, 10) : '')

export function eventUrls(events, origin = SITE_ORIGIN) {
  const base = String(origin || SITE_ORIGIN).replace(/\/+$/, '')
  const seen = new Set(), out = []
  for (const ev of events || []) {
    if (!ev?.id || seen.has(ev.id)) continue
    seen.add(ev.id)
    out.push({ loc: `${base}/e/${encodeURIComponent(ev.id)}`, lastmod: lastmodOf(ev.updated_at) })
  }
  return out
}

export function urlsetXml(urls) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    (urls || []).map(u => `  <url>\n    <loc>${xmlEsc(u.loc)}</loc>${u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : ''}\n  </url>`).join('\n') +
    `\n</urlset>\n`
}

// /sitemap.xml is an index of the parts, so Search Console reports each part on its own.
export const SITEMAP_PARTS = ['pages', 'upcoming', 'archive']
export function sitemapIndexXml(origin = SITE_ORIGIN, parts = SITEMAP_PARTS) {
  const base = String(origin || SITE_ORIGIN).replace(/\/+$/, '')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    parts.map(p => `  <sitemap>\n    <loc>${xmlEsc(`${base}/sitemap-${p}.xml`)}</loc>\n  </sitemap>`).join('\n') +
    `\n</sitemapindex>\n`
}

// One flat sitemap (home + every public event, upcoming first). Kept for callers that want a single file.
export function sitemapXml(events, origin = SITE_ORIGIN, now = new Date()) {
  const base = String(origin || SITE_ORIGIN).replace(/\/+$/, '')
  const { upcoming, archive } = orderForSitemap(events, now)
  return urlsetXml([{ loc: `${base}/`, lastmod: '' }, ...eventUrls([...upcoming, ...archive], base)])
}
