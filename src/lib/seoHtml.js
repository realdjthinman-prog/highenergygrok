// Server-rendered HTML for search engines and link-preview crawlers (middleware.js). Real browsers always get the app.
// Pure helpers: no React, no Supabase client, no browser APIs.
import { SITE_ORIGIN, SITE_NAME, safeJsonLd, seoTitle, cityOf } from './eventSeo.js'
import { primaryGenre } from './genres.js'
import { formatDay, formatTimeRange } from './eventTime.js'
import { eventTitle } from './text.js'

export const THEME = '#080808'
export const GOLD = '#e6a817'
export const HOME_TITLE = 'High Energy Events · Detroit African & Caribbean Events: Afrobeats, Dancehall, Soca, Reggae'
export const HOME_DESCRIPTION = 'Detroit African & Caribbean events in one place: afrobeats, dancehall, soca and reggae parties, every flyer in date order. Find what\u2019s on tonight and this weekend.'

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// Always the production address, whatever host served the request (www, *.vercel.app previews).
export const canonicalUrl = (path = '/') => SITE_ORIGIN + (String(path || '/').startsWith('/') ? path : '/' + path)

// Official profiles of the site's owner, for Organization sameAs. The Google Business Profile share link
// (share.google) resolves in a browser to a Google Search knowledge panel for "High Energy Entertainment";
// no stable Maps cid URL could be read from it, so the share link is used as-is.
export const ORG_SAME_AS = [
  'https://share.google/wr5EERAQiTl9ye3AZ',
  'https://www.instagram.com/realdjthinman/',
  'https://www.facebook.com/932000630007914/',
]

export function siteJsonLd(origin = SITE_ORIGIN) {
  return [
    { '@context': 'https://schema.org', '@type': 'Organization', '@id': `${SITE_ORIGIN}/#org`, name: SITE_NAME, url: `${SITE_ORIGIN}/`, logo: `${SITE_ORIGIN}/icon-512.png`, sameAs: ORG_SAME_AS },
    { '@context': 'https://schema.org', '@type': 'WebSite', '@id': `${SITE_ORIGIN}/#website`, name: SITE_NAME, alternateName: 'High Energy', url: `${SITE_ORIGIN}/`, publisher: { '@id': `${SITE_ORIGIN}/#org` }, inLanguage: 'en-US' },
  ]
}

const STYLE = `body{margin:0;background:${THEME};color:#fff;font-family:system-ui,-apple-system,sans-serif;line-height:1.45}
main{max-width:40rem;margin:0 auto;padding:1rem}a{color:${GOLD}}h1{font-size:1.5rem;margin:.5rem 0}h2{font-size:1.1rem;margin:1.5rem 0 .5rem}
ul{padding-left:1.1rem}li{margin:.35rem 0}.muted{color:#aaa}nav a{margin-right:.75rem}`

// A whole crawler page. `redirect` (a same-site path) sends people who land here in an in-app browser on to the app.
export function pageHtml({ title, description, path = '/', image = '', imageAlt = '', jsonLd = [], body = '', redirect = '', ogType = 'website', extraHead = '', robots = '' }) {
  const url = canonicalUrl(path)
  const img = image || `${SITE_ORIGIN}/og-default.png`
  const ld = (Array.isArray(jsonLd) ? jsonLd : [jsonLd]).filter(Boolean).map(o => `<script type="application/ld+json">${safeJsonLd(o)}</script>`).join('\n')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="${THEME}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="${esc(ogType)}">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:alt" content="${esc(imageAlt || SITE_NAME)}">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(img)}">
${robots ? `<meta name="robots" content="${esc(robots)}">\n` : ''}${extraHead}${ld ? ld + '\n' : ''}<style>${STYLE}</style>
</head>
<body>
<main>
${body}
<nav class="muted"><a href="/">Home</a><a href="/calendar">Calendar</a><a href="/refunds">Refunds</a><a href="/support">Support</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
</main>${redirect ? `\n<script>location.replace(${JSON.stringify(redirect)})</script>` : ''}
</body>
</html>`
}

// One event as a list line: "<a>Title</a> — Sat, Dec 12 · 9 PM · Club Caribbean, Detroit · Dancehall"
export function eventLi(ev, now = new Date()) {
  const title = eventTitle(ev) || 'Event'
  const where = [String(ev.venue || '').trim(), cityOf(ev)].filter(Boolean).join(', ')
  const bits = [formatDay(ev.event_date, now), formatTimeRange(ev.start_time, ev.end_time), where, primaryGenre(ev)?.name].filter(Boolean)
  return `<li><a href="/e/${encodeURIComponent(ev.id)}" title="${esc(seoTitle(ev, title))}">${esc(title)}</a>${bits.length ? ` <span class="muted">— ${esc(bits.join(' · '))}</span>` : ''}</li>`
}

export function eventList(events, now = new Date(), empty = 'No upcoming events listed yet.') {
  return events?.length ? `<ul>\n${events.map(ev => eventLi(ev, now)).join('\n')}\n</ul>` : `<p class="muted">${esc(empty)}</p>`
}

// The home page for crawlers: what the site is, upcoming events (each a link) and the landing pages.
export function homeHtml({ upcoming = [], browse = [], now = new Date(), redirect = '' }) {
  const links = browse.length ? `<h2>Browse</h2>\n<ul>\n${browse.map(b => `<li><a href="${esc(b.path)}">${esc(b.label)}</a></li>`).join('\n')}\n</ul>` : ''
  const body = `<h1>Detroit African &amp; Caribbean Events</h1>
<p>${esc(SITE_NAME)} is the event calendar for Detroit\u2019s African and Caribbean nightlife: afrobeats, dancehall, soca and reggae parties, day parties, picnics and cultural events. Every flyer in date order, in one place, so you don\u2019t have to dig through promoters\u2019 pages to find out what\u2019s on.</p>
<h2>Upcoming events</h2>
${eventList(upcoming, now)}
${links}`
  return pageHtml({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: '/', jsonLd: siteJsonLd(), body, redirect })
}

export function notFoundHtml({ gone = false } = {}) {
  const body = `<h1>${gone ? 'This page is no longer here' : 'Page not found'}</h1>
<p>${gone ? 'Profiles from the old High Energy site were retired.' : 'We couldn\u2019t find that page.'} <a href="/">See upcoming events</a>.</p>`
  return pageHtml({ title: `${gone ? 'Gone' : 'Not found'} · ${SITE_NAME}`, description: HOME_DESCRIPTION, path: '/', body })
}

// ---- routes ----
// App routes (src/App.jsx) that are not crawler pages: always the app, for everyone.
// /unsubscribe (email opt-out links) is an app route too.
const APP_ROUTE = /^\/(?:create|import|shares|signin|reset-password|calendar|refunds|refund-policy|support|tickets|profile(?:\/dj)?|welcome|admin(?:\/.*)?|me\/.+|reserve\/[^/]+|ticket\/[^/]+|t\/[^/]+|claim\/[^/]+|pay\/[^/]+|door\/.+|events\/[^/]+\/recap|memorial\/[^/]+|unsubscribe)\/?$/
export const isAppRoute = (path) => APP_ROUTE.test(String(path || ''))

// Static legal pages (public/privacy.html, public/terms.html, served by the vercel.json rewrites). Crawlers must get the
// real page, not the crawler 404: the home page and landing pages link to /privacy and /terms.
const STATIC_PAGE = /^\/(?:privacy|privacy-policy|terms|terms-of-service)\/?$/i
export const isStaticPage = (path) => STATIC_PAGE.test(String(path || ''))

// Old-site addresses Google still knows. -> { kind: 'event-slug', slug } | { kind: 'redirect', to } | { kind: 'gone' } | null
export function legacyRoute(path) {
  const p = String(path || '')
  let m = p.match(/^\/events\/([^/]+)\/?$/)
  if (m) {
    let slug = ''
    try { slug = decodeURIComponent(m[1]) } catch { return { kind: 'gone' } }
    return /^[A-Za-z0-9_-]{1,200}$/.test(slug) ? { kind: 'event-slug', slug } : { kind: 'gone' }
  }
  if (/^\/rentals\/?$/i.test(p)) return { kind: 'redirect', to: '/dj/high-energy-sound' }
  if (/^\/(about|help|events)\/?$/i.test(p)) return { kind: 'redirect', to: '/' }
  if (/^\/users(\/.*)?$/i.test(p)) return { kind: 'gone' }
  return null
}
