// Auto-growing event sweep pipeline: guardrails, address sanitization, deduplication, R2 flyer upload,
// source list management, public event reporting, and admin discovery operations.
import { createHash, randomBytes } from 'node:crypto'
import { SUPABASE_URL, ANON_KEY, readJson, sendJson, serviceRpc, userFromToken, userRpc } from './supabaseAdmin.js'
import { r2Config, makeR2 } from './r2.js'
import { discoverySecretMatches } from './instagramDiscovery.js'
import { allow as allowRateLimit, clientIp } from './rateLimit.js'
import { todayKey } from '../../src/lib/eventTime.js'
import { canonicalPickerCity } from '../../src/lib/categoryLanding.js'

export const OWNER_USER_ID = '1b9fe066-15b8-4239-b19c-ec5830b97ba6'
export const REPORT_REASONS = ['wrong_date', 'cancelled', 'not_afro_caribbean', 'duplicate', 'other']
export const SOURCE_PLATFORMS = ['instagram', 'facebook', 'web', 'eventbrite', 'other']
export const SOURCE_KINDS = ['dj', 'promoter', 'venue', 'sound', 'listing']
export const SOURCE_STATUSES = ['active', 'dormant', 'disabled']

const MAX_FLYER_BYTES = 15 * 1024 * 1024
const IMAGE_MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const cleanStr = (v, max = 300) => {
  if (v == null) return ''
  return String(v).replace(/\s+/g, ' ').trim().slice(0, max)
}

export function normalizeHandle(raw) {
  let s = cleanStr(raw, 200)
  if (!s) return ''
  const igUrl = s.match(/instagram\.com\/([A-Za-z0-9._]+)/i)
  if (igUrl) s = igUrl[1]
  s = s.replace(/^@+/, '').replace(/\/+$/, '').toLowerCase()
  return s
}

export function normalizePermalink(raw) {
  const s = cleanStr(raw, 1000)
  if (!s) return ''
  try {
    const u = new URL(s)
    if (!/^https?:$/i.test(u.protocol)) return ''
    u.hash = ''
    // Strip tracking params on IG/FB permalinks
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|igsh|igshid|fbclid|ref)$/i.test(k)) u.searchParams.delete(k)
    }
    return u.toString().replace(/\/+$/, '')
  } catch {
    return ''
  }
}

function titleCaseSegment(s) {
  if (!s) return ''
  // Keep 2-letter state codes uppercase; if segment is ALL CAPS, convert to clean title case
  if (s === s.toUpperCase() && /[A-Z]{3,}/.test(s)) {
    return s.toLowerCase().replace(/\b([a-z])/g, (_, c) => c.toUpperCase())
      .replace(/\b(Mi|Il|Oh|Pa|Md|Dc|Ny|Nj|Ga|Fl|Tx|Ca|Va|On)\b/g, m => m.toUpperCase())
      .replace(/\b(Nw|Ne|Sw|Se|Ave|Rd|St|Blvd|Dr|Ln|Ct|Pl|Pkwy|Hwy|Twp)\b/gi, m =>
        /^(nw|ne|sw|se)$/i.test(m) ? m.toUpperCase() : m[0].toUpperCase() + m.slice(1).toLowerCase()
      )
  }
  return s
}

// Sanitize venue addresses: remove bullets/separators, collapse whitespace, deduplicate trailing city/state.
// Example: "27206 GRAND RIVER AVE • REDFORD TOWNSHIP MI 48240, Redford Township, MI"
//       -> "27206 Grand River Ave, Redford Township, MI 48240"
export function sanitizeVenueAddress(raw, { city = '', state = '' } = {}) {
  let s = cleanStr(raw, 300)
  if (!s) return ''
  // Replace bullet / pipe / em-dash separators with comma-space
  s = s.replace(/\s*[•·|—–]\s*/g, ', ')
  s = s.replace(/\s*,\s*/g, ', ').replace(/(,\s*){2,}/g, ', ').replace(/^,\s*|,\s*$/g, '')

  // Split into comma segments and deduplicate trailing city / state repeats
  const parts = s.split(', ').map(p => titleCaseSegment(p.trim())).filter(Boolean)
  const out = []
  for (const part of parts) {
    const low = part.toLowerCase()
    const alreadyInPrev = out.some(prev => {
      const pl = prev.toLowerCase()
      if (pl === low) return true
      // e.g. prev = "Redford Township MI 48240", part = "Redford Township" or "MI"
      if (low.length >= 2 && new RegExp('(^|\\b)' + low.replace(/[.*+?^$()|[\]\\]/g, '\\$&') + '(\\b|$)', 'i').test(pl)) {
        return true
      }
      return false
    })
    if (!alreadyInPrev) out.push(part)
  }

  let result = out.join(', ')
  // Insert comma before "ST 12345" if missing after city name, e.g. "Redford Township MI 48240" -> "Redford Township, MI 48240"
  result = result.replace(/([A-Za-z])\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/, '$1, $2 $3')

  const cleanCity = cleanStr(city, 80)
  const cleanState = cleanStr(state, 20).toUpperCase()
  if (cleanCity && !new RegExp('\\b' + cleanCity.replace(/[.*+?^$()|[\]\\]/g, '\\$&') + '\\b', 'i').test(result)) {
    result = result ? `${result}, ${cleanCity}` : cleanCity
  }
  if (cleanState && /^[A-Z]{2}$/.test(cleanState) && !new RegExp('\\b' + cleanState + '\\b').test(result)) {
    result = result ? `${result}, ${cleanState}` : cleanState
  }
  return result
}

// Parse flyer price text strictly following High Energy pricing rules:
// - Never label Free when no price is listed or when it's a free reservation / pay at door.
// - "FREE ENTRY WITH RSVP" / "free w/rsvp" -> ticket_price_raw = "Free w/RSVP", ticket_price = null.
// - Missing price -> ticket_price = null, ticket_price_raw = null.
export function parseSweepPrice(priceText) {
  const raw = cleanStr(priceText, 120)
  if (!raw) return { ticket_price: null, ticket_price_raw: null }
  const low = raw.toLowerCase()

  // Free reservation / pay at door is NEVER Free
  if (/reserve.*free|free.*reserv|pay\s+at\s+(the\s+)?door/i.test(low) && !/free\s+entry\s+(all\s+night|before)/i.test(low)) {
    return { ticket_price: null, ticket_price_raw: raw }
  }

  // Free with RSVP
  if (/free.*\b(w\/?|with)\s*rsvp\b|\brsvp\b.*free/i.test(low)) {
    return { ticket_price: null, ticket_price_raw: 'Free w/RSVP' }
  }

  // Explicit dollar amounts (take lowest positive amount if multiple, e.g. "$15 adv / $20 door")
  const dollars = [...raw.matchAll(/\$\s*(\d+(?:\.\d{1,2})?)/g)]
    .map(m => Number(m[1]))
    .filter(n => Number.isFinite(n) && n > 0)
  if (dollars.length > 0) {
    return { ticket_price: Math.min(...dollars), ticket_price_raw: raw }
  }

  // Explicit unconditional free entry / no cover
  if (/^\s*(free(\s+entry|\s+admission|\s+event)?|no\s+cover|\$0)\s*$/i.test(low)) {
    return { ticket_price: 0, ticket_price_raw: raw }
  }

  // Anything else (e.g. "Tickets at door", "Ladies free before 11") keeps raw text without assuming Free
  return { ticket_price: null, ticket_price_raw: raw }
}

function normalizePeopleList(list, role) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const item of list) {
    const name = typeof item === 'string' ? cleanStr(item, 120) : cleanStr(item?.name, 120)
    if (!name) continue
    const instagram = typeof item === 'object' && item ? normalizeHandle(item.instagram || item.ig || item.handle) : ''
    const key = `${role}:${name.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, role, ...(instagram ? { instagram } : {}) })
  }
  return out
}

export function normalizeSweepSubmission(body) {
  const b = body && typeof body === 'object' ? body : {}
  const conf = b.confidence && typeof b.confidence === 'object' ? b.confidence : {}
  const title = cleanStr(b.title, 200)
  const date = cleanStr(b.date || b.event_date, 20).slice(0, 10)
  const start_time = cleanStr(b.start_time, 20) || null
  const end_time = cleanStr(b.end_time, 20) || null
  const venue_name = cleanStr(b.venue_name || b.venue, 200)
  const city = cleanStr(b.city, 80)
  const state = cleanStr(b.state, 20).toUpperCase()
  const address = sanitizeVenueAddress(b.address || b.venue_address, { city, state })
  const price_text = cleanStr(b.price_text || b.price, 120)
  const age = cleanStr(b.age || b.age_restriction, 60)
  const description = cleanStr(b.description, 2000)
  const special_details = cleanStr(b.special_details, 500)
  const djs = normalizePeopleList(b.djs, 'entertainer')
  const promoters = normalizePeopleList(b.promoters, 'promoter')
  const flyer_url = cleanStr(b.flyer_url || b.flyer_image_url, 2000)
  const flyer_base64 = typeof b.flyer_base64 === 'string' ? b.flyer_base64.trim() : ''
  const source_permalink = normalizePermalink(b.source_permalink || b.source_url)
  const source_handle = normalizeHandle(b.source_handle)

  return {
    title,
    date,
    start_time,
    end_time,
    venue_name,
    address,
    city,
    state,
    price_text,
    age,
    description,
    special_details,
    djs,
    promoters,
    flyer_url,
    flyer_base64,
    source_permalink,
    source_handle,
    // Auto-publish requires explicit confirmation from the flyer reading.
    confidence: {
      title_confirmed: conf.title_confirmed === true,
      date_confirmed: conf.date_confirmed === true,
      venue_confirmed: conf.venue_confirmed === true,
    },
  }
}

// Guardrails for auto-publishing:
// - Title, date, and venue (a venue address counts as having a venue) must be present & confirmed by flyer reading.
// - Event must be upcoming (>= today in America/Detroit).
export function evaluateSweepGuardrails(sub, { today = todayKey(), backfill = false } = {}) {
  const reasons = []
  if (!sub.title || !sub.confidence.title_confirmed) reasons.push('unconfirmed_title')
  if (!sub.date || !DATE_RE.test(sub.date) || !sub.confidence.date_confirmed) {
    reasons.push('unconfirmed_date')
  } else if (sub.date < today && !backfill) {
    reasons.push('past_event')
  } else if (backfill && sub.date >= today) {
    // Backfill is for history only: upcoming events go through the normal sweep.
    reasons.push('backfill_not_past')
  }
  const hasVenue = Boolean(sub.venue_name || sub.address)
  if (!hasVenue || !sub.confidence.venue_confirmed) reasons.push('unconfirmed_venue')

  return { ok: reasons.length === 0, reasons }
}

const normKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const titleTokens = s => new Set(normKey(s).split(' ').filter(w => w.length >= 2))

export function titleSimilarity(a, b) {
  const na = normKey(a)
  const nb = normKey(b)
  if (!na || !nb) return 0
  if (na === nb) return 1
  if (na.length >= 6 && nb.length >= 6 && (na.includes(nb) || nb.includes(na))) return 0.9
  const ta = titleTokens(a)
  const tb = titleTokens(b)
  if (!ta.size || !tb.size) return 0
  let inter = 0
  for (const w of ta) if (tb.has(w)) inter++
  return inter / (ta.size + tb.size - inter)
}

function streetKey(addr) {
  const first = String(addr || '').split(',')[0]
  return normKey(first)
}

// One post can announce separate events on different dates. Keep the old permalink match
// whenever either date is unknown, and when an existing multi-day event covers the submission.
function permalinkDatesOverlap(sub, existing) {
  const day = String(sub.date || '').slice(0, 10)
  const start = String(existing.event_date || '').slice(0, 10)
  if (!DATE_RE.test(day) || !DATE_RE.test(start)) return true
  if (day === start) return true
  const parts = Array.isArray(existing.event_dates) ? existing.event_dates : []
  if (parts.length) {
    return parts.some(p => String((p && typeof p === 'object' ? p.date : p) || '').slice(0, 10) === day)
  }
  const end = String(existing.end_date || '').slice(0, 10)
  return DATE_RE.test(end) && start <= day && day <= end
}

// Deduplicate against existing events (and pending review queue items):
// 1. Same source_permalink and date (or an unknown date)
// 2. Same date + same venue (venue_id, normalized venue name, or street address)
// 3. Same date + same city bucket + fuzzy title match (>= 0.72)
export function findDuplicateEvent(sub, existingEvents = [], existingQueue = []) {
  const link = sub.source_permalink
  if (link) {
    for (const ev of existingEvents) {
      if ((normalizePermalink(ev.source_url) === link || normalizePermalink(ev.instagram_post_url) === link) && permalinkDatesOverlap(sub, ev)) {
        return { duplicate: true, event_id: ev.id, reason: 'duplicate_permalink' }
      }
    }
    for (const q of existingQueue) {
      if (normalizePermalink(q.source_permalink) === link && permalinkDatesOverlap(sub, q)) {
        return { duplicate: true, queue_id: q.id, reason: 'duplicate_queue_permalink' }
      }
    }
  }

  if (!sub.date) return { duplicate: false }
  const subVenue = normKey(sub.venue_name)
  const subStreet = streetKey(sub.address)
  const subBucket = sub.city ? String(canonicalPickerCity(sub.city) || sub.city).toLowerCase() : ''

  for (const ev of existingEvents) {
    if (ev.removed_at) continue
    const evDay = String(ev.event_date || '').slice(0, 10)
    if (evDay !== sub.date) continue

    const evVenue = normKey(ev.venue)
    const evStreet = streetKey(ev.venue_address)
    if (subVenue && evVenue && (subVenue === evVenue || (subVenue.length >= 5 && (evVenue.includes(subVenue) || subVenue.includes(evVenue))))) {
      return { duplicate: true, event_id: ev.id, reason: 'duplicate_date_venue' }
    }
    if (subStreet && evStreet && subStreet.length >= 5 && subStreet === evStreet) {
      return { duplicate: true, event_id: ev.id, reason: 'duplicate_date_address' }
    }

    const evCity = ev.city || ''
    const evBucket = evCity ? String(canonicalPickerCity(evCity) || evCity).toLowerCase() : ''
    const sameCity = !subBucket || !evBucket || subBucket === evBucket
    if (sameCity && titleSimilarity(sub.title, ev.title) >= 0.72) {
      return { duplicate: true, event_id: ev.id, reason: 'duplicate_fuzzy_title' }
    }
  }

  return { duplicate: false }
}

// Match an incoming venue against stored venues; always prefer the stored venue's address & city.
export function matchStoredVenue(sub, venues = []) {
  const vn = normKey(sub.venue_name)
  const st = streetKey(sub.address)
  if (!vn && !st) return null
  for (const v of venues) {
    const vNorm = normKey(v.name)
    const aliases = Array.isArray(v.aliases) ? v.aliases.map(normKey) : []
    if (vn && (vNorm === vn || aliases.includes(vn))) return v
    const vStreet = streetKey(v.address)
    if (st && vStreet && st.length >= 5 && st === vStreet) return v
  }
  return null
}

// Reuse existing people before publishing swept events. Instagram wins over names and aliases.
function foldPersonName(raw) {
  return cleanStr(raw, 200)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function personNameForms(raw) {
  const full = foldPersonName(raw)
  if (!full) {
    const literal = cleanStr(raw, 200).toLowerCase()
    return { full: literal, base: literal, attached: '' }
  }
  const base = full.replace(/^(?:d j|dj) (?=.)/, '')
  const compactFull = full.replace(/ /g, '')
  return {
    full: compactFull,
    base: base.replace(/ /g, ''),
    // DJRINGO, as printed on some flyers, is also DJ Ringo.
    attached: base === full && /^dj.+/.test(full) ? compactFull.slice(2) : '',
  }
}

function samePersonName(a, b) {
  if (!a.full || !b.full) return false
  return a.full === b.full || a.base === b.base ||
    (!!a.attached && a.attached === b.base) ||
    (!!b.attached && b.attached === a.full) ||
    (!!b.attached && b.attached === a.base) ||
    (!!a.attached && a.attached === b.full)
}

export function matchExistingPerson(person, existingPeople = []) {
  if (!person) return null
  const candidates = (existingPeople || []).filter(p => p && p.id)
  const pick = (list) => [...list].sort((a, b) => {
    const compatible = p => Number(!p.roles?.length || p.roles.includes(person.role))
    return Number(!!b.verified) - Number(!!a.verified) ||
      compatible(b) - compatible(a) ||
      Number(!!normalizeHandle(b.ig_handle)) - Number(!!normalizeHandle(a.ig_handle)) ||
      Number(!!b.handle) - Number(!!a.handle) ||
      String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
      String(a.id).localeCompare(String(b.id))
  })[0] || null

  const ig = normalizeHandle(person.instagram)
  if (ig) {
    const byIg = pick(candidates.filter(p => normalizeHandle(p.ig_handle) === ig))
    if (byIg) return byIg
    const bySocial = pick(candidates.filter(p => normalizeHandle(p.socials?.instagram) === ig))
    if (bySocial) return bySocial
  }

  const wanted = personNameForms(person.name)
  const byName = pick(candidates.filter(p => samePersonName(wanted, personNameForms(p.name))))
  if (byName) return byName
  return pick(candidates.filter(p =>
    (Array.isArray(p.aliases) ? p.aliases : []).some(alias => samePersonName(wanted, personNameForms(alias)))))
}

export function linkExistingPeople(people = [], existingPeople = []) {
  return people.map(person => {
    const match = matchExistingPerson(person, existingPeople)
    return match ? { ...person, person_id: match.id } : { ...person }
  })
}

// Build arguments for public.publish_event(p_event, p_venue, p_people)
export function buildPublishArgs(sub, { flyerUrl = '', matchedVenue = null, ownerId = OWNER_USER_ID, backfill = false } = {}) {
  const price = parseSweepPrice(sub.price_text)
  const venueName = matchedVenue?.name || sub.venue_name || sub.address
  const venueAddress = matchedVenue?.address || sub.address || null
  const venueCity = matchedVenue?.city || sub.city || null
  const venueState = matchedVenue?.state || sub.state || null

  const performersText = sub.djs.map(d => d.name).join(', ') || null
  const promoterText = sub.promoters.map(p => p.name).join(', ') || null
  const detailsParts = [sub.special_details, sub.age ? `Ages: ${sub.age}` : ''].filter(Boolean)

  const p_event = {
    title: sub.title,
    event_date: `${sub.date}T00:00:00Z`,
    start_time: sub.start_time,
    end_time: sub.end_time,
    venue: venueName,
    venue_address: venueAddress,
    ticket_price: price.ticket_price,
    ticket_price_raw: price.ticket_price_raw,
    description: sub.description || null,
    special_details: detailsParts.join(' · ') || null,
    performers: performersText,
    promoter: promoterText,
    flyer_url: flyerUrl || null,
    flyer_media_type: 'image',
    // events_flyer_media_url_check: an image flyer must leave flyer_media_url null (it holds the video/GIF original).
    flyer_media_url: null,
    instagram_post_url: sub.source_permalink && /instagram\.com/i.test(sub.source_permalink) ? sub.source_permalink : null,
    facebook_post_url: sub.source_permalink && /facebook\.com/i.test(sub.source_permalink) ? sub.source_permalink : null,
    source: 'sweep',
    source_url: sub.source_permalink || null,
    inserted_via: backfill ? 'sweep_backfill' : 'sweep',
    owner_id: ownerId,
    created_by: ownerId,
    status: 'active',
    main_page_status: 'approved',
    moderation_status: 'approved',
    sell_tickets: false,
    reserve_pay_later: false,
  }

  const p_venue = {
    ...(matchedVenue?.id ? { venue_id: matchedVenue.id } : {}),
    name: venueName,
    address: venueAddress,
    city: venueCity,
    state: venueState,
  }

  const p_people = [...sub.djs, ...sub.promoters]
  return { p_event, p_venue, p_people }
}

export async function uploadSweepFlyer({ flyerUrl, flyerBase64, ownerId = OWNER_USER_ID, r2 = null, fetchImpl = fetch } = {}) {
  let bytes = null
  let contentType = 'image/jpeg'

  if (flyerBase64) {
    const m = flyerBase64.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i)
    const rawB64 = m ? m[2] : flyerBase64
    if (m && IMAGE_MIME_EXT[m[1].toLowerCase()]) contentType = m[1].toLowerCase()
    bytes = Buffer.from(rawB64, 'base64')
  } else if (flyerUrl) {
    let parsed
    try { parsed = new URL(flyerUrl) } catch { throw new Error('Invalid flyer_url') }
    if (!/^https?:$/i.test(parsed.protocol)) throw new Error('Invalid flyer_url protocol')
    const r = await fetchImpl(flyerUrl, { redirect: 'follow' })
    if (!r.ok) throw new Error(`Flyer fetch failed (${r.status})`)
    const ct = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (ct && IMAGE_MIME_EXT[ct]) contentType = ct
    bytes = Buffer.from(await r.arrayBuffer())
  } else {
    return ''
  }

  if (!bytes || bytes.byteLength === 0) throw new Error('Empty flyer image')
  if (bytes.byteLength > MAX_FLYER_BYTES) throw new Error('Flyer image too large')

  const ext = IMAGE_MIME_EXT[contentType] || 'jpg'
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const rand = randomBytes(4).toString('hex')
  const key = `u/${ownerId}/${Date.now()}-${rand}-sweep.${ext}`

  const client = r2 || makeR2(r2Config())
  await client.put(key, bytes, { contentType, sha256 })
  return client.publicUrl(key)
}

export function hashReporterIp(ip, salt = process.env.IG_DISCOVERY_SECRET || 'he-report-salt') {
  return createHash('sha256').update(`${salt}:${ip || 'unknown'}`).digest('hex').slice(0, 32)
}

export function validateSourceInput(raw, defaultAddedBy = 'auto') {
  if (!raw || typeof raw !== 'object') return { error: 'Source must be an object' }
  const platform = SOURCE_PLATFORMS.includes(String(raw.platform || 'instagram').toLowerCase())
    ? String(raw.platform || 'instagram').toLowerCase()
    : 'instagram'
  const handle = platform === 'instagram' ? normalizeHandle(raw.handle) : cleanStr(raw.handle, 200).toLowerCase()
  if (!handle || handle.length < 2) return { error: 'handle is required' }
  const kind = SOURCE_KINDS.includes(String(raw.kind || 'promoter').toLowerCase())
    ? String(raw.kind || 'promoter').toLowerCase()
    : 'promoter'
  const status = SOURCE_STATUSES.includes(String(raw.status || 'active').toLowerCase())
    ? String(raw.status || 'active').toLowerCase()
    : 'active'
  const city = cleanStr(raw.city, 80) || null
  const added_by = cleanStr(raw.added_by || defaultAddedBy, 60) || defaultAddedBy
  const notes = cleanStr(raw.notes, 300) || null
  const last_event_at = raw.last_event_at || null
  return {
    row: { handle, platform, kind, city, status, added_by, notes, ...(last_event_at ? { last_event_at } : {}) },
  }
}

// ── REST helper for service_role table queries ──
function makeRest(serviceKey, fetchImpl = fetch) {
  const headers = (extra = {}) => ({
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'content-type': 'application/json',
    ...extra,
  })
  return {
    async select(table, query) {
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: headers() })
      if (!r.ok) throw new Error(`select ${table} failed (${r.status})`)
      return r.json()
    },
    async insert(table, rows, { upsert = false, onConflict = '' } = {}) {
      const prefer = upsert ? 'resolution=merge-duplicates,return=representation' : 'return=representation'
      const qs = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : ''
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/${table}${qs}`, {
        method: 'POST',
        headers: headers({ Prefer: prefer }),
        body: JSON.stringify(rows),
      })
      if (!r.ok) {
        const t = await r.text().catch(() => '')
        throw new Error(`insert ${table} failed (${r.status}) ${t.slice(0, 160)}`)
      }
      return r.json()
    },
    async patch(table, query, patch) {
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
        method: 'PATCH',
        headers: headers({ Prefer: 'return=representation' }),
        body: JSON.stringify(patch),
      })
      if (!r.ok) throw new Error(`patch ${table} failed (${r.status})`)
      return r.json()
    },
    async del(table, query) {
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
        method: 'DELETE',
        headers: headers(),
      })
      if (!r.ok) throw new Error(`delete ${table} failed (${r.status})`)
      return true
    },
  }
}

const PEOPLE_MATCH_SELECT = 'select=id,name,aliases,ig_handle,socials,roles,verified,handle,created_at'

async function selectAllSweepRows(rest, table, query) {
  const all = []
  const pageSize = 500
  for (;;) {
    const rows = await rest.select(table, `${query}&order=id.asc&limit=${pageSize}&offset=${all.length}`)
    if (!Array.isArray(rows)) throw new Error(`select ${table} returned an invalid response`)
    all.push(...rows)
    if (rows.length < pageSize) return all
  }
}

async function authorizeSweepOrAdmin(req, { env = process.env, fetchImpl = fetch, bearerToken }) {
  const authReq = req?.headers ? req : { headers: { authorization: bearerToken ? `Bearer ${bearerToken}` : '' } }
  if (discoverySecretMatches(authReq, env)) return { kind: 'secret' }
  const user = await userFromToken(bearerToken, fetchImpl)
  if (!user) return null
  const isAdmin = await userRpc(user.token, 'he_is_admin', {}, fetchImpl).catch(() => false)
  return isAdmin === true ? { kind: 'admin', user } : null
}

// ── POST /api/social/sweep-submit ──
export async function handleSweepSubmit(req, res, { bearerToken, serviceKey, env = process.env, fetchImpl = fetch, r2 = null, today = todayKey() } = {}) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' })
  const auth = await authorizeSweepOrAdmin(req, { env, fetchImpl, bearerToken })
  if (!auth) return sendJson(res, 401, { error: 'Unauthorized' })
  if (!serviceKey) return sendJson(res, 503, { error: 'Service key not configured' })

  const body = await readJson(req)
  if (!body) return sendJson(res, 400, { error: 'Invalid JSON body' })

  const sub = normalizeSweepSubmission(body)
  // Explicit, authenticated past-event backfill (history for each city). Same auth as the sweep.
  const backfill = body.backfill === true
  const rest = makeRest(serviceKey, fetchImpl)
  const rpc = serviceRpc(serviceKey, fetchImpl)

  // 1. Fetch candidate duplicates (same date or same permalink) + pending queue + venues
  const filters = []
  if (sub.date && DATE_RE.test(sub.date)) {
    filters.push(`and(event_date.gte.${sub.date}T00:00:00Z,event_date.lte.${sub.date}T23:59:59Z)`)
  }
  if (sub.source_permalink) {
    filters.push(`source_url.eq.${encodeURIComponent(sub.source_permalink)}`)
    filters.push(`instagram_post_url.eq.${encodeURIComponent(sub.source_permalink)}`)
  }

  // Fail closed: if existing records can't be read, don't upload or publish anything.
  let existingEvents, existingQueue, venues
  try {
    [existingEvents, existingQueue, venues] = await Promise.all([
      filters.length
        ? selectAllSweepRows(rest, 'events', `select=id,title,event_date,venue,venue_address,venue_id,source_url,instagram_post_url,removed_at,end_date,event_dates&or=(${filters.join(',')})`)
        : Promise.resolve([]),
      sub.source_permalink
        ? selectAllSweepRows(rest, 'event_review_queue', `select=id,source_permalink,status,event_date&source_permalink=eq.${encodeURIComponent(sub.source_permalink)}&status=eq.pending`)
        : Promise.resolve([]),
      sub.venue_name || sub.address
        ? selectAllSweepRows(rest, 'venues', 'select=id,name,aliases,address,city,state')
        : Promise.resolve([]),
    ])
  } catch {
    return sendJson(res, 503, { error: 'Could not check existing events and venues. Retry later.', reason: 'lookup_failed' })
  }

  // Backfill never touches upcoming events (the normal sweep owns those): refuse instead of queueing.
  if (backfill && DATE_RE.test(sub.date) && sub.date >= today) {
    return sendJson(res, 400, { error: 'backfill only accepts past dates', reason: 'backfill_not_past' })
  }

  // Existing events carry no city column; take it from their venue record so the fuzzy-title
  // check doesn't treat a same-day, same-name event in another city (e.g. Detroit vs Chicago) as a duplicate.
  const venueCityById = new Map((venues || []).filter(v => v && v.id).map(v => [v.id, v.city || '']))
  const dupEvents = (existingEvents || []).map(ev => (ev && !ev.city && ev.venue_id && venueCityById.get(ev.venue_id))
    ? { ...ev, city: venueCityById.get(ev.venue_id) }
    : ev)
  const dup = findDuplicateEvent(sub, dupEvents, existingQueue)
  if (dup.duplicate) {
    return sendJson(res, 200, { status: 'duplicate', event_id: dup.event_id || null, queue_id: dup.queue_id || null, reason: dup.reason })
  }

  // Resolve the lineup before uploading anything; never publish blind if people can't be read.
  const check = evaluateSweepGuardrails(sub, { today, backfill })
  let existingPeople = []
  if (check.ok && (sub.djs.length || sub.promoters.length)) {
    try {
      existingPeople = await selectAllSweepRows(rest, 'people', PEOPLE_MATCH_SELECT)
    } catch {
      return sendJson(res, 503, { error: 'Could not check existing DJs and promoters. Retry later.', reason: 'lookup_failed' })
    }
  }

  // 2. Upload flyer to R2 (if provided)
  let flyerUrl = ''
  if (sub.flyer_base64 || sub.flyer_url) {
    try {
      flyerUrl = await uploadSweepFlyer({ flyerUrl: sub.flyer_url, flyerBase64: sub.flyer_base64, ownerId: OWNER_USER_ID, r2, fetchImpl })
    } catch (e) {
      return sendJson(res, 400, { error: `Flyer upload failed: ${e.message}` })
    }
  }

  const matchedVenue = matchStoredVenue(sub, venues)

  // 3. If guardrails fail -> hold in event_review_queue
  if (!check.ok) {
    const queueRow = {
      status: 'pending',
      reason: check.reasons.join(', '),
      title: sub.title || null,
      event_date: DATE_RE.test(sub.date) ? sub.date : null,
      start_time: sub.start_time,
      end_time: sub.end_time,
      venue_name: matchedVenue?.name || sub.venue_name || null,
      venue_address: matchedVenue?.address || sub.address || null,
      city: matchedVenue?.city || sub.city || null,
      price_text: sub.price_text || null,
      age_restriction: sub.age || null,
      flyer_url: flyerUrl || null,
      source_permalink: sub.source_permalink || null,
      source_handle: sub.source_handle || null,
      payload: {
        djs: sub.djs,
        promoters: sub.promoters,
        description: sub.description,
        special_details: sub.special_details,
        state: matchedVenue?.state || sub.state || null,
        confidence: sub.confidence,
      },
    }
    const inserted = await rest.insert('event_review_queue', [queueRow])
    return sendJson(res, 200, { status: 'review', queue_id: inserted?.[0]?.id || null, reason: queueRow.reason })
  }

  // 4. Guardrails passed -> call publish_event RPC
  const args = buildPublishArgs(sub, { flyerUrl, matchedVenue, ownerId: OWNER_USER_ID, backfill })
  args.p_people = linkExistingPeople(args.p_people, existingPeople)
  const pub = await rpc('publish_event', args)
  const eventId = pub?.event_id || pub?.id || null

  // Update source last_event_at if source_handle is tracked (not for backfilled history)
  if (sub.source_handle && !backfill) {
    await rest.patch(
      'discovery_sources',
      `platform=eq.instagram&handle=eq.${encodeURIComponent(sub.source_handle)}`,
      { last_event_at: new Date().toISOString(), status: 'active', updated_at: new Date().toISOString() },
    ).catch(() => {})
  }

  return sendJson(res, 200, { status: 'published', event_id: eventId, reason: 'ok', ...(backfill ? { backfill: true } : {}) })
}

// ── GET / POST /api/social/sweep-sources ──
export async function handleSweepSources(req, res, { bearerToken, serviceKey, env = process.env, fetchImpl = fetch } = {}) {
  const auth = await authorizeSweepOrAdmin(req, { env, fetchImpl, bearerToken })
  if (!auth) return sendJson(res, 401, { error: 'Unauthorized' })
  if (!serviceKey) return sendJson(res, 503, { error: 'Service key not configured' })

  const rest = makeRest(serviceKey, fetchImpl)
  const rpc = serviceRpc(serviceKey, fetchImpl)

  if (req.method === 'GET') {
    await rpc('refresh_dormant_discovery_sources', {}).catch(() => 0)
    const u = new URL(req.url || '/', 'https://x.invalid')
    const status = (u.searchParams.get('status') || '').toLowerCase()
    const platform = (u.searchParams.get('platform') || '').toLowerCase()
    const city = (u.searchParams.get('city') || '').trim()
    const qs = ['select=*', 'order=status.asc,last_event_at.desc.nullslast,handle.asc', 'limit=500']
    if (status && status !== 'all' && SOURCE_STATUSES.includes(status)) qs.push(`status=eq.${status}`)
    if (platform && SOURCE_PLATFORMS.includes(platform)) qs.push(`platform=eq.${platform}`)
    if (city) qs.push(`city=ilike.${encodeURIComponent(`*${city}*`)}`)
    const sources = await rest.select('discovery_sources', qs.join('&'))
    return sendJson(res, 200, { sources })
  }

  if (req.method === 'POST') {
    const body = await readJson(req)
    if (!body) return sendJson(res, 400, { error: 'Invalid JSON body' })
    if (body.action === 'delete' && UUID_RE.test(String(body.id || ''))) {
      await rest.del('discovery_sources', `id=eq.${body.id}`)
      return sendJson(res, 200, { ok: true, deleted: body.id })
    }
    const items = Array.isArray(body.sources) ? body.sources : [body]
    if (!items.length || items.length > 100) return sendJson(res, 400, { error: 'Provide 1 to 100 sources' })
    const rows = []
    for (const item of items) {
      const v = validateSourceInput(item, auth.kind === 'admin' ? 'admin' : 'auto')
      if (v.error) return sendJson(res, 400, { error: v.error })
      rows.push({ ...v.row, updated_at: new Date().toISOString() })
    }
    const saved = await rest.insert('discovery_sources', rows, { upsert: true, onConflict: 'platform,handle' })
    return sendJson(res, 200, { ok: true, sources: saved })
  }

  return sendJson(res, 405, { error: 'GET or POST only' })
}

// ── POST /api/social/report-event (public: signed-out or signed-in) ──
export async function handleReportEvent(req, res, { bearerToken, serviceKey, env = process.env, fetchImpl = fetch } = {}) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' })
  const ip = clientIp(req)
  if (!allowRateLimit(`report:${ip}`, 10, 60 * 60 * 1000)) return sendJson(res, 429, { error: 'too_many_reports' })

  const body = await readJson(req)
  if (!body) return sendJson(res, 400, { error: 'Invalid JSON body' })
  const eventId = String(body.event_id || '').trim()
  const reason = String(body.reason || '').trim().toLowerCase()
  const note = cleanStr(body.note, 500) || null

  if (!UUID_RE.test(eventId)) return sendJson(res, 400, { error: 'Invalid event_id' })
  if (!REPORT_REASONS.includes(reason)) return sendJson(res, 400, { error: 'Invalid reason' })

  const user = bearerToken ? await userFromToken(bearerToken, fetchImpl) : null
  try {
    let result
    if (user) {
      result = await userRpc(user.token, 'submit_event_report', {
        p_event_id: eventId,
        p_reason: reason,
        p_note: note,
        p_reporter_hash: null,
      }, fetchImpl)
    } else {
      const reporterHash = hashReporterIp(ip, env.IG_DISCOVERY_SECRET || 'he-report-salt')
      // Call submit_event_report via anon key (security-definer RPC granted to anon)
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/submit_event_report`, {
        method: 'POST',
        headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          p_event_id: eventId,
          p_reason: reason,
          p_note: note,
          p_reporter_hash: reporterHash,
        }),
      })
      if (!r.ok) {
        const txt = await r.text().catch(() => '')
        if (/too_many_reports/i.test(txt)) return sendJson(res, 429, { error: 'too_many_reports' })
        if (/event_not_found/i.test(txt)) return sendJson(res, 404, { error: 'event_not_found' })
        return sendJson(res, 400, { error: 'report_failed' })
      }
      result = await r.json()
    }
    return sendJson(res, 200, result)
  } catch (e) {
    const msg = String(e?.message || '')
    if (/too_many_reports/i.test(msg)) return sendJson(res, 429, { error: 'too_many_reports' })
    return sendJson(res, 400, { error: 'report_failed' })
  }
}

// ── GET / POST /api/social/sweep-admin (admin only, powers /admin/discovery) ──
export async function handleSweepAdmin(req, res, { bearerToken, serviceKey, fetchImpl = fetch } = {}) {
  const user = await userFromToken(bearerToken, fetchImpl)
  if (!user) return sendJson(res, 401, { error: 'Sign in required' })
  const isAdmin = await userRpc(user.token, 'he_is_admin', {}, fetchImpl).catch(() => false)
  if (isAdmin !== true) return sendJson(res, 403, { error: 'Admin only' })
  if (!serviceKey) return sendJson(res, 503, { error: 'Service key not configured' })

  const rest = makeRest(serviceKey, fetchImpl)
  const rpc = serviceRpc(serviceKey, fetchImpl)

  if (req.method === 'GET') {
    const u = new URL(req.url || '/', 'https://x.invalid')
    const tab = u.searchParams.get('tab') || 'all'
    const [published, review, openReports, sources] = await Promise.all([
      tab === 'all' || tab === 'published'
        ? rest.select('events', 'select=id,title,event_date,venue,venue_address,flyer_url,source,source_url,is_hidden,hidden_by_reports,created_at&source=eq.sweep&removed_at=is.null&order=created_at.desc&limit=60').catch(() => [])
        : Promise.resolve([]),
      tab === 'all' || tab === 'review'
        ? rest.select('event_review_queue', 'select=*&status=eq.pending&order=created_at.desc&limit=60').catch(() => [])
        : Promise.resolve([]),
      tab === 'all' || tab === 'reported'
        ? rest.select('event_reports', 'select=id,event_id,reason,note,status,created_at&status=eq.open&order=created_at.desc&limit=200').catch(() => [])
        : Promise.resolve([]),
      tab === 'all' || tab === 'sources'
        ? (await rpc('refresh_dormant_discovery_sources', {}).catch(() => 0), rest.select('discovery_sources', 'select=*&order=status.asc,last_event_at.desc.nullslast,handle.asc&limit=500').catch(() => []))
        : Promise.resolve([]),
    ])

    // Group open reports by event_id and attach event summary
    const grouped = new Map()
    for (const rep of openReports) {
      const cur = grouped.get(rep.event_id) || { event_id: rep.event_id, reports: [] }
      cur.reports.push(rep)
      grouped.set(rep.event_id, cur)
    }
    let reported = []
    if (grouped.size > 0) {
      const ids = [...grouped.keys()].join(',')
      const evs = await rest.select('events', `select=id,title,event_date,venue,venue_address,flyer_url,is_hidden,hidden_by_reports&id=in.(${ids})`).catch(() => [])
      const evMap = new Map(evs.map(e => [e.id, e]))
      reported = [...grouped.values()].map(g => ({
        ...g,
        report_count: g.reports.length,
        event: evMap.get(g.event_id) || null,
      })).sort((a, b) => b.report_count - a.report_count)
    }

    return sendJson(res, 200, { published, review, reported, sources })
  }

  if (req.method === 'POST') {
    const body = await readJson(req)
    if (!body) return sendJson(res, 400, { error: 'Invalid JSON body' })
    const act = String(body.action || '')

    if (act === 'unpublish') {
      if (!UUID_RE.test(String(body.event_id || ''))) return sendJson(res, 400, { error: 'Invalid event_id' })
      await rpc('admin_unpublish_event', { p_event_id: body.event_id, p_reason: cleanStr(body.reason, 200) || 'Unpublished by admin' })
      return sendJson(res, 200, { ok: true })
    }

    if (act === 'resolve_reports') {
      if (!UUID_RE.test(String(body.event_id || ''))) return sendJson(res, 400, { error: 'Invalid event_id' })
      const resolution = body.resolution === 'clear' ? 'clear' : 'unpublish'
      await rpc('admin_resolve_event_reports', { p_event_id: body.event_id, p_action: resolution })
      return sendJson(res, 200, { ok: true })
    }

    if (act === 'discard_queue') {
      if (!UUID_RE.test(String(body.id || ''))) return sendJson(res, 400, { error: 'Invalid queue id' })
      await rest.patch('event_review_queue', `id=eq.${body.id}`, {
        status: 'discarded',
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      return sendJson(res, 200, { ok: true })
    }

    if (act === 'publish_queue') {
      if (!UUID_RE.test(String(body.id || ''))) return sendJson(res, 400, { error: 'Invalid queue id' })
      const rows = await rest.select('event_review_queue', `select=*&id=eq.${body.id}&limit=1`)
      const row = rows?.[0]
      if (!row) return sendJson(res, 404, { error: 'Queue item not found' })
      const edits = body.edits && typeof body.edits === 'object' ? body.edits : {}
      const merged = normalizeSweepSubmission({
        title: edits.title ?? row.title,
        date: edits.event_date ?? edits.date ?? row.event_date,
        start_time: edits.start_time ?? row.start_time,
        end_time: edits.end_time ?? row.end_time,
        venue_name: edits.venue_name ?? row.venue_name,
        address: edits.venue_address ?? edits.address ?? row.venue_address,
        city: edits.city ?? row.city,
        state: edits.state ?? row.payload?.state,
        price_text: edits.price_text ?? row.price_text,
        age: edits.age_restriction ?? row.age_restriction,
        description: row.payload?.description,
        special_details: row.payload?.special_details,
        djs: row.payload?.djs || [],
        promoters: row.payload?.promoters || [],
        source_permalink: row.source_permalink,
        source_handle: row.source_handle,
      })
      if (!merged.title || !DATE_RE.test(merged.date) || (!merged.venue_name && !merged.address)) {
        return sendJson(res, 400, { error: 'Title, valid YYYY-MM-DD date, and venue or address are required to publish' })
      }
      const venues = await rest.select('venues', 'select=id,name,aliases,address,city,state&limit=500').catch(() => [])
      const matchedVenue = matchStoredVenue(merged, venues)
      const args = buildPublishArgs(merged, { flyerUrl: row.flyer_url || '', matchedVenue, ownerId: OWNER_USER_ID })
      if (args.p_people.length) {
        try {
          const existingPeople = await selectAllSweepRows(rest, 'people', PEOPLE_MATCH_SELECT)
          args.p_people = linkExistingPeople(args.p_people, existingPeople)
        } catch {
          return sendJson(res, 503, { error: 'Could not check existing DJs and promoters. Retry later.', reason: 'lookup_failed' })
        }
      }
      const pub = await rpc('publish_event', args)
      const eventId = pub?.event_id || pub?.id || null
      await rest.patch('event_review_queue', `id=eq.${body.id}`, {
        status: 'published',
        published_event_id: eventId,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      return sendJson(res, 200, { ok: true, event_id: eventId })
    }

    if (act === 'upsert_source') {
      const v = validateSourceInput(body.source, 'admin')
      if (v.error) return sendJson(res, 400, { error: v.error })
      const saved = await rest.insert('discovery_sources', [{ ...v.row, updated_at: new Date().toISOString() }], { upsert: true, onConflict: 'platform,handle' })
      return sendJson(res, 200, { ok: true, source: saved?.[0] || null })
    }

    if (act === 'delete_source') {
      if (!UUID_RE.test(String(body.id || ''))) return sendJson(res, 400, { error: 'Invalid source id' })
      await rest.del('discovery_sources', `id=eq.${body.id}`)
      return sendJson(res, 200, { ok: true })
    }

    return sendJson(res, 400, { error: 'Unknown action' })
  }

  return sendJson(res, 405, { error: 'GET or POST only' })
}
