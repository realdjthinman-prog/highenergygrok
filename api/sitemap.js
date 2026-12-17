// GET /sitemap.xml (rewritten here by vercel.json) -> a sitemap INDEX of three parts, each also served here:
//   /sitemap-pages.xml     the home page and the landing pages
//   /sitemap-upcoming.xml  public events still ahead, soonest first
//   /sitemap-archive.xml   past public events, most recent first
// (/sitemap-<part>.xml is rewritten to /api/sitemap?part=<part>.) Event pages are https://highenergy.app/e/<id>.
//
// Same set as the pages the middleware lets Google index (isIndexableEvent in src/lib/eventSeo.js): not removed, not hidden,
// not discontinued, main page approved, moderation approved, not a memorial part. Past events are included.
// Reads the public Supabase REST API with the public anon key (row-level security applies). Read-only.
import { loadCategoryMeta, loadLandingData } from '../src/lib/seoData.js'
import { landingPaths } from '../src/lib/landing.js'
import { indexableEventsQuery, SITE_ORIGIN, SITEMAP_PARTS, sitemapIndexXml, urlsetXml, eventUrls, orderForSitemap } from '../src/lib/eventSeo.js'

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://amcigukirevotwxzjlxq.supabase.co'
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'
const PAGE = 1000

export async function loadIndexableEvents(fetchImpl = fetch) {
  const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, Accept: 'application/json' }
  for (const withModeration of [true, false]) {
    const rows = []
    let failed = false
    for (let from = 0; from < 50000; from += PAGE) {
      const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/events?${indexableEventsQuery({ withModeration })}&order=event_date.asc`, {
        headers: { ...headers, Range: `${from}-${from + PAGE - 1}`, 'Range-Unit': 'items' },
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        // Before the abuse-protection SQL is pasted, moderation_status doesn't exist (42703): retry without it.
        if (withModeration && /moderation_status|42703/.test(text)) { failed = true; break }
        throw new Error(`events ${res.status}`)
      }
      const page = await res.json()
      rows.push(...(Array.isArray(page) ? page : []))
      if (!Array.isArray(page) || page.length < PAGE) return rows
    }
    if (!failed) return rows
  }
  return []
}

// The non-event pages in the sitemap (the landing pages are added by the caller that knows them).
export async function pageUrls(base = SITE_ORIGIN, deps = {}) {
  const lp = typeof deps.landingPaths === 'function' ? deps.landingPaths : async () => { const [d, meta] = await Promise.all([loadLandingData(), loadCategoryMeta().catch(() => null)]); return landingPaths(d.events, d.peopleRows, meta) }
  let extra = []
  try { extra = await lp() } catch { extra = [] }
  return [{ loc: `${base}/`, lastmod: '' }, ...extra.map(p => ({ loc: base + p, lastmod: '' }))]
}

export async function sitemapPart(part, deps = {}, now = new Date()) {
  if (part === 'pages') return urlsetXml(await pageUrls(SITE_ORIGIN, deps))
  const { upcoming, archive } = orderForSitemap(await loadIndexableEvents(deps.fetch || fetch), now)
  return urlsetXml(eventUrls(part === 'upcoming' ? upcoming : archive, SITE_ORIGIN))
}

export default async function handler(req, res, deps = {}) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end('GET only'); return }
  const part = new URL(req.url || '/', 'https://x.invalid').searchParams.get('part') || ''
  if (part && !SITEMAP_PARTS.includes(part)) { res.statusCode = 404; res.end('Not found'); return }
  try {
    const body = part ? await sitemapPart(part, deps) : sitemapIndexXml(SITE_ORIGIN)
    res.statusCode = 200
    res.setHeader('content-type', 'application/xml; charset=utf-8')
    res.setHeader('cache-control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400')
    res.end(req.method === 'HEAD' ? '' : body)
  } catch {
    res.statusCode = 503
    res.setHeader('cache-control', 'no-store')
    res.end('Sitemap unavailable')
  }
}
