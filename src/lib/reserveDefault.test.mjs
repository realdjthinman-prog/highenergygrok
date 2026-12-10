import assert from 'node:assert/strict'
import { DEFAULT_SPOTS, doorLine, printedPrices } from './reserveDefault.js'

assert.equal(DEFAULT_SPOTS, '30')
// the Ugly Sweater flyer: one unnamed tier, $5, "AT THE DOOR"
const door = [{ name: '', notes: 'AT THE DOOR', price: 5 }]
assert.equal(doorLine(door), '$5 at the door')
assert.equal(printedPrices(door), '$5')
assert.equal(doorLine([{ name: 'Door', price: 7.5 }]), '$7.50 at the door')
// not a door price: no price, free (0), not "door", or several tiers. Never invented.
assert.equal(doorLine([{ name: '', notes: 'AT THE DOOR', price: null }]), '')
assert.equal(doorLine([{ name: '', notes: 'AT THE DOOR', price: 0 }]), '')
assert.equal(doorLine([{ name: 'GA', notes: 'online', price: 20 }]), '')
assert.equal(doorLine([{ name: 'GA', price: 20 }, { name: 'Door', notes: 'at the door', price: 30 }]), '')
assert.equal(doorLine([]), '')
assert.equal(doorLine(undefined), '')
// printed prices, as printed; a tier with no price shows nothing, and 0 is only shown if the flyer said FREE (tiers.js keeps it as 0)
assert.equal(printedPrices([{ name: 'GA', price: 20 }, { name: 'VIP', price: 40 }]), 'GA $20 · VIP $40')
assert.equal(printedPrices([{ name: 'Table', price: null }]), 'Table')
assert.equal(printedPrices([]), '')
console.log('reserveDefault ok')
