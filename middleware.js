// Per-event link previews (Open Graph / Twitter cards).
//
// The app is a client-rendered SPA, so a shared link would show the generic site card in iMessage, WhatsApp,
// Slack, etc. This Vercel Routing Middleware runs only for share URLs (/e/<id>) and,
// when the requester is a link-preview crawler, answers with a tiny HTML page whose <meta> tags describe that
// event. Everyone else (real browsers, unknown user agents) gets the normal SPA, untouched and instant.
//
// Data comes from the public Supabase REST API with the same public anon key the frontend ships (row-level
// security applies). No service key is used or needed.
import { next } from '@vercel/functions'
import { formatDateRange, formatDay, formatTimeRange } from './src/lib/eventTime.js'
import { eventTitle } from './src/lib/text.js'
import { entertainersOf } from './src/lib/entertainers.js'
import { flyerAbsolute, flyerOgImage, ogImageSize } from './src/lib/flyer.js'
import { ogVideoUrl } from './src/lib/flyerMedia.js'
import { withPrimaryMedia } from './src/lib/primaryMedia.js'
import { EVENT_SELECT } from './src/lib/eventColumns.js'
import { absoluteHttps, eventJsonLd, isIndexableEvent, safeJsonLd } from './src/lib/eventSeo.js'

// Path-only matcher (Vercel matchers don't take query conditions). Scoped to /e/* so normal page loads never
// invoke it.
export const config = { matcher: ['/e/:id'], runtime: 'nodejs' }

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://amcigukirevotwxzjlxq.supabase.co'
// Public anon key (same value as src/lib/supabase.js; it is meant to be public and is protected by RLS).
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'

// A merged duplicate's old link -> the event it was merged into (public.resolve_event_id; same id when not merged).
// Fails open: any error or a non-uuid id means "no redirect".
export async function resolveMergedId(id, fetchImpl = fetch) {
  if (!UUID.test(id)) return id
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 2000)
  try {
    const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/resolve_event_id`, {
      method: 'POST', signal: ctl.signal,
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ p_id: id }),
    })
    if (!res.ok) return id
    const to = await res.json()
    return typeof to === 'string' && UUID.test(to) ? to : id
  } catch { return id } finally { clearTimeout(timer) }
}

// Link-preview fetchers. iMessage identifies as Applebot / facebookexternalhit / Twitterbot depending on iOS version.
const CRAWLER = /facebookexternalhit|facebot|twitterbot|applebot|slackbot|slack-imgproxy|discordbot|whatsapp|telegrambot|linkedinbot|skypeuripreview|pinterest|redditbot|embedly|vkshare|mastodon|signal|googlebot|google-inspectiontool|bingbot|bingpreview|iframely|quora link preview|outbrain|snapchat|line-poker|kakaotalk|viber|flipboard|tumblr|nuzzel|xing-contenttabreceiver|w3c_validator/i
const ID = /^[A-Za-z0-9_-]{1,64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const THEME = '#080808'
const SITE = 'High Energy Events'
const TAGLINE = 'Swipe through Detroit nightlife: past, happening now and upcoming events.'

export const isCrawler = (ua) => CRAWLER.test(ua || '')
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export async function fetchEvent(id, fetchImpl = fetch) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 3000)
  try {
    const url = `${SUPABASE_URL}/rest/v1/events?id=eq.${encodeURIComponent(id)}&select=${EVENT_SELECT}&limit=1`
    const res = await fetchImpl(url, { signal: ctl.signal, headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, Accept: 'application/json' } })
    if (!res.ok) return null
    const rows = await res.json()
    const ev = Array.isArray(rows) && rows[0] ? rows[0] : null
    // a removed or admin-hidden event shares like a missing one (generic card + noindex). An archived one still previews: its link works.
    return ev && (ev.status === 'removed' || ev.removed_at || ev.is_hidden === true) ? null : ev
  } catch { return null } finally { clearTimeout(timer) }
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
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ p_event_ids: [ev.id] }),
    })
    if (!res.ok) return ev
    const rows = await res.json()
    return withPrimaryMedia(ev, Array.isArray(rows) ? rows.find(r => r.event_id === ev.id) : null)
  } catch { return ev } finally { clearTimeout(timer) }
}

// og:description -> "Sat, Dec 12 at 9 PM – 2 AM · Club Caribbean, Detroit · With DJ A, DJ B and 2 more"
export function describeEvent(ev, now = new Date()) {
  const when = [formatDay(ev.event_date, now), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' at ')
  const where = [ev.venue, ev.city].filter(Boolean).join(', ')
  const names = entertainersOf(ev).map(e => e.name)
  const who = names.length ? `With ${names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')}` : ''
  return [when, where, who].filter(Boolean).join(' · ')
}

// Search-engine crawlers (not link-preview fetchers). Applebot is left out on purpose: iMessage previews use it.
const SEARCH_ENGINE = /googlebot|google-inspectiontool|storebot-google|bingbot|bingpreview|duckduckbot|yandex|baiduspider|slurp/i
export const isSearchEngine = (ua) => SEARCH_ENGINE.test(ua || '')

export function renderPreviewHtml({ ev, id, origin, now = new Date(), redirect = true }) {
  const found = !!ev
  const title = found ? eventTitle(ev) || SITE : SITE
  const description = found ? describeEvent(ev, now) || TAGLINE : TAGLINE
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
  const video = found ? ogVideoUrl(ev) : ''
  const url = found ? `${origin}/e/${encodeURIComponent(id)}` : origin + '/'
  const imageAlt = flyer ? `Flyer for ${title}` : SITE
  const open = found ? `/?focus=${encodeURIComponent(id)}&app=1` : '/?app=1'
  const t = esc(found ? `${title} · ${SITE}` : SITE)
  // structured data only names a picture when the event has a flyer (never the branded fallback card)
  const seo = { ...seoParts({ ev, title, origin, url, image: proxied ? image : '', now }), script: redirect ? `\n<script>location.replace(${JSON.stringify(open)})</script>` : '' }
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
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:secure_url" content="${esc(image)}">${imgType ? `
<meta property="og:image:type" content="${imgType}">` : ''}${imgSize ? `
<meta property="og:image:width" content="${imgSize.width}">
<meta property="og:image:height" content="${imgSize.height}">` : ''}
<meta property="og:image:alt" content="${esc(imageAlt)}">${video ? `
<meta property="og:video" content="${esc(video)}">
<meta property="og:video:secure_url" content="${esc(video)}">
<meta property="og:video:type" content="video/mp4">` : ''}
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(image)}">
<meta name="twitter:image:alt" content="${esc(imageAlt)}">
${seo.head}</head>
<body style="background:${THEME};color:#fff;font-family:system-ui,sans-serif">
${seo.body}<p><a href="${esc(open)}" style="color:#e6a817">Open in ${SITE}</a></p>${seo.script}
</body>
</html>`
}

// Search engines (Googlebot, Bingbot) get this same page, so a public event carries schema.org Event JSON-LD and its
// readable details (flyer, when, where, the description).
//
// The automatic script redirect to the app (location.replace('/?focus=<id>&app=1')) stays for link-preview fetchers, because
// some people open shared links in an in-app browser whose user agent carries a bot token and land on this page. It is left
// out for search engines: Google renders JavaScript and would follow the redirect to /?focus=<id>, away from /e/<id>.
// Events that aren't public (hidden, discontinued, not approved, memorial parts) get no structured data.
function seoParts({ ev, title, origin, url, image, now }) {
  if (!ev) return { head: '', body: `<h1>${esc(title)}</h1>\n<p>${esc(TAGLINE)}</p>\n` }
  const indexable = isIndexableEvent(ev)
  const ld = indexable ? eventJsonLd(ev, { pageUrl: url, image, title }) : null
  const head = ld ? `<script type="application/ld+json">${safeJsonLd(ld)}</script>\n` : ''
  const status = ev.status === 'cancelled' ? 'Cancelled' : ev.status === 'postponed' ? 'Postponed' : ''
  const when = [formatDateRange(ev, now), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' at ')
  const where = [ev.venue, ev.venue_address].map(x => String(x || '').trim()).filter(Boolean).join(', ')
  const names = entertainersOf(ev).map(e => e.name)
  const desc = String(ev.description || '').replace(/\s+/g, ' ').trim()
  const flyer = ev.flyer_url && flyerOgImage(ev.flyer_url, origin) ? image : ''
  const body = [
    `<h1>${esc(status ? `[${status.toUpperCase()}] ${title}` : title)}</h1>`,
    flyer ? `<img src="${esc(flyer)}" alt="${esc(`Flyer for ${title}`)}" style="max-width:100%;height:auto">` : '',
    when ? `<p>${esc(when)}</p>` : '',
    where ? `<p>${esc(where)}</p>` : '',
    names.length ? `<p>With ${esc(names.join(', '))}</p>` : '',
    desc ? `<p>${esc(desc)}</p>` : '',
  ].filter(Boolean).join('\n') + '\n'
  return { head, body }
}

// Only a public, found event may be indexed. Missing events (the branded card) and non-public events keep noindex.
export const robotsTag = (ev) => (isIndexableEvent(ev) ? '' : 'noindex')

export default async function middleware(request) {
  const url = new URL(request.url)
  // Not a preview crawler (or the explicit "open the app" hop): let the SPA load normally.
  if (url.searchParams.has('app') || !isCrawler(request.headers.get('user-agent'))) return next()

  const m = url.pathname.match(/^\/e\/([^/]+)\/?$/)
  let id = ''
  try { id = m ? decodeURIComponent(m[1]) : '' } catch { /* malformed escape -> generic card */ }
  const origin = url.origin
  // Crawlers follow a permanent redirect from a merged duplicate's old link to the kept event (browsers are redirected by the app).
  if (ID.test(id)) {
    const to = await resolveMergedId(id)
    if (to !== id) return new Response(null, { status: 301, headers: { location: `${origin}/e/${encodeURIComponent(to)}`, 'cache-control': 'public, max-age=0, s-maxage=3600' } })
  }
  const ev = ID.test(id) ? await applyCover(await fetchEvent(id)) : null
  const html = renderPreviewHtml({ ev, id, origin, redirect: !isSearchEngine(request.headers.get('user-agent')) })
  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // Edge-cache briefly (events rarely change; a fix to the flyer shows up within minutes).
      'cache-control': ev ? 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' : 'public, max-age=0, s-maxage=60',
      ...(robotsTag(ev) ? { 'x-robots-tag': robotsTag(ev) } : {}),
      vary: 'user-agent',
    },
  })
}
