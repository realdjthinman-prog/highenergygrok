import assert from 'node:assert/strict'
import { customOf, cleanCustomMedia, customProblem, customStoryCards, jpegUrls, CUSTOM_KEY } from './socialCustom.js'
import { keepReserved, placementOf } from './socialStories.js'

const base = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/'
let n = 0
const ok = (name, fn) => { fn(); n++; console.log('ok', name) }

ok('customOf reads media and ignores other sets', () => {
  assert.equal(customOf({}), null)
  assert.equal(customOf(null), null)
  const c = customOf({ [CUSTOM_KEY]: { feed: [base + 'a.png', 'http://bad'], stories: [base + 's.png'], video: null } })
  assert.deepEqual(c.feed, [base + 'a.png'])
  assert.deepEqual(c.stories, [base + 's.png'])
  assert.equal(c.video, null)
})

ok('cleanCustomMedia only accepts site media and 1..10 images', () => {
  const m = cleanCustomMedia({ feed: [base + '1.png', base + '2.png'], stories: [base + 's1.png'] })
  assert.equal(m.feed.length, 2)
  assert.throws(() => cleanCustomMedia({ feed: ['https://example.com/x.jpg'] }), /media storage/)
  assert.throws(() => cleanCustomMedia({}), /at least one/)
  assert.throws(() => cleanCustomMedia({ feed: Array.from({ length: 11 }, (_, i) => base + i + '.jpg') }), /At most 10/)
})

ok('customProblem checks placement', () => {
  assert.match(customProblem({ feed: [], stories: [base + 's'], video: null }, 'both'), /feed image/)
  assert.match(customProblem({ feed: [base + 'f'], stories: [], video: null }, 'both'), /story image/)
  assert.equal(customProblem({ feed: [base + 'f'], stories: [base + 's'], video: null }, 'both'), null)
  assert.equal(customProblem({ feed: [], stories: [base + 's'], video: null }, 'stories'), null)
})

ok('story cards are unique per frame even for repeated images', () => {
  const cards = customStoryCards([base + 's.png', base + 's.png'])
  assert.equal(cards.length, 2)
  assert.notEqual(cards[0].id, cards[1].id)
})

ok('keepReserved keeps the custom media when an edit replaces the filter', () => {
  const stored = { _he_custom: { feed: [base + 'f'] }, _he_placement: 'both' }
  const next = keepReserved(stored, { cities: [] })
  assert.deepEqual(next._he_custom, stored._he_custom)
  assert.equal(placementOf(next), 'both')
})

const jpeg = await jpegUrls([base + 'already.jpg'], { fetch: async () => { throw new Error('should not fetch') } })
assert.deepEqual(jpeg, [base + 'already.jpg'])
n++
console.log('ok jpeg urls pass through')
console.log(n + ' passed')
