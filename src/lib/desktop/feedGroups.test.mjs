import assert from 'node:assert/strict'
import { groupFeed } from '../feedGroups.js'

// Tuesday Dec 15 2026, 12:00 in Detroit.
const now = new Date('2026-12-15T17:00:00Z')
const e = (id, date, extra = {}) => ({ id, event_date: date, start_time: '21:00', ...extra })
const ids = (s) => s.events.map(x => x.id)

const { sections, past } = groupFeed([
  e('old1', '2026-11-01'), e('old2', '2026-12-14'),
  e('today', '2026-12-15'),
  e('tomorrow', '2026-12-16'),
  e('week', '2026-12-19'),
  e('next', '2026-12-24'),
  e('jan', '2027-01-07'), e('jan2', '2027-01-20'),
  e('later', '2027-03-05'),
  e('y2', '2028-02-01'),
], now)

assert.deepEqual(sections.map(s => s.label), ['Today', 'Tomorrow', 'This week', 'Next week', 'January 2027', 'March 2027', 'February 2028'])
assert.deepEqual(ids(sections.find(s => s.id === 'm2027-01')), ['jan', 'jan2'])
assert.deepEqual(past.map(x => x.id), ['old2', 'old1'], 'past is most recent first')

// Today's event that already started is "Happening now" and comes first.
const live = groupFeed([e('a', '2026-12-15', { start_time: '08:00' }), e('b', '2026-12-16')], now)
assert.equal(live.sections[0].label, 'Happening now')
assert.deepEqual(ids(live.sections[0]), ['a'])

// Empty and missing input.
assert.deepEqual(groupFeed([], now), { sections: [], past: [] })
assert.deepEqual(groupFeed(null, now), { sections: [], past: [] })
console.log('feedGroups ok')
