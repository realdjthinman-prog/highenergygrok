// Run with: node src/lib/pickerQty.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
import { heldCounts, pickerMax, initialPickerQty, moreTicketsState } from './pickerQty.js'

// starting quantity
assert.deepEqual(initialPickerQty(['plain']), { plain: 1 })
assert.deepEqual(initialPickerQty(['t1']), { t1: 1 })
assert.deepEqual(initialPickerQty(['t1', 't2']), { t1: 0, t2: 0 })
assert.deepEqual(initialPickerQty(['t1', 't2', 't3'], 5), { t1: 0, t2: 0, t3: 0 })
assert.deepEqual(initialPickerQty(['t1'], 0), { t1: 0 }, 'nothing more can be added: no preselect')
assert.deepEqual(initialPickerQty(['plain'], 0), { plain: 0 })
assert.deepEqual(initialPickerQty([]), {})

// max to add
assert.equal(pickerMax({}), 10)
assert.equal(pickerMax({ heldTotal: 2 }), 10, "held 2: a full checkout of 10 more fits under 30")
assert.equal(pickerMax({ heldTotal: 10 }), 10, 'held 10: can add up to 10 more (account limit 30)')
assert.equal(pickerMax({ heldTotal: 7 }), 10, 'held 7 paid: 7 more (or up to 10) allowed')
assert.equal(pickerMax({ heldTotal: 25 }), 5, 'held 25: 5 more to reach 30')
assert.equal(pickerMax({ heldTotal: 30 }), 0)
assert.equal(pickerMax({ heldTotal: 0, spotsLeft: 10 }), 10, 'one checkout at most 10')
assert.equal(pickerMax({ heldTotal: 12 }), 10)
assert.equal(pickerMax({ heldTotal: 31 }), 0)
assert.equal(pickerMax({ spotsLeft: 3, heldTotal: 1 }), 3)
assert.equal(pickerMax({ spotsLeft: 0 }), 0)
assert.equal(pickerMax({ spotsLeft: null, heldTotal: 0 }), 10)

// held counts from the engine's seats
const E = 'ev1'
const seat = (o) => ({ kind: 'event', event: { id: E }, status: 'paid', list_state: 'held', tier: { id: 'tga' }, ...o })
const mine = { seats: [
  seat({}), seat({ status: 'reserved' }),
  seat({ tier: { id: 'tvip' }, status: 'free' }),
  seat({ list_state: 'sent_out' }),                 // sent to a friend: not held
  seat({ status: 'refunded' }), seat({ status: 'void' }), seat({ status: 'expired' }),
  seat({ event: { id: 'other' } }),
  seat({ kind: 'link', event: null }),
] }
assert.deepEqual(heldCounts(mine, E), { total: 3, byTier: { tga: 2, tvip: 1 }, plain: 0 })
assert.deepEqual(heldCounts({ seats: [] }, E), { total: 0, byTier: {}, plain: 0 })
// legacy fallback (no seats)
assert.deepEqual(heldCounts({ reservations: [
  { event: { id: E }, party_size: 2, tier_id: 'tga', pay_status: null },
  { event: { id: E }, party_size: 1, tier_id: null, pay_status: 'paid' },
  { event: { id: E }, party_size: 3, pay_status: 'refunded' },
] }, E), { total: 3, byTier: { tga: 2 }, plain: 1 })
assert.deepEqual(heldCounts(null, E), { total: 0, byTier: {}, plain: 0 })
console.log('pickerQty ok')

// per-person caps (shared with the server: api/_lib/ticketMath.js, tested in api/_lib/ticketCaps.test.mjs)
import { perPersonCap, rawTierMap } from './pickerQty.js'
import { cleanTiers } from './tiers.js'
assert.equal(perPersonCap({ dueCents: 0 }), 2)
assert.equal(perPersonCap({ dueCents: 2000, sellTickets: true }), 30)
assert.equal(perPersonCap({ dueCents: 2000, sellTickets: false, reservePayLater: true }), 2)
assert.equal(perPersonCap({ tier: { max_per_person: 4 }, dueCents: 0 }), 4)
// the tiers' own number comes from the event's raw tiers, by id (or i1, i2... when a tier has no id), as JSON text too
const raw = [{ id: 'adm', max_per_person: 6 }, { name: 'GA' }]
assert.equal(rawTierMap(raw).get('adm').max_per_person, 6)
assert.equal(rawTierMap(raw).get('i2').name, 'GA')
assert.equal(rawTierMap(JSON.stringify(raw)).get('adm').max_per_person, 6)
assert.equal(rawTierMap('not json').size, 0)
assert.equal(rawTierMap(null).size, 0)
// the "Per person" number survives cleaning; nonsense does not
assert.equal(cleanTiers([{ name: 'ADM', price: 20, max_per_person: '6' }])[0].max_per_person, 6)
assert.equal('max_per_person' in cleanTiers([{ name: 'ADM', price: 20, max_per_person: 0 }])[0], false)
assert.equal('max_per_person' in cleanTiers([{ name: 'ADM', price: 20 }])[0], false)
// the stepper keeps one limit: the smallest of the account room, the cap room and the spots
assert.equal(Math.min(pickerMax({ heldTotal: 1 }), Math.max(0, perPersonCap({ dueCents: 0 }) - 1)), 1, 'free: 2 cap, 1 held -> 1 more')
assert.equal(Math.min(pickerMax({ heldTotal: 2 }), Math.max(0, perPersonCap({ dueCents: 0 }) - 2)), 0, 'free: at the cap')
console.log('pickerQty caps ok')

// "Get more tickets" on the held-ticket view
{
  const free = { key: 'f', cap: 2 }, pay = { key: 'p', cap: 10 }
  const base = { max: 8, plainLeft: 0, salesOpen: true, tierIsSoldOut: () => false }
  assert.deepEqual(moreTicketsState({ ...base, tiers: [free], held: { total: 1, byTier: { f: 1 } } }), { can: true, reason: '' }, 'one free of 2 held: room')
  assert.deepEqual(moreTicketsState({ ...base, tiers: [free], held: { total: 2, byTier: { f: 2 } } }), { can: false, reason: 'limit' }, 'free tier at its cap')
  assert.equal(moreTicketsState({ ...base, tiers: [free, pay], held: { total: 2, byTier: { f: 2 } } }).can, true, 'a paid tier still has room')
  assert.equal(moreTicketsState({ ...base, tiers: [pay], max: 0, held: { total: 10, byTier: { p: 10 } } }).reason, 'limit', 'account limit')
  assert.equal(moreTicketsState({ ...base, tiers: [pay], tierIsSoldOut: () => true, held: { total: 0, byTier: {} } }).reason, 'soldout')
  assert.deepEqual(moreTicketsState({ ...base, salesOpen: false, tiers: [pay], held: { total: 0, byTier: {} } }), { can: false, reason: 'closed' })
  // the birthday package: reachable while not held / not sold out / not closed (1 per person)
  // a $0 Free RSVP tier next to the package (AFRO): free cap 2 counts like any tier
  assert.equal(moreTicketsState({ ...base, tiers: [free], pkgs: [{ id: 'bp', soldOut: false, closed: false }], held: { total: 1, byTier: { f: 1 } } }).can, true, 'free tier with room')
  assert.equal(moreTicketsState({ ...base, tiers: [free], pkgs: [{ id: 'bp', soldOut: true, closed: false }], held: { total: 2, byTier: { f: 2 } } }).reason, 'limit', 'free at cap, package sold out')
  const pk = [{ id: 'bp', soldOut: false, closed: false }]
  assert.equal(moreTicketsState({ ...base, tiers: [], pkgs: pk, held: { total: 1, byTier: {} } }).can, true, 'package only (AFRO Jan 7)')
  assert.equal(moreTicketsState({ ...base, tiers: [free], pkgs: pk, held: { total: 2, byTier: { f: 2 } } }).can, true, 'free tier full but package open')
  assert.equal(moreTicketsState({ ...base, tiers: [], pkgs: pk, held: { total: 6, byTier: { bp: 6 } } }).can, false, 'package already booked: 1 per person')
  assert.equal(moreTicketsState({ ...base, tiers: [], pkgs: [{ id: 'bp', soldOut: true }], held: { total: 1, byTier: {} } }).can, false)
  assert.equal(moreTicketsState({ ...base, tiers: [], pkgs: [{ id: 'bp', closed: true }], held: { total: 1, byTier: {} } }).can, false)
  assert.equal(moreTicketsState({ ...base, max: 0, tiers: [], pkgs: pk, held: { total: 10, byTier: {} } }).can, false, 'package needs room under the account limit')
  assert.equal(moreTicketsState({ ...base, plain: true, plainLeft: 1, held: { total: 1, byTier: {} } }).can, true, 'plain guests')
  assert.equal(moreTicketsState({ ...base, plain: true, plainLeft: 0, held: { total: 2, byTier: {} } }).reason, 'limit')
}
