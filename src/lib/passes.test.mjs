// Run with: node src/lib/passes.test.mjs   (also part of npm test): the promoter pass helpers
import assert from 'node:assert/strict'
import { SNAPS, dueFor, pctOff, dueFromText, snapOf, slugify, slugOk, giveaway, capMessage, headline, countUnits, partnerKey, dollars, passPath } from './passes.js'

assert.deepEqual(SNAPS.map((s) => s.id), ['full', '20', '50', '75', 'free'])
assert.equal(dueFor(2000, 20), 1600); assert.equal(dueFor(2000, 0), 2000); assert.equal(dueFor(2000, 50), 1000); assert.equal(dueFor(2000, 75), 500); assert.equal(dueFor(2000, 100), 0)
assert.equal(dueFor(333, 20), 266, 'rounds to the cent'); assert.equal(dueFor(0, 20), 0); assert.equal(dueFor(-5, 20), 0)
assert.equal(dueFor(60, 20), 50, '48 cents is lifted to the 50 cent floor'); assert.equal(dueFor(40, 20), 40, 'never above the face price')
assert.equal(dueFor(2000, 120), 0, 'a percent is clamped')
assert.equal(pctOff(2000, 1600), 20); assert.equal(pctOff(0, 0), 0); assert.equal(pctOff(2000, 0), 100)
assert.equal(dueFromText(2000, '16'), 1600); assert.equal(dueFromText(2000, '$12.50'), 1250); assert.equal(dueFromText(2000, '0'), 0)
assert.equal(dueFromText(2000, '0.30'), null, 'under 50 cents'); assert.equal(dueFromText(2000, '25'), null, 'above the regular price'); assert.equal(dueFromText(2000, 'abc'), null); assert.equal(dueFromText(2000, '1.234'), null); assert.equal(dueFromText(2000, ''), null)
assert.equal(snapOf(2000, 1600), '20'); assert.equal(snapOf(2000, 1250), 'custom'); assert.equal(snapOf(2000, 0), 'free')
assert.equal(slugify(' DJ Benga! 20% '), 'dj-benga-20'); assert.equal(slugify('!!'), ''); assert.ok(slugOk('benga') && !slugOk('b') && !slugOk('Benga') && !slugOk('a b'))
assert.equal(giveaway(50, 2000, 1600), 20000); assert.equal(giveaway(4, 2000, 0), 8000); assert.equal(giveaway(0, 2000, 0), 0)
let c = capMessage(0, 20000, 40000); assert.ok(c.ok); assert.equal(c.left, 20000); assert.match(c.text, /\$200 of the \$400 limit/)
c = capMessage(32000, 20000, 40000); assert.ok(!c.ok); assert.equal(c.left, 8000); assert.match(c.text, /\$200 in discounts.*\$80 of its \$400/)
assert.equal(headline({ due_cents: 1600, pct_off: 20 }), '20% off · $16'); assert.equal(headline({ due_cents: 0, pct_off: 100 }), 'Free'); assert.equal(headline({ due_cents: 2000, pct_off: 0 }), '$20'); assert.equal(headline(null), '')
assert.deepEqual(countUnits([{ state: 'held' }, { state: 'held' }, { state: 'sent' }, { state: 'claimed' }, { state: 'kept' }, { state: 'paying' }]).claimedAll, 3)
assert.equal(partnerKey('?k=' + 'a'.repeat(32)), 'a'.repeat(32)); assert.equal(partnerKey('?k=short'), ''); assert.equal(partnerKey(''), '')
assert.equal(dollars(1600), '$16'); assert.equal(dollars(1250), '$12.50'); assert.equal(passPath('benga'), '/p/benga')
console.log('pass helper tests passed')

// a pass ticket never shows its place in the batch
{ const { seatNumberLabel } = await import('./passes.js'); assert.equal(seatNumberLabel({ seat_label: '3 of 10', pass: { id: 'x' } }), ''); assert.equal(seatNumberLabel({ seat_label: '1 of 2' }), '1 of 2'); assert.equal(seatNumberLabel(null), '') }

// a full / closed link sends a guest to the event page; the sender, an owner (counts) and a claimer stay
{ const { fullLinkTarget } = await import('./passes.js')
  const i = { kind: 'multi', state: 'sold_out', event: { id: 'e1' }, own: false, mine: null }
  assert.equal(fullLinkTarget(i), '/e/e1?from=pass-full'); for (const st of ['full', 'closed', 'expired', 'paused']) assert.equal(fullLinkTarget({ ...i, state: st }), '/e/e1?from=pass-full')
  assert.equal(fullLinkTarget({ ...i, state: 'open' }), null); assert.equal(fullLinkTarget({ ...i, own: true }), null); assert.equal(fullLinkTarget({ ...i, left: 0 }), null)
  assert.equal(fullLinkTarget({ ...i, mine: { state: 'pay' } }), null); assert.equal(fullLinkTarget({ ...i, kind: 'seat', state: 'claimed' }), null); assert.equal(fullLinkTarget(null), null) }

// multi-ticket 'person' recipient helpers
{
  const { personTotalTickets, personCreateLabel } = await import('./passes.js')
  assert.equal(personTotalTickets([{ name: 'Jordan', qty: 1 }]), 1)
  assert.equal(personTotalTickets([{ name: 'Jordan', qty: 2 }, { name: 'Sam', qty: 3 }]), 5)
  assert.equal(personTotalTickets([{ name: 'Big', qty: 99 }]), 10, 'clamps per-recipient qty to 10')
  assert.equal(personCreateLabel([{ name: '', qty: 1 }]), '1 link')
  assert.equal(personCreateLabel([{ name: 'Jordan', qty: 2 }]), '1 link · 2 tickets')
  assert.equal(personCreateLabel([{ name: 'Jordan', qty: 2 }, { name: 'Sam', qty: 3 }]), '2 links · 5 tickets')
}
