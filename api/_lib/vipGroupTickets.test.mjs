import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { tierAdmits, splitPackageCents, checkGroupCapacity } from './ticketMath.js'
import { GROUP_TOKEN, codeFor, windowAt } from './ticketCode.js'
import { buildTicketEmail } from './emailTemplates.js'
import { buildTicketSms } from './ticketSms.js'
import { makeTicketActions } from './ticketActions.js'

const EVENT_ID = '552742ab-024b-4184-9423-0a79ceb35ddf'
const USER_ID = '11111111-1111-4111-8111-111111111111'
const GROUP_TOK = 'g_AbCdEfGhIjKlMnOpQrStUvWx'
const SEATS = [1, 2, 3, 4].map((n) => ({
  seat_id: `00000000-0000-4000-8000-00000000000${n}`,
  view_id: `SeatView0000000000000${n}`,
  seat_no: n,
  seat_count: 4,
  seat_label: `Ticket ${n} of 4`,
  status: 'paid',
  status_label: 'PAID',
  tier_id: 'ts4wf2k',
  tier_name: 'VIP',
  tier_notes: '4 tix + table + no min spend',
  price_cents: 2500,
  paid_cents: 2500,
  owes_cents: 0,
  entry: { state: 'never', entries: 0, first_at: null, last_at: null },
  view_path: `/t/SeatView0000000000000${n}`,
  qr_secret_buf: randomBytes(32),
}))

// 1. tierAdmits & splitPackageCents
assert.equal(tierAdmits(null), 1)
assert.equal(tierAdmits({ name: 'ADM', price: 20 }), 1)
assert.equal(tierAdmits({ name: 'VIP', price: 100, admits: 4 }), 4)
assert.equal(tierAdmits({ name: 'VIP', admits: '4' }), 4)
assert.equal(tierAdmits({ name: 'Huge', admits: 99 }), 20)

assert.deepEqual(splitPackageCents(10000, 4), [2500, 2500, 2500, 2500])
assert.deepEqual(splitPackageCents(9500, 4), [2375, 2375, 2375, 2375])
assert.deepEqual(splitPackageCents(1000, 3), [334, 333, 333])
assert.equal(splitPackageCents(1000, 3).reduce((a, b) => a + b, 0), 1000)

// 2. NYE Ball capacity math (capacity 30, taken 19 -> 11 spots left -> 2 VIPs max)
const nyeTiers = [
  { id: 'tg0o2ih', name: 'ADM', price: 20 },
  { id: 'ts4wf2k', name: 'VIP', price: 100, admits: 4 },
]
assert.deepEqual(
  checkGroupCapacity({ capacity: 30, taken: 19, items: [{ tier_id: 'ts4wf2k', qty: 1 }], tiers: nyeTiers }),
  { ok: true, seatsNeeded: 4, spotsLeft: 11, reason: null },
)
assert.deepEqual(
  checkGroupCapacity({ capacity: 30, taken: 19, items: [{ tier_id: 'ts4wf2k', qty: 2 }], tiers: nyeTiers }),
  { ok: true, seatsNeeded: 8, spotsLeft: 11, reason: null },
)
assert.deepEqual(
  checkGroupCapacity({ capacity: 30, taken: 19, items: [{ tier_id: 'ts4wf2k', qty: 3 }], tiers: nyeTiers }),
  { ok: false, seatsNeeded: 12, spotsLeft: 11, reason: 'not_enough_spots' },
)
// After 2 VIPs sold (27 taken, 3 left): 3rd VIP blocked, ADM still fits
assert.equal(
  checkGroupCapacity({ capacity: 30, taken: 27, items: [{ tier_id: 'ts4wf2k', qty: 1 }], tiers: nyeTiers }).ok,
  false,
)
assert.equal(
  checkGroupCapacity({ capacity: 30, taken: 27, items: [{ tier_id: 'tg0o2ih', qty: 1 }], tiers: nyeTiers }).ok,
  true,
)

// 3. Token validation
assert.equal(GROUP_TOKEN.test(GROUP_TOK), true)
assert.equal(GROUP_TOKEN.test('short'), false)
assert.equal(GROUP_TOKEN.test('SeatView00000000000001'), false)

// 4. Confirmation email & SMS include group link and mention 4 tickets
const ev = { id: EVENT_ID, title: "NEW YEAR'S EVE BALL", event_date: '2026-12-31', start_time: '21:30', venue: 'Club Caribbean', venue_name: 'Club Caribbean' }
const mail = buildTicketEmail({ ev, seats: SEATS, name: 'Thinman', groupToken: GROUP_TOK })
assert.ok(mail.subject.includes('4 tickets'), 'email subject mentions 4 tickets')
assert.ok(mail.html.includes(`https://highenergy.app/t/${GROUP_TOK}`), 'email HTML links to group page')
assert.ok(mail.html.includes('Open all 4 tickets + QR'), 'email CTA says Open all 4 tickets')
assert.ok(mail.html.includes('holds all 4 of your tickets'), 'email body says link holds all 4 tickets')

const sms = buildTicketSms({ ev, seats: SEATS, groupToken: GROUP_TOK })
assert.ok(sms.includes('4 tickets'), 'SMS mentions 4 tickets')
assert.ok(sms.includes(`https://highenergy.app/t/${GROUP_TOK}`), 'SMS links to group page')

// 5. Actions: Reserve idempotency, signed-out group view, webhook idempotency, independent door check-in
class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message); this.status = status; this.code = code; this.extra = extra
  }
}

const ordersByIdem = new Map()
const stripeEvents = new Set()
const seatState = new Map(SEATS.map((s) => [s.seat_id, { ...s, status: 'reserved', entry: { state: 'never', entries: 0, first_at: null, last_at: null } }]))
const nowMs = Date.now()

const svc = async (fn, args = {}) => {
  if (fn === 'tkt_quote') {
    return {
      event: { id: EVENT_ID, title: ev.title },
      rsvp_enabled: true, reserve_pay_later: true, sell_tickets: true,
      capacity: 30, spots_left: 11,
      tiers: [
        { id: 'tg0o2ih', name: 'ADM', price_cents: 2000, discount_cents: 0, due_cents: 2000, admits: 1, sold_out: false },
        { id: 'ts4wf2k', name: 'VIP', notes: '4 tix + table + no min spend', price_cents: 10000, discount_cents: 0, due_cents: 10000, admits: 4, sold_out: false },
      ],
    }
  }
  if (fn === 'tkt_mine') return { upcoming: [], past: [] }
  if (fn === 'tkt_book') {
    const key = `${args.p_user_id}:${args.p_idem}`
    if (ordersByIdem.has(key)) return ordersByIdem.get(key)
    const ans = {
      order_id: '22222222-2222-4222-8222-222222222222',
      group_token: GROUP_TOK,
      group_path: `/t/${GROUP_TOK}`,
      seat_count: 4,
      first_view_id: SEATS[0].view_id,
      total_due_cents: 10000,
      pending_seat_ids: [],
      seats: [...seatState.values()],
    }
    ordersByIdem.set(key, ans)
    return ans
  }
  if (fn === 'tkt_book_answer') return [...ordersByIdem.values()][0]
  if (fn === 'tkt_group_view') {
    if (args.p_group_token !== GROUP_TOK) throw new ApiError(404, 'not_found', 'Group ticket not found')
    const list = [...seatState.values()].map((s) => ({
      ...s,
      qr_secret: s.qr_secret_buf.toString('base64url'),
    }))
    return {
      group_token: GROUP_TOK,
      order_id: '22222222-2222-4222-8222-222222222222',
      status: list[0].status,
      status_label: list[0].status.toUpperCase(),
      tier_name: 'VIP',
      tier_notes: '4 tix + table + no min spend',
      seat_count: 4,
      redeemed_count: list.filter((s) => s.entry.state === 'in').length,
      seats: list,
      server_time_ms: nowMs,
      event: ev,
    }
  }
  if (fn === 'tkt_stripe_apply') {
    if (args.p_stripe_event && stripeEvents.has(args.p_stripe_event)) return { status: 'duplicate' }
    if (args.p_stripe_event) stripeEvents.add(args.p_stripe_event)
    for (const s of seatState.values()) s.status = 'paid'
    return { status: 'applied', seats: 4, first_view_id: SEATS[0].view_id }
  }
  if (fn === 'tkt_scan_lookup') {
    const s = [...seatState.values()].find((x) => x.view_id === args.p_view_id)
    return s ? { seat_id: s.seat_id, qr_secret_hex: s.qr_secret_buf.toString('hex'), last_code_window: null } : null
  }
  if (fn === 'tkt_scan_apply') {
    const s = seatState.get(args.p_seat_id)
    if (!s) return { result: 'not_found' }
    if (s.entry.state === 'in') return { result: 'reentry', seat_id: s.seat_id, seat_label: s.seat_label }
    s.entry = { state: 'in', entries: 1, first_at: new Date(nowMs).toISOString(), last_at: new Date(nowMs).toISOString() }
    return { result: 'admit', seat_id: s.seat_id, seat_label: s.seat_label }
  }
  throw new Error('unexpected rpc: ' + fn)
}

const tix = makeTicketActions({
  ApiError,
  needSvc: () => svc,
  needStripe: () => ({}),
  paymentsOn: () => true,
  stripeMode: () => 'live',
  siteOrigin: () => 'https://highenergy.app',
  requireSignedIn: async () => ({ id: USER_ID, email: 'buyer@example.com' }),
  requireManager: async () => ({ id: USER_ID }),
  requireAdmin: async () => ({ id: USER_ID }),
  optionalUser: async () => null,
  isAdmin: async () => false,
  readJson: async (req) => req.body,
})

const ctx = { env: {}, fetch: async () => ({ ok: false }), log: () => {}, now: () => nowMs }

// 5a. Reserve idempotency: two identical calls with same idempotency_key produce 1 order & 4 seats
const r1 = await tix.book({
  method: 'POST', headers: { authorization: 'Bearer tok' },
  body: { event_id: EVENT_ID, mode: 'reserve', items: [{ tier_id: 'ts4wf2k', qty: 1 }], name: 'Thinman', email: 'buyer@example.com', idempotency_key: 'vip-reserve-idem-001' },
}, ctx)
const r2 = await tix.book({
  method: 'POST', headers: { authorization: 'Bearer tok' },
  body: { event_id: EVENT_ID, mode: 'reserve', items: [{ tier_id: 'ts4wf2k', qty: 1 }], name: 'Thinman', email: 'buyer@example.com', idempotency_key: 'vip-reserve-idem-001' },
}, ctx)
assert.equal(r1.ticket_path, `/t/${GROUP_TOK}`)
assert.equal(r1.seat_count, 4)
assert.equal(r1.order_id, r2.order_id)
assert.equal(ordersByIdem.size, 1, 'reserve retry is idempotent')

// 5b. Webhook idempotency: second delivery of same Stripe event is a duplicate
const w1 = await svc('tkt_stripe_apply', { p_stripe_event: 'evt_vip_1', p_type: 'checkout.session.completed', p_session_id: 'cs_1', p_paid: true })
const w2 = await svc('tkt_stripe_apply', { p_stripe_event: 'evt_vip_1', p_type: 'checkout.session.completed', p_session_id: 'cs_1', p_paid: true })
assert.equal(w1.status, 'applied')
assert.equal(w2.status, 'duplicate')

// 5c. Signed-out group view works with no auth header
const grp = await tix.group({ method: 'GET', url: `/api/rsvp/group?token=${GROUP_TOK}`, headers: {} }, ctx)
assert.equal(grp.seat_count, 4)
assert.equal(grp.redeemed_count, 0)
assert.equal(grp.seats.length, 4)
assert.equal(grp.seats.every((s) => typeof s.qr_secret === 'string' && s.qr_secret.length > 10), true)

// Invalid token rejected with 404
await assert.rejects(
  () => tix.group({ method: 'GET', url: '/api/rsvp/group?token=bad_token', headers: {} }, ctx),
  (e) => e instanceof ApiError && e.status === 404,
)

// 5d. Independent door check-in for each of the 4 tickets + already-used handling
const win = windowAt(nowMs)
const qr1 = `https://highenergy.app/t/${SEATS[0].view_id}#c=${codeFor(SEATS[0].qr_secret_buf, SEATS[0].view_id, win)}`
const qr2 = `https://highenergy.app/t/${SEATS[1].view_id}#c=${codeFor(SEATS[1].qr_secret_buf, SEATS[1].view_id, win)}`

const scan1 = await tix.scan({ method: 'POST', headers: { authorization: 'Bearer tok' }, body: { event_id: EVENT_ID, qr: qr1 } }, ctx)
assert.equal(scan1.result, 'admit', 'Ticket 1 admits on first scan')

const scan1Again = await tix.scan({ method: 'POST', headers: { authorization: 'Bearer tok' }, body: { event_id: EVENT_ID, qr: qr1 } }, ctx)
assert.equal(scan1Again.result, 'reentry', 'Ticket 1 reports already-used/reentry on second scan')

const scan2 = await tix.scan({ method: 'POST', headers: { authorization: 'Bearer tok' }, body: { event_id: EVENT_ID, qr: qr2 } }, ctx)
assert.equal(scan2.result, 'admit', 'Ticket 2 admits independently')

const grpAfter = await tix.group({ method: 'GET', url: `/api/rsvp/group?token=${GROUP_TOK}`, headers: {} }, ctx)
assert.equal(grpAfter.redeemed_count, 2, 'Group page reflects 2 of 4 redeemed')

// 5e. Quote exposes admits: 4 for VIP without leaking capacity to guests
const qGuest = await tix.quote({ method: 'GET', url: `/api/rsvp/quote?event_id=${EVENT_ID}`, headers: {} }, ctx)
const vipTier = qGuest.tiers.find((t) => t.id === 'ts4wf2k')
assert.equal(vipTier.admits, 4)
assert.equal(qGuest.capacity, undefined, 'guest quote still hides raw capacity')

console.log('vipGroupTickets tests PASSED')
