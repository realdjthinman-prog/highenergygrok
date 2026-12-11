import assert from 'node:assert/strict'
import { rsvpOffered, reservePath, ticketPath, ticketUrl, tokenFromScan, validateReserve, validateCapacity, filterGuests, totalsLine, capacityLine, reserveErrorText, perkText, validatePerk, accountPrefill } from './rsvp.js'
import { ticketAction } from './ticketAction.js'
import { qrPath } from './qr.js'
import { formFromEvent, editPatch, validateEventForm } from './myEvents.js'

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'

// --- Reserve only when RSVP is on AND there is no ticket link ---
assert.equal(rsvpOffered({ rsvp_enabled: true }), true)
assert.equal(rsvpOffered({ rsvp_enabled: true, ticket_url: '' }), true)
assert.equal(rsvpOffered({ rsvp_enabled: true, ticket_url: '   ' }), true)
assert.equal(rsvpOffered({ rsvp_enabled: true, ticket_url: 'https://posh.vip/e/x' }), false, 'external link wins')
assert.equal(rsvpOffered({ rsvp_enabled: true, ticket_url: 'Posh.vip' }), false, 'loosely typed link still a link')
assert.equal(rsvpOffered({ rsvp_enabled: true, ticket_url: '/tickets' }), false, 'in-app link is a link too')
assert.equal(rsvpOffered({ rsvp_enabled: false }), false)
assert.equal(rsvpOffered({}), false, 'off by default')
assert.equal(rsvpOffered({ rsvp_enabled: 'true' }), false, 'strictly boolean')
assert.equal(rsvpOffered(null), false)

// --- the Tickets pill: RSVP shares it, never shows a price or "Free", never replaces a link ---
const base = { id: 'e1' }
let a = ticketAction({ ...base, rsvp_enabled: true })
assert.deepEqual([a.show, a.mode, a.label, a.rsvpPath], [true, 'rsvp', '', '/reserve/e1'])
a = ticketAction({ ...base })
assert.deepEqual([a.show, a.mode, a.rsvp], [false, 'noop', false], 'RSVP off: no pill for an event with nothing to show')
a = ticketAction({ ...base, rsvp_enabled: true, ticket_url: 'https://posh.vip/x' })
assert.deepEqual([a.mode, a.rsvp, a.rsvpPath], ['link', false, ''], 'a ticket link keeps the link pill')
a = ticketAction({ ...base, rsvp_enabled: true, ticket_price: 0 })
assert.equal(a.label, '', 'a bare 0 is not Free')
a = ticketAction({ ...base, rsvp_enabled: true, ticket_price: 10 })
assert.deepEqual([a.mode, a.label], ['rsvp', '$10'])
a = ticketAction({ ...base, rsvp_enabled: true, ticket_pricing_tiers: [{ name: 'GA', price: 10 }, { name: 'VIP', price: 30 }] })
assert.deepEqual([a.mode, a.rsvp, a.rsvpPath], ['rsvp', true, '/reserve/e1'], 'two tiers + RSVP: the reserve sheet, which has the tier picker')
a = ticketAction({ ...base, ticket_price: 12, rsvp_enabled: false })
assert.deepEqual([a.mode, a.label], ['noop', '$12'], 'events without RSVP behave exactly as before')

// --- the words on the pill: the deal or the printed price only (minimal; the ticket icon is added by the pill) ---
const pt = (ev) => ticketAction(ev, '').pillText
assert.equal(pt({ ...base, rsvp_enabled: true }), '', 'no perk, no price: icon alone')
assert.equal(pt({ ...base, rsvp_enabled: true, rsvp_perk: '$5 off at the door' }), '$5 off at the door', 'perk as typed')
assert.equal(pt({ ...base, rsvp_enabled: true, ticket_price: 20 }), '$20', 'no perk, flyer printed a price')
assert.equal(pt({ ...base, rsvp_enabled: true, ticket_price: 20, rsvp_perk: '$5 off at the door' }), '$5 off at the door', 'the perk wins over the price')
assert.equal(pt({ ...base, rsvp_enabled: true, ticket_price: 0 }), '', 'a bare 0 is not Free')
assert.equal(pt({ ...base, rsvp_enabled: true, ticket_price: 0, ticket_price_raw: 'FREE B4 11' }), 'Free', 'the flyer says FREE')
assert.equal(pt({ ...base, rsvp_enabled: true, ticket_pricing_tiers: [{ name: 'GA', price: 10 }, { name: 'VIP', price: 30 }] }), '$10', 'cheapest printed tier')
assert.equal(pt({ ...base, ticket_url: 'https://posh.vip/x' }), '', 'external link, no price: icon alone')
assert.equal(pt({ ...base, ticket_url: 'https://posh.vip/x', ticket_price: 20 }), '$20', 'external link with printed price')
assert.equal(pt({ ...base, ticket_url: 'https://posh.vip/x', ticket_price: 20, rsvp_perk: '$5 off' }), '$20', 'an external link never shows the reservation perk')
assert.equal(pt({ ...base, ticket_price: 12 }), '$12')

// --- paths ---
assert.equal(reservePath('a b'), '/reserve/a%20b')
assert.equal(ticketPath(TOKEN), `/ticket/${TOKEN}`)
assert.equal(ticketUrl('https://site.test/', TOKEN), `https://site.test/ticket/${TOKEN}`)

// --- a scanned QR / typed code -> token ---
assert.equal(tokenFromScan(`https://highenergygrok.vercel.app/ticket/${TOKEN}`), TOKEN)
assert.equal(tokenFromScan(`  /ticket/${TOKEN.toUpperCase()}?x=1 `), TOKEN)
assert.equal(tokenFromScan(TOKEN), TOKEN)
assert.equal(tokenFromScan('abc'), '')
assert.equal(tokenFromScan(`${TOKEN}0`), '', 'a longer string is not a token')
assert.equal(tokenFromScan(`https://x.test/ticket/${TOKEN}0`), '')
assert.equal(tokenFromScan(null), '')

// --- the form ---
assert.deepEqual(validateReserve({ name: 'Ada', email: 'ada@example.com', party_size: 2 }), {})
assert.deepEqual(validateReserve({ name: 'Ada', email: 'ada@example.com' }), {}, 'party defaults to 1')
assert.ok(validateReserve({ name: ' ', email: 'ada@example.com' }).name)
assert.ok(validateReserve({ name: 'Ada', email: 'nope' }).email)
assert.ok(validateReserve({ name: 'Ada', email: 'a@b' }).email)
assert.ok(validateReserve({ name: 'Ada', email: 'a b@example.com' }).email)
assert.ok(validateReserve({ name: 'Ada', email: 'ada@example.com', party_size: 0 }).party_size)
assert.ok(validateReserve({ name: 'Ada', email: 'ada@example.com', party_size: 11 }).party_size)
assert.ok(validateReserve({ name: 'Ada', email: 'ada@example.com', party_size: 1.5 }).party_size)
assert.deepEqual(validateReserve({ name: 'Ada', email: 'ada@example.com', party_size: '10' }), {}, 'a select sends strings')
assert.equal(validateCapacity(''), '')
assert.equal(validateCapacity('40'), '')
assert.ok(validateCapacity('0')); assert.ok(validateCapacity('-3')); assert.ok(validateCapacity('2.5')); assert.ok(validateCapacity('abc'))
assert.equal(reserveErrorText('full', 'This event is full'), 'This event is full')
assert.equal(reserveErrorText('conflict', 'This email already has a reservation for this event'), 'This email already has a reservation for this event')
assert.match(reserveErrorText('network', 'x'), /try again/i)
assert.match(reserveErrorText('db_error', 'reserve failed (502)'), /try again/i, 'server detail never shown to guests')

// --- the perk: as typed, never computed ---
assert.equal(perkText('  $5 off at the door '), '$5 off at the door')
assert.equal(perkText(null), ''); assert.equal(perkText(''), ''); assert.equal(perkText(5), '')
assert.equal(perkText('x'.repeat(200)).length, 120)
assert.equal(validatePerk('x'.repeat(120)), ''); assert.ok(validatePerk('x'.repeat(121)))

// --- guest list helpers ---
const guests = [{ name: 'Ada Lovelace', email: 'ada@example.com', token: TOKEN, party_size: 2 }, { name: 'Bo', email: 'bo@x.test', token: 'ff'.repeat(16), party_size: 1 }]
assert.equal(filterGuests(guests, '').length, 2)
assert.deepEqual(filterGuests(guests, 'LOVE').map(g => g.name), ['Ada Lovelace'])
assert.deepEqual(filterGuests(guests, 'bo@x').map(g => g.name), ['Bo'])
assert.deepEqual(filterGuests(guests, 'a1b2c3').map(g => g.name), ['Ada Lovelace'])
assert.equal(filterGuests(null, 'x').length, 0)
assert.equal(totalsLine({ reservations: 2, guests: 3, checked_in: 1 }), '3 guests in 2 reservations · 1 checked in')
assert.equal(totalsLine({ reservations: 1, guests: 1, checked_in: 0 }), '1 guest in 1 reservation · 0 checked in')
assert.equal(totalsLine(null), '0 guests in 0 reservations · 0 checked in')
assert.equal(capacityLine(50, 12), '12 of 50 spots taken'); assert.equal(capacityLine(null, 12), '')

// --- QR: a real, deterministic code with a quiet zone ---
const q = qrPath(`https://highenergygrok.vercel.app/ticket/${TOKEN}`)
assert.ok(q.size >= 29 + 8 && q.size <= 57 + 8, `version 3-10 for a ~75 char link (got ${q.size})`)
assert.match(q.d, /^M\d+ \d+h\d+v1h-\d+z/)
assert.equal(q.d, qrPath(`https://highenergygrok.vercel.app/ticket/${TOKEN}`).d)
assert.notEqual(q.d, qrPath(`https://highenergygrok.vercel.app/ticket/${TOKEN.replace('a', 'b')}`).d)

// --- the event editor: RSVP keys are only sent when they change ---
const ev = { id: 'e', title: 'T', event_date: '2026-12-19', status: 'active' }
assert.deepEqual([formFromEvent(ev).rsvp_enabled, formFromEvent(ev).rsvp_capacity, formFromEvent(ev).rsvp_perk], [false, '', ''])
let form = formFromEvent(ev)
assert.deepEqual(editPatch(ev, form), {}, 'untouched form sends nothing, so old databases never see the new keys')
assert.deepEqual(editPatch(ev, { ...form, rsvp_enabled: true }), { rsvp_enabled: true })
assert.deepEqual(editPatch(ev, { ...form, rsvp_enabled: true, rsvp_capacity: '40', rsvp_perk: ' $5 off at the door ' }), { rsvp_enabled: true, rsvp_capacity: 40, rsvp_perk: '$5 off at the door' })
const on = { ...ev, rsvp_enabled: true, rsvp_capacity: 40, rsvp_perk: 'Free entry before 11' }
assert.deepEqual(editPatch(on, formFromEvent(on)), {})
assert.deepEqual(editPatch(on, { ...formFromEvent(on), rsvp_enabled: false, rsvp_capacity: '', rsvp_perk: '' }), { rsvp_enabled: false, rsvp_capacity: null, rsvp_perk: null })
assert.ok(validateEventForm({ ...formFromEvent(ev), rsvp_capacity: '0' }).rsvp_capacity)
assert.ok(validateEventForm({ ...formFromEvent(ev), rsvp_perk: 'x'.repeat(121) }).rsvp_perk)
assert.deepEqual(validateEventForm({ ...formFromEvent(ev), rsvp_capacity: '40', rsvp_perk: '$5 off' }), {})

console.log('rsvp tests passed')

// --- prefill from the account ---
assert.deepEqual(accountPrefill({ email: 'ada@example.com', user_metadata: { full_name: ' Ada L ' } }), { name: 'Ada L', email: 'ada@example.com' })
assert.deepEqual(accountPrefill({ email: 'ada@example.com', user_metadata: { name: 'Ada' } }), { name: 'Ada', email: 'ada@example.com' })
assert.deepEqual(accountPrefill({ email: 'ada@example.com' }), { name: '', email: 'ada@example.com' }, 'no name on the account: the name field stays empty, never the email')
assert.deepEqual(accountPrefill(null), { name: '', email: '' })
assert.equal(reserveErrorText('unauthorized', 'Sign in first'), 'Sign in first')

// --- jsQR reads the QR that the ticket page draws (the fallback scanner on iPhone) ---
{
  const jsQR = (await import('jsqr')).default
  const { qrPath } = await import('./qr.js')
  const link = `https://highenergygrok.vercel.app/ticket/${TOKEN}`
  const q = qrPath(link)
  const scale = 6, side = q.size * scale
  const px = new Uint8ClampedArray(side * side * 4).fill(255)
  for (const m of q.d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const x0 = +m[1], y0 = +m[2], w = +m[3]
    for (let y = y0 * scale; y < (y0 + 1) * scale; y++) for (let x = x0 * scale; x < (x0 + w) * scale; x++) { const i = (y * side + x) * 4; px[i] = px[i + 1] = px[i + 2] = 0 }
  }
  assert.equal(jsQR(px, side, side)?.data, link, 'jsQR decodes the ticket QR')
}

// ───────────── ticket tiers (20261225000000_ticket_tiers.sql) ─────────────
{
  const { rsvpTiers, tierChip, tierPrice, initialTier, heldFor, filterGuests: fg, reserveErrorText: ret } = await import('./rsvp.js')
  const { withTierIds, cleanTiers } = await import('./tiers.js')
  const ev = { ticket_pricing_tiers: [{ id: 'early', name: 'Early bird', price: 10, notes: ' This ticket only valid before 11PM ' }, { name: 'VIP', price: '25' }, { label: 'DOOR' }, { name: '', price: null }, { name: '$10 AFTER', price: 10 }, { name: 'Odd', price: '$5' }] }
  const t = rsvpTiers(ev)
  assert.deepEqual(t.map(x => x.key), ['early', 'i2', 'i3', 'i5', 'i6'], 'id, else the 1-based position in the saved list (an empty tier is skipped but keeps its slot)')
  assert.equal(t[0].notes, 'This ticket only valid before 11PM')
  assert.equal(t[2].price, null, 'no printed price stays null')
  assert.equal(t[4].price, null, '"$5" is not a number the database reads either')
  assert.deepEqual(rsvpTiers({ ticket_pricing_tiers: '[{"name":"GA","price":15}]' }), [{ key: 'i1', name: 'GA', price: 15, notes: '' }], 'json text')
  assert.deepEqual(rsvpTiers({}), [])
  assert.deepEqual(tierChip(t[1]), { name: 'VIP', price: '$25' })
  assert.deepEqual(tierChip(t[2]), { name: 'DOOR', price: '' }, 'no price -> no price, never Free')
  assert.deepEqual(tierChip(t[3]), { name: '$10 AFTER', price: '' }, 'price already in the name')
  assert.deepEqual(tierChip({ name: 'Ada', tier_name: 'GA', tier_price: 12.5 }), { name: 'GA', price: '$12.50' }, 'a reservation snapshot (name is the guest)')
  assert.deepEqual(tierChip({ name: 'Ada', tier_id: null, tier_name: null, tier_price: null }), { name: '', price: '' }, 'a reservation without a tier')
  assert.equal(tierPrice(0), 'Free'); assert.equal(tierPrice(null), ''); assert.equal(tierPrice(''), '')
  assert.equal(initialTier([{ key: 'a' }]), 'a', 'one tier: preselected')
  assert.equal(initialTier([{ key: 'a' }, { key: 'b' }]), '', 'two: the guest picks')
  assert.equal(initialTier([{ key: 'a' }, { key: 'b' }], 'b'), 'b')
  assert.equal(heldFor([{ event: { id: 'e1' } }, { event: { id: 'e1' } }, { event: { id: 'e2' } }], 'e1'), 2)
  assert.equal(heldFor(null, 'e1'), 0)
  assert.equal(fg([{ name: 'Ada', email: 'a@x', token: 't', tier_name: 'VIP' }, { name: 'Bo', email: 'b@x', token: 'u' }], 'vip').length, 1, 'search by tier')
  assert.equal(ret('rate_limited', 'Too many at once. Try again in a minute'), 'Too many at once. Try again in a minute')
  const ids = withTierIds([{ id: 'tkeep', name: 'A' }, { name: 'B' }, { name: 'C' }], () => 'x')
  assert.deepEqual(ids.map(x => x.id), ['tkeep', 'tx', 'tx2'], 'kept ids stay; new ones are unique')
  assert.deepEqual(cleanTiers([{ id: 'bad id!', name: 'A', price: 1 }, { id: 't1', name: 'B', price: null, notes: '  x ' }]), [{ name: 'A', price: 1 }, { id: 't1', name: 'B', price: null, notes: 'x' }])
  console.log('rsvp tier tests passed')
}

// --- paid tickets (Stripe) ---
{
  const { payMode, payTotalCents, money, payState, heldFor, paidFor, ticketValid } = await import('./rsvp.js')
  const on = { sell_tickets: true }
  assert.equal(payMode(on, { price: 15 }), true)
  assert.equal(payMode(on, { price: '12.50' }), true)
  assert.equal(payMode(on, { price: 0 }), false, 'a $0 tier stays a free reservation')
  assert.equal(payMode(on, { price: null }), false, 'no price stays free')
  assert.equal(payMode(on, { price: '$15' }), false, 'only a price the database reads')
  assert.equal(payMode({ sell_tickets: false }, { price: 15 }), false, 'sales off: Confirm as before')
  assert.equal(payMode({}, { price: 15 }), false)
  assert.equal(payMode({ sell_tickets: 'true' }, { price: 15 }), false, 'strictly boolean')
  assert.equal(payMode(on, null), false)
  assert.equal(payTotalCents({ price: 15 }, 2), 3000)
  assert.equal(payTotalCents({ price: 12.5 }, 3), 3750)
  assert.equal(payTotalCents({ price: '0.1' }, 3), 30, 'no float drift')
  assert.equal(money(3000), '$30'); assert.equal(money(1250), '$12.50'); assert.equal(money(123456700), '$1,234,567'); assert.equal(money(null), '$0'); assert.equal(money('x'), '')
  assert.deepEqual(['x', null, 'pending', 'paid', 'expired', 'refunded'].map(s => payState({ pay_status: s })), ['free', 'free', 'pending', 'paid', 'expired', 'refunded'])
  const E = 'e1', list = [{ event: { id: E } }, { event: { id: E }, pay_status: 'paid' }, { event: { id: E }, pay_status: 'refunded' }, { event: { id: E }, pay_status: 'pending' }, { event: { id: E }, pay_status: 'expired' }, { event: { id: 'e2' }, pay_status: 'paid' }]
  assert.equal(heldFor(list, E), 2, 'booked counts free + paid only')
  assert.equal(paidFor(list, E), true); assert.equal(paidFor([{ event: { id: E } }], E), false)
  assert.equal(ticketValid({ pay_status: 'refunded' }), false)
  assert.equal(reserveErrorText('payments_off', 'Card payments are not set up yet'), 'Card payments are not set up yet')
}
console.log('rsvp paid-ticket tests passed')

// --- the name a signed-in booking is sent under (no prompt) ---
{
  const { accountBookingName } = await import('./rsvp.js')
  assert.equal(accountBookingName({ email: 'ada@example.com', user_metadata: { full_name: 'Ada L' } }), 'Ada L')
  assert.equal(accountBookingName({ email: 'dj.thinman@example.com' }), 'dj.thinman', 'no name on the account: the part of the email before the @')
  assert.equal(accountBookingName(null), '')
}
