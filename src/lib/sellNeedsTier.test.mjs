import assert from 'node:assert/strict'
import { validateEventForm, newTierRow } from './myEvents.js'
import { BLANK_TIX, ticketProblems, ticketsPlan } from './createTickets.js'
import { SELL_NEEDS_TIER, hasTier, isBlankNewTier, pruneBlankTiers } from './tiers.js'

// Sell tickets needs at least one tier. A label alone ("Door") counts; a blank row does not. Never invents a price or "Free".
const base = { title: 'Night', event_date: '2026-12-19', start_time: '21:00', end_time: '', end_date: '', ticket_url: '', status: 'active', rsvp_capacity: '', rsvp_perk: '' }

// ---- helpers
assert.equal(hasTier([]), false)
assert.equal(hasTier(undefined), false)
assert.equal(hasTier([newTierRow()]), false, 'a blank new row is not a tier')
assert.equal(hasTier([{ name: 'Door', price: '' }]), true, 'a label alone counts')
assert.equal(hasTier([{ name: '', price: 10 }]), true, 'a price alone counts')
assert.equal(hasTier([{ name: '', price: 0 }]), true, 'a printed 0 (FREE) is a tier')
assert.equal(hasTier([{ name: '  ', price: '', notes: 'fine print only' }]), false, 'fine print alone is not a tier')
assert.equal(isBlankNewTier(newTierRow()), true)
assert.equal(isBlankNewTier({ ...newTierRow(), name: 'Door' }), false)
assert.equal(isBlankNewTier({ name: '', price: '' }), false, 'a saved row (not new) is never dropped')
assert.deepEqual(pruneBlankTiers([{ name: 'Advance', price: 10 }, newTierRow()]), [{ name: 'Advance', price: 10 }])
assert.deepEqual(pruneBlankTiers([newTierRow(), newTierRow()]), [])
assert.deepEqual(pruneBlankTiers(null), [])

// ---- Edit: validateEventForm with the pending Sell switch (want_sell)
assert.deepEqual(validateEventForm({ ...base, tiers: [] }), {}, 'Sell off, no tiers: fine as before')
assert.deepEqual(validateEventForm({ ...base, tiers: [], want_sell: false }), {})
assert.equal(validateEventForm({ ...base, tiers: [], want_sell: true }).tiers, SELL_NEEDS_TIER, 'Sell on, zero tiers: blocked')
assert.equal(validateEventForm({ ...base, tiers: [newTierRow()], want_sell: true }).tiers, SELL_NEEDS_TIER, 'Sell on, only a blank row: the sell hint, not "Give each tier a name"')
assert.deepEqual(validateEventForm({ ...base, tiers: [{ name: 'Door', price: '' }], want_sell: true }), {}, 'a label-only tier is enough')
assert.deepEqual(validateEventForm({ ...base, tiers: [{ name: 'Advance', price: 10 }], want_sell: true }), {})
assert.deepEqual(validateEventForm({ ...base, tiers: [{ name: '', price: 15 }], want_sell: true }), {}, 'a printed door price alone is enough')
assert.ok(validateEventForm({ ...base, tiers: [{ name: 'Door', price: -1 }], want_sell: true }).tiers, 'other tier rules still apply')
assert.notEqual(validateEventForm({ ...base, tiers: [{ name: 'Door', price: -1 }], want_sell: true }).tiers, SELL_NEEDS_TIER)

// ---- Edit, soft rule: loaded with Sell already on and zero tiers -> warn only, other edits save
assert.deepEqual(validateEventForm({ ...base, tiers: [], want_sell: true, sell_loaded_on: true }), {}, 'existing event, Sell already on, zero tiers: not blocked')
assert.notEqual(validateEventForm({ ...base, tiers: [newTierRow()], want_sell: true, sell_loaded_on: true }).tiers, SELL_NEEDS_TIER, 'existing event: the sell rule does not block (a blank row left open still asks for a name, as before)')
assert.ok(validateEventForm({ ...base, tiers: [{ name: 'Door', price: -1 }], want_sell: true, sell_loaded_on: true }).tiers, 'existing event: other tier rules still apply')
// ---- Edit: Sell newly turned on in this edit with zero tiers -> blocked
assert.equal(validateEventForm({ ...base, tiers: [], want_sell: true, sell_loaded_on: false }).tiers, SELL_NEEDS_TIER, 'Sell newly turned on, zero tiers: blocked')
assert.equal(validateEventForm({ ...base, tiers: [newTierRow()], want_sell: true, sell_loaded_on: false }).tiers, SELL_NEEDS_TIER, 'Sell newly turned on, only a blank row: blocked')
assert.deepEqual(validateEventForm({ ...base, tiers: [{ name: 'Door', price: '' }], want_sell: true, sell_loaded_on: false }), {}, 'Sell newly turned on, label-only tier: fine')
assert.deepEqual(validateEventForm({ ...base, tiers: [], want_sell: false, sell_loaded_on: true }), {}, 'Sell turned off: fine')

// ---- Create: ticketProblems (blocks publish)
const door = { ...BLANK_TIX, rsvp_enabled: true, reserve_pay_later: true }
assert.deepEqual(ticketProblems({ ticket_url: '', tiers: [], tix: door }), {}, 'RSVP with no tiers is still fine')
assert.equal(ticketProblems({ ticket_url: '', tiers: [], tix: { ...door, sell: true } }).tiers, SELL_NEEDS_TIER, 'Sell on, zero tiers: publish blocked')
assert.equal(ticketProblems({ ticket_url: '', tiers: [newTierRow()], tix: { ...door, sell: true } }).tiers, SELL_NEEDS_TIER, 'only a blank row: blocked')
assert.deepEqual(ticketProblems({ ticket_url: '', tiers: [{ name: 'Door', price: '' }], tix: { ...door, sell: true } }), {}, 'a label-only tier is enough')
assert.deepEqual(ticketProblems({ ticket_url: '', tiers: [{ name: 'Advance', price: 10 }], tix: { ...door, sell: true } }), {})
assert.deepEqual(ticketProblems({ ticket_url: 'https://x.co/t', tiers: [], tix: { ...door, sell: true } }), {}, 'Link mode ignores Sell')
assert.equal(ticketsPlan({ ticket_url: '', tix: { ...door, sell: true } }).sell, true, 'the plan itself is unchanged (the block is the problem list)')
console.log('sellNeedsTier tests ok')
