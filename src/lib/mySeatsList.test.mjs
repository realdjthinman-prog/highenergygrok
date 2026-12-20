// Run with: node src/lib/mySeatsList.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
import { seatStart, sortByDate, bucketOf, filterSeats, splitNextUp, isActive } from './mySeatsList.js'

const seat = (id, date, time, status = 'paid', over = {}) => ({ seat_id: id, status, seat_no: 1, event: { id: `ev-${id}`, event_date: date, start_time: time }, ...over })

// --- sort ---
const a = seat('a', '2026-12-19', '21:00')
const b = seat('b', '2026-12-12', '21:00')
const c = seat('c', '2026-12-12', null)          // no start time -> end of Dec 12, after b
const d = seat('d', '2026-12-13', '15:00')
const e = seat('e', '2027-01-16', '22:00')
assert.deepEqual(sortByDate([a, e, c, d, b]).map(s => s.seat_id), ['b', 'c', 'd', 'a', 'e'])
assert.ok(seatStart(c) > seatStart(b))
assert.ok(seatStart(c) < seatStart(d))
// ISO event_date with time part still reads the day
assert.equal(seatStart(seat('x', '2026-12-12T00:00:00+00:00', '21:00')), seatStart(b))
// no date sorts last
assert.equal(sortByDate([{ seat_id: 'n', event: {} }, b]).at(-1).seat_id, 'n')
// same event: seat_no order kept
const s1 = seat('s1', '2026-12-12', '21:00', 'paid', { seat_no: 1 })
const s2 = seat('s2', '2026-12-12', '21:00', 'reserved', { seat_no: 2 })
assert.deepEqual(sortByDate([s2, s1]).map(s => s.seat_id), ['s1', 's2'])
// input not mutated
const orig = [a, b]; sortByDate(orig); assert.deepEqual(orig.map(s => s.seat_id), ['a', 'b'])

// --- buckets ---
assert.equal(bucketOf({ status: 'paid' }), 'paid')
assert.equal(bucketOf({ status: 'free' }), 'paid')
assert.equal(bucketOf({ status: 'comp' }), 'paid')
assert.equal(bucketOf({ status: 'reserved' }), 'reserved')
assert.equal(bucketOf({ status: 'pending' }), 'reserved')
assert.equal(bucketOf({ status: 'refunded' }), 'other')
assert.equal(bucketOf({ status: 'void' }), 'other')
assert.equal(bucketOf({ status: 'paid', transfer: { state: 'sent' } }), 'other')
const mix = [{ status: 'paid', id: 1 }, { status: 'reserved', id: 2 }, { status: 'free', id: 3 }, { status: 'pending', id: 4 }, { status: 'comp', id: 5 }, { status: 'refunded', id: 6 }]
assert.deepEqual(filterSeats(mix, 'paid').map(s => s.id), [1, 3, 5])
assert.deepEqual(filterSeats(mix, 'reserved').map(s => s.id), [2, 4])
assert.deepEqual(filterSeats(mix, 'all').map(s => s.id), [1, 2, 3, 4, 5, 6])

// --- next up ---
const r1 = splitNextUp([a, e, c, d, b])
assert.equal(r1.next.seat_id, 'b')
assert.deepEqual(r1.rest.map(s => s.seat_id), ['c', 'd', 'a', 'e'])
// a refunded / cancelled earliest ticket is skipped
const ref = seat('ref', '2026-12-11', '20:00', 'refunded')
const can = seat('can', '2026-12-10', '20:00', 'paid', { event: { event_date: '2026-12-10', start_time: '20:00', status: 'cancelled' } })
assert.equal(isActive(ref), false); assert.equal(isActive(can), false)
const r2 = splitNextUp([b, ref, can, a])
assert.equal(r2.next.seat_id, 'b')
assert.deepEqual(r2.rest.map(s => s.seat_id), ['can', 'ref', 'a'])
// reserved can be next up
assert.equal(splitNextUp([a, seat('res', '2026-12-12', null, 'reserved')]).next.seat_id, 'res')
// nothing active -> no next, all listed
assert.equal(splitNextUp([ref]).next, null)
assert.deepEqual(splitNextUp([]), { next: null, rest: [] })
// one ticket
assert.deepEqual(splitNextUp([a]), { next: a, rest: [] })
console.log('mySeatsList: ok')

// --- groupByEvent (unified My Tickets + DJ batches) ---
{
  const { groupByEvent } = await import('./mySeatsList.js')
  const ev1 = { id: 'ev-1', title: 'NYE Ball', event_date: '2026-12-31', start_time: '21:00', venue: 'Marble Bar' }
  const ev2 = { id: 'ev-2', title: 'Afro Night', event_date: '2026-12-26', start_time: '22:00', venue: 'Spot Lite' }
  const sA = { seat_id: 's-a', status: 'comp', seat_no: 1, event: ev1 }
  const sB = { seat_id: 's-b', status: 'paid', seat_no: 2, event: ev1 }
  const b1 = { pass: { id: 'p-1', label: 'DJ Benga' }, event: ev1, units: [{ seat_id: 'u-1', state: 'held' }] }
  const b2 = { pass: { id: 'p-2', label: 'DJ Stiflah' }, event: ev2, units: [{ seat_id: 'u-2', state: 'held' }] }
  const gs = groupByEvent([sB, sA], [b1, b2])
  assert.equal(gs.length, 2)
  assert.equal(gs[0].key, 'ev:ev-2', 'batch-only earlier event sorts first')
  assert.equal(gs[0].seats.length, 0)
  assert.equal(gs[0].batches.length, 1)
  assert.equal(gs[1].key, 'ev:ev-1', 'event with both seats and batch combines them')
  assert.deepEqual(gs[1].seats.map(s => s.seat_id), ['s-a', 's-b'])
  assert.equal(gs[1].batches.length, 1)
  // pay-link seat with no event still groups cleanly
  const payLinkSeat = { seat_id: 's-link', status: 'paid', seat_no: 1, link: { id: 'pl-1', title: 'VIP Table' } }
  const gs2 = groupByEvent([payLinkSeat], [])
  assert.equal(gs2.length, 1)
  assert.equal(gs2[0].key, 'link:pl-1')
  assert.equal(gs2[0].seats.length, 1)
}
