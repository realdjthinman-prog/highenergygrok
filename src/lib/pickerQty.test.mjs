// Run with: node src/lib/pickerQty.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
import { heldCounts, pickerMax, initialPickerQty } from './pickerQty.js'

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
assert.equal(pickerMax({ heldTotal: 2 }), 8)
assert.equal(pickerMax({ heldTotal: 10 }), 0)
assert.equal(pickerMax({ heldTotal: 12 }), 0)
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
assert.deepEqual(heldCounts(mine, E), { total: 3, byTier: { tga: 2, tvip: 1 } })
assert.deepEqual(heldCounts({ seats: [] }, E), { total: 0, byTier: {} })
// legacy fallback (no seats)
assert.deepEqual(heldCounts({ reservations: [
  { event: { id: E }, party_size: 2, tier_id: 'tga', pay_status: null },
  { event: { id: E }, party_size: 1, tier_id: null, pay_status: 'paid' },
  { event: { id: E }, party_size: 3, pay_status: 'refunded' },
] }, E), { total: 3, byTier: { tga: 2 } })
assert.deepEqual(heldCounts(null, E), { total: 0, byTier: {} })
console.log('pickerQty ok')
