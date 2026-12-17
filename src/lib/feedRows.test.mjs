import assert from 'node:assert/strict'
import { buildRows, occasionGroups, mergedLabel, prefGenres, MAX_ROWS, MAX_CARDS } from './feedRows.js'
import { OFF_META, EVENT_TYPES, BASE_GENRES } from './categories.js'

const META = { on: true, types: EVENT_TYPES, genres: BASE_GENRES, occasions: [], themes: [{ slug: 'all-white', label: 'All White' }, { slug: 'birthday', label: 'Birthday Bash' }] }
const NOW = new Date('2026-12-17T17:00:00Z'), TODAY = '2026-12-17'
const OCC = [{ slug: 'christmas', label: 'Christmas', d_from: '2026-12-25', d_to: '2026-12-25' }, { slug: 'new-years-eve', label: "New Year's Eve", d_from: '2026-12-31', d_to: '2027-01-01' }]
let n = 0
const ev = (d, x = {}) => ({ id: 'e' + (++n), title: 'E' + n, event_date: d, start_time: '21:00', end_time: '23:00', category: 'party', genres: [], occasions: [], themes: [], ...x })

assert.equal(mergedLabel(['Christmas', "New Year's Eve"]), "Christmas & New Year's")
assert.equal(mergedLabel(['Easter']), 'Easter')

// small feed (7 events like prod today): merged holiday row + Trending only
n = 0
const small = [ev('2026-12-18', { occasions: ['christmas'] }), ev('2026-12-19', { occasions: ['christmas'], genres: ['dancehall'] }), ev('2026-12-25', { occasions: ['christmas'] }),
  ev('2026-12-31', { occasions: ['new-years-eve'] }), ev('2027-01-07', { genres: ['afrobeats', 'dancehall'] }), ev('2027-01-16', { themes: ['birthday'] }), ev('2026-11-01', { occasions: ['christmas'] })]
const TR = [{ event_id: 'e5', rank: 1 }, { event_id: 'e2', rank: 2 }, { event_id: 'e4', rank: 3 }, { event_id: 'e7', rank: 4 }]
let rows = buildRows({ events: small, now: NOW, today: TODAY, meta: META, occasions: OCC, trending: TR, signedIn: true })
assert.deepEqual(rows.map(r => r.label), ["Christmas & New Year's", 'Trending'])
assert.deepEqual(rows[0].events.map(e => e.id), ['e1', 'e2', 'e3', 'e4'], 'past events excluded, date order')
assert.deepEqual(rows[1].events.map(e => e.id), ['e5', 'e2', 'e4'], 'rank order, past dropped')
assert.equal(rows[0].href, '/occasion/christmas')
// off / errors
assert.deepEqual(buildRows({ events: small, now: NOW, today: TODAY, meta: OFF_META, occasions: OCC, trending: TR }), [])
assert.deepEqual(buildRows({ events: small, now: NOW, today: TODAY, meta: META }).map(r => r.kind), [], 'no rpc data = no rows')
// thin trending hides
assert.equal(buildRows({ events: small, now: NOW, today: TODAY, meta: META, trending: TR.slice(0, 2) }).length, 0)

// a well-stocked holiday does not merge
const g = occasionGroups(OCC, s => (s === 'christmas' ? 5 : 4))
assert.equal(g.length, 2)
assert.equal(occasionGroups(OCC, s => (s === 'christmas' ? 5 : 1)).length, 1)

// spotlight: one holiday event within 7 days
n = 0
rows = buildRows({ events: [ev('2026-12-20', { occasions: ['christmas'] })], now: NOW, today: TODAY, meta: META, occasions: [OCC[0]] })
assert.equal(rows[0].kind, 'spotlight')
rows = buildRows({ events: [ev('2027-01-20', { occasions: ['christmas'] })], now: NOW, today: TODAY, meta: META, occasions: [OCC[0]] })
assert.equal(rows.length, 0, 'far-off single = no spotlight')

// big feed: caps, ordering, 2-rows-per-event, signed in/out
n = 0
const big = []
for (let i = 0; i < 30; i++) big.push(ev('2027-01-' + String(1 + (i % 28)).padStart(2, '0'), { genres: [i % 2 ? 'dancehall' : 'afrobeats'], themes: i % 3 ? [] : ['all-white'], category: i % 4 ? 'party' : 'brunch', occasions: i < 3 ? ['christmas'] : [] }))
const TRB = big.slice(0, 15).map((e, i) => ({ event_id: e.id, rank: i + 1 }))
rows = buildRows({ events: big, now: NOW, today: TODAY, meta: META, occasions: OCC, trending: TRB, signedIn: true, prefs: ['dancehall'] })
assert.ok(rows.length <= MAX_ROWS)
assert.deepEqual(rows.map(r => r.kind), ['occasion', 'trending', 'genre', 'genre', 'theme'])
assert.ok(rows[2].label.startsWith('For you · Dancehall'))
assert.ok(rows.every(r => r.events.length <= MAX_CARDS))
const uses = {}; for (const r of rows) for (const e of r.events) uses[e.id] = (uses[e.id] || 0) + 1
assert.ok(Object.values(uses).every(v => v <= 2), 'an event shows in at most 2 rows')
const out = buildRows({ events: big, now: NOW, today: TODAY, meta: META, occasions: OCC, trending: TRB, signedIn: false })
assert.deepEqual(out.map(r => r.kind), ['occasion', 'trending', 'genre'])
// prefs from saved events
assert.deepEqual(prefGenres(big, new Set([big[1].id, big[3].id, big[0].id])), ['dancehall', 'afrobeats'])
console.log('src/lib/feedRows: ok')
