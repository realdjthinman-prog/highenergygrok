import assert from 'node:assert/strict'
import { chipRange, matchesChip, DATE_CHIPS } from './searchDates.js'

const at = (iso) => new Date(iso) // Detroit is UTC-5 in December
const ev = (event_date, extra = {}) => ({ id: event_date, event_date, ...extra })

assert.deepEqual(DATE_CHIPS.map(c => c.label), ['Tonight', 'This weekend', 'This week', 'Next week'])

// Wed 2026-12-09, noon in Detroit
const wed = at('2026-12-09T17:00:00Z')
assert.deepEqual(chipRange('tonight', wed), { from: '2026-12-09', to: '2026-12-09' })
assert.deepEqual(chipRange('weekend', wed), { from: '2026-12-11', to: '2026-12-13' })
assert.deepEqual(chipRange('week', wed), { from: '2026-12-07', to: '2026-12-13' })
assert.deepEqual(chipRange('nextweek', wed), { from: '2026-12-14', to: '2026-12-20' })
assert.equal(chipRange('nope', wed), null)
assert.equal(matchesChip(ev('2026-12-01'), 'nope', wed), true, 'unknown chip filters nothing')

// Already the weekend: Sat and Sun both give the current weekend; Mon moves to the next one
assert.deepEqual(chipRange('weekend', at('2026-12-12T19:00:00Z')), { from: '2026-12-11', to: '2026-12-13' })
assert.deepEqual(chipRange('weekend', at('2026-12-13T23:30:00Z')), { from: '2026-12-11', to: '2026-12-13' })
assert.deepEqual(chipRange('weekend', at('2026-12-14T17:00:00Z')), { from: '2026-12-18', to: '2026-12-20' })
// Sunday is the last day of the week; Monday starts the next
assert.deepEqual(chipRange('week', at('2026-12-13T17:00:00Z')), { from: '2026-12-07', to: '2026-12-13' })
assert.deepEqual(chipRange('week', at('2026-12-14T17:00:00Z')), { from: '2026-12-14', to: '2026-12-20' })

// Detroit date, not UTC: 9 PM Wed in Detroit is already Thu in UTC
assert.deepEqual(chipRange('tonight', at('2026-12-10T02:00:00Z')), { from: '2026-12-09', to: '2026-12-09' })

// Filtering
assert.equal(matchesChip(ev('2026-12-09'), 'tonight', wed), true)
assert.equal(matchesChip(ev('2026-12-10'), 'tonight', wed), false)
assert.equal(matchesChip(ev('2026-12-12T00:00:00.000Z'), 'weekend', wed), true, 'ISO date strings use the calendar date')
assert.equal(matchesChip(ev('2026-12-10'), 'weekend', wed), false)
assert.equal(matchesChip(ev('2026-12-10'), 'week', wed), true)
assert.equal(matchesChip(ev('2026-12-14'), 'week', wed), false)
assert.equal(matchesChip(ev('2026-12-14'), 'nextweek', wed), true)
assert.equal(matchesChip(ev('2026-12-21'), 'nextweek', wed), false)
// A multi-date event counts on each of its days
const fest = ev('2026-12-10', { end_date: '2026-12-12' })
assert.equal(matchesChip(fest, 'weekend', wed), true)
assert.equal(matchesChip(fest, 'tonight', wed), false)
assert.equal(matchesChip(ev('2026-12-01', { end_date: '2026-12-31' }), 'tonight', wed), true, 'a long run is on tonight')

// After midnight (3 AM Thu): last night's late event still counts as tonight; an early-evening one does not; after 6 AM neither
const threeAm = at('2026-12-10T08:00:00Z')
const late = ev('2026-12-09', { start_time: '10:00 PM', end_time: '4:00 AM' })
const early = ev('2026-12-09', { start_time: '6:00 PM', end_time: '11:00 PM' })
assert.equal(matchesChip(late, 'tonight', threeAm), true)
assert.equal(matchesChip(early, 'tonight', threeAm), false)
assert.equal(matchesChip(ev('2026-12-10'), 'tonight', threeAm), true)
assert.equal(matchesChip(late, 'tonight', at('2026-12-10T12:00:00Z')), false, '7 AM: last night is over')
assert.equal(matchesChip(late, 'tonight', at('2026-12-10T10:59:00Z')), true, '5:59 AM is still tonight')

console.log('searchDates tests passed')
