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
// remaining: buyers never get it as a cap, hosts do
assert.equal(tierStepperMax({ base: 10, tier: { remaining: 3 }, host: false }), 10)
assert.equal(tierStepperMax({ base: 10, tier: { remaining: 3 }, host: true }), 3)
assert.equal(tierStepperMax({ base: 2, tier: { quantity_left: 5 }, host: true }), 2)
assert.equal(tierSoldOut({ remaining: 0 }), true)
console.log('tierStock ok')
