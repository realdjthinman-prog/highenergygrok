// Search basics: genres, titles, Place/PostalAddress/geo, past events, offers availability, sitemap parts, home page,
// old-site redirects, 404s and canonical. Run: node src/lib/seoBasics.test.mjs
import assert from 'node:assert/strict'
import { genresOf, primaryGenre } from './genres.js'
import { eventJsonLd, isPastEvent, seoTitle, seoDescription, placeLd, orderForSitemap, sitemapIndexXml, eventDatesIso, EVENT_PUBLIC_COLUMNS } from './eventSeo.js'
import { legacyRoute, isAppRoute, isStaticPage, homeHtml, notFoundHtml, siteJsonLd } from './seoHtml.js'
const { default: middleware, findEventIdBySlug } = await import('../../middleware.js')
const sitemap = await import('../../api/sitemap.js')

const now = new Date('2026-12-10T12:00:00Z')
const venue_info = { id: 'v1', name: 'Club Caribbean', address: '15331 Fenkell Ave', city: 'Detroit', state: 'MI', zip: '48227', lat: 42.4, lng: -83.19 }
const ev = { id: '11111111-1111-4111-8111-111111111111', title: 'Good Vybz Only', description: 'Afrobeats and dancehall all night', event_date: '2026-12-12', start_time: '21:00', end_time: '02:00', venue: 'Club Caribbean', venue_info, performers: 'DJ A, B Sound', ticket_url: 'https://tix.example/x', main_page_status: 'approved', status: 'active', event_tz: 'America/Detroit' }

// ---- genres (shared module) ----
assert.deepEqual(genresOf({ title: 'Dancehall Sunday', description: 'soca, reggae and afro beats' }).map(g => g.slug), ['dancehall', 'soca', 'reggae', 'afrobeats'])
assert.equal(primaryGenre({ title: 'Bashment Friday' }).slug, 'dancehall')
assert.equal(primaryGenre({ title: 'X', description: 'amapiano vibes' }).slug, 'amapiano')
assert.equal(primaryGenre({ title: 'Birthday bash', performers: 'Dancehall Diamond' }), null, 'lineup names never tag a genre')
assert.equal(primaryGenre({ title: 'Afro-Caribbean night' }), null, '"Afro-Caribbean" alone is not afrobeats')

// ---- titles / descriptions ----
assert.equal(seoTitle(ev), 'Good Vybz Only · Afrobeats · Club Caribbean, Detroit')
assert.equal(seoTitle({ title: 'Plain' }), 'Plain')
assert.match(seoDescription(ev, now), /^Sat, Dec 12 at 9 PM – 2 AM · Club Caribbean, Detroit · Afrobeats & Dancehall · With DJ A, B Sound$/)
assert.match(seoDescription({ ...ev, event_date: '2025-01-04' }, now), /^Past event · /)

// ---- past ----
assert.equal(isPastEvent(ev, now), false)
assert.equal(isPastEvent({ ...ev, event_date: '2026-12-10' }, now), false, 'today still counts as upcoming')
assert.equal(isPastEvent({ ...ev, event_date: '2026-12-09' }, now), true)

// ---- Place ----
assert.deepEqual(placeLd(ev), { '@type': 'Place', name: 'Club Caribbean', address: { '@type': 'PostalAddress', streetAddress: '15331 Fenkell Ave', addressLocality: 'Detroit', addressRegion: 'MI', postalCode: '48227', addressCountry: 'US' }, geo: { '@type': 'GeoCoordinates', latitude: 42.4, longitude: -83.19 } })
assert.equal(placeLd({ venue: 'X', venue_info: { city: 'Leamington', state: 'ON' } }).address.addressCountry, 'CA')
assert.ok(!('geo' in placeLd({ venue: 'X', venue_info: { lat: null, lng: null } })), 'no coordinates -> no geo')
assert.equal(placeLd({}), null)

// ---- JSON-LD ----
const ld = eventJsonLd(ev, { pageUrl: 'https://highenergy.app/e/x', title: 'Good Vybz Only', now })
assert.equal(ld.startDate, '2026-12-12T21:00:00-05:00'); assert.equal(ld.endDate, '2026-12-13T02:00:00-05:00')
assert.equal(ld.eventAttendanceMode, 'https://schema.org/OfflineEventAttendanceMode')
assert.equal(ld.offers.availability, 'https://schema.org/InStock', 'upcoming with a ticket link -> on sale')
assert.ok(!('availability' in eventJsonLd({ ...ev, event_date: '2025-01-01' }, { pageUrl: 'u', now }).offers), 'past -> availability unknown')
assert.equal(eventJsonLd({ ...ev, status: 'cancelled' }, { pageUrl: 'u', now }).offers.availability, 'https://schema.org/Discontinued')
assert.equal(eventJsonLd(ev, { pageUrl: 'u', now, performerUrl: n => n === 'DJ A' ? 'https://highenergy.app/dj/a' : '' }).performer[0].url, 'https://highenergy.app/dj/a')
// stored instant fallback when no time is printed
assert.equal(eventDatesIso({ event_date: '2026-12-12', starts_at: '2026-12-13T03:00:00Z', event_tz: 'America/Detroit' }).startDate, '2026-12-12T22:00:00-05:00')
// the bot columns never ask for private columns
for (const c of ['owner_id', 'created_by', 'legacy_id', 'legacy_created_by', 'payee_stripe_account', 'phone']) assert.ok(!EVENT_PUBLIC_COLUMNS.split(',').includes(c), c)

// ---- sitemap parts ----
const { upcoming, archive } = orderForSitemap([{ id: 'old', event_date: '2024-01-01' }, { id: 'soon2', event_date: '2026-12-20' }, { id: 'old2', event_date: '2025-06-01' }, { id: 'soon', event_date: '2026-12-11' }], now)
assert.deepEqual(upcoming.map(e => e.id), ['soon', 'soon2']); assert.deepEqual(archive.map(e => e.id), ['old2', 'old'])
assert.ok(sitemapIndexXml().includes('<loc>https://highenergy.app/sitemap-upcoming.xml</loc>'))
{
  const run = async (url) => {
    let status = 0, body = ''
    const res = { setHeader() {}, end(b) { body = b }, set statusCode(v) { status = v }, get statusCode() { return status } }
    await sitemap.default({ method: 'GET', url }, res, { fetch: async () => new Response(JSON.stringify([{ id: 'a', event_date: '2099-01-01' }, { id: 'b', event_date: '2001-01-01' }]), { status: 200 }) })
    return { status, body }
  }
  let r = await run('/api/sitemap'); assert.equal(r.status, 200); assert.ok(r.body.includes('<sitemapindex'))
  r = await run('/api/sitemap?part=upcoming'); assert.ok(r.body.includes('/e/a') && !r.body.includes('/e/b'))
  r = await run('/api/sitemap?part=archive'); assert.ok(r.body.includes('/e/b') && !r.body.includes('/e/a'))
  r = await run('/api/sitemap?part=pages'); assert.ok(r.body.includes('<loc>https://highenergy.app/</loc>'))
  r = await run('/api/sitemap?part=nope'); assert.equal(r.status, 404)
}

// ---- routes ----
assert.deepEqual(legacyRoute('/events/22nd-annual-african-cultural-picnic-2023-07-04'), { kind: 'event-slug', slug: '22nd-annual-african-cultural-picnic-2023-07-04' })
assert.deepEqual(legacyRoute('/about'), { kind: 'redirect', to: '/' })
assert.deepEqual(legacyRoute('/rentals/'), { kind: 'redirect', to: '/dj/high-energy-sound' })
assert.deepEqual(legacyRoute('/users/92644b95-d57b-4de1-9dc1-6828ba5a5c58'), { kind: 'gone' })
assert.equal(legacyRoute('/events/abc/recap'), null, 'the app route /events/<id>/recap is not old-site')
assert.equal(legacyRoute('/'), null)
for (const p of ['/calendar', '/signin', '/admin/ideas', '/events/x/recap', '/me/events', '/pay/abc', '/memorial/1']) assert.ok(isAppRoute(p), p)
for (const p of ['/', '/e/x', '/nope', '/events/x']) assert.ok(!isAppRoute(p), p)
assert.ok(isAppRoute('/unsubscribe'), '/unsubscribe')
for (const p of ['/privacy', '/privacy/', '/privacy-policy', '/terms', '/terms/', '/terms-of-service/']) assert.ok(isStaticPage(p), p)
for (const p of ['/', '/privacyx', '/e/privacy', '/terms/extra']) assert.ok(!isStaticPage(p), p)

// ---- home / 404 html ----
const home = homeHtml({ upcoming: [ev], now })
assert.match(home, /<title>High Energy Events · Detroit African &amp; Caribbean Events: Afrobeats, Dancehall, Soca, Reggae<\/title>/)
assert.ok(home.includes('<link rel="canonical" href="https://highenergy.app/">'))
assert.ok(home.includes(`<a href="/e/${ev.id}"`), 'links to upcoming events')
assert.ok(home.includes('"@type":"Organization"') && home.includes('"@type":"WebSite"'))
assert.equal(siteJsonLd().length, 2)
assert.ok(siteJsonLd()[0].sameAs.includes('https://share.google/wr5EERAQiTl9ye3AZ'))
assert.ok(siteJsonLd()[0].sameAs.some(u => /instagram\.com\/realdjthinman/.test(u)))
assert.ok(notFoundHtml().includes('Page not found'))

// ---- middleware routing ----
const real = globalThis.fetch
const calls = []
globalThis.fetch = async (url, init) => {
  const u = String(url); calls.push(u)
  if (u.includes('slug=eq.22nd-annual')) return new Response(JSON.stringify([{ id: 'eefd64e3-8222-4b97-b7d4-db95bd53ad08' }]), { status: 200 })
  if (u.includes('/rpc/resolve_legacy_event_id')) {
    const legacy = JSON.parse(init.body).p_legacy_id
    return new Response(JSON.stringify(legacy === '4a00f584-1f4e-4f49-a3bd-ea5b743ea769' ? 'eccc7f75-b621-4c88-8459-018da262defa' : null), { status: 200 })
  }
  if (u.includes('/rpc/resolve_event_id')) return new Response(JSON.stringify(JSON.parse(init.body).p_id), { status: 200 })
  if (u.includes('/rest/v1/events?id=eq.') && !u.includes('id=eq.' + ev.id)) return new Response('[]', { status: 200 })
  // the home page lists upcoming events by the real clock: keep the fixture in the future so this test does not expire (it failed after Dec 12, 2026)
  if (u.includes('/rest/v1/events?select=')) return new Response(JSON.stringify([{ ...ev, event_date: '2099-12-12' }]), { status: 200 })
  if (u.includes('/rest/v1/events?id=eq.')) return new Response(JSON.stringify([ev]), { status: 200 })
  return new Response('[]', { status: 200 })
}
const req = (path, ua = 'Mozilla/5.0 (iPhone) Safari', host = 'https://highenergy.app') => new Request(host + path, { headers: { 'user-agent': ua } })
const G = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
let r = await middleware(req('/events/22nd-annual-african-cultural-picnic-2023-07-04'))
assert.equal(r.status, 301); assert.equal(r.headers.get('location'), 'https://highenergy.app/e/eefd64e3-8222-4b97-b7d4-db95bd53ad08', 'old event links redirect for everyone')
r = await middleware(req('/events/no-such-event', G)); assert.equal(r.status, 404)
r = await middleware(req('/events/4a00f584-1f4e-4f49-a3bd-ea5b743ea769', G))
assert.equal(r.status, 301); assert.equal(r.headers.get('location'), 'https://highenergy.app/e/eccc7f75-b621-4c88-8459-018da262defa', 'old-site uuid links redirect through resolve_legacy_event_id')
r = await middleware(req('/events/11111111-2222-3333-4444-555555555555', G)); assert.equal(r.status, 404, 'unknown old-site uuid is a 404')
assert.ok(calls.every(u => !/legacy_id=eq/.test(u)), 'never filters on the private legacy_id column')
r = await middleware(req('/about')); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), 'https://highenergy.app/')
r = await middleware(req('/users/abc', G)); assert.equal(r.status, 410)
r = await middleware(req('/some/unknown/page', G)); assert.equal(r.status, 404, 'unknown paths are a real 404 for crawlers')
r = await middleware(req('/some/unknown/page')); assert.equal(r.headers.get('x-middleware-next'), '1', 'people get the app')
r = await middleware(req('/calendar', G)); assert.equal(r.headers.get('x-middleware-next'), '1', 'app routes pass through')
r = await middleware(req('/', G)); assert.equal(r.status, 200)
{ const h = await r.text(); assert.ok(h.includes(`/e/${ev.id}`) && !h.includes('location.replace'), 'home for Google: links, no script redirect') }
r = await middleware(req('/', 'facebookexternalhit/1.1')); assert.ok((await r.text()).includes('location.replace("/?app=1")'))
r = await middleware(req('/')); assert.equal(r.headers.get('x-middleware-next'), '1')
r = await middleware(req('/x?y=1', G, 'https://www.highenergy.app')); assert.equal(r.status, 308); assert.equal(r.headers.get('location'), 'https://highenergy.app/x?y=1')
r = await middleware(req('/', 'Mozilla/5.0 Safari', 'https://highenergygrok.vercel.app')); assert.equal(r.headers.get('link'), '<https://highenergy.app/>; rel="canonical"')
r = await middleware(req('/e/' + ev.id, G, 'https://highenergygrok.vercel.app'))
{ const h = await r.text(); assert.ok(h.includes(`<link rel="canonical" href="https://highenergy.app/e/${ev.id}">`)) }
assert.ok(calls.every(u => !/select=\*/.test(u)), 'never select=*')
assert.equal(await findEventIdBySlug('nothing'), null)
globalThis.fetch = real
console.log('seo basics tests OK')
