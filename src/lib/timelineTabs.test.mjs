import assert from 'node:assert'
import { buildTabs, tabForIndex, formatTabDateRange } from './timelineTabs.js'
import { sortChronological, initialIndex } from './eventTime.js'

const now = new Date('2026-12-03T17:00:00Z') // Thu 12:00 PM Detroit
const E = (id, date, start = '22:00', end = '02:00') => ({ id, event_date: date, start_time: start, end_time: end, event_tz: 'America/Detroit' })
const ev = sortChronological([
  E('a', '2025-03-01'), E('b', '2026-08-14'), E('c', '2026-11-10'), E('d', '2026-11-27'), E('e', '2026-12-01'), E('f', '2026-12-02'),
  E('g', '2026-12-03', '10:00', '11:00'), E('h', '2026-12-03', '21:00'), E('i', '2026-12-04'), E('j', '2026-12-05'), E('k', '2026-12-06'),
  E('l', '2026-12-10'), E('m', '2026-12-12'), E('n', '2026-12-18'), E('o', '2027-02-05'), E('p', '2027-03-05'), E('q', '2027-08-02'), E('r', '2027-09-02'),
])
const ids = (t) => t.items.map(i => ev[i].id).join('')
const tabs = buildTabs(ev, now)
const by = Object.fromEntries(tabs.map(t => [t.id, t]))

assert.deepEqual(tabs.map(t => t.section).filter((s, i, a) => a.indexOf(s) === i), ['then', 'now'], 'then tabs come before now tabs')
assert.equal(by['past-yesterday'].label, 'Yesterday'); assert.equal(ids(by['past-yesterday']), 'f')
assert.equal(ids(by['past-last-weekend']), 'd')
assert.equal(ids(by['past-earlier']), 'e')
assert.equal(ids(by.today), 'g', 'date only: an event stays "today" until midnight Detroit, even after its end time')
assert.equal(ids(by.tonight), 'h')
assert.equal(ids(by.tomorrow), 'i'); assert.equal(ids(by.saturday), 'j'); assert.equal(ids(by.sunday), 'k')
assert.equal(ids(by['next-week']), 'l'); assert.equal(ids(by['next-weekend']), 'm')
assert.equal(by['week-0'].label, 'Dec 18')
assert.equal(by['month-2027-02'].label, 'February 2027')
assert.equal(ids(by.more), 'qr', 'only two month tabs, the rest fold into More')
// "Then" ends where the swiper opens
const home = initialIndex(ev, now)
assert.equal(ev[home].id, 'g')
assert.ok(tabs.filter(t => t.section === 'then').every(t => t.items.every(i => i < home)))
assert.ok(tabs.filter(t => t.section === 'now').every(t => t.items.every(i => i >= home)))
// highlight follows the visible event
assert.equal(tabForIndex(tabs, ev.findIndex(e => e.id === 'i')), 'tomorrow')
assert.equal(tabForIndex(tabs, ev.findIndex(e => e.id === 'f')), 'past-yesterday')
// every event but none duplicated within a section; old months cap
const many = sortChronological(Array.from({ length: 12 }, (_, i) => E('x' + i, `2025-${String(i + 1).padStart(2, '0')}-10`)))
const mt = buildTabs(many, now)
assert.equal(mt.filter(t => t.id.startsWith('past-month')).length, 6)
assert.equal(mt[0].id, 'past-older'); assert.equal(mt[0].count, 6)
// no tonight/today -> lone "Upcoming" tab, not used for highlighting
const quiet = sortChronological([E('p1', '2026-12-02'), E('u1', '2026-12-20')])
assert.equal(buildTabs(quiet, now).find(t => t.id === 'upcoming').count, 1)
assert.equal(formatTabDateRange(['2026-12-28', '2027-01-03']), 'Dec 28 – Jan 3')
assert.equal(formatTabDateRange(['2026-12-14', '2026-12-20']), 'Dec 14–20')
assert.equal(formatTabDateRange(['2026-12-14']), 'Dec 14')
// same-day events sort by start time
assert.deepEqual(sortChronological([E('late', '2026-12-04', '23:00'), E('early', '2026-12-04', '18:00')]).map(e => e.id), ['early', 'late'])
console.log('timelineTabs ok')
