// Run with: node src/lib/tiers.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
const { priceOf, cleanTiers, tierPriceText, formatTier } = await import('./tiers.js')
assert.equal(priceOf({ price: null }), null)
assert.equal(priceOf({}), null)
assert.equal(priceOf({ price: '' }), null)
assert.equal(priceOf({ price: 0 }), 0)
assert.equal(priceOf({ price: '0' }), 0)
assert.equal(priceOf({ price: 20 }), 20)
assert.equal(priceOf({ price: -5 }), null)
assert.equal(priceOf({ price: true }), null)
assert.deepEqual(cleanTiers([]), [])
assert.deepEqual(cleanTiers(null), [])
assert.deepEqual(cleanTiers([{ name: '', price: null, quantity: 100 }]), [], 'an empty tier is not saved')
assert.deepEqual(cleanTiers([{ name: 'VIP', price: null }]), [{ name: 'VIP', price: null }], 'a label with no price stays null, not 0')
assert.deepEqual(cleanTiers([{ name: 'Ladies Free', price: 0 }]), [{ name: 'Ladies Free', price: 0 }])
assert.deepEqual(cleanTiers([{ name: '', price: 20 }]), [{ name: '', price: 20 }], 'a price with no printed label keeps the empty label')
assert.deepEqual(cleanTiers([{ label: 'Door', price: 10, quantity: 100 }]), [{ name: 'Door', price: 10, quantity: 100 }], 'a typed quantity is kept')
assert.deepEqual(cleanTiers([{ name: 'GA', price: 15, quantity: null }, { name: 'X', price: 5, quantity: '' }]), [{ name: 'GA', price: 15 }, { name: 'X', price: 5 }], 'no invented quantity')
assert.equal(tierPriceText({ price: null }), 'price not listed')
assert.equal(tierPriceText({ price: 0 }), 'Free')
assert.equal(tierPriceText({ price: 12.5 }), '$12.50')
assert.deepEqual(cleanTiers([{ name: 'General Admission', price: 25 }, { name: 'Before 11PM', price: 10 }]), [{ name: 'General Admission', price: 25 }, { name: 'Before 11PM', price: 10 }], 'printed labels are kept verbatim')
assert.equal(formatTier({ name: '', price: 20 }), '$20', 'an unlabeled printed price shows just the price')
assert.equal(formatTier({ name: '  ', price: 20 }), '$20')
assert.equal(formatTier({ price: 20 }), '$20')
assert.equal(formatTier({ name: 'EARLY BIRD', price: 15 }), 'EARLY BIRD ($15)', 'a printed label is shown verbatim')
assert.equal(formatTier({ name: 'General Admission', price: 25 }), 'General Admission ($25)')
assert.equal(formatTier({ name: '', price: 0 }), 'Free')
assert.equal(formatTier({ name: '', price: null }), 'price not listed')
// contract v1.1 §3.1: cleanTiers keeps the per-tier `discount` (dollars off) when it is real, and drops it when it isn't
assert.deepEqual(cleanTiers([{ name: 'GA', price: 20, discount: 5 }]), [{ name: 'GA', price: 20, discount: 5 }], 'discount survives cleanTiers')
assert.deepEqual(cleanTiers([{ name: 'GA', price: 20, discount: '5' }]), [{ name: 'GA', price: 20, discount: 5 }], 'typed text becomes a number')
assert.equal(cleanTiers([{ name: 'GA', price: 20, discount: 0 }])[0].discount, undefined, '0 is no discount')
assert.equal(cleanTiers([{ name: 'GA', price: 20, discount: 25 }])[0].discount, undefined, 'more than the price is dropped')
assert.equal(cleanTiers([{ name: 'GA', price: null, discount: 5 }])[0].discount, undefined, 'no price, no discount')
// Free RSVP as a $0 tier: Sell ON starts the list with it; nothing adds it silently to an event that already sells
{
  const T = await import('./tiers.js'); const M = await import('./myEvents.js'); const E = await import('./ticketEngine.js'); const K = await import('../../api/_lib/ticketMath.js')
  const paid = [{ id: 'trgwxs7', name: 'Birthday Package', price: 120, quantity: 30, package: { seats: 6 } }]
  assert.equal(T.hasFreeTier(paid), false); assert.equal(T.hasFreeTier([{ name: 'Free', price: 0 }]), true); assert.equal(T.hasFreeTier([{ name: 'GA', price: null }]), false, 'no price is not free')
  const on = T.withFreeRsvp(paid, { auto: true, rand: () => 'abc123' })
  assert.equal(on.length, 2); assert.deepEqual(on[0], { id: 'tabc123', name: 'RSVP', price: 0, notes: '', quantity: '', _auto: true }, 'RSVP first, ticked')
  assert.deepEqual(on[1], paid[0], 'the paid tier is untouched')
  assert.deepEqual(T.cleanTiers(on)[0], { id: 'tabc123', name: 'RSVP', price: 0 }, 'saved as a plain $0 tier (no _auto, no quantity)')
  assert.deepEqual(T.withFreeRsvp(on), on, 'already there: no second one')
  assert.deepEqual(T.withFreeRsvp([{ name: 'Free entry', price: 0 }, ...paid]).length, 2, 'any $0 tier counts: none is added')
  assert.equal(T.withFreeRsvp([]).length, 1, 'an empty list starts with it')
  // Sell off takes back only the untouched one Sell added; a host-edited or quick-action row stays
  assert.deepEqual(T.dropAutoFreeRsvp(on), paid)
  assert.equal(T.dropAutoFreeRsvp([{ ...on[0], quantity: 20 }, ...paid]).length, 2, 'a quantity makes it the host\'s')
  assert.equal(T.dropAutoFreeRsvp([{ ...on[0], name: 'Free list' }, ...paid]).length, 2, 'renamed: the host\'s')
  assert.equal(T.dropAutoFreeRsvp(T.withFreeRsvp(paid)).length, 2, 'added by the quick action (no _auto): stays')
  assert.equal(T.hasFreeTier(T.dropAutoFreeRsvp(on)), false)
  // Edit of an event that already sells with no free tier: opening it and saving adds nothing
  const ev = { id: 'e1', title: 'AFRO', event_date: '2027-01-07T00:00:00+00:00', sell_tickets: true, rsvp_enabled: true, ticket_pricing_tiers: paid.map(({ quantity, ...t }) => t), ticket_tier_quantities: { trgwxs7: 30 } }
  const f = M.fullFormFromEvent(ev)
  assert.equal(T.hasFreeTier(f.tiers), false, 'Edit opens without a free tier')
  const sent = M.editRequest(ev, { ...f, title: 'AFRO 2' }).patch.ticket_pricing_tiers
  assert.ok(!sent || !T.hasFreeTier(sent), 'saving another change adds no free tier')
  // the quick action adds it, and Edit sends the same $0 tier Create would
  const quick = T.withFreeRsvp(f.tiers, { rand: () => 'q1' })
  const saved = M.editRequest(ev, { ...f, tiers: quick }).patch.ticket_pricing_tiers
  assert.deepEqual(saved.map(t => [t.name, t.price]), [['RSVP', 0], ['Birthday Package', 120]])
  assert.equal(saved[1].package.seats, 6, 'the package stays a package')
  assert.deepEqual(T.tiersForSave(on, []).map(t => [t.name, t.price]), [['RSVP', 0], ['Birthday Package', 120]], 'Create sends the same')
  // a $0 tier is the free path: shown Free, cap 2, no card
  assert.equal(T.tierPriceText({ price: 0 }), 'Free')
  assert.equal(K.perPersonCap({ tier: { price: 0 }, dueCents: 0, sellTickets: true, reservePayLater: false }), 2, 'free: 2 per person')
  assert.equal(K.perPersonCap({ tier: { price: 120 }, dueCents: 12000, sellTickets: true, reservePayLater: false }), 10)
}
console.log('tiers tests passed')

// RSVP rename + Free rule (user, 2026-12-18)
{
  const T = await import('./tiers.js'); const ET = await import('./eventTime.js'); const K = await import('./listingKit.js'); const R = await import('./rsvp.js')
  assert.equal(T.FREE_RSVP_NAME, 'RSVP')
  assert.equal(T.tierDisplayName('Free RSVP'), 'RSVP', 'the app\'s old label shows as RSVP')
  assert.equal(T.tierDisplayName('FREE RSVP'), 'FREE RSVP', 'a flyer\'s printed FREE RSVP stays verbatim')
  assert.equal(T.cleanTiers([{ name: 'Free RSVP', price: 0 }])[0].name, 'Free RSVP', 'saving keeps the stored name (no silent data rewrite)')
  assert.deepEqual(T.dropAutoFreeRsvp([{ name: 'Free RSVP', price: 0, notes: '', quantity: '', _auto: true }]), [], 'an auto row from before the rename is still taken back')
  for (const s of ['FREE', 'FREE B4 11', 'FREE BEFORE 10PM • $10 AFTER', 'NO COVER', 'No cost', 'LADIES FREE Until Midnight', 'FREE RSVP']) assert.equal(T.flyerSaysFree(s), true, s)
  for (const s of ['', null, 'Reserve your spot for free and pay at the door', 'RESERVE YOUR SPOT FOR FREE', 'RSVP for free', 'RSVP free, pay at the door', '$20']) assert.equal(T.flyerSaysFree(s), false, String(s))
  assert.equal(ET.minPriceLabel({ ticket_price: 0, ticket_price_raw: 'Reserve your spot for free and pay at the door' }), '', 'free reservation is not Free')
  assert.equal(ET.minPriceLabel({ ticket_price: 0, ticket_price_raw: 'FREE B4 11' }), 'Free')
  assert.equal(ET.minPriceLabel({ ticket_price: 0, ticket_price_raw: 'NO COVER' }), 'Free', 'no cost = Free')
  const afro = { ticket_pricing_tiers: [{ id: 'tfree7k', name: 'Free RSVP', notes: '', price: 0 }, { id: 'b', name: 'Birthday Package', price: 120 }] }
  assert.equal(ET.minPriceLabel(afro), '$120', 'the app\'s $0 RSVP tier does not make the event Free')
  assert.equal(ET.ticketPillLabel(afro), '$120')
  assert.equal(ET.minPriceLabel({ ticket_pricing_tiers: [{ name: 'RSVP', price: 0 }] }), '', 'a $0 RSVP tier alone shows no price')
  assert.equal(ET.minPriceLabel({ ticket_pricing_tiers: [{ name: 'FREE RSVP', price: 0 }] }), 'Free', 'printed FREE RSVP stays Free')
  assert.equal(ET.minPriceLabel({ ticket_pricing_tiers: [{ name: 'ADMISSION', price: 0 }] }), 'Free')
  assert.equal(T.tierPriceText({ name: 'Free RSVP', price: 0 }), '', 'RSVP tier: name alone, no $0')
  assert.equal(T.tierPriceText({ name: 'GA', price: 0 }), 'Free')
  assert.equal(T.formatTier({ name: 'Free RSVP', price: 0 }), 'RSVP', 'RSVP tier: name alone')
  assert.equal(R.tierChip({ name: 'Free RSVP', price: 0 }).name, 'RSVP')
  assert.equal(R.rsvpTiers({ ticket_pricing_tiers: [{ name: 'Free RSVP', price: 0 }] })[0].name, 'RSVP')
  assert.equal(K.priceInfo({ rsvp_enabled: true, ticket_price: 0, ticket_price_raw: 'Reserve your spot for free, pay at the door' }).line, 'RSVP')
  assert.equal(K.priceInfo({ rsvp_enabled: true, ticket_price: 0, ticket_price_raw: 'FREE' }).line, 'Free')
  console.log('RSVP rename + Free rule tests passed')
}
{
  const S = await import('./eventSeo.js')
  const o = (p) => S.eventJsonLd({ id: 'x', title: 'T', status: 'active', event_date: '2027-01-07T00:00:00+00:00', ...p }, { pageUrl: 'https://highenergy.app/e/x', image: '', now: new Date('2026-12-18T12:00:00Z') }).offers
  const afro = o({ sell_tickets: true, rsvp_enabled: true, ticket_pricing_tiers: [{ name: 'Free RSVP', price: 0 }, { name: 'Birthday Package', price: 120 }] })
  assert.ok(!JSON.stringify(afro).includes('"price":0'), 'SEO: the app RSVP tier is not a price 0 offer')
  assert.ok(!JSON.stringify(afro).includes('Free'), 'SEO: no Free')
  console.log('SEO RSVP offer tests passed')
}
{
  const R = await import('./rsvp.js'); const E = await import('./editRows.js')
  assert.equal(R.tierChip({ name: 'Free RSVP', price: 0 }).price, '', 'chip: no Free beside the RSVP tier')
  assert.equal(R.tierChip({ tier_name: 'Free RSVP', tier_price: 0 }).price, '')
  assert.equal(R.tierChip({ name: 'GA', price: 0 }).price, 'Free')
  assert.equal(E.tierLine({ name: 'Free RSVP', price: 0 }), 'RSVP')
  console.log('RSVP tier shows its name alone: passed')
}

// AFRO Plus Dancehall: flyer says "FREE ENTRY WITH RSVP", description "Free entry with RSVP." (user, 2026-12-18: show Free)
{
  const ET = await import('./eventTime.js'); const R = await import('./rsvp.js'); const T = await import('./tiers.js')
  const afro = { description: 'Afro Plus Dancehall with DJ Benga. Free entry with RSVP.', ticket_price: null, ticket_price_raw: null, rsvp_enabled: true, sell_tickets: true,
    ticket_pricing_tiers: [{ id: 'tfree7k', name: 'Free RSVP', notes: '', price: 0 }, { id: 'trgwxs7', name: 'Birthday Package', notes: '', price: 120, package: { slug: 'birthday', type: 'birthday', seats: 6 } }] }
  assert.equal(ET.minPriceLabel(afro), 'Free w/RSVP')
  assert.equal(ET.ticketPillLabel(afro), 'Free w/RSVP')
  assert.equal(ET.minPriceLabel({ ...afro, description: 'A fun night' }), '', 'no free-entry text: the package price is not the entry price')
  assert.equal(ET.minPriceLabel({ ...afro, description: 'Reserve your spot for free and pay at the door' }), '', 'a free reservation is not free entry')
  assert.equal(R.tierChip({ name: 'Free RSVP', price: 0 }, afro).price, 'Free w/RSVP')
  assert.equal(R.tierChip({ name: 'Free RSVP', price: 0 }, { description: 'A fun night' }).price, '')
  assert.equal(T.textSaysFreeEntry('Free entry with RSVP.'), true)
  assert.equal(T.textSaysFreeEntry('Reserve your spot for free'), false)
  console.log('AFRO free entry tests passed')
}

// "Free w/RSVP" (user, 2026-12-18: "its free w/RSVP. not free entry")
{
  const ET = await import('./eventTime.js'); const R = await import('./rsvp.js'); const T = await import('./tiers.js')
  const afro = { description: 'Afro Plus Dancehall with DJ Benga. Free entry with RSVP.', ticket_price: null, ticket_price_raw: null, rsvp_enabled: true, sell_tickets: true,
    ticket_pricing_tiers: [{ id: 'tfree7k', name: 'Free RSVP', notes: '', price: 0 }, { id: 'trgwxs7', name: 'Birthday Package', notes: '', price: 120, package: { slug: 'birthday', type: 'birthday', seats: 6 } }] }
  assert.equal(ET.minPriceLabel(afro), 'Free w/RSVP')
  assert.equal(ET.ticketPillLabel(afro), 'Free w/RSVP')
  assert.equal(ET.ticketPriceLabel(afro), 'Free w/RSVP')
  assert.equal(R.tierChip({ name: 'Free RSVP', price: 0 }, afro).price, 'Free w/RSVP')
  assert.equal(ET.minPriceLabel({ ticket_price: 0, ticket_price_raw: 'FREE' }), 'Free', 'plain free stays Free')
  assert.equal(ET.minPriceLabel({ ticket_pricing_tiers: [{ name: 'ADMISSION', price: 0 }], description: 'Free admission and free booths' }), 'Free')
  assert.equal(ET.minPriceLabel({ ...afro, description: 'Reserve your spot for free and pay at the door' }), '')
  assert.equal(T.freeWithRsvp({ description: 'free entry before 11PM via RSVP' }), true)
  assert.equal(T.freeWithRsvp({ description: 'Free entry before 10PM' }), false)
  console.log('Free w/RSVP tests passed')
}
