// The app-like Edit screen's row values and error mapping. Run: node src/lib/editRows.test.mjs
import assert from 'node:assert/strict'
import { ROW_OF_FIELD, ROW_ORDER, rowsWithProblems, firstProblemRow, tierLine, tiersSummary, linkSummary, descriptionSummary, lineupRowSummary, rsvpRowSummary, detailsRowSummary, summaries, ticketMode, parsePerk, composePerk, detailsSectionSummary, ticketsSectionSummary, entertainmentSummary, moreSummary } from './editRows.js'
import { validateEventForm } from './myEvents.js'

// every key the validator can return lands on a row
const bad = validateEventForm({ title: '', event_date: 'nope', start_time: '25:00', end_date: 'x', dates: [], rsvp_capacity: '-1', rsvp_perk: 'x'.repeat(500), ticket_url: 'not a url', tiers: [{ name: 'a', price: 'x' }] })
for (const k of Object.keys(bad)) assert.ok(ROW_OF_FIELD[k], `validator key ${k} has a row`)
for (const id of Object.values(ROW_OF_FIELD)) assert.ok(ROW_ORDER.includes(id), id)
const probs = rowsWithProblems(bad, { status_reason: 'Say why' }, null, { title: '' })
assert.ok(probs.has('title') && probs.has('when') && probs.has('tiers') && probs.has('link') && probs.has('rsvp') && probs.has('status'))
assert.equal(firstProblemRow(probs), 'title'); assert.equal(firstProblemRow(new Set()), null)
assert.equal(rowsWithProblems({ title: '' }).size, 0, 'an empty message is not a problem')

// tiers: the printed label and the printed price; no price = none shown, never "Free"
assert.equal(tierLine({ name: 'VIP Table', price: 40 }), 'VIP Table $40')
assert.equal(tierLine({ name: 'Door', price: null }), 'Door')
assert.equal(tierLine({ name: '', price: 15.5 }), '$15.50')
assert.equal(tierLine({ name: 'Free entry', price: 0 }), 'Free entry Free', 'only a printed 0 is Free')
assert.equal(tierLine({ name: 'Door', price: '' }), 'Door')
assert.equal(tiersSummary({ tiers: [] }), 'None listed')
assert.equal(tiersSummary({ tiers: [{ name: 'VIP Table', price: 40 }, { name: 'Door', price: null }] }), '2 tiers · VIP Table $40 · Door')
assert.equal(tiersSummary({ tiers: [{ name: 'A', price: 1 }] }), '1 tier · A $1')
assert.equal(tiersSummary({ tiers: [{ name: 'A', price: 1 }, { name: 'B', price: 2 }, { name: 'C', price: '' }, { name: '', price: '' }] }), '3 tiers · A $1 · B $2 +1', 'an empty row is not a tier')
assert.ok(!/free/i.test(tiersSummary({ tiers: [{ name: 'Door', price: null }] })))

assert.equal(linkSummary({ ticket_url: 'https://www.eventbrite.com/e/123/' }), 'eventbrite.com/e/123')
assert.equal(linkSummary({ ticket_url: '' }), 'Not set')
assert.equal(descriptionSummary({ description: ' Two\n floors ' }), 'Two floors'); assert.equal(descriptionSummary({}), 'Not set')
assert.equal(lineupRowSummary({ entertainers: 'A\nB\nC', promoters: 'Promo Co' }), '3 on the lineup: A, B +1 · Promo Co')
assert.equal(lineupRowSummary({ entertainers: '', promoters: '' }), 'Not set')
assert.equal(rsvpRowSummary({ rsvp_enabled: false }), 'Off')
assert.equal(rsvpRowSummary({ rsvp_enabled: true, rsvp_capacity: '', rsvp_perk: '' }), 'no limit')
assert.equal(rsvpRowSummary({ rsvp_enabled: true, rsvp_capacity: '100', rsvp_perk: '$5 off at the door' }), 'limit 100 · $5 off at the door')
assert.equal(detailsRowSummary({ age_restriction: '21+', dress_code: '', category: 'Club' }), '21+ · Club')
assert.equal(detailsRowSummary({}), 'Not set')
assert.equal(summaries({ title: 'Night', dates: [] }).title, 'Night')

// ticket mode comes from what is stored
assert.equal(ticketMode({ sell: true, ticket_url: 'https://x.co' }), 'sell')
assert.equal(ticketMode({ ticket_url: 'https://x.co' }), 'link')
assert.equal(ticketMode({ picked: 'link' }), 'link', 'Link picked, nothing pasted yet')
assert.equal(ticketMode({}), 'prices')
// the discount chips over the free-text perk
assert.deepEqual(parsePerk(''), { kind: 'none', amount: '' })
assert.deepEqual(parsePerk('$5 off'), { kind: 'amount', amount: '5' })
assert.deepEqual(parsePerk('$7.50 OFF'), { kind: 'amount', amount: '7.50' })
assert.deepEqual(parsePerk('10% off'), { kind: 'percent', amount: '10' })
assert.equal(parsePerk('$5 off at the door').kind, 'custom', 'typed text stays as typed')
assert.equal(composePerk('amount', '5'), '$5 off'); assert.equal(composePerk('percent', '10'), '10% off')
assert.equal(composePerk('amount', ''), ''); assert.equal(composePerk('amount', 'abc'), '')
for (const p of ['$5 off', '10% off', '$7.50 off']) { const q = parsePerk(p); assert.equal(composePerk(q.kind, q.amount), p) }
// accordion headers
const f = { title: 'Night', event_date: '2026-12-12', start_time: '21:00', venue: 'Club', city: '', state: '', dates: [], entertainers: 'A\nB\nC', tiers: [{ name: 'VIP', price: 40 }, { name: 'Door', price: '' }], ticket_url: '', rsvp_enabled: true, rsvp_perk: '$5 off', description: '', status: 'cancelled' }
assert.match(detailsSectionSummary(f), /Dec 12.*Club/)
assert.equal(ticketsSectionSummary(f, { mode: 'prices' }), '2 tiers · $5 off')
assert.equal(ticketsSectionSummary({ ...f, rsvp_enabled: false }, { mode: 'sell' }), 'Sell or Reserve · 2 tiers')
assert.equal(ticketMode({ reserve: true }), 'sell', 'booking on = Sell or Reserve')
assert.equal(ticketMode({ reserve: true, picked: 'prices' }), 'prices')
assert.equal(ticketMode({ reserve: true, ticket_url: 'https://x.co' }), 'link', 'a link wins')
assert.equal(ticketsSectionSummary({ ticket_url: 'https://a.co/x', tiers: [] }, { mode: 'link' }), 'a.co/x')
assert.equal(ticketsSectionSummary({ tiers: [] }, { mode: 'prices' }), 'None listed')
assert.equal(entertainmentSummary(f), '3 · A, B +1'); assert.equal(entertainmentSummary({}), 'Not set')
assert.equal(moreSummary(f), 'Cancelled'); assert.equal(moreSummary({ description: 'x', age_restriction: '21+', status: 'active' }), 'Description · 21+')
console.log('editRows ok')
