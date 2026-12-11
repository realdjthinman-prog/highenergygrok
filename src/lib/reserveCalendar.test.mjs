import assert from 'node:assert/strict'
import { saveOnReserve } from './reserveCalendar.js'
import { savedStore } from './savedStore.js'

savedStore._reset()
await savedStore.attach(null, null) // signed out: saves stay on this device
let r = await saveOnReserve(null, 'ev-1')
assert.deepEqual(r, { saved: true, already: false, error: null })
assert.ok(savedStore.get().ids.has('ev-1'))
// a second reservation never un-saves it
r = await saveOnReserve(null, 'ev-1')
assert.deepEqual(r, { saved: true, already: true, error: null })
assert.ok(savedStore.get().ids.has('ev-1'))
// no id: nothing happens
r = await saveOnReserve(null, '')
assert.equal(r.saved, false)
assert.equal(savedStore.get().ids.size, 1)
console.log('reserveCalendar ok')
