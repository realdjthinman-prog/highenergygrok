import assert from 'node:assert/strict'
import { perPersonCap, capProblem, tierOverride, FREE_CAP, PAID_CAP, DOOR_CAP } from './ticketMath.js'

assert.deepEqual([FREE_CAP, PAID_CAP, DOOR_CAP], [2, 30, 2])
// free tickets: 2
assert.equal(perPersonCap({ dueCents: 0, sellTickets: true }), 2)
assert.equal(perPersonCap({}), 2, 'a tier with no price is free to reserve: 2')
// paid tickets: 30 per account per event (across checkouts; one checkout is still at most 10)
assert.equal(perPersonCap({ dueCents: 2000, sellTickets: true, reservePayLater: true }), 30)
assert.equal(perPersonCap({ dueCents: 2000, sellTickets: true, reservePayLater: false }), 30)
// reserve-only, pay at the door (sell off + reserve pay later): 2
assert.equal(perPersonCap({ dueCents: 2000, sellTickets: false, reservePayLater: true }), 2)
// the creator's own number wins, both ways
assert.equal(perPersonCap({ tier: { max_per_person: 6 }, dueCents: 0 }), 6)
assert.equal(perPersonCap({ tier: { max_per_person: 1 }, dueCents: 2000, sellTickets: true }), 1)
assert.equal(perPersonCap({ tier: { max_per_person: '4' }, dueCents: 2000, sellTickets: false, reservePayLater: true }), 4)
for (const bad of [0, 11, 2.5, 'x', '', null, true]) assert.equal(tierOverride({ max_per_person: bad }), null, String(bad))

const quote = { sell_tickets: false, reserve_pay_later: true, tiers: [{ id: 'adm', due_cents: 2000 }, { id: 'vip', due_cents: 5000 }, { id: 'fr', due_cents: 0 }] }
const raw = [{ id: 'adm', name: 'ADM', price: 20 }, { id: 'vip', name: 'VIP', price: 50, max_per_person: 6 }, { id: 'fr', name: 'Free', price: 0 }]
assert.equal(capProblem({ quote, rawTiers: raw, items: [{ tier_id: 'adm', qty: 2 }] }), null)
assert.deepEqual(capProblem({ quote, rawTiers: raw, items: [{ tier_id: 'adm', qty: 3 }] }), { cap: 2, held: 0, qty: 3 })
assert.deepEqual(capProblem({ quote, rawTiers: raw, heldByTier: { adm: 1 }, items: [{ tier_id: 'adm', qty: 2 }] }), { cap: 2, held: 1, qty: 2 }, 'held counts')
assert.equal(capProblem({ quote, rawTiers: raw, items: [{ tier_id: 'vip', qty: 6 }] }), null, 'override raises the door cap')
assert.equal(capProblem({ quote, rawTiers: raw, items: [{ tier_id: 'vip', qty: 7 }] })?.cap, 6)
assert.equal(capProblem({ quote, rawTiers: raw, items: [{ tier_id: 'fr', qty: 3 }] })?.cap, 2)
assert.equal(capProblem({ quote, rawTiers: raw, items: [{ tier_id: 'adm', qty: 0 }] }), null, 'qty 0 ignored')
// paid event
const paid = { sell_tickets: true, reserve_pay_later: true, tiers: quote.tiers }
assert.equal(capProblem({ quote: paid, rawTiers: raw, items: [{ tier_id: 'adm', qty: 10 }] }), null)
assert.equal(capProblem({ quote: paid, rawTiers: raw, heldByTier: { adm: 8 }, items: [{ tier_id: 'adm', qty: 3 }] }), null, 'paid: 8 held + 3 more is under 30')
// no tiers: one plain reservation is free: 2
assert.equal(capProblem({ quote: { tiers: [] }, rawTiers: [], items: [{ tier_id: null, qty: 3 }] })?.cap, 2)
assert.equal(capProblem({ quote: { tiers: [] }, rawTiers: [], items: [{ tier_id: null, qty: 2 }] }), null)
// tiers without ids are addressed by position (i1, i2)
assert.equal(capProblem({ quote: { sell_tickets: true, tiers: [{ id: 'i1', due_cents: 1000 }] }, rawTiers: [{ name: 'GA', price: 10 }], items: [{ tier_id: 'i1', qty: 10 }] }), null)
// account limit 30 (user, 2026-12-31): holding 7 paid tickets, buying 7 more is allowed
assert.equal(capProblem({ quote: paid, rawTiers: raw, heldByTier: { adm: 7 }, items: [{ tier_id: 'adm', qty: 7 }] }), null, 'paid: 7 held + 7 more')
assert.equal(capProblem({ quote: paid, rawTiers: raw, heldByTier: { adm: 20 }, items: [{ tier_id: 'adm', qty: 10 }] }), null, 'paid: 20 held + 10 = 30')
assert.deepEqual(capProblem({ quote: paid, rawTiers: raw, heldByTier: { adm: 21 }, items: [{ tier_id: 'adm', qty: 10 }] }), { cap: 30, held: 21, qty: 10 }, 'paid: 31st refused')
// free, reserve-only and creator limits are unchanged by the 30
assert.equal(capProblem({ quote, rawTiers: raw, heldByTier: { adm: 2 }, items: [{ tier_id: 'adm', qty: 1 }] })?.cap, 2, 'reserve-only stays 2')
assert.equal(capProblem({ quote: paid, rawTiers: raw, heldByTier: { vip: 6 }, items: [{ tier_id: 'vip', qty: 1 }] })?.cap, 6, 'creator per-person limit stays')
assert.equal(capProblem({ quote: paid, rawTiers: raw, heldByTier: { fr: 2 }, items: [{ tier_id: 'fr', qty: 1 }] })?.cap, 2, 'free stays 2')
console.log('ticketCaps ok')
