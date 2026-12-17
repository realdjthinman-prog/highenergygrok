// Public data for the crawler pages (middleware.js) and the sitemap (api/sitemap.js): the Supabase REST API with the public
// anon key, so row-level security applies. Read-only, explicit column lists only (never select=*), every call time-boxed and
// failing soft (an error reads as "nothing").
import { EVENT_PUBLIC_COLUMNS, VENUE_EMBED, indexableEventsQuery } from './eventSeo.js'
import { buildLineupMap, withLineup } from './lineup.js'
import { calmTitle } from './text.js'
import { CATEGORY_COLUMNS } from './categories.js'

export const SUPABASE_URL = (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL) || 'https://amcigukirevotwxzjlxq.supabase.co'
// Public anon key (same value as src/lib/supabase.js; it is meant to be public and is protected by RLS).
export const SUPABASE_ANON_KEY = (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_ANON_KEY) || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'

export const anonHeaders = (extra = {}) => ({ apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, Accept: 'application/json', ...extra })

// GET /rest/v1/<pathAndQuery> -> parsed JSON, or null on any failure.
export async function restGet(pathAndQuery, { fetchImpl = fetch, timeout = 3000, range = null } = {}) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeout)
  try {
    const headers = anonHeaders(range ? { Range: range, 'Range-Unit': 'items' } : {})
    const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, { signal: ctl.signal, headers })
    if (!res.ok) return null
    return await res.json()
  } catch { return null } finally { clearTimeout(timer) }
}

// Public event columns + the venue row.
export const EVENT_SELECT = `${EVENT_PUBLIC_COLUMNS},${VENUE_EMBED}`
// + the category columns (genres / occasions / themes) once the categories SQL is applied; tried first, then today's select.
const CAT_SELECT = `${EVENT_SELECT},${CATEGORY_COLUMNS.join(',')}`
let catOffUntil = 0
const BARE_SELECT = EVENT_PUBLIC_COLUMNS.split(',').filter(c => c !== 'moderation_status').join(',')

// Confirmed promoters / entertainers for some events, best-billed first -> { map: Map(event_id -> lineup), rows }.
export async function loadLineups(eventIds, { fetchImpl = fetch } = {}) {
  const ids = [...new Set(eventIds || [])].filter(id => /^[0-9a-f-]{36}$/i.test(id))
  const rows = []
  for (let i = 0; i < ids.length; i += 120) {
    const chunk = ids.slice(i, i + 120)
    let page = null
    for (const people of ['people(name,primary_type,ig_handle,socials)', 'people(name,primary_type)']) {
      const q = `event_people?select=event_id,role,person_id,billing_order,raw_name,${people}&role=in.(promoter,entertainer)&status=eq.confirmed&event_id=in.(${chunk.join(',')})&order=billing_order.asc.nullslast,id.asc`
      page = await restGet(q, { fetchImpl, timeout: 4000 })
      if (Array.isArray(page)) break
    }
    if (Array.isArray(page)) rows.push(...page)
  }
  return { map: buildLineupMap(rows, calmTitle), rows }
}

export const attachLineups = (events, map) => withLineup(events || [], map || new Map())

// Every public (indexable) event with its venue, oldest first. `extra` adds PostgREST filters (e.g. a date range).
// Retries without moderation_status / the venue embed if the database refuses them.
export async function loadPublicEvents({ fetchImpl = fetch, extra = '', limit = 5000 } = {}) {
  const tries = [[true, EVENT_SELECT], [false, EVENT_SELECT], [false, BARE_SELECT]]
  if (Date.now() >= catOffUntil) tries.unshift([true, CAT_SELECT])
  for (const [withModeration, select] of tries) {
    const filters = indexableEventsQuery({ withModeration }).replace(/^select=[^&]*&/, '')
    const out = []
    let failed = false
    for (let from = 0; from < limit; from += 1000) {
      const page = await restGet(`events?select=${select}&${filters}${extra ? '&' + extra : ''}&order=event_date.asc,id.asc`, { fetchImpl, timeout: 5000, range: `${from}-${from + 999}` })
      if (!Array.isArray(page)) { failed = true; break }
      out.push(...page)
      if (page.length < 1000) break
    }
    if (!failed) return out
    if (select === CAT_SELECT) catOffUntil = Date.now() + 10 * 60 * 1000 // columns not there yet: skip them for a while
  }
  return []
}

// The category lists (event_types / event_occasions) for the /type and /occasion pages and the sitemap. null before the
// categories SQL is applied, or on any failure (those pages then do not exist).
let metaCache = null
export function loadCategoryMeta({ fetchImpl = fetch, maxAgeMs = 10 * 60 * 1000 } = {}) {
  if (metaCache && Date.now() - metaCache.at < maxAgeMs) return metaCache.promise
  const promise = Promise.all([
    restGet('event_types?select=slug,label&active=is.true&order=sort.asc', { fetchImpl, timeout: 2500 }),
    restGet('event_occasions?select=slug,label&active=is.true&order=sort.asc', { fetchImpl, timeout: 2500 }),
  ]).then(([types, occasions]) => (Array.isArray(types) && Array.isArray(occasions) ? { types, occasions } : null), () => null)
  metaCache = { at: Date.now(), promise }
  promise.then(m => { if (!m) metaCache = null })
  return promise
}

// Everything the landing pages need: every public event (with venue) and their lineups / promoters. Cached for a few minutes
// per instance (middleware) or per session (app).
let landingCache = null
export function loadLandingData({ fetchImpl = fetch, maxAgeMs = 5 * 60 * 1000, fresh = false } = {}) {
  if (!fresh && landingCache && Date.now() - landingCache.at < maxAgeMs) return landingCache.promise
  const promise = (async () => {
    const events = await loadPublicEvents({ fetchImpl })
    const { map, rows } = await loadLineups(events.map(e => e.id), { fetchImpl })
    return { events: attachLineups(events, map), peopleRows: rows }
  })()
  landingCache = { at: Date.now(), promise }
  promise.then(d => { if (!d.events.length) landingCache = null }, () => { landingCache = null })
  return promise
}
