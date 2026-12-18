// Event-name root URLs (https://highenergy.app/afroxmas-party) and deterministic disambiguation for missing slugs
// and duplicate event names. Pure helpers (no React) so middleware.js, RootSlug.jsx and WhatsApp share all agree.
//
// Pass links (highenergy.app/<pass-name>) are always checked FIRST at the root route; event slugs only run when a
// root segment is not an open or closed pass link. Reserved top-level site paths (create, calendar, e, p, dj, ...)
// are never used as event slugs.
import { RESERVED_SLUGS } from './passSlug.js'
import { dateKey, todayKey } from './eventTime.js'

export const EVENT_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,119}$/
const EVENT_SITE_ORIGIN = 'https://highenergy.app'
const DEFAULT_TZ = 'America/Detroit'

// Turn an event title into a clean URL segment ("AFROXMAS PARTY" -> "afroxmas-party"). '' when unusable.
export function eventNameSlug(title) {
  const s = String(title ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '')
  return s.length >= 2 ? s : ''
}

// A root path that could be an event-name address: one segment, valid slug shape, not a reserved site page.
// Unlike passSlug.rootSlugOf, allows event titles longer than 30 chars and does not block words like "official".
export function eventSlugOf(path) {
  const m = /^\/([A-Za-z0-9-]{2,120})\/?$/.exec(String(path || ''))
  if (!m) return ''
  const s = m[1].toLowerCase()
  if (!EVENT_SLUG_RE.test(s) || /--/.test(s) || s.endsWith('-')) return ''
  if (RESERVED_SLUGS.includes(s)) return ''
  return s
}

export function shortEventId(id) {
  return String(id || '').toLowerCase().replace(/[^a-f0-9]/g, '').slice(0, 6)
}

// Same share-visibility rule as middleware.js fetchEvent: removed / admin-hidden events do not resolve;
// incomplete events (missing date, venue, or feed approval) remain shareable by direct link.
export function isActiveShareableEvent(ev) {
  return !!ev && !!ev.id && ev.status !== 'removed' && !ev.removed_at && ev.is_hidden !== true
}

function validCandidate(s, takenSlugs) {
  if (!s || !EVENT_SLUG_RE.test(s) || /--/.test(s) || s.endsWith('-')) return false
  if (RESERVED_SLUGS.includes(s)) return false
  if (takenSlugs && takenSlugs.has(s)) return false
  return true
}

// Deterministic event-name slug for one event, disambiguating duplicate names (and reserved/taken slugs) so each
// link opens the right event:
//   - unique title:            afroxmas-party
//   - duplicate title:         afro-plus-dancehall-2027-01-07
//   - duplicate title + date:  bashment-2026-03-06-a1b2c3
//   - no usable title:         '' (callers fall back to /e/<id>)
export function eventShareSlug(ev, allEvents = null, { takenSlugs = null } = {}) {
  const base = eventNameSlug(ev?.title)
  if (!base) return ''
  const day = dateKey(ev?.event_date)
  const sid = shortEventId(ev?.id)

  if (Array.isArray(allEvents)) {
    const active = allEvents.filter(isActiveShareableEvent)
    const peers = active.filter((e) => eventNameSlug(e.title) === base)
    if (!peers.some((e) => e.id === ev?.id) && isActiveShareableEvent(ev)) peers.push(ev)
    if (peers.length <= 1 && validCandidate(base, takenSlugs)) return base

    if (day) {
      const dateSlug = `${base}-${day}`
      const sameDayPeers = peers.filter((e) => dateKey(e.event_date) === day)
      if (sameDayPeers.length <= 1 && validCandidate(dateSlug, takenSlugs)) return dateSlug
      const idSlug = sid ? `${dateSlug}-${sid}` : ''
      if (validCandidate(idSlug, takenSlugs)) return idSlug
    }
    const idSlug = sid ? `${base}-${sid}` : ''
    if (validCandidate(idSlug, takenSlugs)) return idSlug
    return validCandidate(base, takenSlugs) ? base : ''
  }

  if (validCandidate(base, takenSlugs)) return base
  if (day && validCandidate(`${base}-${day}`, takenSlugs)) return `${base}-${day}`
  if (sid && validCandidate(`${base}-${sid}`, takenSlugs)) return `${base}-${sid}`
  return ''
}

// Public share URL using the event's name (no tracking tags). Falls back to /e/<id> when the event has no usable title.
export function eventNameUrl(ev, origin = EVENT_SITE_ORIGIN, { slug = '', allEvents = null, takenSlugs = null } = {}) {
  if (!ev?.id) return ''
  const baseOrigin = String(origin || EVENT_SITE_ORIGIN).replace(/\/+$/, '')
  const chosen = slug ? eventSlugOf('/' + slug) : eventShareSlug(ev, allEvents, { takenSlugs })
  if (chosen) return `${baseOrigin}/${encodeURIComponent(chosen)}`
  return `${baseOrigin}/e/${encodeURIComponent(ev.id)}`
}

function pickBestMatch(matches, now = new Date()) {
  if (!matches.length) return null
  if (matches.length === 1) return matches[0]
  const today = todayKey(DEFAULT_TZ, now)
  const upcoming = matches
    .filter((e) => { const d = dateKey(e.event_date); return d && d >= today })
    .sort((a, b) => dateKey(a.event_date).localeCompare(dateKey(b.event_date)) || String(a.id).localeCompare(String(b.id)))
  if (upcoming.length) return upcoming[0]
  return [...matches].sort((a, b) => (dateKey(b.event_date) || '').localeCompare(dateKey(a.event_date) || '') || String(a.id).localeCompare(String(b.id)))[0]
}

// Resolve a root slug against the non-removed events list. Guaranteed round-trip for every slug from eventShareSlug(),
// plus exact stored events.slug matches (legacy date slugs or future SQL-backfilled slugs), plus graceful resolution
// when a duplicate was later deleted or someone visits a bare title slug.
export function matchEventByRootSlug(rawSlug, events, now = new Date()) {
  const s = eventSlugOf('/' + String(rawSlug || ''))
  if (!s || !Array.isArray(events) || !events.length) return null
  const active = events.filter(isActiveShareableEvent)
  if (!active.length) return null

  // 1. Exact stored slug match
  const exactStored = active.filter((e) => String(e.slug || '').trim().toLowerCase() === s)
  if (exactStored.length) return pickBestMatch(exactStored, now)

  // 2. Exact computed share-slug match (guarantees every generated link opens its exact event)
  const exactShare = active.filter((e) => eventShareSlug(e, active) === s)
  if (exactShare.length) return pickBestMatch(exactShare, now)

  // 3. Disambiguated <base>-YYYY-MM-DD-<6hex> or <base>-<6hex> (stays working even if a duplicate is later removed)
  const mDateId = /^(.+)-(\d{4}-\d{2}-\d{2})-([a-f0-9]{6})$/.exec(s)
  if (mDateId) {
    const [, base, day, sid] = mDateId
    const hit = active.find((e) => eventNameSlug(e.title) === base && dateKey(e.event_date) === day && shortEventId(e.id) === sid)
    if (hit) return hit
  }
  const mId = /^(.+)-([a-f0-9]{6})$/.exec(s)
  if (mId) {
    const [, base, sid] = mId
    const hit = active.find((e) => eventNameSlug(e.title) === base && shortEventId(e.id) === sid)
    if (hit) return hit
  }

  // 4. <base>-YYYY-MM-DD (works even if a duplicate was later removed, or someone shared a date-suffixed name)
  const mDate = /^(.+)-(\d{4}-\d{2}-\d{2})$/.exec(s)
  if (mDate) {
    const [, base, day] = mDate
    const byDate = active.filter((e) => eventNameSlug(e.title) === base && dateKey(e.event_date) === day)
    if (byDate.length) return pickBestMatch(byDate, now)
  }

  // 5. Bare title slug (e.g., someone typed /afro-plus-dancehall directly)
  const byTitle = active.filter((e) => eventNameSlug(e.title) === s)
  if (byTitle.length) return pickBestMatch(byTitle, now)

  return null
}

// Lightweight client-side cache of non-removed events for resolving share slugs and root event routes in the browser.
const CACHE_TTL_MS = 5 * 60 * 1000
let slugListCache = null
let slugListRows = null

export function resetEventSlugCache() {
  slugListCache = null
  slugListRows = null
}

export async function loadEventSlugIndex(supabase, { fresh = false } = {}) {
  if (!supabase) return []
  if (!fresh && slugListCache && Date.now() - slugListCache.at < CACHE_TTL_MS) return slugListCache.promise
  const promise = Promise.resolve(
    supabase
      .from('events')
      .select('id,title,slug,event_date,status,removed_at,is_hidden')
      .is('removed_at', null)
      .limit(1000)
  ).then(
    ({ data, error }) => (error || !Array.isArray(data) ? [] : data.filter(isActiveShareableEvent)),
    () => []
  )
  slugListCache = { at: Date.now(), promise }
  promise.then((rows) => { slugListRows = rows; if (!rows.length) slugListCache = null })
  return promise
}

// The share slug worked out from the event list already loaded (no network), or null when the list is not loaded yet.
// Lets a tap on Text / the share sheet build the event-name link straight away, without waiting (a wait can lose the tap).
export function cachedShareSlugForEvent(ev) {
  if (!ev?.id || !slugListRows) return null
  return eventShareSlug(ev, slugListRows.length ? slugListRows : [ev])
}

// Resolve the share slug for an event using the live event list (fails soft to single-event slug if offline).
export async function resolveShareSlugForEvent(ev, supabase) {
  if (!ev?.id) return ''
  const base = eventNameSlug(ev.title)
  if (!base) return ''
  try {
    const rows = await loadEventSlugIndex(supabase)
    return eventShareSlug(ev, rows.length ? rows : [ev])
  } catch {
    return eventShareSlug(ev)
  }
}

// Share slugs for several events at once (the multi-event WhatsApp share), from one load of the event list.
// -> { [event id]: share slug } ('' when the event has no usable title)
export async function resolveShareSlugsForEvents(events, supabase) {
  const evs = (events || []).filter((e) => e?.id)
  if (!evs.length) return {}
  let rows = []
  try { rows = await loadEventSlugIndex(supabase) } catch { rows = [] }
  return Object.fromEntries(evs.map((e) => [e.id, eventShareSlug(e, rows.length ? rows : evs)]))
}

// Resolve a root slug in the browser -> event id or null.
export async function resolveEventIdByRootSlug(rawSlug, supabase, now = new Date()) {
  const s = eventSlugOf('/' + String(rawSlug || ''))
  if (!s || !supabase) return null
  try {
    const { data } = await supabase
      .from('events')
      .select('id,slug,status,removed_at,is_hidden')
      .eq('slug', s)
      .is('removed_at', null)
      .limit(1)
    if (Array.isArray(data) && data[0] && isActiveShareableEvent(data[0]) && String(data[0].slug || '').trim().toLowerCase() === s) return data[0].id
  } catch { /* fall through to title/computed lookup */ }
  const rows = await loadEventSlugIndex(supabase)
  const hit = matchEventByRootSlug(s, rows, now)
  return hit ? hit.id : null
}
