import assert from 'node:assert'
import { buildTabs } from './timelineTabs.js'
import { sortChronological, initialIndex } from './eventTime.js'
import { headingNeighbors } from './headingNav.js'

const now = new Date('2026-12-03T17:00:00Z') // Thu 12:00 PM Detroit
const E = (id, date, start = '22:00', end = '02:00') => ({ id, event_date: date, start_time: start, end_time: end, event_tz: 'America/Detroit' })
const ev = sortChronological([
  E('a', '2025-03-01'), E('b', '2026-08-14'), E('c', '2026-11-10'), E('d', '2026-11-27'), E('e', '2026-12-01'), E('f', '2026-12-02'),
  E('g', '2026-12-03', '10:00', '11:00'), E('h', '2026-12-03', '21:00'), E('i', '2026-12-04'), E('j', '2026-12-05'), E('k', '2026-12-06'),
  E('l', '2026-12-10'), E('m', '2026-12-12'), E('n', '2026-12-18'), E('o', '2027-02-05'), E('p', '2027-03-05'), E('q', '2027-08-02'), E('r', '2027-09-02'),
])
const tabs = buildTabs(ev, now)
const idx = (id) => ev.findIndex(e => e.id === id)
const n = (id) => headingNeighbors(tabs, idx(id))

// From the first heading, the left arrow is disabled; the right jumps to the next heading's first flyer.
const first = headingNeighbors(tabs, 0)
assert.equal(first.prev, null)
assert.ok(first.current)
assert.ok(first.next)
assert.equal(ev[first.next.first].id, ev[first.next.items[0]].id)

// From today (where the swiper opens), arrows jump a whole heading, not one flyer.
const home = initialIndex(ev, now)
assert.equal(ev[home].id, 'g')
const today = headingNeighbors(tabs, home)
assert.equal(today.current?.label, 'Today')
assert.equal(today.prev?.id, 'past-yesterday')
assert.equal(ev[today.prev.first].id, 'f')
assert.equal(today.next?.id, 'tonight')
assert.equal(ev[today.next.first].id, 'h')

// A mid-heading event still jumps to the first flyer of the neighbouring heading.
const sat = n('j')
assert.equal(sat.current?.id, 'saturday')
assert.equal(ev[sat.prev.first].id, 'i') // Tomorrow
assert.equal(ev[sat.next.first].id, 'k') // Sunday

// Last upcoming heading: right arrow is disabled.
const lastUpcoming = n('r')
assert.ok(lastUpcoming.current)
assert.equal(lastUpcoming.next, null)
assert.ok(lastUpcoming.prev)
assert.equal(typeof lastUpcoming.prev.first, 'number')

// When today/tonight are empty, a lone "Upcoming" tab is built but is never a neighbour you can jump to.
const quiet = sortChronological([E('p1', '2026-12-02'), E('u1', '2026-12-20')])
const qt = buildTabs(quiet, now)
assert.ok(qt.some(t => t.id === 'upcoming'))
const qPast = headingNeighbors(qt, 0)
const qUp = headingNeighbors(qt, 1)
assert.equal(qPast.current?.id, 'past-yesterday')
assert.equal(qPast.next?.id, 'month-2026-12')
assert.notEqual(qPast.next?.id, 'upcoming')
assert.equal(qUp.current?.id, 'month-2026-12')
assert.equal(qUp.next, null)
assert.notEqual(qUp.current?.id, 'upcoming')

console.log('headingNav.test.mjs ok')
