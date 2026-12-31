import { openingIndex } from './featured.js'
import assert from 'node:assert/strict'
import { orderOwnerNye } from './ownerPriority.js'
import { buildCategoryLandingRows } from './categoryLanding.js'
import { buildRows } from './feedRows.js'
import { groupFeed } from './feedGroups.js'

const ID = '552742ab-024b-4184-9423-0a79ceb35ddf'
const now = new Date('2026-12-31T12:34:00-05:00')
const today = '2026-12-31'
const ev = (id, overrides = {}) => ({
  id, title: 'NYE ' + id, event_date: today, start_time: '20:00',
  venue: 'Club Caribbean', venue_address: '15331 Fenkell Ave, Detroit, MI',
  status: 'active', occasions: ['new-years-eve'], genres: ['dancehall'], ...overrides,
})
const ball = ev(ID, { title: "New Year's Eve Ball Called Boss fi every Boss", start_time: '21:30', is_featured: false })
const past = ev('past', { event_date: '2026-12-26' })
const events = Object.freeze([
  past, ev('a'), ev('b'), ball, ev('c'),
  ev('saturday', { title: 'Saturday party', event_date: '2027-01-02', occasions: [] }),
  ev('chicago', { title: 'NYE Chicago', start_time: '19:00', venue: 'Chicago Hall', venue_address: '2239 S Michigan Ave, Chicago, IL', genres: [] }),
])
const ids = list => list.map(e => e.id)
const detroit = ['a', 'b', ID, 'c', 'saturday']
const expected = [ID, 'a', 'b', 'c', 'saturday']

let rows = buildCategoryLandingRows({ events, now, today, city: 'Detroit' })
for (const id of ['weekend', 'holiday-nye', 'dancehall', 'venue']) {
  const row = rows.find(r => r.id === id)
  assert.ok(row, id)
  assert.equal(row.upcoming[0].id, ID, id + ' starts with the NYE Ball')
}
let weekend = rows.find(r => r.id === 'weekend')
assert.deepEqual(ids(weekend.past), ['past'])
assert.deepEqual(ids(weekend.upcoming), expected)
assert.equal([...weekend.past, ...weekend.upcoming][weekend.focusIndex].id, ID)
assert.equal(rows.find(r => r.id === 'venue').venues[0].upcoming[0].id, ID)

const trending = [{ event_id: 'a', score: 3 }, { event_id: ID, score: 2 }, { event_id: 'b', score: 1 }]
rows = buildCategoryLandingRows({ events, now, today, city: 'Detroit', trending })
assert.deepEqual(ids(rows.find(r => r.id === 'trending').upcoming).slice(0, 3), [ID, 'a', 'b'])

const chicago = buildCategoryLandingRows({ events, now, today, city: 'Chicago' })
assert.deepEqual(ids(chicago[0].upcoming), ['chicago'])

const earlier = ev('earlier', { title: 'Thursday afternoon', event_date: '2026-12-30', occasions: [] })
const dayBefore = new Date('2026-12-30T12:00:00-05:00')
assert.deepEqual(ids(orderOwnerNye([past, earlier, events[1], ball], dayBefore)), ['past', 'earlier', ID, 'a'])
const untouched = [events[1], events[2]]
assert.equal(orderOwnerNye(untouched, now), untouched)

const desktop = groupFeed(events, now).sections
assert.deepEqual(ids(desktop.find(s => s.id === 'today').events), [ID, 'a', 'b', 'c', 'chicago'])
// Earlier parties are already live before the NYE Ball starts; the Ball still leads the desktop NYE events.
const evening = new Date('2026-12-31T20:30:00-05:00')
const eveningDesktop = groupFeed(events, evening).sections
assert.equal(eveningDesktop[0].events[0].id, ID)
assert.equal(eveningDesktop.flatMap(s => s.events).filter(e => e.id === ID).length, 1)

const meta = { on: true, genres: [], themes: [], types: [] }
const occasions = [{ slug: 'new-years-eve', label: "New Year's Eve", d_from: today, d_to: today }]
const many = [...Array.from({ length: 14 }, (_, i) => ev('many-' + i)), ball]
const feed = buildRows({ events: many, now, today, meta, occasions })
assert.equal(feed.find(r => r.kind === 'occasion').events[0].id, ID)
assert.equal(feed.find(r => r.kind === 'occasion').events.length, 12)
assert.equal(buildCategoryLandingRows({ events: many, now, today }).find(r => r.id === 'holiday-nye').upcoming[0].id, ID)

// Priority never makes a hidden, cancelled or past event public, and adds no Featured badge.
for (const hidden of [{ ...ball, venue: '', venue_address: '' }, { ...ball, status: 'cancelled' }, { ...ball, hidden_by_reports: true }]) {
  const r = buildCategoryLandingRows({ events: [...detroit.slice(0, 2).map(id => ev(id)), hidden, ev('c'), ev('d')], now, today })
  assert.ok(r.every(row => row.upcoming.every(e => e.id !== ID)))
}
const after = groupFeed(events, new Date('2027-01-01T12:00:00-05:00'))
assert.ok(after.past.some(e => e.id === ID))
assert.ok(after.sections.every(s => s.events.every(e => e.id !== ID)))
assert.equal(ball.is_featured, false)
assert.deepEqual(ids(events), ['past', ...detroit, 'chicago'])
console.log('ownerPriority tests passed')

const eveningList = orderOwnerNye(events.filter(e => e !== past), evening)
assert.equal(eveningList[openingIndex(eveningList, { now: evening })].id, ID)
assert.equal(eveningList[openingIndex(eveningList, { now: evening, focusId: 'a' })].id, 'a')
assert.equal(eveningDesktop[0].label, 'Today')
