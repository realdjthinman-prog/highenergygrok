import assert from 'node:assert/strict'
import { applyChoice, choiceOptions, seededTix, shortLink, ticketChoice, ticketsRowValue } from './reviewTickets.js'
import { BLANK_TIX, ticketsPlan } from './createTickets.js'

// default: no link -> RSVP, pay at the door, 30 spots (same as ReserveDefault); a link -> untouched
const seeded = seededTix('', BLANK_TIX)
assert.deepEqual({ r: seeded.rsvp_enabled, p: seeded.reserve_pay_later, c: seeded.rsvp_capacity, s: seeded.sell }, { r: true, p: true, c: '30', s: false })
assert.equal(seededTix('https://x.com/t', BLANK_TIX).rsvp_enabled, false)
assert.equal(seededTix('', { ...BLANK_TIX, rsvp_enabled: true, rsvp_capacity: '50' }).rsvp_capacity, '50')
assert.deepEqual(ticketsPlan({ ticket_url: '', tix: seeded }), { patch: { rsvp_enabled: true, reserve_pay_later: true, rsvp_capacity: 30 }, sell: false })

assert.equal(ticketChoice({ ticket_url: 'x.com', tix: seeded }), 'link')
assert.equal(ticketChoice({ ticket_url: '', tix: seeded }), 'rsvp')
assert.equal(ticketChoice({ ticket_url: '', tix: BLANK_TIX }), 'tiers')
assert.equal(ticketChoice({ ticket_url: '', tix: { ...seeded, sell: true } }), 'sell')
assert.deepEqual(choiceOptions('link'), ['link', 'tiers', 'sell'])
assert.deepEqual(choiceOptions('rsvp'), ['rsvp', 'tiers', 'sell'])

// link -> tiers keeps the link in the stash; link comes back
let s = applyChoice('tiers', { ticket_url: 'https://a.com/t', tix: BLANK_TIX })
assert.equal(s.ticket_url, ''); assert.equal(s.stash, 'https://a.com/t'); assert.equal(s.tix.rsvp_enabled, false)
s = applyChoice('link', s)
assert.equal(s.ticket_url, 'https://a.com/t'); assert.equal(s.tix.rsvp_enabled, false)
// rsvp
s = applyChoice('rsvp', { ticket_url: '', tix: BLANK_TIX })
assert.equal(s.tix.rsvp_enabled, true); assert.equal(s.tix.reserve_pay_later, true); assert.equal(s.tix.rsvp_capacity, '30')
// sell is admin-only
assert.equal(applyChoice('sell', { ticket_url: '', tix: seeded }).tix.sell, false)
const sold = applyChoice('sell', { ticket_url: '', tix: seeded }, { canSell: true })
assert.equal(sold.tix.sell, true); assert.equal(ticketsPlan({ ticket_url: '', tix: sold.tix }).sell, true)

assert.equal(shortLink('https://www.eventbrite.com/e/sunday-sessions/'), 'eventbrite.com/e/sunday-sessions')
assert.equal(shortLink('tix.example.com/a'), 'tix.example.com/a')

// row values; never "Free", never an invented price
const tiers = [{ name: 'Early', price: 10 }, { name: 'VIP', price: 25 }]
assert.deepEqual(ticketsRowValue({ ticket_url: '', tiers: [], tix: seeded }), { kind: 'rsvp', main: 'RSVP · 30', extra: '' })
assert.deepEqual(ticketsRowValue({ ticket_url: '', tiers, tix: seeded }), { kind: 'rsvp', main: 'RSVP · 30', extra: '2 tiers · Early $10 · VIP $25' })
assert.deepEqual(ticketsRowValue({ ticket_url: 'https://www.x.com/t', tiers, tix: BLANK_TIX }), { kind: 'link', main: 'x.com/t', extra: '2 tiers' })
assert.deepEqual(ticketsRowValue({ ticket_url: '', tiers, tix: BLANK_TIX }), { kind: 'tiers', main: '2 tiers · Early $10 · VIP $25', extra: '' })
assert.deepEqual(ticketsRowValue({ ticket_url: '', tiers: [], tix: BLANK_TIX }), { kind: 'empty', main: '', extra: '' })
assert.deepEqual(ticketsRowValue({ ticket_url: '', tiers: [{ name: 'GA', price: null }], tix: BLANK_TIX }), { kind: 'tiers', main: 'GA', extra: '' })
assert.equal(ticketsRowValue({ ticket_url: '', tiers: [{ name: '', price: 5 }], tix: seeded }).extra, '$5')
assert.ok(!JSON.stringify(ticketsRowValue({ ticket_url: '', tiers: [{ name: 'GA', price: null }], tix: seeded })).includes('Free'))
console.log('reviewTickets ok')
