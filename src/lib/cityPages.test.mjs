import assert from 'node:assert/strict'
import { buildCityPages, findCityPage, citySitemapPaths, eventCityInfo, isUnitFragmentCity } from './cityPages.js'

const now = new Date('2026-12-30T12:00:00Z')
const events = [
  { id: '1', title: 'NYE Ball', event_date: '2026-12-31', venue_info: { city: 'Detroit', state: 'MI' } },
  { id: '2', title: 'Chicago Dancehall', event_date: '2027-01-10', venue_info: { city: 'Chicago', state: 'IL' } },
  { id: '3', title: 'DC Afrobeats', event_date: '2027-01-15', venue_info: { city: 'Washington', state: 'DC' } },
  { id: '4', title: 'Cleveland Bash', event_date: '2026-11-10', venue_info: { city: 'Cleveland', state: 'OH' } },
  { id: '5', title: 'Toledo Night', event_date: '2027-02-01', venue_info: { city: 'TOLEDO', state: 'OH' } },
]

assert.deepEqual(eventCityInfo(events[2]), { slug: 'washington-dc', name: 'Washington, DC', state: 'DC' })
assert.deepEqual(eventCityInfo(events[4]), { slug: 'toledo', name: 'Toledo', state: 'OH' })

const pages = buildCityPages(events, now)
const slugs = pages.map((p) => p.slug)
for (const core of ['detroit', 'chicago', 'baltimore', 'washington-dc', 'philadelphia']) {
  assert.ok(slugs.includes(core), 'includes core city ' + core)
}
assert.ok(slugs.includes('cleveland'), 'includes non-core city from events')
// Metro grouping (owner: nearby suburbs group with their metro; Toledo counts as Detroit).
assert.ok(!slugs.includes('toledo'), 'Toledo has no page of its own; it groups under Detroit')
const detroit = pages.find((p) => p.slug === 'detroit')
assert.ok(detroit.events.some((e) => e.id === '5'), 'Toledo event is listed on the Detroit page')

const dcAlias = findCityPage(events, 'dc', now)
assert.equal(dcAlias.city.slug, 'washington-dc')
assert.equal(dcAlias.redirect, 'washington-dc')

const chicago = findCityPage(events, 'chicago', now)
assert.equal(chicago.city.upcoming.length, 1)
assert.equal(chicago.redirect, '')
assert.ok(!chicago.city.events.some((e) => e.id === '5'), 'Toledo event is not on Chicago')

const cleveland = findCityPage(events, 'cleveland', now)
assert.equal(cleveland.city.past.length, 1)
assert.equal(cleveland.city.upcoming.length, 0)

const paths = citySitemapPaths(events, now)
assert.ok(paths.includes('/cities'))
assert.ok(paths.includes('/city/detroit'))
assert.ok(paths.includes('/city/washington-dc'))
assert.ok(paths.includes('/city/cleveland'))
assert.ok(!paths.includes('/city/toledo'), 'suburb slugs are not in the sitemap')

const toledo = findCityPage(events, 'toledo', now)
assert.equal(toledo.city.slug, 'detroit')
assert.equal(toledo.redirect, 'detroit')

const grouped = [
  ...events,
  { id: '6', title: 'Redford Night', event_date: '2027-02-03', venue_address: '27206 Grand River Ave, Redford Township, MI', venue_info: { city: 'Redford Township', state: 'MI' } },
  { id: '7', title: 'Jessup Night', event_date: '2027-02-04', venue_address: '8844 Washington Blvd, Jessup, MD', venue_info: { city: 'Jessup', state: 'MD' } },
  { id: '8', title: 'Silver Spring Night', event_date: '2027-02-05', venue_address: '1 Main St, Silver Spring, MD', venue_info: { city: 'Silver Spring', state: 'MD' } },
  { id: '9', title: 'HAITIAN Independence BASH', event_date: '2027-01-02', venue_address: '1299 First St SE, DC Unit 102', venue_info: { city: 'DC Unit 102', state: 'DC' } },
]
const g = buildCityPages(grouped, now)
const gslug = g.map((p) => p.slug)
for (const sub of ['redford-township', 'jessup', 'silver-spring', 'dc-unit-102']) assert.ok(!gslug.includes(sub), 'no own page for ' + sub)
assert.ok(g.find((p) => p.slug === 'detroit').events.some((e) => e.id === '6'), 'Redford Township groups under Detroit')
assert.ok(g.find((p) => p.slug === 'baltimore').events.some((e) => e.id === '7'), 'Jessup groups under Baltimore')
assert.ok(g.find((p) => p.slug === 'washington-dc').events.some((e) => e.id === '8'), 'Silver Spring groups under Washington DC')
assert.ok(!g.some((p) => p.events.some((e) => e.id === '9')), 'unit-fragment city is ignored')
assert.equal(findCityPage(grouped, 'redford-township', now).redirect, 'detroit')
assert.equal(findCityPage(grouped, 'jessup', now).redirect, 'baltimore')
assert.equal(findCityPage(grouped, 'dc-unit-102', now), null)
assert.ok(isUnitFragmentCity('DC Unit 102') && isUnitFragmentCity('Suite 200') && !isUnitFragmentCity('Detroit') && !isUnitFragmentCity('United'))

console.log('cityPages.test.mjs: all passed')
