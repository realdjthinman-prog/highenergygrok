import assert from 'node:assert/strict'
import { readFilter, hasFilter, matchesFilter, toggleFilter, clearFilter, chipOptions, filterLabel, filterKey, EMPTY_FILTER } from './categoryFilter.js'
import { OFF_META, EVENT_TYPES, BASE_GENRES } from './categories.js'

const META = { on: true, types: EVENT_TYPES, genres: BASE_GENRES,
  occasions: [{ slug: 'christmas', label: 'Christmas' }, { slug: 'new-years-eve', label: "New Year's Eve" }],
  themes: [{ slug: 'ugly-sweater', label: 'Ugly Sweater' }, { slug: 'all-white', label: 'All White' }] }
const T = '2026-12-17'
const ev = (id, d, extra = {}) => ({ id, event_date: d, category: 'party', genres: [], occasions: [], themes: [], ...extra })
const EVS = [
  ev('a', '2026-12-19', { genres: ['dancehall', 'reggae'], occasions: ['christmas'], themes: ['ugly-sweater'] }),
  ev('b', '2026-12-31', { genres: ['afrobeats'], occasions: ['new-years-eve'], category: 'nightlife' }),
  ev('c', '2026-12-20', { genres: ['dancehall'], category: 'brunch' }),
  ev('old', '2026-11-01', { genres: ['soca'], themes: ['all-white'] }),
  ev('x', '2026-12-22', { genres: ['amapiano'], status: 'cancelled' }),
]

// URL parsing is strict and safe
assert.deepEqual(readFilter(new URLSearchParams('g=Dancehall&o=christmas&th=<x>&t=')), { g: 'dancehall', t: '', o: 'christmas', th: 'x' })
assert.equal(hasFilter(EMPTY_FILTER), false)
assert.equal(hasFilter(readFilter(new URLSearchParams('t=brunch'))), true)
assert.equal(filterKey(EMPTY_FILTER), '')

// matching: all set kinds must match; legacy category values normalise
assert.equal(matchesFilter(EVS[0], { ...EMPTY_FILTER, g: 'dancehall', o: 'christmas' }), true)
assert.equal(matchesFilter(EVS[0], { ...EMPTY_FILTER, g: 'afrobeats' }), false)
assert.equal(matchesFilter(EVS[1], { ...EMPTY_FILTER, t: 'party' }), true, 'nightlife counts as party')
assert.equal(matchesFilter({ id: 'n', category: 'party' }, { ...EMPTY_FILTER, g: 'dancehall' }), false, 'no genres column = no match')
assert.equal(matchesFilter({ id: 'n' }, EMPTY_FILTER), true)

// toggle keeps other params, drops focus, second tap clears
let p = toggleFilter(new URLSearchParams('focus=abc&x=1'), 'g', 'dancehall')
assert.equal(p.toString(), 'x=1&g=dancehall')
p = toggleFilter(p, 'g', 'reggae'); assert.equal(p.get('g'), 'reggae')
p = toggleFilter(p, 'g', 'reggae'); assert.equal(p.get('g'), null)
assert.equal(toggleFilter(p, 'zz', 'a').get('zz'), null)
assert.equal(clearFilter(new URLSearchParams('g=a&o=b&t=c&th=d&x=1')).toString(), 'x=1')

// chips: none when the SQL is off or nothing is tagged
assert.deepEqual(chipOptions(EVS, OFF_META, T), [])
assert.deepEqual(chipOptions([ev('p', '2026-12-19')], META, T), [])
const opts = chipOptions(EVS, META, T)
const ids = opts.map(o => o.key + ':' + o.slug)
assert.deepEqual(ids.slice(0, 2), ['o:christmas', 'o:new-years-eve'], 'holidays first')
assert.ok(ids.includes('g:dancehall') && ids.includes('g:afrobeats') && ids.includes('g:reggae'))
assert.ok(!ids.includes('g:soca'), 'past events do not count')
assert.ok(!ids.includes('g:amapiano'), 'cancelled events do not count')
assert.ok(!ids.includes('th:all-white'))
assert.equal(opts.find(o => o.slug === 'dancehall').count, 2)
assert.ok(ids.includes('t:party') && ids.includes('t:brunch'), 'two types = type chips')
assert.ok(ids.indexOf('g:dancehall') < ids.indexOf('t:party') && ids.indexOf('t:party') < ids.indexOf('th:ugly-sweater'))
// a set chip always shows, even with no upcoming events
const set = chipOptions(EVS, META, T, { ...EMPTY_FILTER, g: 'soca' })
assert.ok(set.find(o => o.slug === 'soca' && o.on && o.count === 0))
// one type only -> no type chips
assert.ok(!chipOptions([EVS[0]], META, T).some(o => o.key === 't'))

assert.equal(filterLabel({ ...EMPTY_FILTER, g: 'rnb', o: 'christmas' }, META), 'Christmas · R&B')
assert.equal(filterLabel(EMPTY_FILTER, META), '')
console.log('src/lib/categoryFilter: ok')
