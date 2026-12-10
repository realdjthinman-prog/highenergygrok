import assert from 'node:assert/strict'
import { isEventbriteHost, withEventbriteDiscount, ticketLinkWithCode, ticketLinkCodeProblem, cleanTicketLinkCode } from './ticketLinkCode.js'
import { classifyTicketHref } from './ticketLink.js'
import { ticketAction } from './ticketAction.js'
import { editPatch, formFromEvent, validateEventForm } from './myEvents.js'

const coded = (url, code) => ticketLinkWithCode(classifyTicketHref(url, 'https://highenergygrok.vercel.app'), code, url)

// hosts
for (const h of ['eventbrite.com', 'www.eventbrite.com', 'eventbrite.co.uk', 'www.eventbrite.ie', 'eventbrite.ca']) assert.ok(isEventbriteHost(h), h)
for (const h of ['posh.vip', 'evb.gg', 'eventbrite.example.com', 'noteventbrite.com', 'highenergy.app', '']) assert.ok(!isEventbriteHost(h), h)

// Eventbrite: discount added, existing params and hash kept, existing discount replaced
assert.equal(coded('https://www.eventbrite.com/e/best-of-the-best-tickets-123', 'HE10').link.href, 'https://www.eventbrite.com/e/best-of-the-best-tickets-123?discount=HE10')
assert.equal(coded('https://www.eventbrite.com/e/x?aff=oddtdtcreator#tickets', 'HE10').link.href, 'https://www.eventbrite.com/e/x?aff=oddtdtcreator&discount=HE10#tickets')
assert.equal(coded('https://www.eventbrite.com/e/x?discount=OLD&aff=a', 'NEW').link.href, 'https://www.eventbrite.com/e/x?discount=NEW&aff=a')
assert.equal(coded('eventbrite.com/e/x', 'HE10').link.href, 'https://eventbrite.com/e/x?discount=HE10', 'loose link without https')
assert.equal(coded('https://www.eventbrite.co.uk/e/x', ' A_b-1 ').link.href, 'https://www.eventbrite.co.uk/e/x?discount=A_b-1', 'trimmed')
assert.equal(coded('https://www.eventbrite.com/e/x', 'HE10').codeChip, '', 'no chip for Eventbrite')
// URL-encoding
assert.equal(withEventbriteDiscount('https://www.eventbrite.com/e/x', 'A B'), 'https://www.eventbrite.com/e/x?discount=A+B')

// Other outside links: unchanged, chip
let r = coded('https://posh.vip/e/some-party', 'HIGHENERGY')
assert.equal(r.link.href, 'https://posh.vip/e/some-party'); assert.equal(r.codeChip, 'HIGHENERGY')
r = coded('Posh.vip', 'HIGHENERGY'); assert.equal(r.link.href, 'https://posh.vip/'); assert.equal(r.codeChip, 'HIGHENERGY')

// No code / invalid code: exactly as before
for (const c of ['', null, undefined, '   ', 'bad code', 'x'.repeat(41), '<b>']) {
  r = coded('https://www.eventbrite.com/e/x', c); assert.equal(r.link.href, 'https://www.eventbrite.com/e/x', String(c)); assert.equal(r.codeChip, '')
  r = coded('https://posh.vip/e/x', c); assert.equal(r.link.href, 'https://posh.vip/e/x'); assert.equal(r.codeChip, '')
}
// in-app links: never a chip, never changed
r = coded('/events/abc', 'HE10'); assert.equal(r.link.kind, 'internal'); assert.equal(r.codeChip, '')

// validation
assert.equal(ticketLinkCodeProblem(''), ''); assert.equal(ticketLinkCodeProblem(' HE_10-x '), '')
assert.ok(ticketLinkCodeProblem('a b')); assert.ok(ticketLinkCodeProblem('a'.repeat(41))); assert.ok(ticketLinkCodeProblem('é'))
assert.equal(cleanTicketLinkCode('  x '), 'x')

// ticketAction passes the code through (pill + sheet use link.href)
const ev = { id: 'e1', ticket_url: 'https://www.eventbrite.com/e/x', ticket_link_code: 'HE10', ticket_pricing_tiers: [] }
assert.equal(ticketAction(ev).link.href, 'https://www.eventbrite.com/e/x?discount=HE10'); assert.equal(ticketAction(ev).mode, 'link')
const posh = { id: 'e2', ticket_url: 'https://posh.vip/e/y', ticket_link_code: 'HE10' }
assert.equal(ticketAction(posh).link.href, 'https://posh.vip/e/y'); assert.equal(ticketAction(posh).codeChip, 'HE10')
assert.equal(ticketAction({ id: 'e3', ticket_url: 'https://posh.vip/e/y' }).codeChip, '')

// editor save: the code goes in the edit_event patch only when it changed
const base = { id: 'e1', title: 'Night', event_date: '2026-12-12', status: 'active', ticket_url: 'https://posh.vip/e/y' }
const f = formFromEvent(base)
assert.equal(f.ticket_link_code, '')
assert.deepEqual(editPatch(base, f), {})
assert.deepEqual(editPatch(base, { ...f, ticket_link_code: ' HE10 ' }), { ticket_link_code: 'HE10' })
assert.deepEqual(editPatch({ ...base, ticket_link_code: 'HE10' }, { ...f, ticket_link_code: '' }), { ticket_link_code: null })
assert.deepEqual(editPatch({ ...base, ticket_link_code: 'HE10' }, { ...f, ticket_link_code: 'HE10' }), {})
assert.equal(validateEventForm({ ...f, ticket_link_code: 'bad code' }).ticket_link_code, 'Use only letters, numbers, - or _')
assert.equal(validateEventForm({ ...f, ticket_link_code: 'ok_1' }).ticket_link_code, undefined)
console.log('ticketLinkCode: ok')
