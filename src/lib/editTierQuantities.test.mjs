import assert from 'node:assert/strict'
import { loadEditTierQuantities, hasTierQuantities, quantitiesFromStock } from './editTierQuantities.js'
import { tiersOf, editRequest, fullFormFromEvent } from './myEvents.js'

// After step 12: the public row (feed / ☰ menu) has tiers WITHOUT quantity and no ticket_tier_quantities.
const publicAfter12 = { id: 'e1', title: 'Night', ticket_pricing_tiers: [{ id: 'ga', name: 'GA', price: 20 }, { id: 'vip', name: 'VIP', price: 40 }, { id: 'door', name: 'Door', price: 10 }] }
const quantities = { ga: 80, vip: 12 }

// 1. owner opens Edit from the feed / ☰: my_events() has the private map
let stockCalls = 0
let ev = await loadEditTierQuantities(publicAfter12, {
  myEvents: async () => [{ id: 'other' , ticket_tier_quantities: { x: 1 } }, { id: 'e1', ticket_tier_quantities: quantities, rsvp_capacity: 30 }],
  tierStock: async () => { stockCalls++; return null },
})
assert.deepEqual(ev.ticket_tier_quantities, quantities)
assert.equal(ev.rsvp_capacity, 30, 'the ticket total (host-only) comes from my_events()'); assert.equal(fullFormFromEvent(ev).rsvp_capacity, '30')
assert.equal(stockCalls, 0, 'owner: no tier-stock call')
assert.deepEqual(tiersOf(ev).map(t => t.quantity), [80, 12, undefined], 'boxes fill from ticket_tier_quantities')
assert.deepEqual(fullFormFromEvent(ev).tiers.map(t => t.quantity), [80, 12, ''])
// the public row itself is untouched, other fields kept
assert.equal(ev.title, 'Night'); assert.equal('ticket_tier_quantities' in publicAfter12, false)

// clearing a limit still sends an explicit null; untouched sends no tiers
const form = fullFormFromEvent(ev)
const cleared = { ...form, tiers: form.tiers.map(t => (t.id === 'ga' ? { ...t, quantity: '' } : t)) }
assert.equal(editRequest(ev, cleared).patch.ticket_pricing_tiers.find(t => t.id === 'ga').quantity, null)
assert.equal(editRequest(ev, form).patch.ticket_pricing_tiers, undefined)
// changing only the title sends no tiers
assert.equal(editRequest(ev, { ...form, title: 'Night 2' }).patch.ticket_pricing_tiers, undefined)

// owner whose event has no limits: my_events() row carries the key as null -> kept, no tier-stock call
ev = await loadEditTierQuantities(publicAfter12, { myEvents: async () => [{ id: 'e1', ticket_tier_quantities: null, rsvp_capacity: null }], tierStock: async () => { stockCalls++; return null } })
assert.ok(hasTierQuantities(ev)); assert.equal(stockCalls, 0)
assert.deepEqual(fullFormFromEvent(ev).tiers.map(t => t.quantity), ['', '', ''])

// 2. admin editing someone else's event: not in my_events() -> tier-stock (owner or admin)
const asked = []
ev = await loadEditTierQuantities(publicAfter12, {
  myEvents: async () => [{ id: 'mine', ticket_tier_quantities: {} }],
  tierStock: async (id) => { asked.push(id); return { capacity: 45, tiers: [{ id: 'ga', quantity: 80, taken: 3 }, { id: 'vip', quantity: 12 }, { id: 'door', quantity: null }] } },
})
assert.deepEqual(asked, ['e1'])
assert.deepEqual(ev.ticket_tier_quantities, quantities); assert.equal(ev.rsvp_capacity, 45, 'an admin gets the total from tier-stock')
assert.deepEqual(fullFormFromEvent(ev).tiers.map(t => t.quantity), [80, 12, ''])

// 3. My events / admin list rows already carry the key: unchanged, no request
const fromMyEvents = { ...publicAfter12, ticket_tier_quantities: quantities, rsvp_capacity: 30 }
let calls = 0
assert.equal(await loadEditTierQuantities(fromMyEvents, { myEvents: async () => { calls++; return [] }, tierStock: async () => { calls++; return null } }), fromMyEvents)
assert.equal(calls, 0)

// 4. failures: my_events errors -> tier-stock; both fail / not allowed -> public row unchanged (no crash)
ev = await loadEditTierQuantities(publicAfter12, { myEvents: async () => { throw new Error('x') }, tierStock: async () => ({ tiers: [{ id: 'vip', quantity: 12 }] }) })
assert.deepEqual(ev.ticket_tier_quantities, { vip: 12 })
ev = await loadEditTierQuantities(publicAfter12, { myEvents: async () => null, tierStock: async () => null })
assert.equal(ev, publicAfter12)
ev = await loadEditTierQuantities(publicAfter12, { myEvents: async () => null, tierStock: async () => { throw new Error('offline') } })
assert.equal(ev, publicAfter12)

// before step 12, public tiers still carry quantity: a tier-stock answer fills the same numbers
const publicBefore12 = { id: 'e1', ticket_pricing_tiers: [{ id: 'ga', name: 'GA', price: 20, quantity: 100 }] }
ev = await loadEditTierQuantities(publicBefore12, { myEvents: async () => [], tierStock: async () => ({ tiers: [{ id: 'ga', quantity: 100 }] }) })
assert.deepEqual(tiersOf(ev).map(t => t.quantity), [100])

assert.deepEqual(quantitiesFromStock({ tiers: [{ id: 'a', quantity: '5' }, { id: '', quantity: 3 }, { id: 'b', quantity: 0 }] }), { a: 5 })
assert.deepEqual(quantitiesFromStock(null), {})
// a public row has neither key, so Edit always loads both
assert.equal(hasTierQuantities({ id: 'x', ticket_tier_quantities: null }), false, 'quantities without the total still load')
console.log('editTierQuantities ok')
