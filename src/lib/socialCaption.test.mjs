import assert from 'node:assert/strict'
import { buildCaption, captionForSet, ticketLine, lineupLine, hashtagsFor, captionProblem, eventBlock } from './socialCaption.js'

const now = new Date('2026-12-05T12:00:00Z')
const base = {
  id: 'eeeeeeee-0000-4000-8000-000000000001', title: 'Alpha Friday', event_date: '2026-12-11', start_time: '21:00:00', end_time: '02:00:00',
  venue: 'Club Alpha', city: 'Detroit', entertainers: [{ id: '1', name: 'Dj Red' }], promoters: [{ id: '2', name: 'PROMO ONE' }],
  ticket_pricing_tiers: null, ticket_price_raw: null,
}
const o = { origin: 'https://example.test', now }

// whole block, nothing extra
assert.equal(eventBlock(base, o), 'Alpha Friday\nFri, Dec 11 at 9 PM – 2 AM\nClub Alpha, Detroit\nWith Dj Red, PROMO ONE\nhttps://example.test/e/eeeeeeee-0000-4000-8000-000000000001')
// year only when not this year (the one allowed inference)
assert.match(eventBlock({ ...base, event_date: '2027-01-02' }, o), /Sat, Jan 2, 2027 at 9 PM/)

// no tiers printed -> no ticket line at all (no "Free", no "price not listed", no "General Admission")
for (const tiers of [null, [], [{ name: '', price: null }]]) assert.equal(ticketLine({ ...base, ticket_pricing_tiers: tiers }), '')
const noTiers = buildCaption([base], o)
assert.doesNotMatch(noTiers, /free|\$|general admission|tickets?|ga\b|link in bio|#/i, noTiers)

// the old app's invented default tier is never shown
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'General Admission', price: 0, quantity: 100 }] }), '')
// ...unless the flyer text actually printed it
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'General Admission', price: 0 }], ticket_price_raw: 'General Admission FREE' }), 'General Admission Free')
// price 0 without a printed FREE: price dropped, never "Free"
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'Door', price: 0 }], ticket_price_raw: '$0 door' }), 'Door')
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: '', price: 0 }] }), '')
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: '', price: 0 }], ticket_price_raw: 'FREE B4 11' }), 'Free')
// null price is not zero
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'VIP', price: null }] }), 'VIP')
// printed prices and labels come through as printed, no label invented for a bare price
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'Early Bird', price: 20 }, { name: '', price: 35.5 }] }), 'Early Bird $20 · $35.50')
assert.doesNotMatch(ticketLine({ ...base, ticket_pricing_tiers: [{ price: 15 }] }), /ticket|general|ga/i)

// lineup: placeholders skipped, dupes removed, empty -> no line
assert.equal(lineupLine({ entertainers: [{ name: 'Unnamed entertainer 1' }, { name: 'DJ X' }], promoters: [{ name: 'dj x' }] }), 'With DJ X')
assert.equal(lineupLine({ entertainers: [], promoters: [] }), '')

// hashtags: off by default, from printed names only when on
assert.doesNotMatch(buildCaption([base], o), /#/)
assert.equal(hashtagsFor([base]).join(' '), '#ClubAlpha #DjRed #PROMOONE')
const withTags = buildCaption([base], { ...o, includeHashtags: true })
assert.ok(withTags.endsWith('\n\n#ClubAlpha #DjRed #PROMOONE'), withTags)
assert.ok(hashtagsFor(Array.from({ length: 40 }, (_, i) => ({ venue: `Venue ${String.fromCharCode(65 + (i % 26))}${i}` }))).length === 30, 'cap 30')

// set order kept, blank line between events
const two = buildCaption([{ ...base, id: 'b', title: 'Second' }, base], o)
assert.ok(two.indexOf('Second') < two.indexOf('Alpha Friday') && two.includes('\n\nAlpha Friday'), two)

// override wins; empty override falls back to auto; set toggles hashtags
assert.equal(captionForSet({ caption: '  Hand written  ' }, [base], o), 'Hand written')
assert.equal(captionForSet({ caption: '', include_hashtags: true }, [base], o), withTags)

// a missing title falls back the same way the cards do (never "Event at ...")
assert.match(buildCaption([{ ...base, title: 'IMG_1234' }], o), /^Dj Red|^Club Alpha|^PROMO|^Untitled event|^[^\n]+/)
assert.doesNotMatch(buildCaption([{ ...base, title: '' }], o), /Event at/)

// no city repeat
assert.match(eventBlock({ ...base, venue: 'Club Alpha, Detroit' }, o), /\nClub Alpha, Detroit\n/)
assert.doesNotMatch(eventBlock({ ...base, venue: 'Club Alpha, Detroit' }, o), /Detroit, Detroit/)

// IG limit
assert.equal(captionProblem('x'.repeat(2200), 'instagram'), null)
assert.match(captionProblem('x'.repeat(2201), 'instagram'), /^validation: /)
assert.equal(captionProblem('x'.repeat(5000), 'facebook'), null)
console.log('socialCaption: ok')
