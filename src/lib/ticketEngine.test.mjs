// Run with: node src/lib/ticketEngine.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import {
  toCents, usd, tierDeal, validateDiscount, cartTotal, cartLine, fromPrice, parseTicketQr, seatUrl, windowAt, secondsLeft, base32,
  codeMessage, liveCode, b64ToBytes, initials, seatView, SEND_BLOCK_TEXT, scanView, SCAN_TABLE,
  claimErrorView, sharePayload, guestView, guestChips, guestFilter, manualAdmit, manualSyncOutcome, manualIdempotencyKey, collectOutcome, payAtDoorQuote, seatPayAtDoor,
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
// a free pass is a comp seat that can go on once (the server's actions.send decides); after that the friend can't, and the sender sees Forwarded
const PASS = { id: 'p1', label: 'AFRO Jan 7', kind: 'multi', due_cents: 0, face_cents: 0 }
v = seatView(seat({ status: 'comp', paid_cents: 0, pass: PASS, actions: { send: true, show_qr: true } }))
assert.deepEqual([v.canSend, v.shareMode, v.chip.text, v.sendBlock], [true, 'send', 'Valid', ''], 'a free pass can be sent on while a forward is left')
v = seatView(seat({ status: 'comp', paid_cents: 0, pass: PASS, hops: 1, transfer: { state: 'received', counterpart_short: 'J. D.' }, actions: { send: false, show_qr: true } }))
assert.deepEqual([v.key, v.canSend, v.shareMode, v.sendBlock], ['received', false, 'off', 'received'], 'the friend who got it can not send it on')
assert.match(v.note, /can’t be sent again/)
v = seatView(seat({ status: 'comp', paid_cents: 0, pass: PASS, list_state: 'sent_out', transfer: { state: 'sent', counterpart_short: 'K. M.' } }))
assert.deepEqual([v.key, v.qr, v.chip.text], ['transferred_out', 'none', 'Forwarded'], 'the sender sees Forwarded, no QR')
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

// --- batch 2: refunded / postponed strips, offline foot lines ---
v = seatView(seat({ status: 'refunded', refunded_cents: 1500, refunded_at: '2026-12-10T15:00:00Z', event: { event_tz: 'America/Detroit' } }))
assert.deepEqual([v.key, v.qr, v.strip.text, v.note], ['refunded', 'crossed', 'Refunded $15 · Dec 10 · void', 'This QR no longer admits'], 'tix-25')
assert.equal(seatView(seat({ status: 'void' })).strip.text, 'Ticket cancelled · void')
v = seatView(seat({ event: { status: 'postponed' } }))
assert.deepEqual([v.qr, v.strip.text, v.strip.tone, v.foot, v.canSend], ['live', 'Event postponed · new date soon', 'amber', 'Your ticket stays valid for the new date', true], 'tix-26: still valid, still live')
assert.equal(seatView(seat({ event: { status: 'cancelled' } })).strip.tone, 'red')
assert.equal(seatView(seat()).strip, null)
assert.equal(seatView(seat({ event: { ended: true } })).key, 'ended', 'tix-27')
assert.equal(seatView(seat({ event: { ends_at: '2020-01-01T00:00:00Z' } })).key, 'ended', 'ends_at in the past (v1.1 EventRef.ends_at)')

// --- the phone's share sheet gets a link-preview title (tix-20) ---
assert.deepEqual(sharePayload({ share: { title: 'Your ticket · X', text: 't', url: 'https://h/claim/a' }, claim_url: 'https://h/claim/zzz' }, seat()), { title: 'Your ticket · X', text: 't', url: 'https://h/claim/a' }, 'the server’s share wins')
assert.deepEqual(sharePayload({ claim_url: 'https://h/claim/a' }, seat({ seat_label: '1 of 2', tier: { name: 'GA' }, event: { title: 'Best of the Best 2026' } })), { title: 'Ticket for Best of the Best 2026', text: 'Ticket 1 of 2 · GA', url: 'https://h/claim/a' })

// --- claim error states (tix-22, tix-23) ---
const cp = { from_short: 'J. D.', event: { title: 'BEST OF THE BEST 2026', event_date: '2026-12-12', end_date: '2026-12-13', event_tz: 'America/Detroit' } }
let c2 = claimErrorView('expired', cp)
assert.deepEqual([c2.key, c2.tone, c2.title, c2.action.label], ['expired', 'amber', 'Link expired', 'Ask J. D. to send a new link'])
assert.match(c2.action.text, /expired/)
c2 = claimErrorView('claimed', { ...cp, claimed_at: '2026-12-10T20:20:00Z' })
assert.deepEqual([c2.title, c2.sub, c2.action.id], ['Already claimed', 'Claimed Dec 10 · 3:20 PM', 'tickets'])
assert.equal(claimErrorView('already_claimed', cp).sub, 'Someone already claimed this ticket', 'no date: no made-up one')
c2 = claimErrorView('revoked', cp)
assert.deepEqual([c2.tone, c2.title, c2.sub, c2.action.label], ['red', 'Link revoked', 'J. D. took this ticket back before it was claimed', 'Contact J. D.'])
assert.deepEqual([claimErrorView('own_ticket', cp).title, claimErrorView('own_ticket', cp).sub], ['This is your own ticket', 'You sent this link · it can’t be claimed by you'])
assert.deepEqual([claimErrorView('already_entered', cp).title, claimErrorView('already_entered', cp).action], ['Ticket already used', null])
c2 = claimErrorView('expired', { ...cp, event: { ...cp.event, ended: true } })
assert.deepEqual([c2.key, c2.title, c2.sub, c2.action.id], ['over', 'Event over', 'Best of the Best 2026 ended · Dec 13', 'events'], 'an expired link for an event that ended is "Event over"')
assert.equal(claimErrorView('open', cp), null); assert.equal(claimErrorView('nonsense', cp), null)
assert.equal(claimErrorView('not_found', {}).key, 'missing')

// --- door guest list (tix-24) and offline manual admit (tix-33) ---
const G = (o) => ({ seat_id: o.n, holder_short: o.n, tier_name: 'GA', status: 'paid', paid_cents: 1500, owes_cents: 0, entry: { state: 'never', entries: 0 }, ...o })
const gs = [G({ n: 'Jordan D.', entry: { state: 'in', entries: 1, first_at: '2026-12-13T03:42:00Z' } }), G({ n: 'Kim M.' }), G({ n: 'Tre R.', tier_name: 'VIP', status: 'reserved', paid_cents: 0, owes_cents: 3500 }),
  G({ n: 'Alexis L.', entry: { state: 'in', entries: 2, first_at: '2026-12-13T02:10:00Z' } }), G({ n: 'Dana P.', status: 'refunded' }), G({ n: 'Marcus B.', status: 'free', paid_cents: 0 }), G({ n: 'Cam K.', status: 'comp', paid_cents: 0 })]
assert.deepEqual(guestView(gs[0]), { kind: 'inside', text: 'Inside since 10:42 PM', tone: 'green', inside: true, owes: false })
assert.equal(guestView(gs[3]).text, 'Inside · entry #2')
assert.deepEqual([guestView(gs[1]).text, guestView(gs[2]).text, guestView(gs[2]).tone], ['Paid $15', 'Owes $35', 'amber'])
assert.deepEqual([guestView(gs[4]).text, guestView(gs[5]).text, guestView(gs[6]).text], ['Refunded', 'Free', 'Comp'])
assert.deepEqual(guestChips(gs, null).map(c => `${c.label} · ${c.n}`), ['All · 7', 'Inside · 2', 'Owes · 1'], 'counts from the list')
assert.deepEqual(guestChips(gs, { in: 42, paid: 118, reserved: 14 }).map(c => `${c.label} · ${c.n}`), ['All · 132', 'Inside · 42', 'Owes · 14'], 'tix-24: the server’s counts win')
assert.deepEqual(guestFilter(gs, 'inside').map(g => g.holder_short), ['Jordan D.', 'Alexis L.'])
assert.deepEqual(guestFilter(gs, 'owes').map(g => g.holder_short), ['Tre R.'])
assert.deepEqual(guestFilter(gs, 'all', ' kim ').map(g => g.holder_short), ['Kim M.'])
assert.deepEqual(guestFilter(gs, 'all', '', 'VIP').map(g => g.holder_short), ['Tre R.'])
assert.deepEqual(gs.map(g => manualAdmit(g).ok), [true, true, false, true, false, true, true], 'manual admit: paid / free / comp only')
assert.equal(manualAdmit(gs[2]).lock, 'Unpaid'); assert.equal(manualAdmit(gs[4]).lock, 'Refunded')

// --- door results: stale code, wrong event, not found, offline, not staff (tix-30..33) ---
s = scanView({ result: 'code_stale', holder_short: 'Jordan D.', seat: { seat_label: '2 of 4', tier: { name: 'GA' } } })
assert.deepEqual([s.tone, s.title, s.chip.text, s.note.title, s.actions], ['amber', 'Old code', 'Stale code', 'Live code changes every 30 s', ['admit', 'refuse']], 'tix-30')
s = scanView({ result: 'wrong_event', subtitle: 'Reggae Sunday Brunch · Sun Dec 13 · 2 PM' })
assert.deepEqual([s.tone, s.title, s.other.title, s.other.when, s.actions], ['red', 'Ticket is for another event', 'Reggae Sunday Brunch', 'Sun Dec 13 · 2 PM', ['next']], 'tix-31')
assert.equal(scanView({ result: 'wrong_event', subtitle: 'Brunch', event: { flyer_url: 'https://x/f.jpg' } }).other.flyer, 'https://x/f.jpg')
s = scanView({ result: 'not_found' })
assert.deepEqual([s.title, s.hint.title, s.icon], ['Not a High Energy ticket', 'Try the guest list', 'qr-x'], 'tix-32')
s = scanView({ result: 'offline' })
assert.deepEqual([s.tone, s.title, s.sub, s.guestList], ['grey', 'No connection', 'Scanner offline · use guest list', true], 'tix-33')
s = scanView({ result: 'not_staff', title: 'You can’t scan for this event' })
assert.deepEqual([s.tone, s.title, s.sub], ['red', 'Not staff', 'You can’t scan for this event'], 'v1.1: a 403 from scan reads "Not staff"')
assert.equal(scanView({ result: 'admit' }).chip, null)


// --- contract v1.2 ---
// claim: `already_used` (GET state and POST 409) reads "Ticket already used"; used_at dates it
assert.equal(claimErrorView('already_used', {}).key, 'used')
assert.equal(claimErrorView('already_used', { used_at: '2026-12-13T03:42:00Z' }).sub, 'Checked in Dec 12 · 10:42 PM · can’t be sent after entry')
assert.equal(claimErrorView('already_entered', {}).sub, 'Checked in · can’t be sent after entry', 'no used_at: no made-up time')
// wrong_event: the other event from `event`; flyer_url null -> text only
s = scanView({ result: 'wrong_event', subtitle: '', event: { id: 'o1', kind: 'event', title: 'Reggae Sunday Brunch', event_date: '2026-12-13', flyer_url: null } })
assert.deepEqual(s.other, { title: 'Reggae Sunday Brunch', when: 'Sun Dec 13', flyer: '' })
s = scanView({ result: 'wrong_event', subtitle: 'Reggae Sunday Brunch · Sun Dec 13 · 2 PM', event: { title: 'Reggae Sunday Brunch', event_date: '2026-12-13', flyer_url: 'https://x/f.jpg' } })
assert.deepEqual(s.other, { title: 'Reggae Sunday Brunch', when: 'Sun Dec 13 · 2 PM', flyer: 'https://x/f.jpg' }, 'the subtitle keeps the time')
// offline manual admit sync outcomes
assert.deepEqual(manualSyncOutcome(null, { result: 'admit', replayed: false }), { kind: 'done', replayed: false, result: 'admit' })
assert.equal(manualSyncOutcome(null, { result: 'admit', replayed: true }).kind, 'done', 'replayed: true is success')
assert.equal(manualSyncOutcome(null, { result: 'reentry_admitted' }).result, 'reentry_admitted')
assert.deepEqual(manualSyncOutcome({ code: 'network', status: 0 }), { kind: 'retry' })
assert.deepEqual(manualSyncOutcome({ code: 'engine_pending', status: 404 }), { kind: 'retry' })
assert.deepEqual(manualSyncOutcome({ code: 'not_paid', status: 409 }), { kind: 'refused', code: 'not_paid', label: 'Not paid yet', collect: true }, '409 not_paid offers Collected in person')
for (const [code, status, label] of [['refunded', 409, 'Refunded'], ['void', 409, 'Cancelled'], ['expired', 410, 'Expired'], ['not_admissible', 409, 'Not an entry ticket'], ['wrong_event', 409, 'Wrong event'], ['conflict', 409, 'Sync conflict']]) {
  const o = manualSyncOutcome({ code, status })
  assert.deepEqual([o.kind, o.label, o.collect], ['refused', label, false], code)
}
assert.equal(manualSyncOutcome({ code: 'forbidden', status: 403 }).label, 'Not a manager')
assert.equal(manualIdempotencyKey('s1', 123), 'manual-s1-123')

// "Collected in person" (collect with {seat_id}, no scan_id): 409 already_paid means it was already collected -> done
assert.deepEqual(collectOutcome(null), { kind: 'done' })
assert.deepEqual(collectOutcome({ code: 'already_paid', status: 409 }), { kind: 'done', already: true })
assert.deepEqual(collectOutcome({ code: 'network', status: 0 }), { kind: 'offline' })
assert.deepEqual(collectOutcome({ code: 'not_payable', status: 409 }), { kind: 'error' })
assert.deepEqual(collectOutcome({ code: 'forbidden', status: 403 }), { kind: 'error' })

// --- reserve-only ("pay at the door"): JEANS & BLAZERS, one ADM $20 tier, card checkout off ---
const jeansQuote = { sell_tickets: false, reserve_pay_later: true, rsvp_enabled: true, payments: true, tiers: [{ id: 't85eefc', name: 'ADM', price_cents: 2000, discount_cents: 0, due_cents: 2000 }] }
assert.equal(payAtDoorQuote(jeansQuote), true)
assert.equal(payAtDoorQuote({ ...jeansQuote, sell_tickets: true }), false)             // card checkout on: the usual Pay now + Reserve
assert.equal(payAtDoorQuote({ ...jeansQuote, tiers: [{ ...jeansQuote.tiers[0], price_cents: 0, due_cents: 0 }] }), false)   // free tiers: nothing to pay
assert.equal(payAtDoorQuote({ ...jeansQuote, sell_tickets: undefined }), false)        // unknown is never "door only"
assert.equal(payAtDoorQuote(null), false)
const jeansSeat = { status: 'reserved', price_cents: 2000, discount_cents: 0, due_cents: 2000, paid_cents: 0, owes_cents: 2000, actions: { pay: true, send: false, show_qr: true, cancel: true }, event: { id: 'c0d6', ends_at: '2099-01-01T00:00:00Z' } }
assert.equal(seatPayAtDoor(jeansSeat), false)
assert.equal(seatPayAtDoor({ ...jeansSeat, pay_at_door: true }), true)
assert.equal(seatPayAtDoor({ ...jeansSeat, event: { ...jeansSeat.event, sell_tickets: false } }), true)
const normal = seatView(jeansSeat)
assert.equal(normal.canPay, true); assert.equal(normal.payAtDoor, false); assert.equal(normal.chip.text, 'Reserved · unpaid')
const atDoor = seatView({ ...jeansSeat, pay_at_door: true })
assert.equal(atDoor.canPay, false)                       // no Pay button, even though the server still says actions.pay
assert.equal(atDoor.payAtDoor, true); assert.equal(atDoor.key, 'reserved'); assert.equal(atDoor.qr, 'live')
assert.equal(atDoor.chip.text, 'Pay $20 at the door'); assert.equal(atDoor.note, ''); assert.equal(atDoor.sendBlock, 'unpaid')
assert.equal(seatView({ ...jeansSeat, pay_at_door: true, status: 'pending' }).payAtDoor, false)   // a checkout already open is shown as before
assert.equal(seatView({ ...jeansSeat, pay_at_door: true, status: 'paid', paid_cents: 2000, owes_cents: 0 }).payAtDoor, false)

// --- share icon rule (user 2026-12-09, 5:19 PM): unpaid (online or pay at the door) -> greyed/disabled; free and paid -> send the ticket ---
assert.equal(seatView(jeansSeat).shareMode, 'off')                                   // reserved, owes online: greyed
assert.equal(seatView({ ...jeansSeat, pay_at_door: true }).shareMode, 'off')         // pay at the door, unpaid: greyed too
assert.equal(seatView({ ...jeansSeat, status: 'pending' }).shareMode, 'off')
const freeSeat = { ...jeansSeat, status: 'free', owes_cents: 0, price_cents: 0, due_cents: 0, kind: 'event', actions: { send: true } }
assert.equal(seatView(freeSeat).shareMode, 'send')                                  // free: sends the ticket
const paidSeat = { ...jeansSeat, status: 'paid', owes_cents: 0, paid_cents: 2000, kind: 'event', actions: { send: true } }
assert.equal(seatView(paidSeat).shareMode, 'send')                                   // paid keeps the ticket transfer
assert.equal(seatView({ ...paidSeat, actions: { send: false } }).shareMode, 'off')

console.log('ticketEngine tests ok')
