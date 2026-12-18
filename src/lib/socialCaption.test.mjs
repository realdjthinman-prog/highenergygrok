import assert from 'node:assert/strict'
import { buildCaption, captionForSet, ticketLine, lineupLine, hashtagsFor, captionProblem, eventBlock, occasionOf } from './socialCaption.js'
import { buildCaption as fallbackCaption, printedTicketLine } from './adminShareCaption.js'

const now = new Date('2026-12-05T12:00:00Z')
const base = {
  id: 'eeeeeeee-0000-4000-8000-000000000001', title: 'Alpha Friday', event_date: '2026-12-11', start_time: '21:00:00', end_time: '02:00:00',
  venue: 'Club Alpha', city: 'Detroit', entertainers: [{ id: '1', name: 'Dj Red' }], promoters: [{ id: '2', name: 'PROMO ONE' }],
  ticket_pricing_tiers: null, ticket_price_raw: null,
}
const o = { origin: 'https://example.test', now }
const link = 'https://example.test/e/eeeeeeee-0000-4000-8000-000000000001'

// whole block: emojis and flair (user, 2026-12-18), details from the stored fields only
assert.equal(eventBlock(base, o), [
  '✨ Alpha Friday ✨', '',
  '📅 Friday, Dec 11 at 9 PM – 2 AM',
  '📍 Club Alpha, Detroit', '',
  '🎧 Music by Dj Red',
  '🎤 Presented by PROMO ONE', '',
  'See you there! 🎉',
  'Details 👇',
  link,
].join('\n'))
// year only when not this year (the one allowed inference)
assert.match(eventBlock({ ...base, event_date: '2027-01-02' }, o), /📅 Saturday, Jan 2, 2027 at 9 PM/)

// no tiers printed -> no ticket line at all (no "Free", no "price not listed", no "General Admission"), and no "Tickets" call
for (const tiers of [null, [], [{ name: '', price: null }]]) assert.equal(ticketLine({ ...base, ticket_pricing_tiers: tiers }), '')
const noTiers = buildCaption([base], o)
assert.doesNotMatch(noTiers, /free|\$|general admission|tickets?|ga\b|link in bio|#/i, noTiers)

// the old app's invented default tier is never shown
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'General Admission', price: 0, quantity: 100 }] }), '')
assert.doesNotMatch(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'General Admission', price: 0, quantity: 100 }] }), /free|\(free\)/i)
// flyer raw text is copied exactly — never rewritten as "Free" or with "(Free)" appended
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'General Admission', price: 0 }], ticket_price_raw: 'FREE BEFORE 10PM' }), 'FREE BEFORE 10PM')
assert.equal(ticketLine({ ...base, ticket_price_raw: 'GA $20 | VIP $40' }), 'GA $20 | VIP $40')
assert.equal(ticketLine({ ...base, ticket_price_raw: '  FREE B4 11  ' }), 'FREE B4 11')
assert.doesNotMatch(ticketLine({ ...base, ticket_price_raw: 'FREE BEFORE 10PM' }), /\(Free\)|\(free\)/)
// a structured tier whose label already says FREE is shown as printed, with no derived suffix
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'FREE BEFORE 10PM', price: 0 }] }), 'FREE BEFORE 10PM')
// price 0 / null without printed raw text: show the label only, never invent "Free"
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'Door', price: 0 }] }), 'Door')
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: '', price: 0 }] }), '')
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'VIP', price: null }] }), 'VIP')
assert.doesNotMatch(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'VIP', price: 0 }] }), /free|\(Free\)/i)
// printed prices and labels come through; no label invented for a bare price; no "(Free)" wrapper
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'Early Bird', price: 20 }, { name: '', price: 35.5 }] }), 'Early Bird $20 · $35.50')
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ price: 15 }] }), '$15')
assert.doesNotMatch(ticketLine({ ...base, ticket_pricing_tiers: [{ price: 15 }] }), /ticket|general|ga|\(Free\)/i)
// a paid entry adds the "Tickets & details" line; stored tier notes are kept
const paid = buildCaption([{ ...base, ticket_pricing_tiers: [{ name: 'VIP', price: 100, notes: '6 tix + table + no min spend' }] }], o)
assert.match(paid, /💎 VIP \$100 · 6 tix \+ table \+ no min spend/)
assert.match(paid, /🎟️ Tickets & details 👇/)

// RSVP tiers (user, 2026-12-18): the app's $0 RSVP tier is never "Free RSVP"; "Free w/RSVP" only when the event says free entry with RSVP
const rsvpTier = { name: 'Free RSVP', notes: '', price: 0 }
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [rsvpTier] }), 'RSVP')
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [{ name: 'RSVP', price: 0 }], description: 'Reserve your spot for free and pay at the door.' }), 'RSVP')
assert.equal(ticketLine({ ...base, ticket_pricing_tiers: [rsvpTier], description: 'Free entry all night.' }), 'Free')
const afro = {
  id: '6a718b46-53f1-43d3-9efb-83a51376f364', title: 'AFRO Plus Dancehall', event_date: '2027-01-07', start_time: '21:00', end_time: '02:00',
  venue: 'The Office Ultra Lounge', city: 'Detroit', entertainers: [{ name: 'DJ Benga' }, { name: 'DJ Stiflah' }, { name: 'High Energy Sound' }],
  promoters: [{ name: 'High Energy Sound' }],
  description: 'Afro Plus Dancehall with DJ Benga, DJ Stiflah and High Energy Sound bringing the best afrobeats and dancehall vibes to Detroit nightlife. Free entry with RSVP.',
  ticket_price_raw: null,
  ticket_pricing_tiers: [rsvpTier, { name: 'Birthday Package', notes: 'Includes: Custom Flyer, Booth, 6 Passes', price: 120, package: { slug: 'birthday', type: 'birthday', seats: 6 } }],
}
assert.equal(ticketLine(afro), 'Free w/RSVP · Birthday Package $120 · Includes: Custom Flyer, Booth, 6 Passes')
const afroCap = buildCaption([afro], o)
assert.match(afroCap, /🎉 Free w\/RSVP\n🎁 Birthday Package \$120/)
assert.doesNotMatch(afroCap, /Free RSVP/)
assert.doesNotMatch(afroCap, /Tickets & details/, 'a birthday package is not an entry price')
assert.equal(occasionOf(afro), '', 'a birthday package does not make the event a birthday')

// lineup: placeholders skipped, dupes removed, empty -> no line
assert.equal(lineupLine({ entertainers: [{ name: 'Unnamed entertainer 1' }, { name: 'DJ X' }], promoters: [{ name: 'dj x' }] }), 'With DJ X')
assert.equal(lineupLine({ entertainers: [], promoters: [] }), '')

// hashtags: off unless the set turns them on; when on, occasion, city, venue and lineup
assert.doesNotMatch(buildCaption([base], o), /#/)
assert.equal(hashtagsFor([base]).join(' '), '#DetroitNightlife #ClubAlpha #DjRed #PromoOne')
const withTags = buildCaption([base], { ...o, includeHashtags: true })
assert.ok(withTags.endsWith('\n\n#DetroitNightlife #ClubAlpha #DjRed #PromoOne'), withTags)
assert.ok(hashtagsFor(Array.from({ length: 40 }, (_, i) => ({ venue: `Venue ${String.fromCharCode(65 + (i % 26))}${i}` }))).length <= 30, 'cap 30')
assert.ok(hashtagsFor(Array.from({ length: 40 }, (_, i) => ({ city: 'Detroit', entertainers: Array.from({ length: 3 }, (_, j) => ({ name: `Act ${i} ${j}` })) }))).length === 30, 'cap 30')

// New Year's Eve: occasion emojis, stored description parts, invitation
const nye = {
  id: '552742ab-024b-4184-9423-0a79ceb35ddf', title: "NEW YEAR'S EVE BALL CALLED BOSS fi every BOSS", event_date: '2026-12-31',
  venue: 'CLUB CARIBBEAN', city: 'Detroit', description: 'THE BIG NEW YEARS CELEBRATION | COMPLIMENTARY CHAMPAGNE UNTIL MIDNIGHT.',
  entertainers: [{ name: 'High Energy Sound' }, { name: 'BUJU MENTAL' }, { name: 'IMPRESSIVE MOVEMENTS SOUND' }], promoters: [{ name: 'High Energy Sound' }],
  ticket_pricing_tiers: [{ name: 'ADM', price: 20 }, { name: 'VIP', notes: '6 tix + table + no min spend', price: 100 }],
}
assert.equal(occasionOf(nye), 'nye')
assert.equal(buildCaption([nye], { ...o, includeHashtags: true }), [
  "🥂✨ New Year's Eve Ball Called Boss fi every Boss 🥂✨", '',
  '✨ The Big New Years Celebration',
  '🍾 Complimentary Champagne Until Midnight', '',
  '📅 Thursday, Dec 31',
  '📍 Club Caribbean, Detroit', '',
  '🎧 Music by High Energy Sound, BUJU MENTAL & IMPRESSIVE MOVEMENTS SOUND', '',
  '🎟️ ADM $20',
  '💎 VIP $100 · 6 tix + table + no min spend', '',
  'Ring in the new year with us! 🎆',
  '🎟️ Tickets & details 👇',
  'https://example.test/e/552742ab-024b-4184-9423-0a79ceb35ddf', '',
  '#NewYearsEve #NYE #DetroitNightlife #ClubCaribbean #HighEnergySound #BujuMental #ImpressiveMovementsSound',
].join('\n'))
assert.equal(occasionOf({ title: 'Ugly Sweater Xmas Party' }), 'christmas')
assert.equal(occasionOf({ title: "Maya's Birthday Bash" }), 'birthday')

// multi-event carousel: compact blocks, set order kept, blank line between events, one closing invitation
const two = buildCaption([{ ...base, id: 'b', title: 'Second' }, base], o)
assert.ok(two.indexOf('Second') < two.indexOf('Alpha Friday') && two.includes('\n\n✨ Alpha Friday\n'), two)
assert.ok(two.endsWith('\n\nSee you there! 🎉'), two)
assert.equal((two.match(/See you there/g) || []).length, 1, 'no per-event invitation in a carousel')
assert.doesNotMatch(two, /Music by|Details 👇/)

// override wins exactly (trimmed); empty override falls back to auto; set toggles hashtags
assert.equal(captionForSet({ caption: '  Hand written 😀 #mine  ' }, [base], o), 'Hand written 😀 #mine')
assert.equal(captionForSet({ caption: 'Line 1\n\nLine 2' }, [base], o), 'Line 1\n\nLine 2')
assert.equal(captionForSet({ caption: '', include_hashtags: true }, [base], o), withTags)
assert.equal(captionForSet({ caption: 'Mine', include_hashtags: true }, [base], o), 'Mine')

// a missing title falls back the same way the cards do (never "Event at ...")
assert.match(buildCaption([{ ...base, title: 'IMG_1234' }], o), /^✨ (Dj Red|Club Alpha|PROMO|Untitled event|[^\n]+) ✨/)
assert.doesNotMatch(buildCaption([{ ...base, title: '' }], o), /Event at/)

// no city repeat
assert.match(eventBlock({ ...base, venue: 'Club Alpha, Detroit' }, o), /\n📍 Club Alpha, Detroit\n/)
assert.doesNotMatch(eventBlock({ ...base, venue: 'Club Alpha, Detroit' }, o), /Detroit, Detroit/)
// address only when the card carries one
assert.match(eventBlock({ ...base, venue_address: '1 Main St, Detroit, MI' }, o), /📍 Club Alpha, Detroit\n1 Main St, Detroit, MI/)

// the local fallback uses the same builder
assert.equal(fallbackCaption([nye, afro], o), buildCaption([nye, afro], o))
assert.equal(printedTicketLine(afro), ticketLine(afro))

// IG limit
assert.equal(captionProblem('x'.repeat(2200), 'instagram'), null)
assert.match(captionProblem('x'.repeat(2201), 'instagram'), /^validation: /)
assert.equal(captionProblem('x'.repeat(5000), 'facebook'), null)
console.log('socialCaption: ok')
