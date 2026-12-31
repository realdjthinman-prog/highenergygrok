// SEO city landing pages (/city/<slug> and /cities).
// Shared by the React pages, crawler HTML in middleware.js, and /api/sitemap.
//
// Cities follow the same metro grouping as the city picker (src/lib/categoryLanding.js): nearby suburbs group with
// their metro city (Redford Township, Farmington Hills, Livonia -> Detroit; Toledo counts as Detroit; Jessup ->
// Baltimore; Silver Spring -> Washington; Upper Darby -> Philadelphia; ...). A suburb slug (/city/toledo) resolves to
// its metro page with a redirect and never gets its own page or sitemap entry. Chicago events only appear on Chicago.
// City names that are really unit / suite fragments ("DC Unit 102") are ignored.
import { cityFromAddress } from './text.js'
import { splitByTime } from './landing.js'
import { cityResolver, canonicalPickerCity } from './categoryLanding.js'

export const CORE_CITIES = Object.freeze([
  { slug: 'detroit', name: 'Detroit', state: 'MI', aliases: ['detroit-mi'] },
  { slug: 'chicago', name: 'Chicago', state: 'IL', aliases: ['chicago-il'] },
  { slug: 'baltimore', name: 'Baltimore', state: 'MD', aliases: ['baltimore-md'] },
  { slug: 'washington-dc', name: 'Washington, DC', state: 'DC', aliases: ['washington', 'dc', 'washington-d-c'] },
  { slug: 'philadelphia', name: 'Philadelphia', state: 'PA', aliases: ['philly', 'philadelphia-pa'] },
])

const ALIAS_TO_CORE = new Map()
for (const c of CORE_CITIES) {
  ALIAS_TO_CORE.set(c.slug, c)
  ALIAS_TO_CORE.set(slugifyCity(c.name), c)
  for (const a of c.aliases) ALIAS_TO_CORE.set(a, c)
}

export function slugifyCity(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function titleCaseCity(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (s === s.toUpperCase() || s === s.toLowerCase()) {
    return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase())
  }
  return s
}

// "DC Unit 102", "Unit 4", "Suite 200", "Ste B": an address fragment, not a city.
const UNIT_FRAGMENT = /(?:^|[\s,#])(?:unit|suite|ste|apt|apartment|bldg|building|floor|rm|room)\b\.?\s*#?\s*[a-z0-9-]*\s*$/i
export function isUnitFragmentCity(raw) {
  const s = String(raw || '').trim()
  if (!s) return false
  return UNIT_FRAGMENT.test(s) || /^(?:unit|suite|ste|apt)\b/i.test(s)
}

export function slugForMetro(city, state) {
  const base = slugifyCity(city)
  if (base === 'washington' && (!state || state === 'DC')) return 'washington-dc'
  if (base === 'washington-dc' || base === 'dc') return 'washington-dc'
  return base
}

// Extract normalized city metadata from an event row (venue_info.city or venue_address fallback), before metro grouping.
export function eventCityInfo(ev) {
  const rawCity = String(ev?.venue_info?.city || '').trim() || String(cityFromAddress(ev?.venue_address || '') || '').trim()
  const rawState = String(ev?.venue_info?.state || '').trim().toUpperCase()
  if (!rawCity) return null
  if (isUnitFragmentCity(rawCity)) return null
  const baseSlug = slugifyCity(rawCity)
  if (!baseSlug) return null

  if ((baseSlug === 'washington' && (!rawState || rawState === 'DC')) || baseSlug === 'washington-dc' || baseSlug === 'dc') {
    const dc = ALIAS_TO_CORE.get('washington-dc')
    return { slug: dc.slug, name: dc.name, state: dc.state }
  }
  const core = ALIAS_TO_CORE.get(baseSlug)
  if (core) return { slug: core.slug, name: core.name, state: core.state }

  const cleanName = titleCaseCity(rawCity.replace(/\bTwp\.?$/i, 'Township'))
  return { slug: slugifyCity(cleanName), name: cleanName, state: rawState }
}

export function cityDisplayName(c) {
  if (!c) return ''
  if (c.name.includes(',')) return c.name
  return c.state ? `${c.name}, ${c.state}` : c.name
}

export function cityPath(slug) {
  return `/city/${encodeURIComponent(String(slug || '').toLowerCase())}`
}

const METRO_STATE = { Detroit: 'MI', Chicago: 'IL', Baltimore: 'MD', Washington: 'DC', Philadelphia: 'PA', Cleveland: 'OH', 'Grand Rapids': 'MI' }

// The metro city page an event belongs on, or null when no city is known or the city is a unit/suite fragment.
function metroCityOf(ev, resolve) {
  if (!ev || typeof ev !== 'object') return null
  const own = eventCityInfo(ev)
  const venueCity = String(ev?.venue_info?.city || '').trim()
  if (venueCity && isUnitFragmentCity(venueCity) && !own) {
    // The stored venue city is junk; fall back to the address only if it names a real city.
    const fromAddr = String(cityFromAddress(ev?.venue_address || '') || '').trim()
    if (!fromAddr || isUnitFragmentCity(fromAddr)) return null
  }
  const display = resolve.displayCity(ev)
  if (!own && !display) return null
  if (display && isUnitFragmentCity(display)) return null
  const bucket = resolve(ev)
  const city = String(bucket?.city || '').trim()
  if (!city || isUnitFragmentCity(city)) return null
  const state = String(bucket?.state || METRO_STATE[city] || '').trim().toUpperCase()
  const slug = slugForMetro(city, state)
  if (!slug) return null
  const core = ALIAS_TO_CORE.get(slug)
  if (core) return { slug: core.slug, name: core.name, state: core.state }
  return { slug, name: titleCaseCity(city), state }
}

// Build all city landing page models from public events, grouped by metro city.
// Always includes the 5 core cities plus any other metro city with at least 1 event.
export function buildCityPages(events = [], now = new Date()) {
  const list = Array.isArray(events) ? events.filter(Boolean) : []
  const resolve = cityResolver(list)
  const bySlug = new Map()
  for (const c of CORE_CITIES) {
    bySlug.set(c.slug, { slug: c.slug, name: c.name, state: c.state, core: true, events: [] })
  }
  for (const ev of list) {
    const info = metroCityOf(ev, resolve)
    if (!info || !info.slug) continue
    let entry = bySlug.get(info.slug)
    if (!entry) {
      entry = { slug: info.slug, name: info.name, state: info.state, core: false, events: [] }
      bySlug.set(info.slug, entry)
    } else if (!entry.state && info.state) {
      entry.state = info.state
    }
    entry.events.push(ev)
  }

  return [...bySlug.values()]
    .map((entry) => {
      const { upcoming, past } = splitByTime(entry.events, now)
      return {
        ...entry,
        displayName: cityDisplayName(entry),
        path: cityPath(entry.slug),
        upcoming,
        past,
        count: entry.events.length,
        upcomingCount: upcoming.length,
      }
    })
    .filter((c) => c.core || c.count > 0)
    .sort((a, b) => (b.core ? 1 : 0) - (a.core ? 1 : 0) || b.upcomingCount - a.upcomingCount || b.count - a.count || a.name.localeCompare(b.name))
}

// Suburb slug -> metro slug, from the picker's grouping ("toledo" -> "detroit", "jessup" -> "baltimore").
function metroSlugForSlug(s) {
  const name = s.replace(/-/g, ' ')
  const metro = canonicalPickerCity(name)
  if (!metro) return ''
  const slug = slugForMetro(metro, METRO_STATE[metro] || '')
  return slug && slug !== s ? slug : ''
}

export function findCityPage(events, rawSlug, now = new Date()) {
  const s = slugifyCity(rawSlug)
  if (!s) return null
  if (isUnitFragmentCity(s.replace(/-/g, ' '))) return null
  const core = ALIAS_TO_CORE.get(s)
  let targetSlug = core ? core.slug : s
  if (!core) {
    const metro = metroSlugForSlug(s)
    if (metro) targetSlug = metro
  }
  const pages = buildCityPages(events, now)
  const hit = pages.find((c) => c.slug === targetSlug)
  if (!hit) return null
  return { city: hit, redirect: s !== hit.slug ? hit.slug : '' }
}

// Paths included in /sitemap-pages.xml
export function citySitemapPaths(events = [], now = new Date()) {
  const pages = buildCityPages(events, now)
  return ['/cities', ...pages.map((c) => c.path)]
}
