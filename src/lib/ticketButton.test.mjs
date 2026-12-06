import assert from 'node:assert/strict'
import { ticketPillLabel } from './eventTime.js'
import { classifyTicketHref } from './ticketLink.js'
import { ticketAction } from './ticketAction.js'

// --- cheapest printed price on the pill: "$10", "Free", or nothing (never a fake Free) ---
assert.equal(ticketPillLabel({}), '')
assert.equal(ticketPillLabel({ ticket_price: null }), '')
assert.equal(ticketPillLabel({ ticket_price: '' }), '')
assert.equal(ticketPillLabel({ ticket_price: 10 }), '$10')
assert.equal(ticketPillLabel({ ticket_price: '10' }), '$10')
assert.equal(ticketPillLabel({ ticket_price: 12.5 }), '$12.50')
// a bare 0 is the old site's "no price" default, not Free
assert.equal(ticketPillLabel({ ticket_price: 0 }), '')
assert.equal(ticketPillLabel({ ticket_price: 0, ticket_price_raw: 'FREE B4 11' }), 'Free')
assert.equal(ticketPillLabel({ ticket_pricing_tiers: [{ name: 'VIP', price: null }] }), '')
assert.equal(ticketPillLabel({ ticket_pricing_tiers: [] }), '')
assert.equal(ticketPillLabel({ ticket_pricing_tiers: [{ price: 0 }] }), 'Free')
assert.equal(ticketPillLabel({ ticket_pricing_tiers: [{ price: 30 }, { price: 10 }, { price: 50 }] }), '$10', 'cheapest, not a From/range')
assert.equal(ticketPillLabel({ ticket_pricing_tiers: [{ price: 0 }, { price: 40 }] }), 'Free', 'cheapest is the printed Free tier')
assert.equal(ticketPillLabel({ ticket_price: 99, ticket_pricing_tiers: [{ price: 15 }, { price: 35 }] }), '$15', 'tiers win; show the min only')
assert.equal(ticketPillLabel({ ticket_price: 20, ticket_url: null }), '$20')
assert.equal(ticketPillLabel({ ticket_pricing_tiers: [{ label: 'Door', price: 5 }] }), '$5')

// --- link classification: relative / highenergy* stay in-app; everything else is a new tab ---
assert.deepEqual(classifyTicketHref(''), { kind: 'none', href: '', path: '' })
assert.deepEqual(classifyTicketHref('  '), { kind: 'none', href: '', path: '' })
assert.deepEqual(classifyTicketHref('javascript:alert(1)'), { kind: 'none', href: '', path: '' })
assert.deepEqual(classifyTicketHref('mailto:x@y.com'), { kind: 'none', href: '', path: '' })
assert.equal(classifyTicketHref('/tickets').kind, 'internal')
assert.equal(classifyTicketHref('/tickets').path, '/tickets')
assert.equal(classifyTicketHref('/events/abc/tickets?x=1#pay').path, '/events/abc/tickets?x=1#pay')
assert.equal(classifyTicketHref('tickets/mine').kind, 'internal')
assert.equal(classifyTicketHref('tickets/mine').path, '/tickets/mine')
assert.equal(classifyTicketHref('https://highenergy.app/e/1/tickets').kind, 'internal')
assert.equal(classifyTicketHref('https://highenergy.app/e/1/tickets').path, '/e/1/tickets')
assert.equal(classifyTicketHref('https://www.highenergy.app/tickets').path, '/tickets')
assert.equal(classifyTicketHref('https://highenergygrok.vercel.app/tickets').kind, 'internal')
assert.equal(classifyTicketHref('https://highenergygrok-git-ui-ticket-price-button-energy-b257.vercel.app/tickets').kind, 'internal')
assert.equal(classifyTicketHref('HIGHENERGY.APP/tickets').kind, 'internal')
assert.equal(classifyTicketHref('HIGHENERGY.APP/tickets').path, '/tickets')
assert.equal(classifyTicketHref('https://highenergy.app/tickets', 'https://highenergygrok.vercel.app').kind, 'internal')
assert.equal(classifyTicketHref('https://example.com/t', 'https://example.com').kind, 'internal', 'same origin is in-app')
assert.equal(classifyTicketHref('https://example.com/t', 'https://example.com').path, '/t')
assert.equal(classifyTicketHref('https://JERKXJOLLOF.COM').kind, 'external')
assert.ok(classifyTicketHref('https://JERKXJOLLOF.COM').href.toLowerCase().startsWith('https://jerkxjollof.com'))
assert.equal(classifyTicketHref('Posh.vip').kind, 'external')
assert.ok(/^https:\/\/posh\.vip\/?$/i.test(classifyTicketHref('Posh.vip').href))
assert.equal(classifyTicketHref('https://www.eventbrite.com/e/foo').kind, 'external')

// --- pill action: sheet vs link vs no-op, and when the pill shows ---
const none = ticketAction({})
assert.equal(none.show, false)
assert.equal(none.mode, 'noop')
assert.equal(none.label, '')

const priceOnly = ticketAction({ ticket_price: 10 })
assert.equal(priceOnly.show, true)
assert.equal(priceOnly.label, '$10')
assert.equal(priceOnly.mode, 'noop', 'a single price with no link and no named tier does nothing')

const freeOnly = ticketAction({ ticket_price: 0, ticket_price_raw: 'FREE' })
assert.equal(freeOnly.show, true)
assert.equal(freeOnly.label, 'Free')
assert.equal(freeOnly.mode, 'noop')

const linkOnly = ticketAction({ ticket_url: 'https://JERKXJOLLOF.COM' })
assert.equal(linkOnly.show, true)
assert.equal(linkOnly.label, '')
assert.equal(linkOnly.mode, 'link')
assert.equal(linkOnly.link.kind, 'external')

const internalOnly = ticketAction({ ticket_url: '/tickets' })
assert.equal(internalOnly.mode, 'link')
assert.equal(internalOnly.link.kind, 'internal')

// 0 tiers: never a sheet. A link goes straight there; otherwise a lone price is a no-op.
const zeroTiersPrice = ticketAction({ ticket_price: 10, ticket_pricing_tiers: [] })
assert.equal(zeroTiersPrice.mode, 'noop')
assert.equal(zeroTiersPrice.label, '$10')
assert.equal(zeroTiersPrice.tiers.length, 0)

const emptyTiersButLink = ticketAction({ ticket_url: 'https://posh.vip', ticket_pricing_tiers: [] })
assert.equal(emptyTiersButLink.mode, 'link', '0 tiers plus a link goes straight to the link')
assert.equal(emptyTiersButLink.link.kind, 'external')

const noPriceNoLink = ticketAction({ ticket_pricing_tiers: [{ name: '', price: null }] })
assert.equal(noPriceNoLink.show, false)

// 1 tier, labeled or not: never a sheet. Show the printed price; tap the link if there is one.
const oneNamed = ticketAction({ ticket_pricing_tiers: [{ name: 'Admission', price: 20 }] })
assert.equal(oneNamed.mode, 'noop', 'one printed tier with no link does not open a sheet')
assert.equal(oneNamed.label, '$20')
assert.equal(oneNamed.tiers.length, 1)

const oneUnlabeled = ticketAction({ ticket_pricing_tiers: [{ name: '', price: 20 }] })
assert.equal(oneUnlabeled.mode, 'noop')
assert.equal(oneUnlabeled.label, '$20')

const onePlusLink = ticketAction({ ticket_url: 'https://posh.vip', ticket_pricing_tiers: [{ name: '', price: 20 }] })
assert.equal(onePlusLink.mode, 'link', 'one tier plus a link goes straight to the link, no sheet')
assert.equal(onePlusLink.label, '$20')
assert.equal(onePlusLink.link.kind, 'external')

const oneNamedPlusInternal = ticketAction({ ticket_url: '/tickets', ticket_pricing_tiers: [{ name: 'Admission', price: 10 }] })
assert.equal(oneNamedPlusInternal.mode, 'link')
assert.equal(oneNamedPlusInternal.link.kind, 'internal')
assert.equal(oneNamedPlusInternal.label, '$10')

// 1 free tier (Slow Whine: "FREE RSVP" / 0, no link): pill says Free, tap does nothing.
const slowWhine = ticketAction({ ticket_url: null, ticket_pricing_tiers: [{ label: 'FREE RSVP', price: 0 }] })
assert.equal(slowWhine.show, true)
assert.equal(slowWhine.label, 'Free')
assert.equal(slowWhine.mode, 'noop')
assert.equal(slowWhine.tiers.length, 1)
assert.equal(slowWhine.tiers[0].name, 'FREE RSVP')

// 2 or more tiers: the sheet lists them; a link is offered inside the sheet as Get tickets.
const twoTiers = ticketAction({ ticket_pricing_tiers: [{ label: 'FREE BEFORE 10PM', price: 0 }, { label: '$10 AFTER', price: 10 }] })
assert.equal(twoTiers.show, true)
assert.equal(twoTiers.label, 'Free')
assert.equal(twoTiers.mode, 'sheet')
assert.equal(twoTiers.tiers.length, 2)
assert.equal(twoTiers.tiers[0].name, 'FREE BEFORE 10PM')

const twoTiersPlusLink = ticketAction({
  ticket_url: 'https://posh.vip',
  ticket_pricing_tiers: [{ name: 'Early', price: 15 }, { name: 'Door', price: 20 }],
})
assert.equal(twoTiersPlusLink.mode, 'sheet')
assert.equal(twoTiersPlusLink.label, '$15')
assert.equal(twoTiersPlusLink.link.kind, 'external')

console.log('ticketButton tests passed')
