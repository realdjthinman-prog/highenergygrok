import assert from 'node:assert/strict'
import { genresOf } from './genres.js'
import { categoryPages, categoryEvents, categoryItem, landingPaths, genrePages } from './landing.js'
import { categoryPageHtml } from './seoLanding.js'
import { loadPublicEvents, loadCategoryMeta } from './seoData.js'

// genresOf: the column wins when present (even empty), keywords otherwise; column-only genres never come from keywords
assert.deepEqual(genresOf({ title: 'Dancehall night', genres: ['afrobeats'] }).map(g => g.slug), ['afrobeats'])
assert.deepEqual(genresOf({ title: 'Dancehall night', genres: [] }), [])
assert.deepEqual(genresOf({ title: 'Dancehall night' }).map(g => g.slug), ['dancehall'])
assert.deepEqual(genresOf({ title: 'Hip hop & R&B old school' }), [], 'no keyword guessing for column-only genres')
assert.deepEqual(genresOf({ genres: ['rnb', 'nope', 'hip-hop'] }).map(g => g.name), ['R&B', 'Hip-Hop'])

const META = { types: [{ slug: 'party', label: 'Party' }, { slug: 'brunch', label: 'Brunch' }], occasions: [{ slug: 'christmas', label: 'Christmas' }, { slug: 'easter', label: 'Easter' }] }
const ev = (i, x) => ({ id: 'e' + i, title: 'E' + i, event_date: '2026-12-' + String(10 + i).padStart(2, '0'), ...x })
const evs = [ev(1, { occasions: ['christmas'], category: 'nightlife' }), ev(2, { occasions: ['christmas'], category: 'brunch' }), ev(3, { occasions: ['christmas'], category: 'party' }), ev(4, { category: 'brunch' })]
assert.equal(categoryEvents(evs, 'occasion', 'christmas').length, 3)
assert.equal(categoryEvents(evs, 'type', 'party').length, 2, 'legacy nightlife counts as party')
assert.deepEqual(categoryPages(evs, META, 'occasion').map(p => p.path), ['/occasion/christmas'])
assert.deepEqual(categoryPages(evs, META, 'type').map(p => p.path), [], 'under 3 events = not in the sitemap')
assert.equal(categoryItem(META, 'occasion', 'CHRISTMAS').slug, 'christmas')
assert.equal(categoryItem(null, 'occasion', 'christmas'), null)
assert.ok(landingPaths(evs, [], META).includes('/occasion/christmas'))
assert.ok(!landingPaths(evs, []).some(p => p.startsWith('/occasion/')), 'before the SQL: no category paths')
const html = categoryPageHtml('occasion', META.occasions[0], evs, { now: new Date('2026-12-01T12:00:00Z') })
assert.ok(html.includes('Christmas in Detroit') && html.includes('/occasion/christmas'))

// seoData: tries the category columns first, falls back to today's select, then skips them for a while
const calls = []
const fakeFetch = async (url) => {
  calls.push(url)
  if (url.includes('genres')) return { ok: false, status: 400, json: async () => ({}) }
  if (url.includes('event_types') || url.includes('event_occasions')) return { ok: false, status: 404, json: async () => ({}) }
  return { ok: true, status: 200, json: async () => [{ id: 'x' }] }
}
assert.deepEqual(await loadPublicEvents({ fetchImpl: fakeFetch }), [{ id: 'x' }])
assert.equal(calls.length, 2)
assert.ok(calls[0].includes('genres') && !calls[1].includes('genres'))
calls.length = 0
await loadPublicEvents({ fetchImpl: fakeFetch })
assert.equal(calls.length, 1, 'remembers the columns are missing')
assert.equal(await loadCategoryMeta({ fetchImpl: fakeFetch }), null)
console.log('src/lib/categoryPages: ok')
