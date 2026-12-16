import assert from 'node:assert/strict'
import { tierSoldOut, tierRemaining, tierStepperMax } from './tierStock.js'

// no server field yet: nothing changes
assert.equal(tierSoldOut({ id: 'a', name: 'ADM' }), false)
assert.equal(tierRemaining({ id: 'a' }), null)
assert.equal(tierStepperMax({ base: 2, tier: { id: 'a' } }), 2)
// the creator's total quantity is NOT a remaining count and never marks a tier sold out
assert.equal(tierSoldOut({ quantity: 0 }), false)
assert.equal(tierRemaining({ quantity: 150 }), null)
assert.equal(tierStepperMax({ base: 2, tier: { quantity: 1 }, host: true }), 2)
// sold_out flag
assert.equal(tierSoldOut({ sold_out: true }), true)
assert.equal(tierSoldOut({ sold_out: false }), false)
assert.equal(tierStepperMax({ base: 10, tier: { sold_out: true }, host: true }), 0)
// remaining: only in the quote for the owner / admin, so its presence caps the stepper
assert.equal(tierStepperMax({ base: 10, tier: { remaining: 3 } }), 3)
assert.equal(tierStepperMax({ base: 2, tier: { remaining: 5 } }), 2)
assert.equal(tierStepperMax({ base: 2, tier: {} }), 2)
assert.equal(tierSoldOut({ remaining: 0 }), true)
console.log('tierStock ok')

// v1.5 shape: remaining only (quantity_left is never sent)
import { privateTierQuantities, tiersWithQuantities, tiersForSave } from './tiers.js'
assert.equal(tierRemaining({ quantity_left: 4 }), null)
assert.equal(tierStepperMax({ base: 10, tier: { remaining: 3 } }), 3)
assert.equal(tierStepperMax({ base: 2, tier: { remaining: null } }), 2)
console.log('tierStock v1.5 ok')

// "Only N spots left" hidden from buyers (user, 2026-12-10)
import { fullErrorText } from './tierStock.js'
assert.equal(fullErrorText('Only 3 spots left'), 'This event is sold out')
assert.equal(fullErrorText('This event is full'), 'This event is full')
assert.equal(fullErrorText('Only 1 spot left'), 'This event is sold out')
console.log('spots text ok')

// the whole event sold out (yes/no only)
{ const { eventSoldOut } = await import('./tierStock.js')
  assert.equal(eventSoldOut({ spots_left: 0, tiers: [] }), true); assert.equal(eventSoldOut({ spots_left: 3, tiers: [{ sold_out: true }, { sold_out: false }] }), false)
  assert.equal(eventSoldOut({ spots_left: null, tiers: [{ sold_out: true }, { sold_out: true }] }), true); assert.equal(eventSoldOut({ spots_left: null, tiers: [] }), false); assert.equal(eventSoldOut(null), false) }

{ const { eventSoldOut } = await import('./tierStock.js'); assert.equal(eventSoldOut({ sold_out: true }), true); assert.equal(eventSoldOut({ max_order: 0 }), true); assert.equal(eventSoldOut({ max_order: 4, sold_out: false, tiers: [] }), false) }
