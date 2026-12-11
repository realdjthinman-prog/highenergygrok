import assert from 'node:assert/strict'
import { relatedRails, weekendWindow, rangeLabel, WINDOW_DAYS } from './related.js'

assert.equal(WINDOW_DAYS, 14)
assert.deepEqual(weekendWindow('2026-12-12'), ['2026-12-11', '2026-12-13']) // Sat
assert.deepEqual(weekendWindow('2026-12-11'), ['2026-12-11', '2026-12-13']) // Fri
assert.deepEqual(weekendWindow('2026-12-13'), ['2026-12-11', '2026-12-13']) // Sun
assert.deepEqual(weekendWindow('2026-12-16'), ['2026-12-16', '2026-12-19']) // Wed: that day + 3
assert.equal(rangeLabel('2026-12-11', '2026-12-13'), 'Dec 11 – 13')
assert.equal(rangeLabel('2026-12-30', '2027-01-01'), 'Dec 30 – Jan 1')

const ev = { id: 'a', title: 'Best', venue: 'Club Caribbean', venue_id: 'v1', promoter: 'High Energy Sound', event_date: '2026-12-12' }
const list = [
  ev,
  { id: 'b', venue: 'CLUB CARIBBEAN', event_date: '2026-12-13' },                     // same venue (name)
  { id: 'c', venue: 'Elsewhere', venue_id: 'v1', event_date: '2026-12-20' },          // same venue (id)
  { id: 'd', venue: 'Club Caribbean', event_date: '2027-01-16' },                     // same venue but > 14 days: out
  { id: 'e', venue: 'Norwood', promoter: 'High Energy Sound', event_date: '2026-12-26' }, // promoter
  { id: 'f', venue: 'Norwood', event_date: '2026-12-11' },                            // same weekend
  { id: 'g', venue: 'Other', event_date: '2026-12-01' },                              // in window, no reason: out
  { id: 'h', venue: 'Club Caribbean', event_date: '2026-11-28' },                     // 14 days back: in
  { id: 'i', venue: 'Club Caribbean', event_date: '2026-11-27' },                     // 15 days back: out
]
const rails = relatedRails(list, ev)
assert.deepEqual(rails.map(r => r.key), ['venue', 'promoter', 'weekend'])
assert.deepEqual(rails[0].items.map(e => e.id), ['h', 'b', 'c'])
assert.equal(rails[0].label, 'Club Caribbean')
assert.deepEqual(rails[1].items.map(e => e.id), ['e'])
assert.deepEqual(rails[2].items.map(e => e.id), ['f'])
assert.equal(rails[2].label, 'Dec 11 – 13')
// empty rails are hidden; no date -> nothing
assert.deepEqual(relatedRails([ev], ev), [])
assert.deepEqual(relatedRails(list, { id: 'x' }), [])
assert.equal(relatedRails(list, ev, { max: 1 })[0].items.length, 1)
console.log('related ok')
