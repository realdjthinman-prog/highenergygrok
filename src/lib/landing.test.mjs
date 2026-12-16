// Landing / link-in-bio pages: slugs, entity grouping + junk filtering, and the crawler routes in middleware.js.
import assert from 'node:assert/strict'
import { slugify, djUrl, venueUrl, promoterUrl, genreUrl, pageUrl } from './pageUrls.js'
import { buildEntities, findEntity, landingPaths, personKey, venueKey, isJunkName } from './landing.js'

assert.equal(slugify("Deej TJ's Sound & Friends"), 'deej-tjs-sound-and-friends')
assert.equal(slugify('Café Noir'), 'cafe-noir')
assert.equal(djUrl('High Energy Sound'), 'https://highenergy.app/dj/high-energy-sound')
assert.equal(venueUrl('Club Caribbean'), 'https://highenergy.app/venue/club-caribbean')
assert.equal(promoterUrl('09 Presents'), 'https://highenergy.app/promoter/09-presents')
assert.equal(genreUrl('soca'), 'https://highenergy.app/genre/soca')
assert.equal(pageUrl('promoter', 'Kola Lounge'), 'https://highenergy.app/promoter/kola-lounge')
assert.equal(personKey('High Energy Sounds'), personKey('High Energy Sound'))
assert.equal(venueKey('876 COMMUNITY CENTER'), venueKey('876 Exclusive'))
assert.ok(isJunkName('Various Artists') && isJunkName('Eventbrite') && !isJunkName('Mixology'))

const day = (n) => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10) }
const venue = { id: 'v1', name: 'Club Caribbean', address: '15331 Fenkell Ave', city: 'Detroit', state: 'MI' }
const events = [1, 8, -10, -40].map((n, i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, title: `Dancehall Night ${i}`, category: 'Dancehall', event_date: day(n), start_time: '21:00', event_tz: 'America/Detroit', venue: 'Club Caribbean', venue_info: venue, main_page_status: 'approved' }))
const peopleRows = [
  ...events.map(e => ({ event_id: e.id, role: 'entertainer', people: { name: 'High Energy Sound', primary_type: 'sound_system' } })),
  ...events.slice(0, 2).map(e => ({ event_id: e.id, role: 'entertainer', people: { name: 'High Energy Sounds', primary_type: 'sound_system' } })),
  ...events.map(e => ({ event_id: e.id, role: 'promoter', people: { name: '09 Presents', primary_type: 'promoter' } })),
  ...events.map(e => ({ event_id: e.id, role: 'entertainer', people: { name: 'Various Artists', primary_type: 'dj' } })),
]
const ents = buildEntities(events, peopleRows)
assert.equal(ents.djs.size, 1, 'junk names are not DJs; spellings merge')
const hes = [...ents.djs.values()][0]
assert.equal(hes.slug, 'high-energy-sound'); assert.equal(hes.events.length, 4); assert.ok(hes.indexable)
assert.deepEqual(findEntity(ents, 'dj', 'high-energy-sounds').redirect, 'high-energy-sound')
assert.ok(!findEntity(ents, 'dj', 'high-energy-sound').redirect)
assert.equal(findEntity(ents, 'dj', 'nobody'), null)
assert.ok(findEntity(ents, 'venue', 'club-caribbean').entity.indexable)
assert.ok(findEntity(ents, 'promoter', '09-presents'))
const paths = landingPaths(events, peopleRows)
for (const p of ['/dj/high-energy-sound', '/venue/club-caribbean', '/promoter/09-presents']) assert.ok(paths.includes(p), p)
assert.ok(!paths.some(p => p.startsWith('/p/')), 'no promoter page under the pass-link prefix')

// Crawler routes, against a stubbed PostgREST.
globalThis.fetch = async (url) => {
  const u = String(url)
  const body = u.includes('/event_people') ? peopleRows : u.includes('/events') ? events : []
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `0-${body.length}/${body.length}` } })
}
const { default: middleware } = await import('../../middleware.js')
const G = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
const get = (p, ua = G) => middleware(new Request('https://highenergy.app' + p, { headers: { 'user-agent': ua } }))

let r = await get('/venue/club-caribbean')
assert.equal(r.status, 200)
let html = await r.text()
assert.match(html, /<title>Club Caribbean Events/)
assert.match(html, /"@type":"Place"/)
assert.match(html, /"@type":"ItemList"/)
assert.match(html, /rel="canonical" href="https:\/\/highenergy.app\/venue\/club-caribbean"/)
r = await get('/dj/high-energy-sounds'); assert.equal(r.status, 301); assert.match(r.headers.get('location'), /\/dj\/high-energy-sound$/)
r = await get('/dj/nobody'); assert.equal(r.status, 404); assert.equal(r.headers.get('x-robots-tag'), 'noindex')
r = await get('/promoter/09-presents'); assert.equal(r.status, 200); html = await r.text(); assert.match(html, /rel="canonical" href="https:\/\/highenergy.app\/promoter\/09-presents"/)
// the old promoter address moved for good (a pass link with that name is answered before this, see passPreview.test.mjs)
r = await get('/p/09-presents'); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), 'https://highenergy.app/promoter/09-presents')
r = await get('/genre/kompa'); assert.equal(r.status, 404)
r = await get('/this-weekend'); assert.equal(r.status, 200)
r = await get('/rentals'); assert.equal(r.status, 301); assert.match(r.headers.get('location'), /\/dj\/high-energy-sound$/)
// People (not crawlers) get the SPA.
r = await get('/venue/club-caribbean', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')
assert.notEqual(r?.status, 404)
assert.ok(!r || !(r.headers.get('content-type') || '').includes('text/html') || r.headers.get('x-middleware-next'), 'humans pass through')
console.log('landing tests OK')
