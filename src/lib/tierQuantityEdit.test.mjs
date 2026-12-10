import assert from 'node:assert/strict'
import { tiersOf, editRequest } from './myEvents.js'
import { fullFormFromEvent } from './myEvents.js'

// before step 12: quantity inside the tier
const before12 = { id: 'e1', ticket_pricing_tiers: [{ id: 'ga', name: 'GA', price: 20, quantity: 100 }, { id: 'vip', name: 'VIP', price: 40 }] }
assert.deepEqual(tiersOf(before12).map(t => t.quantity), [100, undefined])

// after step 12: quantity only in the private map; the private value wins
const after12 = { id: 'e1', ticket_pricing_tiers: [{ id: 'ga', name: 'GA', price: 20 }, { id: 'vip', name: 'VIP', price: 40 }], ticket_tier_quantities: { ga: 80 } }
assert.deepEqual(tiersOf(after12).map(t => t.quantity), [80, undefined])
// private column present but empty (11 ran, 12 not yet): falls back to the tier's own quantity
assert.deepEqual(tiersOf({ ...before12, ticket_tier_quantities: {} }).map(t => t.quantity), [100, undefined])
// json text form of the private map
assert.deepEqual(tiersOf({ ...after12, ticket_tier_quantities: '{"vip": 12}' }).map(t => t.quantity), [undefined, 12])

// clearing a quantity sends an explicit null
const form = fullFormFromEvent(after12)
const cleared = { ...form, tiers: form.tiers.map(t => (t.id === 'ga' ? { ...t, quantity: '' } : t)) }
const req = editRequest(after12, cleared)
assert.deepEqual(req.patch.ticket_pricing_tiers, [{ id: 'ga', name: 'GA', price: 20, quantity: null }, { id: 'vip', name: 'VIP', price: 40 }])
// unchanged -> no tiers in the patch
assert.equal(editRequest(after12, fullFormFromEvent(after12)).patch.ticket_pricing_tiers, undefined)
// a tier that never had a quantity and is blank: no key
const f2 = fullFormFromEvent(before12)
assert.equal(editRequest(before12, f2).patch.ticket_pricing_tiers, undefined)
// changing a quantity sends the number
const changed = { ...f2, tiers: f2.tiers.map(t => (t.id === 'vip' ? { ...t, quantity: '30' } : t)) }
assert.equal(editRequest(before12, changed).patch.ticket_pricing_tiers.find(t => t.id === 'vip').quantity, 30)
console.log('tierQuantityEdit ok')
