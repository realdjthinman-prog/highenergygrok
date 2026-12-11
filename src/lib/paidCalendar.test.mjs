import assert from 'node:assert/strict'
import { paidState, viewEventId, shouldSavePaid, ensureSaved } from './paidCalendar.js'
import { savedStore } from './savedStore.js'

// paid check: only status 'paid' counts
assert.equal(paidState({ status: 'paid' }), 'paid')
assert.equal(paidState({ status: 'pending' }), 'pending')
for (const s of ['reserved', 'free', 'refunded', 'void', 'expired', undefined]) assert.equal(paidState({ status: s }), 'unpaid', String(s))
assert.equal(paidState(null), 'unpaid')
assert.equal(viewEventId({ event: { id: 'e1' } }), 'e1')
assert.equal(viewEventId({ seat: { event: { id: 'e2' } } }), 'e2')

// ?paid=1 alone never saves
assert.equal(shouldSavePaid('?paid=1', { status: 'pending', event: { id: 'e1' } }), false)
assert.equal(shouldSavePaid('?paid=1', { status: 'void', event: { id: 'e1' } }), false)
assert.equal(shouldSavePaid('', { status: 'paid', event: { id: 'e1' } }), false, 'a later visit without ?paid=1 does not save')
assert.equal(shouldSavePaid('?paid=1', { status: 'paid' }), false, 'no event id, no save')
assert.equal(shouldSavePaid('?paid=1', { status: 'paid', event: { id: 'e1' } }), true)

// polling: pending -> pending -> paid, like the ticket page loop (every 2 s, stop once paid)
{
  const seq = [{ status: 'pending' }, { status: 'pending' }, { status: 'paid', event: { id: 'e1' } }]
  let calls = 0, saved = false
  for (let t = 0; t <= 20000 && calls < seq.length; t += 2000) {
    const v = seq[calls++]
    if (shouldSavePaid('?paid=1', v)) { saved = true; break }
    if (paidState(v) !== 'pending') break
  }
  assert.equal(calls, 3); assert.equal(saved, true)
}
// polling gives up: still pending after the window -> never saved
{
  let calls = 0, saved = false
  for (let t = 0; t <= 20000; t += 2000) { calls++; const v = { status: 'pending', event: { id: 'e1' } }; if (shouldSavePaid('?paid=1', v)) saved = true }
  assert.equal(saved, false); assert.equal(calls, 11)
}

// idempotent, add-only
savedStore._reset()
await savedStore.attach(null, null)
let r = await ensureSaved(null, 'ev-1')
assert.deepEqual(r, { saved: true, already: false, error: null })
r = await ensureSaved(null, 'ev-1')
assert.deepEqual(r, { saved: true, already: true, error: null })
assert.ok(savedStore.get().ids.has('ev-1'), 'a second call never un-saves')
// two at once: still saved
await Promise.all([ensureSaved(null, 'ev-2'), ensureSaved(null, 'ev-2')])
assert.ok(savedStore.get().ids.has('ev-2'))
assert.equal((await ensureSaved(null, '')).saved, false)
console.log('paidCalendar ok')
