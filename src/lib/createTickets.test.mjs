import assert from 'node:assert/strict'
import { BLANK_TIX, applyTicketsPlan, planIsEmpty, ticketProblems, ticketsPlan, ticketsReviewLine } from './createTickets.js'

// default (nothing tapped): an empty plan -> no extra call at all
assert.deepEqual(ticketsPlan({ ticket_url: '', tix: BLANK_TIX }), { patch: {}, sell: false })
assert.deepEqual(ticketsPlan({ ticket_url: 'https://x.co/t', tix: BLANK_TIX }), { patch: {}, sell: false })
assert.ok(planIsEmpty(ticketsPlan({})))
assert.deepEqual(ticketProblems({ ticket_url: '', tiers: [], tix: BLANK_TIX }), {})
assert.equal(ticketsReviewLine({ ticket_url: '', tix: BLANK_TIX }), '')

// Reserve only (pay at the door), no limit
const door = { ...BLANK_TIX, rsvp_enabled: true, reserve_pay_later: true }
assert.deepEqual(ticketsPlan({ ticket_url: '', tix: door }), { patch: { rsvp_enabled: true, reserve_pay_later: true }, sell: false })
assert.equal(ticketsReviewLine({ ticket_url: '', tix: door }), 'Reserve only, pay at the door')
// a limit, as the Edit screen sends it (number)
assert.deepEqual(ticketsPlan({ ticket_url: '', tix: { ...door, rsvp_capacity: '50' } }).patch, { rsvp_enabled: true, reserve_pay_later: true, rsvp_capacity: 50 })
assert.ok(ticketProblems({ ticket_url: '', tiers: [], tix: { ...door, rsvp_capacity: 'abc' } }).rsvp_capacity)
// Sell (admin switch) needs booking on; reserve only off = card only
assert.equal(ticketsPlan({ ticket_url: '', tix: { ...door, sell: true } }).sell, true)
assert.equal(ticketsPlan({ ticket_url: '', tix: { ...BLANK_TIX, sell: true } }).sell, false)
assert.equal(ticketsReviewLine({ ticket_url: '', tix: { ...door, sell: true } }), 'Reserve or pay here')
// per-tier discount larger than the price blocks publish
assert.ok(ticketProblems({ ticket_url: '', tiers: [{ name: 'GA', price: 10, discount: 20 }], tix: door }).tiers)
assert.deepEqual(ticketProblems({ ticket_url: '', tiers: [{ name: 'GA', price: 10, discount: 5 }], tix: door }), {})

// Link mode: only the code applies; booking and Sell are ignored even if left on
const link = ticketsPlan({ ticket_url: 'https://www.eventbrite.com/e/1', tix: { ...door, sell: true, ticket_link_code: ' HIGHENERGY ' } })
assert.deepEqual(link, { patch: { ticket_link_code: 'HIGHENERGY' }, sell: false })
assert.ok(ticketProblems({ ticket_url: 'https://x.co', tiers: [], tix: { ...BLANK_TIX, ticket_link_code: 'bad code!' } }).ticket_link_code)
assert.deepEqual(ticketProblems({ ticket_url: '', tiers: [], tix: { ...BLANK_TIX, ticket_link_code: 'bad code!' } }), {}) // not in Link mode: ignored

// applying the plan: edit_event once, then Sell; failures are listed, never thrown
const calls = []
const ok = await applyTicketsPlan({ rpc: async (n, a) => { calls.push([n, a]); return { error: null } }, setSell: async (id, on) => { calls.push(['sell', id, on]) } }, 'ev1', ticketsPlan({ ticket_url: '', tix: { ...door, sell: true } }))
assert.deepEqual(ok, { failed: [] })
assert.deepEqual(calls, [['edit_event', { p_event_id: 'ev1', p_patch: { rsvp_enabled: true, reserve_pay_later: true }, p_lineup: null }], ['sell', 'ev1', true]])
const none = []
assert.deepEqual(await applyTicketsPlan({ rpc: async () => none.push(1), setSell: async () => none.push(2) }, 'ev1', ticketsPlan({ ticket_url: '', tix: BLANK_TIX })), { failed: [] })
assert.equal(none.length, 0)
const bad = await applyTicketsPlan({ rpc: async () => ({ error: { message: 'nope' } }), setSell: async () => { throw new Error('x') } }, 'ev1', ticketsPlan({ ticket_url: '', tix: { ...door, sell: true } }))
assert.deepEqual(bad.failed, ['booking', 'sell'])
console.log('createTickets ok')

// per-tier quantity (user, 2026-12-10): optional; published inside ticket_pricing_tiers[i].quantity, the field the old Create saved and Edit keeps.
import { cleanTiers as ct } from './tiers.js'
assert.deepEqual(ct([{ name: 'ADM', price: 20, quantity: '150' }]), [{ name: 'ADM', price: 20, quantity: 150 }], 'typed quantity is published')
assert.deepEqual(ct([{ name: 'ADM', price: 20, quantity: '' }]), [{ name: 'ADM', price: 20 }], 'empty quantity: nothing added (publishes as today)')
assert.deepEqual(ticketProblems({ tiers: [{ name: 'ADM', price: 20, quantity: '0' }] }), { tiers: 'A ticket quantity must be a whole number above 0' })
assert.deepEqual(ticketProblems({ tiers: [{ name: 'ADM', price: 20, quantity: '2.5' }] }), { tiers: 'A ticket quantity must be a whole number above 0' })
assert.deepEqual(ticketProblems({ tiers: [{ name: 'ADM', price: 20, quantity: '150' }] }), {})
assert.deepEqual(ticketProblems({ tiers: [{ name: 'ADM', price: 20 }] }), {})
console.log('createTickets quantity ok')
