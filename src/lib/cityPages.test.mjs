import assert from 'node:assert/strict'
import { buildCityPages, findCityPage, citySitemapPaths, eventCityInfo } from './cityPages.js'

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
assert.ok(slugs.includes('toledo'), 'includes normalized uppercase city from events')

const dcAlias = findCityPage(events, 'dc', now)
assert.equal(dcAlias.city.slug, 'washington-dc')
assert.equal(dcAlias.redirect, 'washington-dc')

const chicago = findCityPage(events, 'chicago', now)
assert.equal(chicago.city.upcoming.length, 1)
assert.equal(chicago.redirect, '')

const cleveland = findCityPage(events, 'cleveland', now)
assert.equal(cleveland.city.past.length, 1)
assert.equal(cleveland.city.upcoming.length, 0)

const paths = citySitemapPaths(events, now)
assert.ok(paths.includes('/cities'))
assert.ok(paths.includes('/city/detroit'))
assert.ok(paths.includes('/city/washington-dc'))
assert.ok(paths.includes('/city/cleveland'))

console.log('cityPages.test.mjs: all passed')
