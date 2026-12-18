// Search-engine indexing of /e/<id>: robots rules, schema.org Event JSON-LD, absolute https pictures, sitemap.
// Run: node src/lib/eventSeo.test.mjs
import assert from 'node:assert/strict'
import { absoluteHttps, eventDatesIso, eventJsonLd, indexableEventsQuery, isIndexableEvent, safeJsonLd, sitemapXml, zonedIso } from './eventSeo.js'
const { default: middleware, renderPreviewHtml, robotsTag } = await import('../../middleware.js')
const { loadIndexableEvents } = await import('../../api/sitemap.js')

const ORIGIN = 'https://highenergy.app'
const R2 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/legacy/objects/uploads/275e5a49.jpeg'
const base = {
  id: '5c8d8c09-9926-486a-8f32-1b057f5f346d', title: 'GOOD VYBZ ONLY', event_date: '2026-11-14T00:00:00+00:00', start_time: '20:00', end_time: '02:00',
  venue: 'Club Caribbean', venue_address: '15331 Fenkell Ave', flyer_url: R2, description: 'Caribbean vibes </script> meet Detroit.',
  performers: '["Papa Joshua", "HES"]', promoter: 'High Energy Sound', ticket_url: 'jerkxjollof.com',
  ticket_pricing_tiers: [{ name: 'ADM', price: 15 }], status: 'active', main_page_status: 'approved', moderation_status: 'approved',
}
let gbody
const ldOf = (html) => {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
  return m ? JSON.parse(m[1]) : null
}
const imagesIn = (html) => [...html.matchAll(/(?:og:image|og:image:secure_url|twitter:image)" content="([^"]*)"/g)].map(m => m[1].replace(/&amp;/g, '&'))

// ---- which events are indexable ----
assert.equal(isIndexableEvent(base), true)
for (const patch of [{ status: 'removed' }, { removed_at: '2026-12-01' }, { is_hidden: true }, { is_discontinued: true }, { main_page_status: 'requested' }, { main_page_status: 'denied' }, { main_page_status: null }, { moderation_status: 'pending' }, { moderation_status: 'rejected' }, { memorial_group_id: 'g1' }]) {
  assert.equal(isIndexableEvent({ ...base, ...patch }), false, JSON.stringify(patch))
}
assert.equal(isIndexableEvent({ ...base, status: 'cancelled' }), true, 'cancelled stays indexable (marked EventCancelled)')
assert.equal(isIndexableEvent({ ...base, event_date: '2020-01-01' }), true, 'past events stay indexable')
assert.equal(isIndexableEvent(null), false)
assert.equal(robotsTag(base), ''); assert.equal(robotsTag(null), 'noindex'); assert.equal(robotsTag({ ...base, is_hidden: true }), 'noindex')

// ---- dates with the venue offset (DST-aware) ----
assert.equal(zonedIso('2026-07-04', '10:00 PM', 'America/Detroit'), '2026-07-04T22:00:00-04:00')
assert.equal(zonedIso('2026-12-12', '21:00', 'America/Detroit'), '2026-12-12T21:00:00-05:00')
assert.equal(zonedIso('2026-12-12', 'TBD'), '2026-12-12', 'unparseable time -> date only, never invented midnight')
assert.equal(zonedIso('2026-12-12', null), '2026-12-12')
assert.equal(zonedIso('bad', '21:00'), '')
assert.deepEqual(eventDatesIso(base), { startDate: '2026-11-14T20:00:00-05:00', endDate: '2026-11-15T02:00:00-05:00' }, 'overnight end rolls to the next day')
assert.deepEqual(eventDatesIso({ event_date: '2026-11-14', start_time: '20:00' }), { startDate: '2026-11-14T20:00:00-05:00', endDate: '' })
assert.deepEqual(eventDatesIso({ event_date: '2026-12-06', end_date: '2026-12-07', event_dates: [{ date: '2026-12-06', start_time: '16:00' }, { date: '2026-12-07', start_time: '11:00', end_time: '13:00' }] }),
  { startDate: '2026-12-06T16:00:00-05:00', endDate: '2026-12-07T13:00:00-05:00' }, 'multi-date: earliest start to latest end')

// ---- absolute https ----
assert.equal(absoluteHttps('http://cdn.example/a.jpg'), 'https://cdn.example/a.jpg')
assert.equal(absoluteHttps('//cdn.example/a.jpg'), 'https://cdn.example/a.jpg')
assert.equal(absoluteHttps('/og-default.png', 'https://x.test'), 'https://x.test/og-default.png')
for (const bad of ['', 'javascript:alert(1)', 'data:image/png;base64,xx', 'ftp://x/y', 'https://x.com/a b']) assert.equal(absoluteHttps(bad), '', bad)

// ---- rendered page: found public event ----
const html = renderPreviewHtml({ ev: base, id: base.id, origin: ORIGIN, now: new Date('2026-12-09T12:00:00Z') })
assert.ok(!/noindex/i.test(html), 'no noindex meta on a public event')
assert.ok(html.includes('location.replace'), 'default (link-preview fetchers): the app redirect stays, as before')
const ghtml = renderPreviewHtml({ ev: base, id: base.id, origin: ORIGIN, redirect: false })
assert.ok(!ghtml.includes('location.replace'), 'search engines: no automatic script redirect (Google would follow it away from /e/<id>)')
assert.ok(ldOf(ghtml), 'search-engine version still has JSON-LD')
assert.ok(html.includes(`<link rel="canonical" href="${ORIGIN}/e/${base.id}">`))
const ld = ldOf(html)
assert.ok(ld, 'JSON-LD present')
assert.equal(ld['@type'], 'Event'); assert.equal(ld.name, 'Good Vybz Only')
assert.equal(ld.startDate, '2026-11-14T20:00:00-05:00'); assert.equal(ld.endDate, '2026-11-15T02:00:00-05:00')
assert.deepEqual(ld.location, { '@type': 'Place', name: 'Club Caribbean', address: { '@type': 'PostalAddress', streetAddress: '15331 Fenkell Ave' } })
assert.equal(ld.image.length, 2, 'compressed preview + the full flyer'); assert.equal(ld.image[1], R2); assert.match(ld.image[0], /^https:\/\/highenergy\.app\/api\/flyer\?r=.*og=1$/)
assert.deepEqual(ld.performer.map(p => p.name), ['Papa Joshua', 'HES'])
assert.deepEqual(ld.organizer, [{ '@type': 'Organization', name: 'High Energy Sound' }])
assert.deepEqual(ld.offers, { '@type': 'Offer', url: 'https://jerkxjollof.com/', price: 15, priceCurrency: 'USD' })
assert.equal(ld.eventStatus, 'https://schema.org/EventScheduled')
assert.equal(ld.url, `${ORIGIN}/e/${base.id}`)
assert.ok(!html.includes('</script> meet'), 'a </script> inside the description cannot break out of the JSON-LD')
assert.equal(safeJsonLd({ a: '<x' }), '{"a":"\\u003cx"}')
// readable body: title, when, where, description, flyer
const body = html.slice(html.indexOf('<body'))
for (const needle of ['<h1>Good Vybz Only</h1>', 'Sat, Nov 14 at 8 PM – 2 AM', 'Club Caribbean, 15331 Fenkell Ave', 'With Papa Joshua, HES', 'Caribbean vibes &lt;/script&gt; meet Detroit.', '<img src="https://highenergy.app/api/flyer?r=']) assert.ok(body.includes(needle), 'body missing ' + needle)
// only real fields: no venue / price / organizer -> none in JSON-LD
const bare = ldOf(renderPreviewHtml({ ev: { id: 'b', title: 'Bare', event_date: '2026-12-12', main_page_status: 'approved', ticket_price: 0 }, id: 'b', origin: ORIGIN }))
for (const k of ['location', 'offers', 'organizer', 'performer', 'image', 'endDate']) assert.ok(!(k in bare), 'no invented ' + k)
assert.equal(bare.startDate, '2026-12-12')
// cancelled
assert.equal(ldOf(renderPreviewHtml({ ev: { ...base, status: 'cancelled' }, id: base.id, origin: ORIGIN })).eventStatus, 'https://schema.org/EventCancelled')
assert.ok(renderPreviewHtml({ ev: { ...base, status: 'cancelled' }, id: base.id, origin: ORIGIN }).includes('<h1>[CANCELLED] Good Vybz Only</h1>'))

// ---- not found / non-public: no JSON-LD ----
const generic = renderPreviewHtml({ ev: null, id: 'zzz', origin: ORIGIN })
assert.equal(ldOf(generic), null)
const hidden = renderPreviewHtml({ ev: { ...base, is_hidden: true }, id: base.id, origin: ORIGIN })
assert.equal(ldOf(hidden), null, 'hidden event: no structured data')

// ---- preview pictures are always absolute https ----
for (const flyer_url of [R2, '/storage/flyers/a.jpeg', 'http://cdn.example/a.jpg', '//cdn.example/a.jpg', 'https://highenergy.app/objects/uploads/x.png', 'javascript:alert(1)', 'data:image/png;base64,xx', null]) {
  const h = renderPreviewHtml({ ev: { ...base, flyer_url }, id: base.id, origin: ORIGIN })
  const imgs = imagesIn(h)
  assert.equal(imgs.length, 3, String(flyer_url))
  for (const u of imgs) assert.match(u, /^https:\/\//, `${flyer_url} -> ${u}`)
  const j = ldOf(h); if (j?.image) for (const u of j.image) assert.match(u, /^https:\/\//)
  for (const m of h.matchAll(/<img src="([^"]*)"/g)) assert.match(m[1], /^https:\/\//)
}
// a flyer value the proxy can't serve still yields an absolute https URL on our origin (the proxy answers it; same as before this change)
assert.ok(imagesIn(renderPreviewHtml({ ev: { ...base, flyer_url: null }, id: base.id, origin: ORIGIN })).every(u => u === `${ORIGIN}/og-default.png`), 'no flyer -> branded card')

// ---- middleware headers ----
const real = globalThis.fetch
globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).includes(`id=eq.${base.id}`) ? [base] : String(url).includes('id=eq.hidden-1') ? [{ ...base, id: 'hidden-1', is_hidden: true }] : []), { status: 200 })
const req = (path, ua) => new Request(ORIGIN + path, { headers: { 'user-agent': ua } })
const GOOGLE = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
let r = await middleware(req('/e/' + base.id, GOOGLE))
assert.equal(r.status, 200); assert.equal(r.headers.get('x-robots-tag'), null, 'public event: Googlebot gets no noindex')
assert.ok(!/location\.replace/.test(gbody = await r.text()), 'Googlebot: no script redirect'); assert.ok(ldOf(gbody))
r = await middleware(req('/e/hidden-1', GOOGLE)); assert.equal(r.headers.get('x-robots-tag'), 'noindex', 'hidden event stays noindex')
r = await middleware(req('/e/missing', GOOGLE)); assert.equal(r.headers.get('x-robots-tag'), 'noindex', 'not found stays noindex')
r = await middleware(req('/e/' + base.id, 'facebookexternalhit/1.1')); assert.equal(r.headers.get('x-robots-tag'), null)
assert.ok((await r.clone().text()).includes('location.replace'), 'Facebook preview: redirect kept')
assert.ok((await r.text()).includes('og:image" content="https://highenergy.app/api/flyer?r='), 'social preview unchanged: compressed og:image')
r = await middleware(req('/e/' + base.id, 'Mozilla/5.0 Safari')); assert.equal(r.headers.get('x-middleware-next'), '1', 'people still get the app')
globalThis.fetch = real

// ---- sitemap ----
const xml = sitemapXml([{ id: 'a&b', updated_at: '2026-12-02T10:00:00Z' }, { id: 'a&b' }, { id: 'c' }])
assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'))
assert.ok(xml.includes('<loc>https://highenergy.app/</loc>'))
assert.ok(xml.includes('<loc>https://highenergy.app/e/a%26b</loc>\n    <lastmod>2026-12-02</lastmod>'))
assert.equal((xml.match(/<loc>/g) || []).length, 3, 'duplicates dropped')
assert.ok(indexableEventsQuery().includes('memorial_group_id=is.null') && indexableEventsQuery().includes('main_page_status=eq.approved'))
{
  const calls = []
  const stub = async (url) => {
    calls.push(String(url))
    if (String(url).includes('moderation_status')) return new Response(JSON.stringify({ code: '42703', message: 'column events.moderation_status does not exist' }), { status: 400 })
    return new Response(JSON.stringify([{ id: 'x' }]), { status: 200 })
  }
  assert.deepEqual(await loadIndexableEvents(stub), [{ id: 'x' }])
  assert.equal(calls.length, 2, 'retries without moderation_status when the column is missing')
}
// ---- offers (Google Event rich result) ----
{
  const now = new Date('2026-12-09T12:00:00Z')
  const up = { ...base, event_date: '2026-12-19T00:00:00+00:00', ticket_url: null, ticket_pricing_tiers: null }
  const offersOf = (patch, n = now) => eventJsonLd({ ...up, ...patch }, { pageUrl: 'https://highenergy.app/e/x', image: '', now: n }).offers
  assert.equal(offersOf({}), undefined, 'nothing printed, no RSVP -> no offer')
  assert.deepEqual(offersOf({ rsvp_enabled: true }), { '@type': 'Offer', url: 'https://highenergy.app/e/x', name: 'RSVP', availability: 'https://schema.org/InStock' }, 'RSVP with no printed price = offer named RSVP, no price (not free)')
  assert.equal(offersOf({ rsvp_enabled: false }), undefined)
  assert.equal(offersOf({ rsvp_enabled: true, ticket_url: 'https://tix.example/e' }).price, undefined, 'an outside ticket link wins over RSVP (as the Reserve button does)')
  assert.equal(offersOf({ rsvp_enabled: true, ticket_pricing_tiers: [{ name: '', price: 5, notes: 'AT THE DOOR' }] }).price, 5, 'printed price beats the RSVP-only offer')
  assert.equal(offersOf({ ticket_pricing_tiers: [{ name: 'GA', price: 20 }] }).availability, 'https://schema.org/InStock')
  assert.ok(!('availability' in offersOf({ rsvp_enabled: true }, new Date('2027-02-01T12:00:00Z'))), 'past -> no availability')
  assert.equal(offersOf({ rsvp_enabled: true, status: 'cancelled' }).availability, 'https://schema.org/Discontinued')
  const multi = offersOf({ ticket_pricing_tiers: [{ name: 'Early', price: 10 }, { name: 'VIP', price: 40 }, { name: 'VIP', price: 40 }] })
  assert.deepEqual(multi.map(o => [o.name, o.price]), [['Early', 10], ['VIP', 40]], 'one offer per distinct priced tier')
  const tix = offersOf({ ticket_url: 'https://tix.example/e' })
  assert.ok(!('price' in tix) && !('priceCurrency' in tix), 'link with no printed price: no price, no currency')
}
console.log('eventSeo tests OK')
