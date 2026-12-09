// Run with: node src/lib/ticketEngine.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import {
  toCents, usd, tierDeal, validateDiscount, cartTotal, cartLine, fromPrice, parseTicketQr, seatUrl, windowAt, secondsLeft, base32,
  codeMessage, liveCode, b64ToBytes, initials, seatView, SEND_BLOCK_TEXT, scanView, SCAN_TABLE,
} from './ticketEngine.js'
import { cleanTiers, discountOf } from './tiers.js'

// --- money ---
assert.equal(toCents(20), 2000); assert.equal(toCents('12.50'), 1250); assert.equal(toCents('$15'), 1500)
assert.equal(toCents(null), null); assert.equal(toCents(''), null); assert.equal(toCents('ten'), null); assert.equal(toCents(-1), null); assert.equal(toCents(true), null)
assert.equal(usd(3000), '$30'); assert.equal(usd(1250), '$12.50'); assert.equal(usd(124000), '$1,240'); assert.equal(usd(-500), '−$5')

// --- the per-tier discount: one price for Pay now AND Reserve ---
assert.deepEqual(tierDeal({ price: 20, discount: 5 }), { price: 2000, off: 500, net: 1500 })
assert.deepEqual(tierDeal({ price: 40 }), { price: 4000, off: 0, net: 4000 })
assert.deepEqual(tierDeal({ price: '12.50', discount: '2.50' }), { price: 1250, off: 250, net: 1000 })
assert.equal(tierDeal({ price: null, discount: 5 }), null, 'no printed price: no deal, never invented')
assert.equal(tierDeal({ name: 'VIP' }), null)
assert.deepEqual(tierDeal({ price: 20, discount: 30 }), { price: 2000, off: 0, net: 2000 }, 'a discount over the price is ignored')
assert.deepEqual(tierDeal({ price: 20, discount: 20 }), { price: 2000, off: 2000, net: 0 }, 'contract allows discount = price')
assert.deepEqual(tierDeal({ price: 0, discount: 5 }), { price: 0, off: 0, net: 0 }, 'printed FREE stays 0')
assert.equal(validateDiscount(20, ''), ''); assert.equal(validateDiscount(20, 5), ''); assert.equal(validateDiscount(20, 20), '')
assert.match(validateDiscount(20, 25), /more than the price/); assert.match(validateDiscount('', 5), /price/); assert.match(validateDiscount(20, 'x'), /dollar/)

const tiers = [{ key: 'ga', name: 'GA', price: 20, discount: 5 }, { key: 'vip', name: 'VIP', price: 40 }, { key: 'x', name: 'Door', price: null }]
let c = cartTotal(tiers, { ga: 2 })
assert.deepEqual([c.count, c.full, c.net, c.off], [2, 4000, 3000, 1000], 'tix-02: 2 × GA, $40 crossed, $30')
assert.equal(cartLine(c), '2 × GA')
c = cartTotal(tiers, { ga: 1, vip: 1, x: 3 })
assert.deepEqual([c.count, c.net], [2, 5500], 'a tier with no price is never sold')
assert.equal(cartLine(c), '1 × GA · 1 × VIP')
assert.equal(cartTotal(tiers, {}).count, 0); assert.equal(cartTotal(null, { ga: 1 }).count, 0)
assert.equal(cartTotal(tiers, { ga: -3 }).count, 0)
assert.equal(fromPrice(tiers), 'from $20'); assert.equal(fromPrice([{ price: 15 }]), '$15'); assert.equal(fromPrice([{ name: 'GA' }]), '')
assert.equal(fromPrice([{ price: 0 }, { price: 10 }]), 'from Free', 'FREE only when printed 0')

// cleanTiers keeps a valid discount, drops a bad one; discountOf
assert.deepEqual(cleanTiers([{ name: 'GA', price: 20, discount: 5 }]), [{ name: 'GA', price: 20, discount: 5 }])
assert.deepEqual(cleanTiers([{ name: 'GA', price: 20, discount: '' }]), [{ name: 'GA', price: 20 }])
assert.deepEqual(cleanTiers([{ name: 'GA', price: 20, discount: 50 }]), [{ name: 'GA', price: 20 }])
assert.deepEqual(cleanTiers([{ name: 'GA', price: null, discount: 5 }]), [{ name: 'GA', price: null }])
assert.equal(discountOf({ price: 20, discount: '5' }), 5)

// --- QR parsing: live code, static link, legacy ---
const VID = '7Fq2Lm9xKp0ZaBcDeFgHiJ'
assert.deepEqual(parseTicketQr(`https://highenergy.app/t/${VID}#c=K3MZ7Q2P`), { kind: 'seat', viewId: VID, code: 'K3MZ7Q2P' })
assert.deepEqual(parseTicketQr(`https://highenergy.app/t/${VID}`), { kind: 'seat', viewId: VID, code: null }, 'static link: view only')
assert.deepEqual(parseTicketQr(`https://highenergy.app/t/${VID}?paid=1#a=secret`), { kind: 'seat', viewId: VID, code: null })
assert.deepEqual(parseTicketQr('https://highenergy.app/ticket/a1b2c3d4e5f60718293a4b5c6d7e8f90'), { kind: 'legacy', token: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' })
assert.equal(parseTicketQr('hello'), null); assert.equal(parseTicketQr(''), null)
assert.equal(seatUrl('https://highenergy.app/', VID, 'ABCDEFGH'), `https://highenergy.app/t/${VID}#c=ABCDEFGH`)

// --- 30 s windows and the code (API_CONTRACT §4.2) ---
assert.equal(windowAt(1765312440000), Math.floor(1765312440 / 30)); assert.equal(secondsLeft(30000), 30); assert.equal(secondsLeft(37000), 23)
assert.equal(base32(new Uint8Array([0x66, 0x6f, 0x6f])), 'MZXW6', 'RFC 4648 "foo"')
assert.equal(new TextDecoder().decode(codeMessage(VID, 58843748)), `HE1|${VID}|58843748`)
const secret = b64ToBytes('q3Jx1mJbL9cE4yVdZ0aP7sT2uW5nK8hG6fR1oI3eQ0A')
assert.equal(secret.length, 32, 'base64url 43 chars = 32 bytes')
const code = await liveCode(secret, VID, 58843748, webcrypto.subtle)
assert.match(code, /^[A-Z2-7]{8}$/)
// independent check with node:crypto
const { createHmac } = await import('node:crypto')
const ref = createHmac('sha256', Buffer.from(secret)).update(`HE1|${VID}|58843748`).digest()
assert.equal(code, base32(new Uint8Array(ref)).slice(0, 8))
assert.notEqual(await liveCode(secret, VID, 58843749, webcrypto.subtle), code, 'rotates every window')
assert.equal(initials('Jordan D.'), 'JD'); assert.equal(initials(''), '?')

// --- seat state -> ticket view ---
const seat = (o = {}) => ({ seat_id: 's', view_id: VID, seat_label: '1 of 2', status: 'paid', price_cents: 2000, discount_cents: 500, due_cents: 1500, paid_cents: 1500, owes_cents: 0,
  entry: { state: 'never', entries: 0 }, transfer: { state: 'none' }, hops: 0, event: { ended: false, status: 'active' }, ...o })
let v = seatView(seat())
assert.deepEqual([v.key, v.qr, v.canSend, v.chip.text, v.tone], ['paid', 'live', true, 'Paid $15', 'green'], 'tix-04')
v = seatView(seat({ status: 'reserved', paid_cents: 0, owes_cents: 1500 }))
assert.deepEqual([v.key, v.qr, v.canSend, v.sendBlock, v.canPay, v.payCents, v.offCents], ['reserved', 'live', false, 'unpaid', true, 1500, 500], 'reserved: live QR (pay at the door), Pay $15 · $5 off, can’t send')
assert.equal(SEND_BLOCK_TEXT[v.sendBlock], 'Pay first to send')
v = seatView(seat({ entry: { state: 'in', entries: 1, first_at: '2026-12-13T03:42:00Z' } }))
assert.deepEqual([v.key, v.qr, v.inside, v.canSend, v.sendBlock], ['checked_in', 'live', true, false, 'used'], 'tix-05: inside, QR stays live, can’t send')
v = seatView(seat({ transfer: { state: 'offered', expires_at: new Date(Date.now() + 47.5 * 3600e3).toISOString() } }))
assert.deepEqual([v.key, v.qr, v.canRevoke, v.chip.text], ['transfer_pending', 'hidden', true, 'Sent · unclaimed'], 'tix-07')
assert.match(v.note, /^Link ends in 47 h$/)
v = seatView(seat({ hops: 1, transfer: { state: 'received', counterpart_short: 'J. D.' } }))
assert.deepEqual([v.key, v.canSend, v.sendBlock], ['received', false, 'received'], 'one hop'); assert.match(v.note, /From J\. D\./)
v = seatView(seat({ list_state: 'sent_out', transfer: { state: 'sent', counterpart_short: 'K. M.' } }))
assert.deepEqual([v.key, v.qr, v.chip.text], ['transferred_out', 'none', 'Sent to K. M.'])
assert.deepEqual([seatView(seat({ status: 'refunded' })).qr, seatView(seat({ status: 'void' })).qr, seatView(seat({ status: 'expired' })).qr], ['crossed', 'crossed', 'none'])
assert.equal(seatView(seat({ status: 'free', paid_cents: 0 })).chip.text, 'Free')
assert.equal(seatView(seat({ status: 'comp' })).canSend, false, 'comp can’t be sent (contract)')
assert.equal(seatView(seat({ status: 'pending' })).key, 'pending')
v = seatView(seat({ event: { ended: true } }))
assert.deepEqual([v.key, v.qr, v.canSend], ['ended', 'none', false])
assert.equal(seatView(seat({ event: { status: 'cancelled' } })).banner, 'cancelled')
assert.equal(seatView(seat({ actions: { send: false, pay: false, show_qr: true } })).canSend, false, 'the server’s actions win')
assert.equal(seatView(seat({ actions: { show_qr: false } })).qr, 'none')
assert.equal(seatView(null).key, 'void')

// --- scan result -> door view (API_CONTRACT §7) ---
let s = scanView({ result: 'admit', tone: 'green', title: 'Checked in', subtitle: 'Entry #1', holder_short: 'Jordan D.', seat: { seat_label: '2 of 4', tier: { name: 'GA' } },
  deal: { kind: 'paid_discount', line: 'Paid $15', detail: '$5 reservation discount · GA $20', owes_cents: 0 }, actions: ['next'] })
assert.deepEqual([s.tone, s.title, s.sub, s.holder, s.seatLabel, s.tier, s.deal.line, s.deal.owes, s.actions], ['green', 'Checked in', 'Entry #1', 'Jordan D.', '2 of 4', 'GA', 'Paid $15', false, ['next']], 'tix-12')
s = scanView({ result: 'reentry', subtitle: 'since 10:42 PM · scanned 3 min ago' })
assert.deepEqual([s.tone, s.title, s.actions], ['amber', 'Already inside', ['admit', 'refuse']], 'tix-13: re-scan of someone inside is Admit / Refuse (filled from the table)')
s = scanView({ result: 'not_paid', deal: { kind: 'reserved_owes', line: 'Owes $15', detail: '$5 off applied · GA $20', owes_cents: 1500 } })
assert.deepEqual([s.tone, s.title, s.deal.owes, s.actions], ['red', 'Not paid yet', true, ['collect', 'recheck']], 'tix-14: Owes $15 + Collected in person')
assert.equal(scanView({ result: 'admit_collected' }).actions.join(), 'next,undo')
assert.equal(scanView({ result: 'mystery' }).title, 'Not a High Energy ticket')
assert.equal(scanView({ result: 'rate_limited' }).tone, 'grey')
assert.equal(scanView({ result: 'admit', deal: { kind: 'none' } }).deal, null)
assert.deepEqual(scanView({ result: 'admit', actions: ['next', 'bogus'] }).actions, ['next'], 'unknown buttons dropped')
for (const [k, [tone]] of Object.entries(SCAN_TABLE)) assert.ok(['green', 'amber', 'red', 'grey'].includes(tone), k)
assert.equal(SCAN_TABLE.wrong_event[0], 'red'); assert.equal(SCAN_TABLE.code_reused[4].join(), 'admit,refuse')
console.log('ticketEngine tests ok')
