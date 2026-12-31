// Crawler HTML (search engines + link previews) and old-site redirects.
//
// The app is a client-rendered SPA, so crawlers would see an empty page. This Vercel Routing Middleware answers crawlers with
// small server-rendered HTML pages: the home page (upcoming events + links), each public event (/e/<id>, with schema.org
// Event JSON-LD) and a real 404 for unknown paths. Old-site addresses (/events/<slug>, /about, /help, /rentals, /users/*)
// redirect or 404/410 for everyone. Everyone else (real browsers, unknown user agents) gets the normal SPA, untouched.
//
// Data comes from the public Supabase REST API with the same public anon key the frontend ships (row-level
// security applies). No service key is used or needed.
import { next } from '@vercel/functions'
import { formatDateRange, formatTimeRange, todayKey, addDays } from './src/lib/eventTime.js'
import { eventTitle } from './src/lib/text.js'
import { entertainersOf } from './src/lib/entertainers.js'
import { flyerAbsolute, flyerOgImage, ogImageSize } from './src/lib/flyer.js'
import { ogVideoUrl, resolveOgVideo } from './src/lib/flyerMedia.js'
import { withPrimaryMedia } from './src/lib/primaryMedia.js'
import { SITE_ORIGIN, absoluteHttps, eventJsonLd, isIndexableEvent, isPastEvent, safeJsonLd, seoDescription, sharePreviewDescription, seoTitle, EVENT_PUBLIC_COLUMNS } from './src/lib/eventSeo.js'
import { eventSlugOf, isActiveShareableEvent, matchEventByRootSlug } from './src/lib/eventSlug.js'
import { EVENT_SELECT, SUPABASE_URL, SUPABASE_ANON_KEY, anonHeaders, restGet, loadLineups, attachLineups, loadPublicEvents } from './src/lib/seoData.js'
import { canonicalUrl, homeHtml, notFoundHtml, isAppRoute, isStaticPage, legacyRoute } from './src/lib/seoHtml.js'
import { loadCategoryMeta, loadLandingData } from './src/lib/seoData.js'
import { buildEntities, categoryEvents, categoryItem, findEntity, genrePages, personKey, venueKey } from './src/lib/landing.js'
import { genreBySlug, genresOf } from './src/lib/genres.js'
import { packagePreview, invitePreview, packageSharePreview, ticketViewPreview } from './src/lib/packagePreview.js'
import { passPreview, fitTitle as fitTitleSafe, shortWhen as shortWhenSafe } from './src/lib/passPreview.js'
import { rootSlugOf } from './src/lib/passSlug.js'
import { invitePreviewCard } from './src/lib/profileInvites.js'
import { entityPageHtml, genrePageHtml, categoryPageHtml, weekendPageHtml, cityPageHtml, citiesIndexHtml, browseLinks } from './src/lib/seoLanding.js'
import { buildCityPages, findCityPage } from './src/lib/cityPages.js'

// Every page path except API routes, built assets and files (anything with a dot: /sitemap.xml, /robots.txt, images).
// People are passed straight through to the app (next()) except on old-site addresses, which redirect for everyone.
export const config = { matcher: ['/((?!api/|assets/|_vercel|.*\\..*).*)'], runtime: 'nodejs' }

const CANONICAL_HOST = new URL(SITE_ORIGIN).hostname
export const isDoorPath = (p) => /^\/d(\/|$)/.test(String(p || ''))
export const DOOR_HEADERS = { 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'cache-control': 'private, no-store' }

// A merged duplicate's old link -> the event it was merged into (public.resolve_event_id; same id when not merged).
// Fails open: any error or a non-uuid id means "no redirect".
export async function resolveMergedId(id, fetchImpl = fetch) {
  if (!UUID.test(id)) return id
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 2000)
  try {
    const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/resolve_event_id`, {
      method: 'POST', signal: ctl.signal,
      headers: anonHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ p_id: id }),
    })
    if (!res.ok) return id
    const to = await res.json()
    return typeof to === 'string' && UUID.test(to) ? to : id
  } catch { return id } finally { clearTimeout(timer) }
}

// Link-preview fetchers and search engines. iMessage identifies as Applebot / facebookexternalhit / Twitterbot depending on iOS version.
const CRAWLER = /facebookexternalhit|facebot|twitterbot|applebot|slackbot|slack-imgproxy|discordbot|whatsapp|telegrambot|linkedinbot|skypeuripreview|pinterest|redditbot|embedly|vkshare|mastodon|signal|googlebot|google-inspectiontool|storebot-google|googleother|bingbot|bingpreview|duckduckbot|yandex|baiduspider|slurp|iframely|quora link preview|outbrain|snapchat|line-poker|kakaotalk|viber|flipboard|tumblr|nuzzel|xing-contenttabreceiver|w3c_validator/i
const ID = /^[A-Za-z0-9_-]{1,64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const THEME = '#080808'
const SITE = 'High Energy Events'
const TAGLINE = 'Detroit African & Caribbean events: afrobeats, dancehall, soca and reggae, every flyer in date order.'

export const isCrawler = (ua) => CRAWLER.test(ua || '')
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// One event with its venue row (explicit public columns; never select=*). If the venue embed is refused, the bare columns.
export async function fetchEvent(id, fetchImpl = fetch) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 3000)
  try {
    let ev = null
    for (const select of [EVENT_SELECT, EVENT_PUBLIC_COLUMNS]) {
      const url = `${SUPABASE_URL}/rest/v1/events?id=eq.${encodeURIComponent(id)}&select=${select}&limit=1`
      const res = await fetchImpl(url, { signal: ctl.signal, headers: anonHeaders() })
      if (!res.ok) continue
      const rows = await res.json()
      ev = Array.isArray(rows) && rows[0] ? rows[0] : null
      break
    }
    // a removed or admin-hidden event shares like a missing one (generic card + noindex). An archived one still previews: its link works.
    return ev && (ev.status === 'removed' || ev.removed_at || ev.is_hidden === true) ? null : ev
  } catch { return null } finally { clearTimeout(timer) }
}

// The event's confirmed lineup and promoters from event_people (falls back to the text columns when there are none).
export async function applyLineup(ev, fetchImpl = fetch) {
  if (!ev?.id || !UUID.test(ev.id)) return ev
  try {
    const { map } = await loadLineups([ev.id], { fetchImpl })
    return attachLineups([ev], map)[0]
  } catch { return ev }
}

// The owner-chosen cover (events.primary_media_id) is what the preview should show instead of the main flyer. One public RPC
// (approved rows only); fails open: any error means "no cover" and the main flyer is used.
export async function applyCover(ev, fetchImpl = fetch) {
  if (!ev?.primary_media_id) return ev
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 2000)
  try {
    const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/event_primary_media`, {
      method: 'POST', signal: ctl.signal,
      headers: anonHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ p_event_ids: [ev.id] }),
    })
    if (!res.ok) return ev
    const rows = await res.json()
    return withPrimaryMedia(ev, Array.isArray(rows) ? rows.find(r => r.event_id === ev.id) : null)
  } catch { return ev } finally { clearTimeout(timer) }
}

// meta description (search engines) -> "Sat, Dec 12 at 9 PM – 2 AM · Club Caribbean, Detroit · Dancehall · With DJ A, DJ B" (src/lib/eventSeo.js)
export const describeEvent = (ev, now = new Date()) => seoDescription(ev, now)
// og:description / twitter:description (link previews) -> "Dec 18 · CLUB CARIBBEAN" or "Dec 19 · $10 · The Village"
export const describeSharePreview = (ev, now = new Date()) => sharePreviewDescription(ev, now)

// Search-engine crawlers (not link-preview fetchers). Applebot is left out on purpose: iMessage previews use it.
const SEARCH_ENGINE = /googlebot|google-inspectiontool|storebot-google|googleother|bingbot|bingpreview|duckduckbot|yandex|baiduspider|slurp/i
export const isSearchEngine = (ua) => SEARCH_ENGINE.test(ua || '')

// override (a Birthday Package page or an invite): { title, description, path, open } replaces the event's own title / description / address;
// such a page is never indexed and carries no structured data.
export function renderPreviewHtml({ ev, id, origin, now = new Date(), redirect = true, links = null, override = null, pagePath = '', video = true, videoUrl: chosenVideo }) {
  const found = !!ev
  const title = found ? override?.title || eventTitle(ev) || SITE : SITE
  const description = found ? override?.description || describeEvent(ev, now) || TAGLINE : TAGLINE
  const previewDescription = found ? override?.description || describeSharePreview(ev, now) || TAGLINE : TAGLINE
  // <title> for search results: "Event · Genre · Venue, City" (og:title stays the plain event name for link previews)
  const docTitle = found ? (override ? title : seoTitle(ev, title) || title) : SITE
  // Legacy rows hold a site-relative path that lives on highenergy.app; flyerAbsolute makes it absolute.
  const flyer = found ? flyerAbsolute(ev.flyer_url) : ''
  // og:image is our compressed copy of the flyer (JPEG, long edge <= 800 px, < 250 KB): WhatsApp drops or shrinks thumbnails over
  // ~300 KB and many flyers are bigger. A flyer on another host keeps its own address (we can't proxy it).
  // For a video flyer flyer_url is its poster JPEG, so og:image is already the poster. og:video is added for MP4 only.
  const proxied = found ? flyerOgImage(ev.flyer_url, origin) : ''
  // Every preview picture is an absolute https URL (a flyer stored as http:// is upgraded; anything unusable -> the branded card).
  const image = absoluteHttps(proxied, origin) || `${origin}/og-default.png`
  const isOurs = !!proxied && proxied.startsWith(`${origin}/api/flyer`)
  const imgSize = isOurs ? ogImageSize(ev.flyer_width, ev.flyer_height) : (proxied ? null : { width: 1200, height: 630 })
  const imgType = isOurs ? 'image/jpeg' : (proxied ? '' : 'image/png')
  // videoUrl (from previewVideo): the compact <stem>-og.mp4 when one is stored, else the original MP4 under the size rules.
  // video=false: no og:video at all (still picture only).
  const videoUrl = !found || !video ? '' : (chosenVideo !== undefined ? chosenVideo : ogVideoUrl(ev))
  // canonical / og:url always name the production site, whichever host (www, *.vercel.app) answered
  const url = found ? (override?.path ? canonicalUrl(override.path) : canonicalUrl(`/e/${encodeURIComponent(id)}`)) : SITE_ORIGIN + '/'
  const ogUrl = found ? (override?.path ? canonicalUrl(override.path) : pagePath ? canonicalUrl(pagePath) : url) : SITE_ORIGIN + '/'
  const imageAlt = flyer ? `Flyer for ${title}` : SITE
  const open = found ? override?.open || `/?focus=${encodeURIComponent(id)}&app=1` : '/?app=1'
  const t = esc(found ? `${docTitle} · ${SITE}` : SITE)
  // structured data only names a picture when the event has a flyer (never the branded fallback card)
  const seo = { ...seoParts({ ev: override ? { ...ev, __noLd: true } : ev, title, url, image: proxied ? image : '', now, links, open }), script: redirect ? `\n<script>location.replace(${JSON.stringify(open)})</script>` : '' }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="${THEME}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${SITE}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(previewDescription)}">
<meta property="og:url" content="${esc(ogUrl)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:secure_url" content="${esc(image)}">${imgType ? `
<meta property="og:image:type" content="${imgType}">` : ''}${imgSize ? `
<meta property="og:image:width" content="${imgSize.width}">
<meta property="og:image:height" content="${imgSize.height}">` : ''}
<meta property="og:image:alt" content="${esc(imageAlt)}">${videoUrl ? `
<meta property="og:video" content="${esc(videoUrl)}">
<meta property="og:video:secure_url" content="${esc(videoUrl)}">
<meta property="og:video:type" content="video/mp4">` : ''}
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(previewDescription)}">
<meta name="twitter:image" content="${esc(image)}">
<meta name="twitter:image:alt" content="${esc(imageAlt)}">
${seo.head}</head>
<body style="background:${THEME};color:#fff;font-family:system-ui,sans-serif">
${seo.body}<p><a href="${esc(open)}" style="color:#e6a817">Open in ${SITE}</a> · <a href="/" style="color:#e6a817">More Detroit African &amp; Caribbean events</a></p>${seo.script}
</body>
</html>`
}

// Search engines (Googlebot, Bingbot) get this same page, so a public event carries schema.org Event JSON-LD and its
// readable details (flyer, when, where, the lineup, the description).
//
// og:video address for a preview page. chat = true for chat link previews (/i/, /p/, /claim/, ticket links): compact copy, or a
// small original, else none. chat = false for event pages: compact copy, else the original.
export const previewVideo = (ev, chat, fetchImpl = fetch) => ev ? resolveOgVideo(ev, { chat, fetchImpl }) : Promise.resolve('')

// The automatic script redirect to the app (location.replace('/?focus=<id>&app=1')) stays for link-preview fetchers, because
// some people open shared links in an in-app browser whose user agent carries a bot token and land on this page. It is left
// out for search engines: Google renders JavaScript and would follow the redirect to /?focus=<id>, away from /e/<id>.
// Events that aren't public (hidden, discontinued, not approved, memorial parts) get no structured data.
// `links` (optional): { venue: {path,label}, genres: [{path,label}], people: [{path,label}], performerUrl(name), venueUrl }
function seoParts({ ev, title, url, image, now, links, open }) {
  if (!ev) return { head: '', body: `<h1>${esc(title)}</h1>\n<p>${esc(TAGLINE)}</p>\n` }
  const indexable = isIndexableEvent(ev) && !ev.__noLd
  const full = ev.flyer_url && image ? flyerAbsolute(ev.flyer_url) : ''
  const ld = indexable ? eventJsonLd(ev, { pageUrl: url, image, images: full ? [full] : [], title, now, venueUrl: links?.venueUrl || '', performerUrl: links?.performerUrl || null }) : null
  const head = ld ? `<script type="application/ld+json">${safeJsonLd(ld)}</script>\n` : ''
  const status = ev.status === 'cancelled' ? 'Cancelled' : ev.status === 'postponed' ? 'Postponed' : ''
  const past = isPastEvent(ev, now)
  const when = [formatDateRange(ev, now), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' at ')
  const city = ev.venue_info?.city || ''
  const addr = String(ev.venue_info?.address || ev.venue_address || '').trim()
  const where = [ev.venue, addr, city && !addr.toLowerCase().includes(city.toLowerCase()) ? city : ''].map(x => String(x || '').trim()).filter(Boolean).join(', ')
  const names = entertainersOf(ev).map(e => e.name)
  const desc = String(ev.description || '').replace(/\s+/g, ' ').trim()
  const flyer = ev.flyer_url && image ? image : ''
  const linkList = (arr) => arr.map(l => `<a href="${esc(l.path)}" style="color:#e6a817">${esc(l.label)}</a>`).join(', ')
  const body = [
    `<h1>${esc(status ? `[${status.toUpperCase()}] ${title}` : title)}</h1>`,
    past ? `<p><strong>Past event.</strong> This event has already happened.</p>` : '',
    // The flyer opens the same place as "Open in High Energy Events" (the event on the site, or the override's own destination).
    flyer ? `${open ? `<a href="${esc(open)}">` : ''}<img src="${esc(flyer)}" alt="${esc(`Flyer for ${title}`)}" style="max-width:100%;height:auto">${open ? '</a>' : ''}` : '',
    when ? `<p>${esc(when)}</p>` : '',
    where ? `<p>${links?.venue ? `<a href="${esc(links.venue.path)}" style="color:#e6a817">${esc(ev.venue || links.venue.label)}</a>${esc(where.slice(String(ev.venue || '').trim().length))}` : esc(where)}</p>` : '',
    names.length ? `<p>With ${links?.people?.length ? linkList(links.people) : esc(names.join(', '))}</p>` : '',
    links?.genres?.length ? `<p>More: ${linkList(links.genres)}</p>` : '',
    desc ? `<p>${esc(desc)}</p>` : '',
  ].filter(Boolean).join('\n') + '\n'
  return { head, body }
}

// Only a public, found event may be indexed. Missing events (the branded card) and non-public events keep noindex.
export const robotsTag = (ev) => (isIndexableEvent(ev) ? '' : 'noindex')

const html = (body, status = 200, extra = {}) => new Response(body, {
  status,
  headers: { 'content-type': 'text/html; charset=utf-8', vary: 'user-agent', ...extra },
})

// People get the app. On any host other than highenergy.app (www, *.vercel.app) the response names the canonical address.
function passThrough(url) {
  if (url.hostname === CANONICAL_HOST) return next()
  return next({ headers: { link: `<${canonicalUrl(url.pathname)}>; rel="canonical"` } })
}

// public.resolve_legacy_event_id(text) -> event id or null. Fails soft (null).
async function resolveLegacyId(legacy, fetchImpl = fetch) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 2500)
  try {
    const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/resolve_legacy_event_id`, {
      method: 'POST', signal: ctl.signal,
      headers: anonHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ p_legacy_id: legacy }),
    })
    if (!res.ok) return null
    const id = await res.json()
    return typeof id === 'string' && UUID.test(id) ? id : null
  } catch { return null } finally { clearTimeout(timer) }
}

// Root event-name address /<event-name> -> the event's id (exact stored slug first, then derived title/disambiguated slug). Fails soft (null).
export async function findEventByRootSlug(slug, fetchImpl = fetch, now = new Date()) {
  const s = eventSlugOf('/' + String(slug || ''))
  if (!s) return null
  const bySlug = await restGet(`events?slug=eq.${encodeURIComponent(s)}&removed_at=is.null&select=id,slug,status,removed_at,is_hidden&limit=1`, { fetchImpl, timeout: 2500 })
  if (Array.isArray(bySlug) && bySlug[0] && isActiveShareableEvent(bySlug[0]) && String(bySlug[0].slug || '').trim().toLowerCase() === s) return bySlug[0].id
  const rows = await restGet('events?removed_at=is.null&select=id,title,slug,event_date,status,removed_at,is_hidden&limit=1000', { fetchImpl, timeout: 3000 })
  const hit = Array.isArray(rows) ? matchEventByRootSlug(s, rows, now) : null
  return hit ? hit.id : null
}

// Old-site /events/<slug> -> the event's id: by slug, then (uuid-shaped) by id. Fails soft (null).
export async function findEventIdBySlug(slug, fetchImpl = fetch) {
  const bySlug = await restGet(`events?slug=eq.${encodeURIComponent(slug)}&select=id&limit=1`, { fetchImpl, timeout: 2500 })
  if (Array.isArray(bySlug) && bySlug[0]?.id) return bySlug[0].id
  if (UUID.test(slug)) {
    const byId = await restGet(`events?id=eq.${slug}&select=id&limit=1`, { fetchImpl, timeout: 2500 })
    if (Array.isArray(byId) && byId[0]?.id) return byId[0].id
    // old-site uuid. legacy_id is private since the data lockdown, so ask public.resolve_legacy_event_id(text): it returns
    // only the id, and only for an event the public can see.
    const byLegacy = await resolveLegacyId(slug, fetchImpl)
    if (byLegacy) return byLegacy
  }
  return null
}

const redirect = (to, status = 301) => new Response(null, { status, headers: { location: to, 'cache-control': 'public, max-age=0, s-maxage=3600' } })

async function handleLegacy(route, url) {
  if (route.kind === 'redirect') return redirect(`${url.origin}${route.to}`)
  if (route.kind === 'event-slug') {
    const id = await findEventIdBySlug(route.slug)
    if (id) return redirect(`${url.origin}/e/${encodeURIComponent(await resolveMergedId(id))}`)
    return html(notFoundHtml(), 404, { 'cache-control': 'public, max-age=0, s-maxage=600', 'x-robots-tag': 'noindex' })
  }
  return html(notFoundHtml({ gone: true }), 410, { 'cache-control': 'public, max-age=0, s-maxage=3600', 'x-robots-tag': 'noindex' })
}

// Upcoming public events for the home page (from yesterday on, in date order).
export async function loadUpcoming(now = new Date(), limit = 40) {
  const from = addDays(todayKey('America/Detroit', now), -1)
  const rows = await loadPublicEvents({ extra: `event_date=gte.${from}`, limit: 1000 })
  return rows.filter(ev => !isPastEvent(ev, now)).slice(0, limit)
}

// Links from an event page to its venue, DJ / promoter and genre pages (only pages that exist).
export async function eventLinks(ev) {
  try {
    const data = await loadLandingData()
    const ents = buildEntities(data.events, data.peopleRows)
    const venueName = String(ev.venue_info?.name || ev.venue || '').trim()
    const v = venueName ? ents.venues.get(venueKey(venueName)) : null
    const people = []
    const seen = new Set()
    const djUrlOf = (name) => { const e = ents.djs.get(personKey(name)); return e ? canonicalUrl(`/dj/${e.slug}`) : '' }
    for (const p of [...(Array.isArray(ev.performers) ? ev.performers : []), ...(Array.isArray(ev.organizers) ? ev.organizers : [])]) {
      const name = typeof p === 'string' ? p : p?.name
      if (!name) continue
      const e = ents.djs.get(personKey(name)) || ents.promoters.get(personKey(name))
      if (!e || seen.has(e.kind + e.key)) continue
      seen.add(e.kind + e.key)
      people.push({ path: `/${e.kind === 'dj' ? 'dj' : 'promoter'}/${e.slug}`, label: name })
    }
    const pages = new Set(genrePages(data.events).map(g => g.slug))
    const genres = genresOf(ev).filter(g => pages.has(g.slug)).map(g => ({ path: `/genre/${g.slug}`, label: `${g.name} in Detroit` }))
    return {
      venue: v ? { path: `/venue/${v.slug}`, label: v.name } : null,
      venueUrl: v ? canonicalUrl(`/venue/${v.slug}`) : '',
      people, genres: [...genres, { path: '/this-weekend', label: 'This weekend' }],
      performerUrl: djUrlOf,
    }
  } catch { return null }
}

const PAGE_CACHE = { 'cache-control': 'public, max-age=0, s-maxage=600, stale-while-revalidate=3600' }

// /dj/<slug>, /venue/<slug>, /promoter/<slug>, /genre/<slug>, /this-weekend -> a Response, or null when the path is none of these.
// The old promoter address /p/<slug> (not a pass: passes are answered before this) redirects to /promoter/<slug> for good.
async function landingPage(path, { origin, searchEngine }) {
  const appHop = (p) => (searchEngine ? '' : `${p}?app=1`)
  if (/^\/cities\/?$/.test(path)) {
    const data = await loadLandingData()
    return html(citiesIndexHtml(buildCityPages(data.events), { origin, redirect: appHop('/cities') }), 200, PAGE_CACHE)
  }
  let cm = path.match(/^\/city\/([^/]+)\/?$/)
  if (cm) {
    const data = await loadLandingData()
    const hit = findCityPage(data.events, cm[1])
    if (!hit) return html(notFoundHtml(), 404, { ...PAGE_CACHE, 'x-robots-tag': 'noindex' })
    if (hit.redirect) return redirect(`${origin}/city/${hit.redirect}`)
    return html(cityPageHtml(hit.city, buildCityPages(data.events), { origin, redirect: appHop(`/city/${hit.city.slug}`) }), 200, PAGE_CACHE)
  }
  if (/^\/this-weekend\/?$/.test(path)) {
    const data = await loadLandingData()
    return html(weekendPageHtml(data.events, { origin, redirect: appHop('/this-weekend') }), 200, { 'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' })
  }
  let m = path.match(/^\/genre\/([^/]+)\/?$/)
  if (m) {
    const slug = m[1].toLowerCase()
    const data = await loadLandingData()
    if (!genreBySlug(slug) || !genrePages(data.events).some(g => g.slug === slug)) return html(notFoundHtml(), 404, { ...PAGE_CACHE, 'x-robots-tag': 'noindex' })
    if (slug !== m[1]) return redirect(`${origin}/genre/${slug}`)
    return html(genrePageHtml(slug, data.events, { origin, redirect: appHop(`/genre/${slug}`) }), 200, PAGE_CACHE)
  }
  // /occasion/<slug>, /type/<slug>: only once the categories SQL is applied (loadCategoryMeta null = the app handles it).
  m = path.match(/^\/(occasion|type)\/([^/]+)\/?$/)
  if (m) {
    const meta = await loadCategoryMeta()
    if (!meta) return null
    const item = categoryItem(meta, m[1], m[2])
    if (!item) return html(notFoundHtml(), 404, { ...PAGE_CACHE, 'x-robots-tag': 'noindex' })
    if (item.slug !== m[2]) return redirect(`${origin}/${m[1]}/${item.slug}`)
    const data = await loadLandingData()
    const thin = categoryEvents(data.events, m[1], item.slug).length < 3
    return html(categoryPageHtml(m[1], item, data.events, { origin, redirect: appHop(`/${m[1]}/${item.slug}`) }), 200, { ...PAGE_CACHE, ...(thin ? { 'x-robots-tag': 'noindex' } : {}) })
  }
  m = path.match(/^\/(dj|venue|promoter|p)\/([^/]+)\/?$/)
  if (m) {
    const kind = m[1] === 'p' || m[1] === 'promoter' ? 'promoter' : m[1] === 'venue' ? 'venue' : 'dj'
    let slug = ''
    try { slug = decodeURIComponent(m[2]) } catch { slug = '' }
    const data = await loadLandingData()
    const hit = slug ? findEntity(buildEntities(data.events, data.peopleRows), kind, slug) : null
    if (!hit) return html(notFoundHtml(), 404, { ...PAGE_CACHE, 'x-robots-tag': 'noindex' })
    if (m[1] === 'p') return new Response(null, { status: 301, headers: { location: `${origin}/promoter/${hit.redirect || hit.entity.slug}`, 'cache-control': 'public, max-age=0, s-maxage=3600' } })
    if (hit.redirect) return redirect(`${origin}/${m[1]}/${hit.redirect}`)
    return html(entityPageHtml(hit.entity, { origin, redirect: appHop(`/${m[1]}/${hit.entity.slug}`) }), 200, { ...PAGE_CACHE, ...(hit.entity.indexable ? {} : { 'x-robots-tag': 'noindex' }) })
  }
  return null
}

// The invite card: package_invite_preview(token) (anon; only for an open invite) + the event row for its flyer. -> a Response, or null
export async function invitePage(token, origin, fetchImpl = fetch) {
  const info = await rpcPreview(token, fetchImpl)
  if (!info?.event_id || !ID.test(info.event_id)) return null
  const rawEv = await fetchEvent(info.event_id, fetchImpl)
  if (!rawEv) return null
  const ev = info.flyer_url ? rawEv : await applyCover(rawEv, fetchImpl)
  const over = invitePreview(info, ev, token)
  const page = renderPreviewHtml({ ev: over.ev, id: ev.id, origin, redirect: false, videoUrl: await previewVideo(over.ev, true, fetchImpl), override: over.override })
  return html(page, 200, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' })
}
// A birthday package's personal event share link (/<share_slug>, e.g. /miracles-birthday): previews the approved birthday flyer.
export async function packageSharePage(slug, origin, fetchImpl = fetch) {
  const info = await rpcJson('package_share_preview', { p_slug: slug }, fetchImpl)
  if (!info?.event_id || !ID.test(info.event_id)) return null
  const rawEv = await fetchEvent(info.event_id, fetchImpl)
  const ev = rawEv && !info.flyer_url ? await applyCover(rawEv, fetchImpl) : rawEv
  const over = ev ? packageSharePreview(info, ev, slug) : null
  if (!over) return null
  return html(renderPreviewHtml({ ev: over.ev, id: ev.id, origin, redirect: true, videoUrl: await previewVideo(over.ev, false, fetchImpl), override: over.override }), 200, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' })
}
// A ticket link (/t/<view_id>) shared into a chat: shows the birthday flyer when tied to a live birthday package, else the event's cover/flyer.
export async function ticketViewPage(viewId, origin, fetchImpl = fetch) {
  const info = await rpcJson('ticket_view_preview', { p_view_id: viewId }, fetchImpl)
  if (!info?.event_id || !ID.test(info.event_id)) return null
  const rawEv = await fetchEvent(info.event_id, fetchImpl)
  if (!rawEv) return null
  const ev = info.flyer_url ? rawEv : await applyCover(rawEv, fetchImpl)
  const over = ticketViewPreview(info, ev, viewId)
  if (!over) return null
  return html(renderPreviewHtml({ ev: over.ev, id: ev.id, origin, redirect: true, videoUrl: await previewVideo(over.ev, true, fetchImpl), override: over.override }), 200, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' })
}
// A promoter pass link (/p/<name>) shared into a chat: pass_link_preview(slug) (anon; only an OPEN named link) + the event row for its flyer. A name that is
// not a pass (a promoter's landing page, or a link that closed) returns null and the normal /p/<slug> handling runs. -> a Response, or null
// root = true: the short form highenergy.app/<name> (the card and its links name that address instead of /p/<name>).
export async function passPage(slug, origin, fetchImpl = fetch, { root = false } = {}) {
  // the card's facts (anon pass_link_preview: open links only) and, side by side, whether the link can still be claimed (pass-where, no opens counted)
  const [info, where] = await Promise.all([rpcJson('pass_link_preview', { p_slug: slug }, fetchImpl), passWhere(slug, origin, fetchImpl)])
  // full / closed / expired / paused (or no spots left on the event): the event's own page and its regular share card. 302: a link can reopen.
  if (where && where.open === false && UUID.test(String(where.event_id || ''))) return passFullRedirect(where.event_id)
  if (!info?.event_id || !ID.test(info.event_id)) return null
  const ev = await applyCover(await fetchEvent(info.event_id, fetchImpl), fetchImpl)
  const over = ev ? passPreview(info, ev, slug) : null
  if (!over) return null
  if (root) over.override = { ...over.override, path: '/' + slug, open: '/' + slug + '?app=1' }
  return html(renderPreviewHtml({ ev: over.ev, id: ev.id, origin, redirect: false, videoUrl: await previewVideo(over.ev, true, fetchImpl), override: over.override }), 200, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' })
}
export const passFullRedirect = (eventId) => new Response(null, { status: 302, headers: { location: SITE_ORIGIN + '/e/' + encodeURIComponent(eventId) + '?from=pass-full', 'cache-control': 'private, no-store' } })
// GET /api/rsvp/pass-where?key=<name> (api/_lib/passActions.js): { open, event_id } for a named link, 404 for anything else. Fails open (null).
async function passWhere(slug, origin, fetchImpl = fetch) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 2500)
  try {
    const res = await fetchImpl(String(origin || SITE_ORIGIN).replace(/\/$/, '') + '/api/rsvp/pass-where?key=' + encodeURIComponent(slug), { signal: ctl.signal, headers: { accept: 'application/json' } })
    if (!res.ok) return null
    const j = await res.json()
    return j && typeof j === 'object' && typeof j.open === 'boolean' ? j : null
  } catch { return null } finally { clearTimeout(timer) }
}
async function rpcJson(fn, args, fetchImpl = fetch) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 2500)
  try {
    const res = await fetchImpl(SUPABASE_URL + '/rest/v1/rpc/' + fn, { method: 'POST', signal: ctl.signal, headers: anonHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(args) })
    if (!res.ok) return null
    const j = await res.json()
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null
  } catch { return null } finally { clearTimeout(timer) }
}
async function rpcPreview(token, fetchImpl = fetch) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 2500)
  try {
    const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/package_invite_preview`, { method: 'POST', signal: ctl.signal, headers: anonHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ p_token: token }) })
    if (!res.ok) return null
    const j = await res.json()
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null
  } catch { return null } finally { clearTimeout(timer) }
}


// A personal profile invite (/i/<code>) shared into a chat: "Hi <Name> · Thinman invited you to High Energy". The preview RPC never
// returns the phone number. Before the invite migration (or an unknown code) the card is the plain High Energy card.
export async function profileInvitePage(code, origin, fetchImpl = fetch) {
  const info = /^[0-9A-Za-z]{8,16}$/.test(code) ? await rpcJson('get_profile_invite_preview', { p_code: code }, fetchImpl) : null
  const card = invitePreviewCard(info, code) || { title: 'Thinman invited you to High Energy', description: 'Claim your profile on High Energy.', path: '/i/' + encodeURIComponent(code), open: '/i/' + encodeURIComponent(code) + '?app=1' }
  let ev = { title: card.title, flyer_url: null }
  // the owner-chosen cover (e.g. an animated video flyer) is what the event's own shares show
  if (info?.event_id && UUID.test(info.event_id)) ev = (await applyCover(await fetchEvent(info.event_id, fetchImpl), fetchImpl)) || ev
  const page = renderPreviewHtml({ ev, id: info?.event_id || '', origin, redirect: false, videoUrl: await previewVideo(ev, true, fetchImpl), override: card })
  return html(page, 200, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' })
}

// A ticket sent to a friend (/claim/<token>, not a package invite) or a single pass link (/p/<token>: one link per person, or a pass a batch
// holder sent) shared into a chat: the event flyer as the picture and a "claim your ticket" caption. Facts come from the site's own public
// API (service role stays on the server). -> a Response, or null (unknown link: the app answers as before).
async function apiJson(path, origin, fetchImpl = fetch) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 2500)
  try {
    const res = await fetchImpl(String(origin || SITE_ORIGIN).replace(/\/$/, '') + path, { signal: ctl.signal, headers: { accept: 'application/json' } })
    if (!res.ok) return null
    const j = await res.json()
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null
  } catch { return null } finally { clearTimeout(timer) }
}
const claimWords = (name, deal) => {
  const phrase = deal === 'free' ? 'Claim your free ticket' : deal === 'discounted' ? 'Claim your discounted ticket' : 'Claim your ticket'
  const n = String(name || '').trim()
  return n ? n + ', ' + phrase.charAt(0).toLowerCase() + phrase.slice(1) : phrase
}
export async function ticketClaimPage(token, origin, fetchImpl = fetch) {
  const p = await apiJson('/api/rsvp/claim?token=' + encodeURIComponent(token), origin, fetchImpl)
  const evId = p?.event?.id
  if (!evId || !ID.test(evId)) return null
  const ev = await applyCover(await fetchEvent(evId, fetchImpl), fetchImpl)
  if (!ev) return null
  const free = p.status === 'free' || p.status === 'comp'
  const title = fitTitleSafe(claimWords(p.recipient_name, free ? 'free' : 'ticket') + ' · ', eventTitle(ev))
  const description = [p.from_short ? 'From ' + p.from_short : '', shortWhenSafe(ev), ev.venue].filter(Boolean).join(' · ')
  return html(renderPreviewHtml({ ev, id: ev.id, origin, redirect: false, videoUrl: await previewVideo(ev, true, fetchImpl), override: { title, description, path: '/claim/' + token, open: '/claim/' + token + '?app=1' } }), 200, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' })
}
export async function passTokenPage(key, origin, path, fetchImpl = fetch) {
  const info = await apiJson('/api/rsvp/pass-link?key=' + encodeURIComponent(key), origin, fetchImpl)
  const evId = info?.event?.id
  if (!info?.pass || !evId || !ID.test(evId) || info.kind === 'multi') return null
  const ev = await applyCover(await fetchEvent(evId, fetchImpl), fetchImpl)
  if (!ev) return null
  const due = Number(info.pass.due_cents) || 0, face = Number(info.pass.face_cents) || 0
  const deal = due === 0 ? 'free' : face > due ? 'discounted' : 'ticket'
  const open = info.state === 'open'
  const title = open ? fitTitleSafe(claimWords(info.recipient_name, deal) + ' · ', eventTitle(ev)) : eventTitle(ev)
  const description = [info.from_short ? 'From ' + info.from_short : '', shortWhenSafe(ev), ev.venue].filter(Boolean).join(' · ')
  const at = path.startsWith('/p/') ? '/p/' + key : '/' + key
  return html(renderPreviewHtml({ ev, id: ev.id, origin, redirect: false, videoUrl: await previewVideo(ev, true, fetchImpl), override: { title, description, path: at, open: at + '?app=1' } }), 200, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' })
}

export default async function middleware(request) {
  const url = new URL(request.url)
  const path = url.pathname
  // Singular event links open the canonical event, for visitors and link-preview crawlers alike.
  const singular = path.match(/^\/event\/([^/]+)(?:\/([^/]+))?\/?$/)
  if (singular) {
    const target = new URL('/e/' + singular[1] + (singular[2] ? '/' + singular[2] : ''), url.origin)
    if (url.hostname === 'www.' + CANONICAL_HOST) target.host = CANONICAL_HOST
    target.search = url.search
    return new Response(null, { status: 302, headers: { location: target.href, 'cache-control': 'public, max-age=0' } })
  }
  // www -> the bare domain, for everyone (vercel.json does the same; this covers any path it misses)
  if (url.hostname === 'www.' + CANONICAL_HOST) return redirect(`${SITE_ORIGIN}${path}${url.search}`, 308)
  // a door link (/d/<token>, api/_lib/doorLinks.js): the app for everyone (crawlers too: no preview card), never indexed, cached or sent on as a referrer
  if (isDoorPath(path)) return next({ headers: DOOR_HEADERS })
  // a personal profile invite (/i/<code>): crawlers get the greeting card; everyone else gets the app
  const pi = path.match(/^\/i\/([^/]{1,40})\/?$/)
  if (pi && !url.searchParams.has('app') && isCrawler(request.headers.get('user-agent'))) {
    let c = ''
    try { c = decodeURIComponent(pi[1]) } catch { c = '' }
    return profileInvitePage(c, url.origin)
  }
  // a Birthday Package invite (/claim/<token>) shared into a chat: crawlers get a card with the honoree's first name and the approved flyer. Anyone else, an
  // unknown / used / revoked link, or a crawler told to open the app gets the app as before.
  const inv = path.match(/^\/claim\/([A-Za-z0-9_-]{16,80})\/?$/)
  if (inv && !url.searchParams.has('app') && isCrawler(request.headers.get('user-agent'))) {
    const page = (await invitePage(inv[1], url.origin)) || (await ticketClaimPage(inv[1], url.origin))
    if (page) return page
  }
  // a ticket receipt link (/t/<view_id>) shared into a chat: shows the birthday package flyer when applicable, else the event flyer (no holder/price details).
  const tv = path.match(/^\/t\/([0-9A-Za-z]{22})\/?$/)
  if (tv && !url.searchParams.has('app') && isCrawler(request.headers.get('user-agent'))) {
    const page = await ticketViewPage(tv[1], url.origin)
    if (page) return page
  }
  // a promoter pass link (/p/<name>) shared into a chat: a card with the deal and the flyer. Not a pass (or not open any more): the promoter landing page below.
  const pl = path.match(/^\/p\/([A-Za-z0-9-]{2,32})\/?$/)
  if (pl && !url.searchParams.has('app') && isCrawler(request.headers.get('user-agent'))) {
    const page = (await passPage(pl[1], url.origin)) || (await passTokenPage(pl[1], url.origin, path))
    if (page) return page
  }
  if (isAppRoute(path)) return passThrough(url)
  if (isStaticPage(path)) return passThrough(url)
  const legacy = legacyRoute(path)
  if (legacy) return handleLegacy(legacy, url)
  // a root short link (highenergy.app/afro-jan7) shared into a chat: the same card as /p/<name>. Reserved names never get here (rootSlugOf);
  // a name that is not an open pass falls through to the normal handling (the crawler 404 below).
  const rs = rootSlugOf(path)
  if (rs && !url.searchParams.has('app') && isCrawler(request.headers.get('user-agent'))) {
    const page = (await passPage(rs, url.origin, fetch, { root: true })) || (await packageSharePage(rs, url.origin))
    if (page) return page
  }

  const ua = request.headers.get('user-agent')
  // Not a crawler (or the explicit "open the app" hop): the app, untouched.
  if (url.searchParams.has('app') || !isCrawler(ua)) return passThrough(url)
  const searchEngine = isSearchEngine(ua)
  const origin = url.origin

  if (path === '/' || path === '') {
    const [upcoming, data] = await Promise.all([loadUpcoming(), loadLandingData().catch(() => null)])
    const browse = data ? browseLinks(data.events, buildEntities(data.events, data.peopleRows)) : []
    return html(homeHtml({ upcoming, browse, redirect: searchEngine ? '' : '/?app=1' }), 200, { 'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' })
  }

  // a Birthday Package's share page: /e/<id>/<slug>
  const pk = path.match(/^\/e\/([^/]+)\/([a-z0-9][a-z0-9-]{0,38}[a-z0-9])\/?$/)
  if (pk) {
    let pid = ''
    try { pid = decodeURIComponent(pk[1]) } catch { /* generic card */ }
    const pev = ID.test(pid) ? await applyLineup(await applyCover(await fetchEvent(pid))) : null
    const over = pev ? packagePreview(pev, pk[2], origin) : null
    const noindex = { 'x-robots-tag': 'noindex' }
    if (over) return html(renderPreviewHtml({ ev: pev, id: pid, origin, redirect: !searchEngine, videoUrl: await previewVideo(pev, false), override: over }), 200, { 'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600', ...noindex })
    // not a package of this event: the event's own page (or the generic card)
    return html(renderPreviewHtml({ ev: pev, id: pid, origin, redirect: !searchEngine, videoUrl: await previewVideo(pev, false), links: pev ? await eventLinks(pev) : null }), 200, { 'cache-control': pev ? 'public, max-age=0, s-maxage=300' : 'public, max-age=0, s-maxage=60', ...(robotsTag(pev) ? { 'x-robots-tag': robotsTag(pev) } : {}) })
  }

  const m = path.match(/^\/e\/([^/]+)\/?$/)
  if (m) {
    let id = ''
    try { id = decodeURIComponent(m[1]) } catch { /* malformed escape -> generic card */ }
    // Crawlers follow a permanent redirect from a merged duplicate's old link to the kept event (browsers are redirected by the app).
    if (ID.test(id)) {
      const to = await resolveMergedId(id)
      if (to !== id) return new Response(null, { status: 301, headers: { location: `${origin}/e/${encodeURIComponent(to)}`, 'cache-control': 'public, max-age=0, s-maxage=3600' } })
    }
    const ev = ID.test(id) ? await applyLineup(await applyCover(await fetchEvent(id))) : null
    const page = renderPreviewHtml({ ev, id, origin, redirect: !searchEngine, videoUrl: await previewVideo(ev, false), links: ev ? await eventLinks(ev) : null })
    return html(page, 200, {
      // Edge-cache briefly (events rarely change; a fix to the flyer shows up within minutes).
      'cache-control': ev ? 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' : 'public, max-age=0, s-maxage=60',
      ...(robotsTag(ev) ? { 'x-robots-tag': robotsTag(ev) } : {}),
    })
  }

  const landing = await landingPage(path, { origin, searchEngine })
  if (landing) return landing

  // Root event-name address (highenergy.app/afroxmas-party): pass links were checked first above; if not a pass, resolve to an event.
  const es = eventSlugOf(path)
  if (es) {
    const eid = await findEventByRootSlug(es)
    if (eid && ID.test(eid)) {
      const to = await resolveMergedId(eid)
      const ev = ID.test(to) ? await applyLineup(await applyCover(await fetchEvent(to))) : null
      if (ev) {
        const page = renderPreviewHtml({ ev, id: to, origin, redirect: !searchEngine, videoUrl: await previewVideo(ev, false), links: await eventLinks(ev), pagePath: '/' + es })
        return html(page, 200, {
          'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600',
          ...(robotsTag(ev) ? { 'x-robots-tag': robotsTag(ev) } : {}),
        })
      }
    }
  }

  // Anything else is not a page: a real 404 for crawlers (people still get the app, which shows its own screens).
  return html(notFoundHtml(), 404, { 'cache-control': 'public, max-age=0, s-maxage=600', 'x-robots-tag': 'noindex' })
}
