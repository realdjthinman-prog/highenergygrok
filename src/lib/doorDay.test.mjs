import assert from 'node:assert/strict'
import { doorDay } from './doorDay.js'
import { guestView, manualAdmit } from './ticketEngine.js'

const at = (iso) => Date.parse(iso)
const ev = { event_date: '2026-12-19' }
assert.equal(doorDay(ev, at('2026-12-17T20:00:00-05:00')), false, 'two days before')
assert.equal(doorDay(ev, at('2026-12-18T09:00:00-05:00')), true, 'the day before')
assert.equal(doorDay(ev, at('2026-12-19T23:30:00-05:00')), true, 'the night')
assert.equal(doorDay(ev, at('2026-12-20T03:00:00-05:00')), true, '3 AM after')
assert.equal(doorDay(ev, at('2026-12-20T09:59:00-05:00')), true, 'until 10 AM after')
assert.equal(doorDay(ev, at('2026-12-20T10:00:00-05:00')), false, 'then gone')
assert.equal(doorDay({ event_date: '2026-12-19', end_date: '2026-12-21' }, at('2026-12-21T22:00:00-05:00')), true, 'multi-day: the last night')
assert.equal(doorDay({ event_date: '2026-12-19', end_date: '2026-12-21' }, at('2026-12-22T11:00:00-05:00')), false)
assert.equal(doorDay({ event_date: '2026-12-19T00:00:00+00:00' }, at('2026-12-19T21:00:00-05:00')), true, 'ISO event_date')
assert.equal(doorDay({}, Date.now()), false); assert.equal(doorDay(null), false)
// UTC midnight is still the evening before in Detroit
assert.equal(doorDay(ev, at('2026-12-17T04:00:00Z')), false, '11 PM Dec 16 Detroit')

// a door phone's list has no amounts: "Not paid yet" / "Paid", never "$"
assert.equal(guestView({ status: 'reserved' }).text, 'Not paid yet'); assert.equal(guestView({ status: 'reserved' }).owes, true)
assert.equal(guestView({ status: 'paid' }).text, 'Paid')
assert.equal(guestView({ status: 'reserved', owes_cents: 2000 }).text, 'Owes $20')
assert.equal(guestView({ status: 'reserved', owes_cents: 0, paid_cents: 0 }).owes, false, 'host list: a reserved seat owing nothing is not owing')
assert.equal(manualAdmit({ status: 'reserved' }).ok, false)
console.log('door day + staff list views: ok')
