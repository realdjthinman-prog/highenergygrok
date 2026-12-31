// The door wording (ticketScan.js) and the money / transfer rules (ticketMath.js).
import assert from 'node:assert/strict'
import { presentScan, dealFor, SCAN_RESULTS } from './ticketScan.js'
import { tierQuote, money, splitRefund, transferBlock } from './ticketMath.js'

// --- discount math: per tier, dollars off, clamped, applies to Pay now and Reserve alike ---
assert.deepEqual(tierQuote({ price: 20, discount: 5 }), { price_cents: 2000, discount_cents: 500, due_cents: 1500 })
assert.deepEqual(tierQuote({ price: 20 }), { price_cents: 2000, discount_cents: 0, due_cents: 2000 })
assert.deepEqual(tierQuote({ price: '15.50', discount: '0.5' }), { price_cents: 1550, discount_cents: 50, due_cents: 1500 })
assert.deepEqual(tierQuote({ price: 40, discount: 100 }), { price_cents: 4000, discount_cents: 4000, due_cents: 0 }, 'never below $0')
assert.deepEqual(tierQuote({ price: 10, discount: -3 }), { price_cents: 1000, discount_cents: 0, due_cents: 1000 }, 'no negative discount')
assert.deepEqual(tierQuote({ price: null, discount: 5 }), { price_cents: 0, discount_cents: 0, due_cents: 0 }, 'no price: free')
assert.deepEqual(tierQuote({ price: 19.99, discount: 'abc' }), { price_cents: 1999, discount_cents: 0, due_cents: 1999 })
assert.equal(money(1500), '$15'); assert.equal(money(1550), '$15.50'); assert.equal(money(5), '$0.05'); assert.equal(money(-1), '$0')

// --- refunds spread over seats ---
const seats = [{ seat_id: 'a', paid_cents: 1500, refunded_cents: 0 }, { seat_id: 'b', paid_cents: 1500, refunded_cents: 500 }, { seat_id: 'c', paid_cents: 1500, refunded_cents: 1500 }]
assert.deepEqual(splitRefund(seats), [{ seat_id: 'a', cents: 1500 }, { seat_id: 'b', cents: 1000 }], 'full: what each still holds')
assert.deepEqual(splitRefund(seats, 2000), [{ seat_id: 'a', cents: 1500 }, { seat_id: 'b', cents: 500 }])
assert.deepEqual(splitRefund(seats, 100), [{ seat_id: 'a', cents: 100 }])
assert.deepEqual(splitRefund(seats, 99999), [{ seat_id: 'a', cents: 1500 }, { seat_id: 'b', cents: 1000 }], 'never more than was paid')

// --- transfer rules: paid / free only, one hop, not after entry, not after the event ---
const seat = (o = {}) => ({ kind: 'event', status: 'paid', hops: 0, entry: { state: 'never' }, event: { ended: false }, ...o })
assert.equal(transferBlock(seat()), null)
assert.equal(transferBlock(seat({ status: 'free' })), null, 'a free seat counts as paid')
assert.equal(transferBlock(seat({ status: 'reserved' })), 'unpaid')
assert.equal(transferBlock(seat({ status: 'pending' })), 'unpaid')
assert.equal(transferBlock(seat({ hops: 1 })), 'already_sent', 'one hop')
assert.equal(transferBlock(seat({ entry: { state: 'in' } })), 'already_entered')
assert.equal(transferBlock(seat({ event: { ended: true } })), 'event_ended')
assert.equal(transferBlock(seat({ status: 'comp', pass: { id: 'p' } })), null, 'a free pass can be sent on once (the database counts the hop)')
assert.equal(transferBlock(seat({ status: 'comp', pass: { id: 'p' }, hops: 1 })), 'already_sent', 'and not twice')
for (const s of ['comp', 'refunded', 'void', 'expired']) assert.equal(transferBlock(seat({ status: s })), 'not_transferable', s)
assert.equal(transferBlock(seat({ kind: 'link' })), 'not_transferable', 'pay links are not sent')
assert.equal(transferBlock(seat(), { viewerIsHolder: false }), 'forbidden')
assert.equal(transferBlock(null), 'not_found')

// --- deal lines ---
const paidDisc = { status: 'paid', paid_via: 'stripe', price_cents: 2000, discount_cents: 500, paid_cents: 1500, tier: { name: 'GA' } }
assert.deepEqual(dealFor(paidDisc), { kind: 'paid_discount', line: 'Paid $15', detail: '$5 reservation discount · GA $20', owes_cents: 0 })
assert.deepEqual(dealFor({ ...paidDisc, discount_cents: 0, paid_cents: 2000 }), { kind: 'paid', line: 'Paid $20', detail: 'GA $20', owes_cents: 0 })
assert.deepEqual(dealFor({ ...paidDisc, paid_via: 'in_person' }), { kind: 'collected', line: 'Collected $15 in person', detail: '$5 off applied · GA $20', owes_cents: 0 })
assert.deepEqual(dealFor({ status: 'reserved', price_cents: 2000, discount_cents: 500, paid_cents: 0, owes_cents: 1500, tier: { name: 'GA' } }),
  { kind: 'reserved_owes', line: 'Owes $15', detail: '$5 off applied · GA $20', owes_cents: 1500 }, 'the discount applies to reserve too')
assert.equal(dealFor({ status: 'free', tier: { name: 'Guest list' } }).kind, 'free')
assert.equal(dealFor({ status: 'comp' }).line, 'Comp')
assert.equal(dealFor({ status: 'refunded', price_cents: 2000 }).kind, 'refunded')
assert.equal(dealFor(null).kind, 'none')

// --- scan results: every contract result has its tone, title and buttons ---
const facts = (result, o = {}) => ({ scan_id: 's1', result, seat: { seat_id: 'x', view_id: 'v', seat_label: '2 of 4', ...paidDisc }, holder_short: 'Jordan D.',
  entry: { state: 'in', entries: 1, first_at: '2026-12-13T03:42:00Z', last_at: '2026-12-13T03:42:00Z', minutes_since_last: 3 }, counts: { in: 1, reentries: 0, paid: 1, reserved: 0 },
  context: { kind: 'event', id: 'e', title: 'Night' }, ...o })
let r = presentScan(facts('admit'))
assert.equal(r.tone, 'green'); assert.equal(r.title, 'Checked in'); assert.equal(r.subtitle, 'Entry #1'); assert.deepEqual(r.actions, ['next'])
assert.equal(r.deal.line, 'Paid $15'); assert.equal(r.deal.detail, '$5 reservation discount · GA $20'); assert.equal(r.holder_photo_url, null)
assert.deepEqual(Object.keys(r).sort(), ['actions', 'context', 'counts', 'deal', 'entry', 'holder_photo_url', 'holder_short', 'legacy_seats', 'manual', 'offline', 'result', 'scan_id', 'seat', 'subtitle', 'title', 'tone'].sort(), 'the contract shape (v1.2: + offline, manual)')
assert.deepEqual(Object.keys(r.seat).sort(), ['paid_via', 'seat_id', 'seat_label', 'status', 'tier', 'view_id'].sort(), 'the scan seat carries no money internals or ids beyond the contract')
r = presentScan(facts('reentry'))
assert.equal(r.tone, 'amber'); assert.equal(r.title, 'Already inside'); assert.equal(r.subtitle, 'since 10:42 PM · scanned 3 min ago'); assert.deepEqual(r.actions, ['admit', 'refuse'])
r = presentScan(facts('reentry_admitted', { entry: { state: 'in', entries: 2 } }))
assert.equal(r.title, 'Welcome back'); assert.equal(r.subtitle, 'Re-entry #2'); assert.deepEqual(r.actions, ['next', 'undo'])
r = presentScan(facts('not_paid', { seat: { status: 'reserved', price_cents: 2000, discount_cents: 500, paid_cents: 0, owes_cents: 1500, tier: { name: 'GA' } } }))
assert.equal(r.tone, 'red'); assert.equal(r.deal.line, 'Owes $15'); assert.deepEqual(r.actions, ['collect', 'recheck'])
r = presentScan(facts('admit_collected', { seat: { ...paidDisc, paid_via: 'in_person' } }))
assert.equal(r.deal.line, 'Collected $15 in person'); assert.equal(r.subtitle, 'Collected in person')
assert.equal(presentScan(facts('expired', { legacy_past: true })).subtitle, 'Old ticket for a past event')
assert.equal(presentScan(facts('expired')).subtitle, 'Unfinished payment')
assert.equal(presentScan(facts('wrong_event', { other: { title: 'Other Night', event_date: '2026-12-20T00:00:00Z' } })).subtitle, 'Other Night · Sun Dec 20')
assert.equal(presentScan(facts('wrong_event')).deal.kind, 'none', 'no money line for another event')
r = presentScan(facts('legacy_multi', { seat: null, legacy_seats: [{ seat_id: 'a', seat_label: '1 of 2', holder_short: 'Ada L.', status: 'paid' }] }))
assert.equal(r.legacy_seats.length, 1); assert.equal(r.seat, null)
assert.equal(presentScan(facts('admit')).legacy_seats, null)
assert.equal(presentScan({ result: 'bogus' }).result, 'not_found', 'an unknown result is not a ticket')
const want = ['admit', 'admit_collected', 'reentry_admitted', 'reentry', 'not_paid', 'payment_pending', 'code_reused', 'code_stale', 'static_link', 'legacy_code',
  'legacy_multi', 'group_ready', 'refunded', 'void', 'expired', 'transfer_pending', 'wrong_event', 'receipt_only', 'not_found', 'not_staff', 'rate_limited']
assert.deepEqual([...SCAN_RESULTS].sort(), [...want].sort(), 'exactly the contract results')
const tones = { admit: 'green', admit_collected: 'green', reentry_admitted: 'green', reentry: 'amber', not_paid: 'red', payment_pending: 'amber', code_reused: 'amber', code_stale: 'amber',
  static_link: 'amber', legacy_code: 'amber', legacy_multi: 'amber', refunded: 'red', void: 'red', expired: 'red', transfer_pending: 'red', wrong_event: 'red', receipt_only: 'amber',
  not_found: 'red', not_staff: 'red', rate_limited: 'grey' }
for (const [k, t] of Object.entries(tones)) assert.equal(presentScan(facts(k)).tone, t, k)
for (const k of ['code_reused', 'code_stale', 'static_link', 'legacy_code']) assert.deepEqual(presentScan(facts(k)).actions, ['admit', 'refuse'], k)
// --- v1.2 ---
r = presentScan(facts('wrong_event', { other: { id: 'e2', kind: 'event', title: 'Other Night', event_date: '2026-12-20T00:00:00Z', flyer_url: 'https://cdn.example.test/o.jpg' } }))
assert.deepEqual(r.event, { id: 'e2', kind: 'event', title: 'Other Night', event_date: '2026-12-20T00:00:00Z', flyer_url: 'https://cdn.example.test/o.jpg' })
r = presentScan(facts('wrong_event', { other: { id: 'e2', kind: 'event', title: 'Hidden', event_date: null, flyer_url: null } }))
assert.equal(r.event.flyer_url, null, 'a hidden / not visible event: no flyer')
assert.ok(!('event' in presentScan(facts('admit'))), 'event only on wrong_event')
r = presentScan(facts('admit', { offline: true, manual: true, admitted_at: '2026-12-13T02:40:00Z', replayed: true }))
assert.equal(r.offline, true); assert.equal(r.manual, true); assert.equal(r.admitted_at, '2026-12-13T02:40:00Z'); assert.equal(r.replayed, true)
r = presentScan(facts('admit'))
assert.equal(r.offline, false); assert.equal(r.manual, false); assert.ok(!('replayed' in r) && !('admitted_at' in r), 'online scans: no offline fields beyond the flags')
console.log('ticket scan / math tests PASSED')
