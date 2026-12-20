// The ticketing engine actions of api/rsvp/[action].js (ticketActions.js). No network: Supabase and the Stripe API are faked; the
// database rules themselves are tested on Postgres by supabase/tests/run_ticketing_engine.sh.
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import handler from '../rsvp/[action].js'
import { codeFor, windowAt, accessHash } from './ticketCode.js'

const SVC = 'service-role-secret-key-xyz'
const WHSEC = 'whsec_test_' + 'y'.repeat(24)
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: WHSEC }
const ADMIN = 'admin-jwt', MEMBER = 'member-jwt', OTHER = 'other-jwt'
const ID = { [ADMIN]: '00000000-0000-4000-a000-0000000000ad', [MEMBER]: '00000000-0000-4000-a000-000000000001', [OTHER]: '00000000-0000-4000-a000-000000000002' }
const EV = 'eeeeeeee-0000-4000-8000-000000000001'
const LINK = 'cccccccc-0000-4000-8000-000000000001'
const ORDER = 'aaaaaaaa-0000-4000-8000-000000000001'
const S1 = '11111111-0000-4000-8000-000000000001', S2 = '11111111-0000-4000-8000-000000000002'
const SCAN = '22222222-0000-4000-8000-000000000001'
const VIEW = '7Fq2Lm9xKp0ZaBcDeFgHiJ'
const SECRET_HEX = 'ab'.repeat(32)
const NOW = Date.UTC(2026, 11, 13, 3, 0, 10)
const real = new Stripe('sk_test_fake')

function world(rpcs = {}, { managers = [ADMIN], events = null } = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return ID[auth] ? Response.json({ id: ID[auth] }) : new Response('{}', { status: 401 })
    if (events && u.pathname === '/rest/v1/events') return Response.json(events)
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.push({ fn, body, auth })
      if (fn === 'he_is_admin') return Response.json(auth === ADMIN)
      if (fn === 'he_can_manage') return Response.json(managers.includes(auth))
      if (auth !== SVC) return Response.json({ message: 'permission denied' }, { status: 401 })
      const h = rpcs[fn]; if (!h) return Response.json({ message: `no rpc ${fn}` }, { status: 404 })
      const out = await h(body)
      return out instanceof Response ? out : Response.json(out)
    }
    throw new Error(`unexpected fetch ${url}`)
  }
  return { fetch, calls, did: (fn) => calls.filter((c) => c.fn === fn) }
}
function fakeStripe(over = {}) {
  const log = []
  return {
    log, webhooks: real.webhooks,
    checkout: { sessions: {
      create: async (p, o) => { log.push(['create', p, o]); if (over.createFails) throw new Error('stripe down'); return { id: 'cs_new', url: 'https://checkout.stripe.com/c/pay/cs_new' } },
      retrieve: async (id) => { log.push(['retrieve', id]); return over.sessions?.[id] || { id, status: 'expired' } },
      expire: async (id) => { log.push(['expire', id]); return { id, status: 'expired' } },
    } },
    paymentIntents: { retrieve: async (id, o) => { log.push(['pi', id, o]); return { id, latest_charge: { payment_method_details: { card: { brand: 'visa', last4: '4242' } } } } } },
    refunds: { create: async (p, o) => { log.push(['refund', p, o]); return { id: 're_1', status: over.refundStatus || 'succeeded', amount: p.amount } } },
  }
}
const req = (method, action, { token, body, query = '', headers = {}, raw } = {}) => {
  const r = { method, url: `/api/rsvp/${action}${query}`, query: { action }, headers: { host: 'highenergygrok.vercel.app', ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } }
  if (raw !== undefined) r[Symbol.asyncIterator] = async function* () { yield Buffer.from(raw) }
  else r.body = body ? JSON.stringify(body) : undefined
  return r
}
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } })
async function call(w, method, action, opts = {}, { env = ENV, stripe = fakeStripe() } = {}) {
  const r = res(); await handler(req(method, action, opts), r, { env, fetch: w.fetch, log: () => {}, stripe, now: () => NOW }); return r
}
const sqlError = (code, msg) => Response.json({ message: `${code}: ${msg}` }, { status: 400 })
const seatJson = (o = {}) => ({ seat_id: S1, view_id: VIEW, status: 'pending', price_cents: 2000, discount_cents: 500, due_cents: 1500, ...o })
const bookAns = (mode, o = {}) => ({ order_id: ORDER, token: 'f'.repeat(32), mode, kind: 'event', title: 'Best Night', email: 'ada@example.com', first_view_id: VIEW,
  total_due_cents: 3000, pending_seat_ids: mode === 'pay' ? [S1, S2] : [], seat_ids: [S1, S2],
  line_items: mode === 'pay' ? [{ name: 'GA', notes: 'general admission', unit_cents: 1500, qty: 2 }] : [], seats: [seatJson(), seatJson({ seat_id: S2 })], ...o })

// --- quote ---
let w = world({ tkt_quote: () => ({ event: { id: EV }, tiers: [{ id: 'ga', price_cents: 2000, discount_cents: 500, due_cents: 1500 }] }) })
let r = await call(w, 'GET', 'quote', { query: `?event_id=${EV}` })
assert.equal(r.statusCode, 200); assert.equal(r.json().payments, true); assert.equal(r.json().tiers[0].due_cents, 1500)
r = await call(w, 'GET', 'quote', { query: '?event_id=nope' }); assert.equal(r.statusCode, 400)
// the member (sign-up) discount is a price and must reach guests even though 'discount' contains 'count'; every count / capacity key stays hidden
{
  const counts = { capacity: 30, spots_left: 23, rsvp_count: 7, attendee_count: 7, guest_count: 2, seat_count: 5, count: 1, counts: { in: 1 }, taken: 7, remaining: 23, claimed: 1, sold: 2, quantity: 9 }
  w = world({ tkt_quote: () => ({ event: { id: EV }, rsvp_enabled: true, sell_tickets: true, signup_discount_cents: 500, ...counts, tiers: [{ id: 'ga', name: 'ADM', price_cents: 2000, discount_cents: 0, due_cents: 2000, sold_out: false }] }) })
  r = await call(w, 'GET', 'quote', { query: `?event_id=${EV}` })
  const g = r.json()
  assert.equal(r.statusCode, 200); assert.equal(g.signup_discount_cents, 500, 'guests get the member discount')
  for (const k of Object.keys(counts)) assert.equal(g[k], undefined, `guest quote hides ${k}`)
  assert.equal(g.tiers[0].discount_cents, 0); assert.equal(g.sold_out, false); assert.equal(g.max_order, 10)
}

// --- book: validation never reaches the database ---
w = world({ tkt_book: (b) => bookAns(b.p_mode), tkt_seats_lookup: () => [], tkt_attach_session: () => null, tkt_release: () => ({ seats: [] }), tkt_book_answer: () => bookAns('reserve') })
const good = { event_id: EV, mode: 'pay', items: [{ tier_id: 'ga', qty: 2 }], name: 'Ada', email: 'ada@example.com' }
for (const [body, why] of [[{ ...good, mode: 'later' }, 'mode'], [{ ...good, items: [] }, 'no items'], [{ ...good, items: [{ tier_id: 'ga', qty: 11 }] }, 'qty'],
  [{ ...good, items: [{ tier_id: 'ga', qty: 6 }, { tier_id: 'vip', qty: 5 }] }, 'total over 10'], [{ ...good, items: [{ tier_id: 'g a', qty: 1 }] }, 'tier id'],
  [{ ...good, website: 'spam' }, 'honeypot'], [{ ...good, event_id: 'x' }, 'event'], [{ ...good, idempotency_key: 'short' }, 'idempotency key']]) {
  r = await call(w, 'POST', 'book', { token: MEMBER, body }); assert.equal(r.statusCode, 400, why)
}
assert.equal(w.did('tkt_book').length, 0, 'nothing reaches the database')
r = await call(w, 'POST', 'book', { body: good }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'book', { token: MEMBER, body: good }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } }); assert.equal(r.statusCode, 503, 'pay without Stripe keys')
assert.equal(w.did('tkt_book').length, 0, 'refused before booking')
// pay now: Stripe gets the DISCOUNTED unit price from the database, per-seat metadata, the /t/ return link
let st = fakeStripe()
r = await call(w, 'POST', 'book', { token: MEMBER, body: { ...good, price: 1, unit_amount: 1, idempotency_key: 'tap-0001-xyz' } }, { stripe: st })
assert.equal(r.statusCode, 200, r.body)
assert.deepEqual(Object.keys(r.json()).sort(), ['checkout_url', 'mode', 'ok', 'order_id', 'seats', 'ticket_path', 'total_due_cents'])
assert.equal(r.json().checkout_url, 'https://checkout.stripe.com/c/pay/cs_new'); assert.equal(r.json().ticket_path, `/t/${VIEW}`)
const b0 = w.did('tkt_book')[0].body
assert.equal(b0.p_user_id, ID[MEMBER]); assert.deepEqual(b0.p_items, [{ tier_id: 'ga', qty: 2 }]); assert.equal(b0.p_idem, 'tap-0001-xyz'); assert.equal(b0.p_legacy, false)
assert.ok(!('price' in b0) && !JSON.stringify(b0).includes('unit_amount'), 'no browser price reaches the database')
const cp = st.log.find((x) => x[0] === 'create')[1]
assert.deepEqual(cp.line_items, [{ quantity: 2, price_data: { currency: 'usd', unit_amount: 1500, product_data: { name: 'Best Night · GA', description: 'general admission' } } }])
assert.equal(cp.metadata.seat_ids, `${S1},${S2}`); assert.equal(cp.metadata.order_id, ORDER)
assert.equal(cp.success_url, `https://highenergygrok.vercel.app/t/${VIEW}?paid=1`); assert.equal(cp.cancel_url, `https://highenergygrok.vercel.app/t/${VIEW}?checkout=cancel`)
assert.deepEqual(cp.allowed_payment_method_types, ['card'])
assert.ok(!Object.keys(cp.metadata).some((k) => k.startsWith('m_')), 'no Meta keys without body.attr (Pixel off)')
// Meta Pixel (body.attr): attribution lands in the session metadata, the return link carries the session id + amount for the browser Purchase
{
  const stM = fakeStripe()
  const rM = await call(w, 'POST', 'book', { token: MEMBER, headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'user-agent': 'UA/1.0' },
    body: { ...good, idempotency_key: 'tap-0002-xyz', attr: { eid: 'ic-12345678', fbp: 'fb.1.1765000000000.1234567890', fbc: 'fb.1.1765000000000.AbC-1' } } }, { stripe: stM })
  assert.equal(rM.statusCode, 200, rM.body)
  const pM = stM.log.find((x) => x[0] === 'create')[1]
  assert.deepEqual({ ...pM.metadata, seat_ids: undefined, order_id: undefined }, { seat_ids: undefined, order_id: undefined, event_id: EV, kind: 'event', m_eid: 'ic-12345678', m_fbp: 'fb.1.1765000000000.1234567890', m_fbc: 'fb.1.1765000000000.AbC-1', m_ip: '203.0.113.9', m_ua: 'UA/1.0', m_ev: EV })
  assert.deepEqual(pM.payment_intent_data.metadata, pM.metadata)
  assert.equal(pM.success_url, 'https://highenergygrok.vercel.app/t/' + VIEW + '?paid=1&sid={CHECKOUT_SESSION_ID}&pv=3000&pc=usd'); assert.equal(pM.cancel_url, 'https://highenergygrok.vercel.app/t/' + VIEW + '?checkout=cancel')
  const rO = await call(w, 'POST', 'book', { token: MEMBER, body: { ...good, idempotency_key: 'tap-0003-xyz', attr: { off: 1 } } }, { stripe: stM })
  assert.equal(rO.statusCode, 200); const pO = stM.log.filter((x) => x[0] === 'create')[1][1]; assert.equal(pO.metadata.m_off, '1'); assert.ok(!('m_eid' in pO.metadata)); assert.ok(!pO.success_url.includes('sid='))
}
assert.deepEqual(w.did('tkt_attach_session')[0].body.p_seat_ids, [S1, S2]); assert.equal(w.did('tkt_attach_session')[0].body.p_session_id, 'cs_new')
// reserve: no Stripe at all
st = fakeStripe()
r = await call(w, 'POST', 'book', { token: MEMBER, body: { ...good, mode: 'reserve' } }, { stripe: st, env: { SUPABASE_SERVICE_ROLE_KEY: SVC } })
assert.equal(r.statusCode, 200); assert.equal(r.json().checkout_url, null); assert.equal(st.log.length, 0)
// Stripe down: the seats are released
w = world({ tkt_book: (b) => bookAns(b.p_mode), tkt_seats_lookup: () => [], tkt_release: () => ({ seats: [] }) })
r = await call(w, 'POST', 'book', { token: MEMBER, body: good }, { stripe: fakeStripe({ createFails: true }) })
assert.equal(r.statusCode, 502); assert.deepEqual(w.did('tkt_release')[0].body.p_seat_ids, [S1, S2])
// a double tap: the same Stripe page
w = world({ tkt_book: (b) => bookAns(b.p_mode), tkt_seats_lookup: () => [{ seat_id: S1, status: 'pending', raw_status: 'pending', session_id: 'cs_open' }, { seat_id: S2, status: 'pending', raw_status: 'pending', session_id: 'cs_open' }] })
st = fakeStripe({ sessions: { cs_open: { id: 'cs_open', status: 'open', url: 'https://checkout.stripe.com/c/pay/cs_open' } } })
r = await call(w, 'POST', 'book', { token: MEMBER, body: good }, { stripe: st })
assert.equal(r.json().checkout_url, 'https://checkout.stripe.com/c/pay/cs_open'); assert.ok(!st.log.some((x) => x[0] === 'create'), 'no second session')
// database refusals keep their codes
for (const [code, status] of [['reserve_off', 409], ['full', 409], ['tier_sold_out', 409], ['closed', 409], ['conflict', 409], ['rate_limited', 429], ['not_found', 404]]) {
  w = world({ tkt_book: () => sqlError(code, 'nope') })
  r = await call(w, 'POST', 'book', { token: MEMBER, body: { ...good, mode: 'reserve' } }); assert.equal(r.statusCode, status, code); assert.equal(r.json().error, code)
}
w = world({ tkt_book: () => Response.json({ message: 'This account has been banned', details: 'he_banned' }, { status: 400 }) })
r = await call(w, 'POST', 'book', { token: MEMBER, body: { ...good, mode: 'reserve' } }); assert.equal(r.statusCode, 403); assert.equal(r.json().error, 'banned')

// --- book: per-person caps (free 2, paid 10, reserve-only 2, the tier's own number) ---
{
  const doorQuote = { sell_tickets: false, reserve_pay_later: true, tiers: [{ id: 'ga', due_cents: 2000 }] }
  const paidQuote = { sell_tickets: true, reserve_pay_later: true, tiers: [{ id: 'ga', due_cents: 2000 }] }
  const mineSeats = (n, tier = 'ga') => ({ seats: Array.from({ length: n }, () => ({ kind: 'event', event: { id: EV }, status: 'reserved', list_state: 'held', tier: { id: tier } })) })
  const base = { tkt_book: (b) => bookAns(b.p_mode), tkt_book_answer: () => bookAns('reserve') }
  const body = (qty) => ({ ...good, mode: 'reserve', items: [{ tier_id: 'ga', qty }] })
  w = world({ ...base, tkt_quote: () => doorQuote, tkt_mine: () => mineSeats(0) })
  r = await call(w, 'POST', 'book', { token: MEMBER, body: body(3) }); assert.equal(r.statusCode, 409, 'reserve-only: 3 is over the cap of 2'); assert.equal(r.json().error, 'over_limit'); assert.match(r.json().message || r.json().detail || '', /2 per person/)
  assert.equal(w.did('tkt_book').length, 0, 'nothing booked')
  r = await call(w, 'POST', 'book', { token: MEMBER, body: body(2) }); assert.equal(r.statusCode, 200, 'reserve-only: 2 is fine')
  w = world({ ...base, tkt_quote: () => doorQuote, tkt_mine: () => mineSeats(1) })
  r = await call(w, 'POST', 'book', { token: MEMBER, body: body(2) }); assert.equal(r.statusCode, 409, 'one already held + 2 > 2')
  w = world({ ...base, tkt_quote: () => paidQuote, tkt_mine: () => mineSeats(0) })
  r = await call(w, 'POST', 'book', { token: MEMBER, body: { ...body(10), mode: 'reserve' } }); assert.equal(r.statusCode, 200, 'paid: 10 is fine')
  w = world({ ...base, tkt_quote: () => doorQuote, tkt_mine: () => mineSeats(0) }, { events: [{ ticket_pricing_tiers: [{ id: 'ga', name: 'ADM', price: 20, max_per_person: 5 }] }] })
  r = await call(w, 'POST', 'book', { token: MEMBER, body: body(5) }); assert.equal(r.statusCode, 200, 'the tier sets Per person 5')
  r = await call(w, 'POST', 'book', { token: MEMBER, body: body(6) }); assert.equal(r.statusCode, 409)
  // quote unreadable: the database limit alone applies (nothing blocks here)
  w = world({ ...base })
  r = await call(w, 'POST', 'book', { token: MEMBER, body: body(3) }); assert.equal(r.statusCode, 200, 'fail open')
}

// --- party requests (5+ guests) ---
{
  const pr = { event_id: EV, guests: 8, note: 'step-free entry', name: 'Ada', email: 'ada@example.com' }
  w = world({ tkt_party_request: (b) => ({ id: ORDER, status: 'new', guests: b.p_guests }), tkt_party_requests: () => [{ id: ORDER, status: 'new', guests: 8, email: 'ada@example.com' }], tkt_party_request_set: (b) => ({ id: b.p_id, status: b.p_status, admin_note: b.p_admin_note }) })
  r = await call(w, 'POST', 'party-request', { body: pr }); assert.equal(r.statusCode, 401, 'sign in first')
  for (const [b2, why] of [[{ ...pr, guests: 4 }, 'under 5'], [{ ...pr, guests: 501 }, 'over 500'], [{ ...pr, guests: 'x' }, 'nan'], [{ ...pr, event_id: 'x' }, 'event'], [{ ...pr, website: 'spam' }, 'honeypot']]) {
    r = await call(w, 'POST', 'party-request', { token: MEMBER, body: b2 }); assert.equal(r.statusCode, 400, why)
  }
  assert.equal(w.did('tkt_party_request').length, 0, 'invalid requests never reach the database')
  r = await call(w, 'POST', 'party-request', { token: MEMBER, body: pr }); assert.equal(r.statusCode, 200); assert.equal(r.json().guests, 8)
  const sent = w.did('tkt_party_request')[0].body
  assert.deepEqual([sent.p_user_id, sent.p_guests, sent.p_note], [ID[MEMBER], 8, 'step-free entry'], 'the user comes from the token, not the body')
  r = await call(w, 'GET', 'party-requests', { token: MEMBER }); assert.equal(r.statusCode, 403, 'admins only')
  r = await call(w, 'GET', 'party-requests', { token: ADMIN, query: '?status=new' }); assert.equal(r.statusCode, 200); assert.equal(r.json().requests.length, 1)
  assert.equal(w.did('tkt_party_requests')[0].body.p_status, 'new')
  r = await call(w, 'POST', 'party-request-set', { token: MEMBER, body: { id: ORDER, status: 'quoted' } }); assert.equal(r.statusCode, 403)
  r = await call(w, 'POST', 'party-request-set', { token: ADMIN, body: { id: ORDER, status: 'nope' } }); assert.equal(r.statusCode, 400)
  r = await call(w, 'POST', 'party-request-set', { token: ADMIN, body: { id: ORDER, status: 'quoted', admin_note: '$480 for 8' } }); assert.equal(r.statusCode, 200); assert.equal(r.json().status, 'quoted')
  // the SQL not run yet: a plain "not ready", not a crash
  w = world({})
  r = await call(w, 'POST', 'party-request', { token: MEMBER, body: pr }); assert.equal(r.statusCode, 503); assert.equal(r.json().error, 'not_ready')
}

// --- pay later ---
const mineSeat = { seat_id: S1, holder_id: ID[MEMBER], kind: 'event', status: 'reserved', raw_status: 'reserved', session_id: null }
w = world({ tkt_seats_lookup: () => [mineSeat], tkt_pay_start: () => ({ seat_ids: [S1], amount_cents: 1500, line_items: [{ name: 'GA', unit_cents: 1500, qty: 1 }], title: 'Best Night', email: 'a@b.co', first_view_id: VIEW, seats: [seatJson()] }), tkt_attach_session: () => null })
r = await call(w, 'POST', 'pay', { token: OTHER, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 403, 'not the holder'); assert.equal(w.did('tkt_pay_start').length, 0)
r = await call(w, 'POST', 'pay', { token: MEMBER, body: { seat_ids: [] } }); assert.equal(r.statusCode, 400)
st = fakeStripe()
r = await call(w, 'POST', 'pay', { token: MEMBER, body: { seat_ids: [S1] } }, { stripe: st })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().amount_cents, 1500); assert.equal(st.log.find((x) => x[0] === 'create')[1].line_items[0].price_data.unit_amount, 1500, 'discount on pay later')
// an older open page for the seat is expired first, so it cannot be paid twice
w = world({ tkt_seats_lookup: () => [{ ...mineSeat, status: 'reserved', raw_status: 'pending', session_id: 'cs_old' }], tkt_pay_start: () => ({ seat_ids: [S1], amount_cents: 1500, line_items: [{ name: 'GA', unit_cents: 1500, qty: 1 }], first_view_id: VIEW }), tkt_attach_session: () => null })
st = fakeStripe()
r = await call(w, 'POST', 'pay', { token: MEMBER, body: { seat_ids: [S1] } }, { stripe: st })
assert.equal(r.statusCode, 200); assert.ok(st.log.findIndex((x) => x[0] === 'expire' && x[1] === 'cs_old') < st.log.findIndex((x) => x[0] === 'create'))
w = world({ tkt_seats_lookup: () => [mineSeat], tkt_pay_start: () => sqlError('already_paid', 'Already paid') })
r = await call(w, 'POST', 'pay', { token: MEMBER, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'already_paid')

// pay at the door (events.sell_tickets not true): refused 409 not_payable "Pay at the door", before Stripe or tkt_pay_start is touched
for (const status of ['reserved', 'pending']) {
  w = world({ tkt_seats_lookup: () => [{ ...mineSeat, status, raw_status: status, session_id: status === 'pending' ? 'cs_open_door' : null, pay_at_door: true }], tkt_pay_start: () => { throw new Error('must not be called') } })
  st = fakeStripe()
  r = await call(w, 'POST', 'pay', { token: MEMBER, body: { seat_ids: [S1] } }, { stripe: st })
  assert.equal(r.statusCode, 409, status); assert.equal(r.json().error, 'not_payable'); assert.equal(r.json().message, 'Pay at the door')
  assert.equal(w.did('tkt_pay_start').length, 0, 'the database is not asked'); assert.equal(st.log.length, 0, 'an open Stripe page is not expired, none is created')
}
// the database says it too (a seat the lookup did not flag): the same 409
w = world({ tkt_seats_lookup: () => [mineSeat], tkt_pay_start: () => sqlError('not_payable', 'Pay at the door') })
r = await call(w, 'POST', 'pay', { token: MEMBER, body: { seat_ids: [S1] } }, { stripe: fakeStripe() })
assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'not_payable'); assert.equal(r.json().message, 'Pay at the door')
// a paid seat of a door event is not "pay at the door": the existing answers stay (already_paid), and a pay-link seat is never refused
w = world({ tkt_seats_lookup: () => [{ ...mineSeat, status: 'paid', raw_status: 'paid', pay_at_door: true }], tkt_pay_start: () => sqlError('already_paid', 'Already paid') })
r = await call(w, 'POST', 'pay', { token: MEMBER, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'already_paid')
const AK = 'Q'.repeat(32)
w = world({ tkt_seats_lookup: () => [{ seat_id: S1, holder_id: null, kind: 'link', pay_link_id: LINK, status: 'reserved', raw_status: 'reserved', session_id: null, access_key_hash: accessHash(AK), pay_at_door: false }],
  tkt_pay_start: () => ({ seat_ids: [S1], amount_cents: 5000, line_items: [{ name: 'Table deposit', unit_cents: 5000, qty: 1 }], title: 'Table deposit', email: 'g@b.co', first_view_id: VIEW, seats: [seatJson({ kind: 'link' })] }), tkt_attach_session: () => null })
r = await call(w, 'POST', 'pay', { headers: { 'x-ticket-access': AK }, body: { seat_ids: [S1] } })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().amount_cents, 5000, 'admin pay links still pay online')

// --- cancel-seat: the holder gives back unpaid seats ---
w = world({ tkt_seats_lookup: () => [{ ...mineSeat, raw_status: 'pending', status: 'pending', session_id: 'cs_open2' }], tkt_cancel_seats: (b) => ({ ok: true, seats: b.p_seat_ids.map((id) => seatJson({ seat_id: id, status: 'void' })) }) })
r = await call(w, 'POST', 'cancel-seat', { token: OTHER, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 403); assert.equal(w.did('tkt_cancel_seats').length, 0)
r = await call(w, 'POST', 'cancel-seat', { body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'cancel-seat', { token: MEMBER, body: { seat_ids: ['x'] } }); assert.equal(r.statusCode, 400)
st = fakeStripe()
r = await call(w, 'POST', 'cancel-seat', { token: MEMBER, body: { seat_ids: [S1] } }, { stripe: st })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().seats[0].status, 'void'); assert.deepEqual(st.log[0], ['expire', 'cs_open2'], 'the Stripe page closes first')
w = world({ tkt_seats_lookup: () => [mineSeat], tkt_cancel_seats: () => sqlError('already_paid', 'Paid tickets are refunded by an admin') })
r = await call(w, 'POST', 'cancel-seat', { token: MEMBER, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 409)
w = world({ tkt_seats_lookup: () => [mineSeat], tkt_cancel_seats: () => sqlError('not_cancelable', 'Already used for entry') })
r = await call(w, 'POST', 'cancel-seat', { token: MEMBER, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'not_cancelable')
w = world({ tkt_seats_lookup: () => [{ ...mineSeat, holder_id: null, kind: 'link', access_key_hash: accessHash('Q'.repeat(32)) }], tkt_cancel_seats: (b) => ({ ok: true, seats: [], got: b }) })
r = await call(w, 'POST', 'cancel-seat', { headers: { 'x-ticket-access': 'Q'.repeat(32) }, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 200, 'a guest with the key')
assert.equal(w.did('tkt_cancel_seats')[0].body.p_access_hash, accessHash('Q'.repeat(32)))

// --- view: public receipt, holder extras, never the Stripe session id ---
w = world({ tkt_view: (b) => ({ view_id: VIEW, status: 'paid', viewer: b.p_viewer ? 'holder' : 'guest', session_id: null, ...(b.p_viewer ? { seat: seatJson({ status: 'paid' }) } : {}) }) })
r = await call(w, 'GET', 'view', { query: `?view_id=${VIEW}` })
assert.equal(r.json().viewer, 'guest'); assert.ok(!('session_id' in r.json())); assert.ok(!('seat' in r.json()))
r = await call(w, 'GET', 'view', { query: `?view_id=${VIEW}`, token: MEMBER }); assert.equal(r.json().viewer, 'holder')
const key = 'K'.repeat(32)
r = await call(w, 'GET', 'view', { query: `?view_id=${VIEW}`, headers: { 'x-ticket-access': key } })
assert.equal(w.did('tkt_view').at(-1).body.p_access_hash, accessHash(key), 'only the hash of the guest key goes to the database')
r = await call(w, 'GET', 'view', { query: '?view_id=../../etc' }); assert.equal(r.statusCode, 404)
w = world({ tkt_view: (b) => (b.p_is_admin ? { view_id: VIEW, viewer: 'other_account' } : sqlError('hidden', 'Ticket not found')) })
r = await call(w, 'GET', 'view', { query: `?view_id=${VIEW}` }); assert.equal(r.statusCode, 404); assert.equal(r.json().error, 'hidden')
r = await call(w, 'GET', 'view', { query: `?view_id=${VIEW}`, token: ADMIN }); assert.equal(r.statusCode, 200, 'an admin sees a hidden event\'s ticket')
// ?sync=1 while pending: asks Stripe, records the payment, card details too
let paid = false
w = world({ tkt_view: () => ({ view_id: VIEW, viewer: 'holder', session_id: paid ? null : 'cs_p', seat: seatJson({ status: paid ? 'paid' : 'pending' }) }),
  tkt_stripe_apply: (b) => { if (b.p_type === 'checkout.session.completed') paid = true; return { status: 'applied' } } })
st = fakeStripe({ sessions: { cs_p: { id: 'cs_p', status: 'complete', payment_status: 'paid', payment_intent: 'pi_9', metadata: { seat_ids: S1 } } } })
r = await call(w, 'GET', 'view', { query: `?view_id=${VIEW}&sync=1`, token: MEMBER }, { stripe: st })
assert.equal(r.json().seat.status, 'paid'); assert.equal(w.did('tkt_stripe_apply')[0].body.p_stripe_event, null, 'a read-back is not a Stripe event')
assert.deepEqual(w.did('tkt_stripe_apply')[1].body, { p_stripe_event: null, p_type: 'card', p_session_id: 'cs_p', p_card_brand: 'visa', p_card_last4: '4242' })

// --- code-key ---
w = world({ tkt_code_key: (b) => ({ keys: [], server_time_ms: NOW, unavailable: [], got: b }) })
r = await call(w, 'POST', 'code-key', { body: {} }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'code-key', { token: MEMBER, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 200); assert.equal(w.did('tkt_code_key')[0].body.p_user_id, ID[MEMBER])
r = await call(w, 'POST', 'code-key', { headers: { 'x-ticket-access': key }, body: {} }); assert.equal(w.did('tkt_code_key')[1].body.p_access_hash, accessHash(key))

// --- the door ---
const facts = (result, o = {}) => ({ scan_id: SCAN, result, seat: { seat_id: S1, view_id: VIEW, seat_label: '1 of 1', status: 'paid', paid_via: 'stripe', price_cents: 2000, discount_cents: 500, paid_cents: 1500, owes_cents: 0, tier: { id: 'ga', name: 'GA' } },
  holder_short: 'Ada L.', entry: { state: 'in', entries: 1 }, counts: { in: 1, reentries: 0, paid: 1, reserved: 0 }, context: { kind: 'event', id: EV, title: 'Best Night' }, ...o })
const doorRpcs = { tkt_scan_lookup: (b) => (b.p_view_id === VIEW ? { seat_id: S1, qr_secret_hex: SECRET_HEX, last_code_window: null } : null),
  tkt_scan_apply: (b) => facts(b.p_mode === 'live' ? 'admit' : b.p_mode === 'stale' ? 'code_stale' : b.p_mode === 'static' ? 'static_link' : b.p_mode === 'legacy' ? 'legacy_code' : 'not_found'),
  tkt_scan_ctx: (b) => ({ ctx_kind: b.p_scan_id === SCAN || b.p_seat_id === S1 ? 'event' : 'link', ctx_id: b.p_scan_id === SCAN || b.p_seat_id === S1 ? EV : LINK, seat_id: S1 }),
  tkt_admit: () => facts('reentry_admitted', { entry: { state: 'in', entries: 2 } }), tkt_refuse: (b) => ({ ok: true, scan_id: b.p_scan_id, result: 'refused' }),
  tkt_collect: () => facts('admit_collected', { seat: { ...facts('x').seat, paid_via: 'in_person' } }), tkt_undo: () => ({ ok: true, seat_id: S1, entry: { state: 'never', entries: 0 } }) }
w = world(doorRpcs)
const live = codeFor(SECRET_HEX, VIEW, windowAt(NOW))
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: `https://highenergy.app/t/${VIEW}#c=${live}`, event_id: EV } })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().result, 'admit'); assert.equal(r.json().tone, 'green'); assert.equal(r.json().deal.line, 'Paid $15')
let ap = w.did('tkt_scan_apply').at(-1).body
assert.deepEqual(ap, { p_scanner: ID[ADMIN], p_ctx_kind: 'event', p_ctx_id: EV, p_seat_id: S1, p_mode: 'live', p_window: windowAt(NOW), p_token: null })
assert.ok(!JSON.stringify(r.json()).includes(SECRET_HEX), 'the secret never leaves the server')
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: `https://highenergy.app/t/${VIEW}#c=${codeFor(SECRET_HEX, VIEW, windowAt(NOW) - 20)}`, event_id: EV } })
assert.equal(w.did('tkt_scan_apply').at(-1).body.p_mode, 'stale'); assert.equal(r.json().result, 'code_stale')
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: `https://highenergy.app/t/${VIEW}#c=AAAAAAAA`, event_id: EV } })
ap = w.did('tkt_scan_apply').at(-1).body; assert.equal(ap.p_mode, 'none'); assert.equal(ap.p_seat_id, null, 'a forged code is no ticket')
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: `https://highenergy.app/t/${VIEW}`, event_id: EV } }); assert.equal(w.did('tkt_scan_apply').at(-1).body.p_mode, 'static')
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: 'https://highenergy.app/ticket/a1b2c3d4e5f60718293a4b5c6d7e8f90', event_id: EV } })
assert.equal(w.did('tkt_scan_apply').at(-1).body.p_token, 'a1b2c3d4e5f60718293a4b5c6d7e8f90'); assert.equal(r.json().result, 'legacy_code')
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: 'hello', event_id: EV } }); assert.equal(r.json().result, 'not_found')
const n0 = w.did('tkt_scan_apply').length
r = await call(w, 'POST', 'scan', { token: MEMBER, body: { qr: `https://highenergy.app/t/${VIEW}#c=${live}`, event_id: EV } })
assert.equal(r.statusCode, 403); assert.equal(r.json().result, 'not_staff'); assert.equal(r.json().error, 'forbidden')
r = await call(w, 'POST', 'scan', { token: MEMBER, body: { qr: `x`, link_id: LINK } }); assert.equal(r.statusCode, 403, 'pay-link doors are admin only')
r = await call(w, 'POST', 'scan', { body: { qr: 'x', event_id: EV } }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: 'x', event_id: EV, link_id: LINK } }); assert.equal(r.statusCode, 400, 'one context only')
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { event_id: EV } }); assert.equal(r.statusCode, 400)
assert.equal(w.did('tkt_scan_apply').length, n0, 'refused scans are not recorded')
// a host who manages the event (not an admin) runs its door
w = world(doorRpcs, { managers: [ADMIN, OTHER] })
r = await call(w, 'POST', 'scan', { token: OTHER, body: { qr: `https://highenergy.app/t/${VIEW}#c=${live}`, event_id: EV } }); assert.equal(r.statusCode, 200)
// admit / refuse / collect / undo: checked against the scan's own door
w = world(doorRpcs)
r = await call(w, 'POST', 'admit', { token: ADMIN, body: { scan_id: SCAN } }); assert.equal(r.json().result, 'reentry_admitted'); assert.equal(r.json().subtitle, 'Re-entry #2')
r = await call(w, 'POST', 'admit', { token: MEMBER, body: { scan_id: SCAN } }); assert.equal(r.statusCode, 403); assert.equal(w.did('tkt_admit').length, 1)
r = await call(w, 'POST', 'refuse', { token: ADMIN, body: { scan_id: SCAN } }); assert.deepEqual(r.json(), { ok: true, scan_id: SCAN, result: 'refused' })
r = await call(w, 'POST', 'collect', { token: ADMIN, body: { seat_id: S1, scan_id: SCAN } }); assert.equal(r.json().result, 'admit_collected'); assert.equal(r.json().deal.kind, 'collected')
r = await call(w, 'POST', 'undo', { token: ADMIN, body: { seat_id: S1 } }); assert.equal(r.json().entry.entries, 0)
r = await call(w, 'POST', 'collect', { token: ADMIN, body: { seat_id: 'x' } }); assert.equal(r.statusCode, 400)
w = world({ ...doorRpcs, tkt_collect: () => sqlError('already_paid', 'Already paid. Scan again') })
r = await call(w, 'POST', 'collect', { token: ADMIN, body: { seat_id: S1 } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'already_paid')
w = world({ ...doorRpcs, tkt_undo: () => sqlError('nothing_to_undo', 'Not checked in') })
r = await call(w, 'POST', 'undo', { token: ADMIN, body: { seat_id: S1 } }); assert.equal(r.statusCode, 409)

// --- transfers ---
w = world({ tkt_transfer_offer: () => ({ ok: true, seat_id: S1, claim_token: 'Z'.repeat(32), expires_at: '2026-12-14T03:00:00Z', event_title: 'Best Night', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00', from_short: 'Ada L.', seat: seatJson({ status: 'paid' }) }) })
r = await call(w, 'POST', 'transfer', { token: MEMBER, body: { seat_id: S1 } })
assert.equal(r.json().claim_url, `https://highenergygrok.vercel.app/claim/${'Z'.repeat(32)}`)
assert.deepEqual(r.json().share, { title: 'Your ticket · Best Night', text: 'Ada sent you a ticket: Best Night, Sat Dec 12 · 9PM', url: r.json().claim_url })
assert.equal(w.did('tkt_transfer_offer')[0].body.p_user_id, ID[MEMBER])
for (const code of ['unpaid', 'already_sent', 'already_entered', 'event_ended', 'not_transferable']) {
  w = world({ tkt_transfer_offer: () => sqlError(code, 'no') })
  r = await call(w, 'POST', 'transfer', { token: MEMBER, body: { seat_id: S1 } }); assert.equal(r.statusCode, 409, code); assert.equal(r.json().error, code)
}
w = world({ tkt_transfer_offer: () => sqlError('forbidden', 'Not your ticket') })
r = await call(w, 'POST', 'transfer', { token: OTHER, body: { seat_id: S1 } }); assert.equal(r.statusCode, 403)
r = await call(w, 'POST', 'transfer', { body: { seat_id: S1 } }); assert.equal(r.statusCode, 401)
// claim
w = world({ tkt_claim_preview: () => ({ state: 'open', from_short: 'A. L.' }), tkt_claim: (b) => (b.p_user_id === ID[MEMBER] ? sqlError('own_ticket', 'This is your own ticket') : { ok: true, view_path: `/t/${VIEW}` }) })
r = await call(w, 'GET', 'claim', { query: `?token=${'Z'.repeat(32)}` }); assert.equal(r.json().state, 'open')
r = await call(w, 'GET', 'claim', { query: '?token=nope' }); assert.equal(r.statusCode, 404)
r = await call(w, 'POST', 'claim', { token: OTHER, body: { token: 'Z'.repeat(32) } }); assert.equal(r.statusCode, 400, 'terms first')
r = await call(w, 'POST', 'claim', { token: OTHER, body: { token: 'Z'.repeat(32), agreement_accepted: true } }); assert.equal(r.json().ok, true)
r = await call(w, 'POST', 'claim', { token: MEMBER, body: { token: 'Z'.repeat(32), agreement_accepted: true } }); assert.equal(r.statusCode, 409)
for (const [code, status] of [['expired', 410], ['revoked', 410], ['already_claimed', 409]]) {
  w = world({ tkt_claim: () => sqlError(code, 'no') })
  r = await call(w, 'POST', 'claim', { token: OTHER, body: { token: 'Z'.repeat(32), agreement_accepted: true } }); assert.equal(r.statusCode, status, code)
}

// --- refunds: admin only, per seat through Stripe, never an in-person payment ---
const paidSeats = [{ seat_id: S1, status: 'paid', paid_cents: 1500, refunded_cents: 0, paid_via: 'stripe', payment_intent: 'pi_1' }, { seat_id: S2, status: 'paid', paid_cents: 1500, refunded_cents: 0, paid_via: 'stripe', payment_intent: 'pi_1' }]
w = world({ tkt_seats_lookup: (b) => paidSeats.filter((s) => !b.p_seat_ids || b.p_seat_ids.includes(s.seat_id)), tkt_refund_apply: (b) => ({ status: 'applied', seats: b.p_refunds.map((x) => ({ seat_id: x.seat_id, status: 'refunded' })) }) })
for (const tok of [undefined, MEMBER]) { r = await call(w, 'POST', 'refund', { token: tok, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, tok ? 403 : 401) }
assert.equal(w.did('tkt_seats_lookup').length, 0, 'refused callers reach nothing')
st = fakeStripe()
r = await call(w, 'POST', 'refund', { token: ADMIN, body: { seat_ids: [S1] } }, { stripe: st })
assert.equal(r.statusCode, 200, r.body); assert.deepEqual(r.json(), { ok: true, refund_status: 'succeeded', seats: [{ seat_id: S1, status: 'refunded' }] })
assert.equal(st.log[0][1].amount, 1500, 'one seat of a two-seat payment'); assert.equal(st.log[0][1].payment_intent, 'pi_1')
st = fakeStripe()
r = await call(w, 'POST', 'refund', { token: ADMIN, body: { seat_ids: [S1, S2], amount_cents: 2000 } }, { stripe: st })
assert.equal(st.log[0][1].amount, 2000); assert.deepEqual(w.did('tkt_refund_apply').at(-1).body.p_refunds, [{ seat_id: S1, cents: 1500 }, { seat_id: S2, cents: 500 }], 'a partial refund spread across seats')
r = await call(w, 'POST', 'refund', { token: ADMIN, body: { seat_ids: [S1] } }, { stripe: fakeStripe({ refundStatus: 'pending' }) }); assert.equal(r.json().refund_status, 'pending')
w = world({ tkt_seats_lookup: () => [{ ...paidSeats[0], paid_via: 'in_person', payment_intent: null }] })
r = await call(w, 'POST', 'refund', { token: ADMIN, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'not_stripe')
w = world({ tkt_seats_lookup: () => [{ ...paidSeats[0], status: 'reserved', paid_cents: 0 }] })
r = await call(w, 'POST', 'refund', { token: ADMIN, body: { seat_ids: [S1] } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'not_paid')

// --- pay links ---
w = world({ link_create: (b) => ({ ok: true, link: { id: LINK, slug: 'vip-table', title: b.p_title } }), link_mine: () => ({ totals: {}, links: [] }), link_payments: () => ({ payments: [] }), link_update: () => ({ ok: true }), link_close: () => ({ ok: true }) })
const lc = { title: 'VIP table deposit', price_cents: 5000, quantity_total: 20, max_per_payer: 2, date: '2026-12-12', expires_at: null, admits_entry: false, slug: null }
for (const tok of [undefined, MEMBER]) {
  for (const [m, a, opts] of [['POST', 'link-create', { body: lc }], ['GET', 'link-mine', {}], ['GET', 'link-payments', { query: `?link_id=${LINK}` }], ['POST', 'link-update', { body: { link_id: LINK, title: 'x' } }], ['POST', 'link-close', { body: { link_id: LINK } }]]) {
    r = await call(w, m, a, { ...opts, token: tok }); assert.equal(r.statusCode, tok ? 403 : 401, `${a}: admins only`)
  }
}
assert.equal(w.calls.filter((c) => c.fn.startsWith('link_')).length, 0, 'event creators cannot make pay links')
r = await call(w, 'POST', 'link-create', { token: ADMIN, body: lc }); assert.equal(r.json().link.slug, 'vip-table')
assert.equal(w.did('link_create')[0].body.p_creator, ID[ADMIN]); assert.equal(w.did('link_create')[0].body.p_price_cents, 5000)
r = await call(w, 'POST', 'link-create', { token: ADMIN, body: { ...lc, slug: 'Bad Slug!' } }); assert.equal(r.statusCode, 400)
// paying: no account, an email, a fresh guest key in the return link (only its hash is stored)
w = world({ link_book: (b) => ({ ...bookAns('pay'), kind: 'link', pay_link_id: LINK, total_due_cents: 10000, line_items: [{ name: 'VIP table deposit', unit_cents: 5000, qty: 2 }], got: b }),
  tkt_seats_lookup: () => [], tkt_attach_session: () => null, tkt_release: () => ({}) , link_public: () => ({ link: { slug: 'vip-table', status: 'open' } }) })
r = await call(w, 'GET', 'link', { query: '?slug=vip-table' }); assert.deepEqual(r.json(), { link: { slug: 'vip-table', status: 'open' }, payments: true, mode: 'test' })
st = fakeStripe()
r = await call(w, 'POST', 'link-pay', { body: { slug: 'vip-table', qty: 2, email: 'jordan@example.com', name: 'Jordan Doe' } }, { stripe: st })
assert.equal(r.statusCode, 200, r.body); assert.deepEqual(r.json(), { ok: true, checkout_url: 'https://checkout.stripe.com/c/pay/cs_new', order_id: ORDER, amount_cents: 10000 })
const lb = w.did('link_book')[0].body
assert.equal(lb.p_user_id, null); assert.equal(lb.p_email, 'jordan@example.com'); assert.match(lb.p_access_hash, /^[0-9a-f]{64}$/)
const su = st.log.find((x) => x[0] === 'create')[1].success_url
const ak = /#a=([A-Za-z0-9_-]{32})$/.exec(su)?.[1]
assert.ok(su.startsWith(`https://highenergygrok.vercel.app/t/${VIEW}?paid=1#a=`) && ak, su)
assert.equal(accessHash(ak), lb.p_access_hash, 'the key in the link opens the ticket')
for (const [b, why] of [[{ slug: 'vip-table', qty: 1, email: 'nope' }, 'email'], [{ slug: 'vip-table', qty: 0, email: 'a@b.co' }, 'qty'], [{ slug: 'vip-table', qty: 1, email: 'a@b.co', website: 'x' }, 'honeypot']]) {
  r = await call(w, 'POST', 'link-pay', { body: b }); assert.equal(r.statusCode, 400, why)
}
for (const [code, status] of [['closed', 409], ['sold_out', 409], ['expired', 409], ['over_limit', 409], ['over_cap', 409], ['not_found', 404]]) {
  w = world({ link_book: () => sqlError(code, 'no') })
  r = await call(w, 'POST', 'link-pay', { body: { slug: 'vip-table', qty: 1, email: 'a@b.co' } }); assert.equal(r.statusCode, status, code); assert.equal(r.json().error, code)
}
r = await call(w, 'POST', 'link-pay', { body: { slug: 'vip-table', qty: 1, email: 'a@b.co' } }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } }); assert.equal(r.statusCode, 503)

// --- webhook: engine sessions per seat (+ card), old sessions as before ---
const sw = []
w = world({ tkt_stripe_apply: (b) => { sw.push(b); return { status: 'applied', seats: 2 } }, rsvp_stripe_apply: (b) => { sw.push({ legacy: true, ...b }); return { status: 'applied' } },
  tkt_refund_apply: (b) => { sw.push({ refund: true, ...b }); return { status: b.p_payment_intent === 'pi_old' ? 'no_seats' : 'applied' } } })
const send = async (ev, stripe = fakeStripe()) => { const p = JSON.stringify(ev); return call(w, 'POST', 'webhook', { raw: p, headers: { 'stripe-signature': real.webhooks.generateTestHeaderString({ payload: p, secret: WHSEC }) } }, { stripe }) }
r = await send({ id: 'evt_t1', type: 'checkout.session.completed', data: { object: { id: 'cs_new', metadata: { seat_ids: `${S1},${S2}` }, payment_intent: 'pi_7', payment_status: 'paid', status: 'complete' } } })
assert.deepEqual(r.json(), { received: true, status: 'applied' })
assert.deepEqual(sw[0], { p_stripe_event: 'evt_t1', p_type: 'checkout.session.completed', p_session_id: 'cs_new', p_payment_intent: 'pi_7', p_seat_ids: [S1, S2], p_paid: true })
assert.equal(sw[1].p_type, 'card'); assert.equal(sw[1].p_card_last4, '4242')
r = await send({ id: 'evt_t2', type: 'checkout.session.expired', data: { object: { id: 'cs_new', metadata: { seat_ids: S1 }, payment_status: 'unpaid', status: 'expired' } } })
assert.deepEqual(sw.at(-1), { p_stripe_event: 'evt_t2', p_type: 'checkout.session.expired', p_session_id: 'cs_new' })
r = await send({ id: 'evt_t3', type: 'checkout.session.completed', data: { object: { id: 'cs_old', metadata: { reservation_id: ORDER }, client_reference_id: ORDER, payment_intent: 'pi_old', amount_total: 2000, currency: 'usd', payment_status: 'paid' } } })
assert.equal(sw.at(-1).legacy, true, 'an old checkout goes the old way')
r = await send({ id: 'evt_t4', type: 'charge.refunded', data: { object: { payment_intent: 'pi_7', amount_refunded: 1500, refunded: false } } })
assert.deepEqual(sw.at(-1), { refund: true, p_stripe_event: 'evt_t4', p_refunds: null, p_payment_intent: 'pi_7', p_amount_refunded: 1500, p_fully: false })
r = await send({ id: 'evt_t5', type: 'charge.refunded', data: { object: { payment_intent: 'pi_old', amount_refunded: 2000, refunded: true } } })
assert.equal(sw.at(-1).legacy, true, 'a refund on an order without seats: the old path')

// --- webhook: a paid ticket also saves the event to the signed-in buyer's My Calendar (user_calendar_entries) ---
{
  const BUYER = ID[MEMBER]
  const table = new Map(), posts = [], logs = []
  let seats = [{ seat_id: S1, raw_status: 'paid', kind: 'event', event_id: EV, holder_id: BUYER }, { seat_id: S2, raw_status: 'paid', kind: 'event', event_id: EV, holder_id: BUYER }]
  let applyStatus = 'applied', tableFails = null
  const base = world({ tkt_stripe_apply: () => ({ status: applyStatus, seats: 2 }), tkt_seats_lookup: () => seats })
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    if (u.pathname !== '/rest/v1/user_calendar_entries') return base.fetch(url, init)
    // the same upsert the app's own save sends (src/lib/savedEvents.js saveMany): on_conflict user_id,event_id, duplicates ignored
    if (tableFails === 'throw') throw new Error('network down')
    if (tableFails) return new Response('{"message":"boom"}', { status: tableFails })
    assert.equal(u.searchParams.get('on_conflict'), 'user_id,event_id')
    assert.match(init.headers.Prefer, /resolution=ignore-duplicates/)
    assert.equal(init.headers.Authorization, `Bearer ${SVC}`)
    const rows = JSON.parse(init.body); posts.push(rows)
    for (const row of rows) { assert.deepEqual(Object.keys(row).sort(), ['event_id', 'user_id']); table.set(`${row.user_id}|${row.event_id}`, row) }
    return new Response(null, { status: 201 })
  }
  const hook = async (id, session = {}, stripe = fakeStripe()) => {
    const pay = JSON.stringify({ id, type: 'checkout.session.completed', data: { object: { id: 'cs_cal', metadata: { seat_ids: `${S1},${S2}` }, payment_intent: 'pi_cal', payment_status: 'paid', status: 'complete', ...session } } })
    const rr = res()
    await handler(req('POST', 'webhook', { raw: pay, headers: { 'stripe-signature': real.webhooks.generateTestHeaderString({ payload: pay, secret: WHSEC }) } }), rr, { env: ENV, fetch, log: (o) => logs.push(o), stripe, now: () => NOW })
    return rr
  }
  // paid + signed in: saved once (two seats of one event are one row)
  let rr = await hook('evt_cal1')
  assert.equal(rr.statusCode, 200); assert.deepEqual(rr.json(), { received: true, status: 'applied' })
  assert.equal(table.size, 1); assert.deepEqual([...table.values()][0], { user_id: BUYER, event_id: EV }); assert.equal(posts.length, 1); assert.equal(posts[0].length, 1)
  // the app's own save (?paid=1 return) ran first or second: the same key, still one row
  table.set(`${BUYER}|${EV}`, { user_id: BUYER, event_id: EV }); assert.equal(table.size, 1)
  // a repeat webhook (Stripe retries): tkt_stripe_apply says duplicate -> nothing more is written
  applyStatus = 'duplicate'
  rr = await hook('evt_cal1'); assert.equal(rr.statusCode, 200); assert.equal(posts.length, 1, 'a repeat delivery saves nothing more'); assert.equal(table.size, 1)
  // even if it did run again, the upsert ignores the duplicate
  applyStatus = 'applied'
  rr = await hook('evt_cal1b'); assert.equal(rr.statusCode, 200); assert.equal(table.size, 1, 'no duplicate row')
  // signed out (a guest: no holder) -> skipped, no table call
  const n = posts.length
  seats = [{ seat_id: S1, raw_status: 'paid', kind: 'event', event_id: EV, holder_id: null }]
  rr = await hook('evt_cal2'); assert.equal(rr.statusCode, 200); assert.equal(posts.length, n, 'no account, no calendar row')
  // a pay link (no event) and an unpaid seat -> skipped
  seats = [{ seat_id: S1, raw_status: 'paid', kind: 'link', event_id: null, holder_id: BUYER }, { seat_id: S2, raw_status: 'pending', kind: 'event', event_id: EV, holder_id: BUYER }]
  rr = await hook('evt_cal3'); assert.equal(rr.statusCode, 200); assert.equal(posts.length, n)
  // not paid (unpaid session) -> skipped
  seats = [{ seat_id: S1, raw_status: 'paid', kind: 'event', event_id: EV, holder_id: BUYER }]
  rr = await hook('evt_cal4', { payment_status: 'unpaid' }); assert.equal(rr.statusCode, 200); assert.equal(posts.length, n)
  // a calendar error never changes the paid result or the webhook status
  for (const mode of [500, 'throw']) {
    tableFails = mode; logs.length = 0
    rr = await hook('evt_cal5'); assert.equal(rr.statusCode, 200, `calendar ${mode}`); assert.deepEqual(rr.json(), { received: true, status: 'applied' })
    assert.ok(logs.some((l) => l.action === 'paid_calendar_save' && l.error), 'the failure is logged')
  }
  tableFails = null
  // the seat lookup failing is also harmless
  const brokenBase = world({ tkt_stripe_apply: () => ({ status: 'applied', seats: 2 }), tkt_seats_lookup: () => Response.json({ message: 'down' }, { status: 500 }) })
  const pay = JSON.stringify({ id: 'evt_cal6', type: 'checkout.session.completed', data: { object: { id: 'cs_cal', metadata: { seat_ids: S1 }, payment_status: 'paid', status: 'complete' } } })
  rr = res(); await handler(req('POST', 'webhook', { raw: pay, headers: { 'stripe-signature': real.webhooks.generateTestHeaderString({ payload: pay, secret: WHSEC }) } }), rr, { env: ENV, fetch: brokenBase.fetch, log: () => {}, stripe: fakeStripe(), now: () => NOW })
  assert.equal(rr.statusCode, 200); assert.deepEqual(rr.json(), { received: true, status: 'applied' })
  assert.equal(table.size, 1)
}

// --- my tickets: the engine's seats plus the old list ---
w = world({ rsvp_mine: () => [{ token: 'f'.repeat(32) }], tkt_mine: (b) => ({ seats: [{ seat_id: S1, list_state: 'held' }], orders: [], got: b.p_when }) })
r = await call(w, 'GET', 'mine', { token: MEMBER, query: '?when=upcoming' })
assert.equal(r.json().seats.length, 1); assert.equal(r.json().reservations.length, 1); assert.equal(w.did('tkt_mine')[0].body.p_when, 'upcoming')

// --- guests: the manager's list + the old totals ---
w = world({ tkt_guests: () => ({ event: { id: EV }, counts: { in: 0 }, by_tier: [], guests: [] }), rsvp_guests: () => ({ totals: { guests: 3 } }) }, { managers: [ADMIN, OTHER] })
r = await call(w, 'GET', 'guests', { token: OTHER, query: `?event_id=${EV}&q=ada` }); assert.equal(r.json().totals.guests, 3); assert.equal(w.did('tkt_guests')[0].body.p_q, 'ada')
r = await call(w, 'GET', 'guests', { token: MEMBER, query: `?event_id=${EV}` }); assert.equal(r.statusCode, 403)
r = await call(w, 'GET', 'guests', { token: OTHER, query: `?link_id=${LINK}` }); assert.equal(r.statusCode, 403, 'a pay link\'s list is admin only')
// --- v1.2: offline manual admit = admit with a seat_id and no scan_id ---
w = world({ ...doorRpcs, tkt_admit_manual: (b) => facts('admit', { offline: true, manual: true, admitted_at: b.p_admitted_at, replayed: false }) })
r = await call(w, 'POST', 'admit', { token: ADMIN, body: { seat_id: S1, admitted_at: '2026-12-13T02:40:00Z', offline: true, event_id: EV, idempotency_key: 'manual-' + S1 + '-1' } })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().result, 'admit'); assert.equal(r.json().offline, true); assert.equal(r.json().manual, true); assert.equal(r.json().replayed, false)
assert.equal(r.json().admitted_at, '2026-12-13T02:40:00.000Z')
assert.deepEqual(w.did('tkt_admit_manual')[0].body, { p_scanner: ID[ADMIN], p_seat_id: S1, p_admitted_at: '2026-12-13T02:40:00.000Z', p_idem: 'manual-' + S1 + '-1' })
r = await call(w, 'POST', 'admit', { token: ADMIN, body: { seat_id: S1, admitted_at: '2026-12-13T02:41:00Z' } })
assert.equal(w.did('tkt_admit_manual')[1].body.p_idem, `${ID[ADMIN]}:${S1}:2026-12-13T02:41:00.000Z`, 'no key: the tap time identifies the queued item')
r = await call(w, 'POST', 'admit', { token: MEMBER, body: { seat_id: S1, offline: true } }); assert.equal(r.statusCode, 403); assert.equal(r.json().result, 'not_staff')
r = await call(w, 'POST', 'admit', { body: { seat_id: S1 } }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'admit', { token: ADMIN, body: { seat_id: S1, event_id: LINK } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'wrong_event')
r = await call(w, 'POST', 'admit', { token: ADMIN, body: { seat_id: S1, admitted_at: 'yesterday-ish' } }); assert.equal(r.statusCode, 400)
r = await call(w, 'POST', 'admit', { token: ADMIN, body: {} }); assert.equal(r.statusCode, 400)
assert.equal(w.did('tkt_admit_manual').length, 2, 'refused calls reach nothing')
for (const [code, status] of [['not_paid', 409], ['refunded', 409], ['void', 409], ['expired', 410], ['not_found', 404]]) {
  w = world({ ...doorRpcs, tkt_admit_manual: () => sqlError(code, 'no') })
  r = await call(w, 'POST', 'admit', { token: ADMIN, body: { seat_id: S1, offline: true } }); assert.equal(r.statusCode, status, code); assert.equal(r.json().error, code)
}
r = await call(w, 'POST', 'manual-admit', { token: ADMIN, body: { seat_id: S1 } }); assert.equal(r.statusCode, 404, 'no manual-admit action')
w = world({ ...doorRpcs, tkt_admit_manual: (b) => facts('admit', { offline: true, manual: true, admitted_at: b.p_admitted_at, replayed: false }) })
r = await call(w, 'POST', 'admit', { token: ADMIN, body: { seat_id: S1, event_id: EV, at: Date.UTC(2026, 11, 13, 2, 40, 0), idempotency_key: `manual-${S1}-${Date.UTC(2026, 11, 13, 2, 40, 0)}` } })
assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('tkt_admit_manual')[0].body.p_admitted_at, '2026-12-13T02:40:00.000Z', 'the UI\'s `at` in ms')

// --- v1.2: wrong_event carries the other event (flyer only when it may be shown) ---
w = world({ ...doorRpcs, tkt_scan_apply: () => facts('wrong_event', { other: { id: LINK, kind: 'event', title: 'Other Night', event_date: '2026-12-20T00:00:00Z', flyer_url: 'https://cdn.example.test/o.jpg' } }) })
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: `https://highenergy.app/t/${VIEW}#c=${live}`, event_id: EV } })
assert.deepEqual(r.json().event, { id: LINK, kind: 'event', title: 'Other Night', event_date: '2026-12-20T00:00:00Z', flyer_url: 'https://cdn.example.test/o.jpg' })
assert.equal(r.json().subtitle, 'Other Night · Sun Dec 20')
w = world(doorRpcs)
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { qr: `https://highenergy.app/t/${VIEW}#c=${live}`, event_id: EV } }); assert.ok(!('event' in r.json()), 'no event object on other results')

// --- v1.2: claim preview claimed_at / already_used ---
w = world({ tkt_claim_preview: () => ({ state: 'already_used', claimed_at: null, used_at: '2026-12-13T03:00:00Z' }), tkt_claim: () => sqlError('already_used', 'Ticket already used') })
r = await call(w, 'GET', 'claim', { query: `?token=${'Z'.repeat(32)}` }); assert.equal(r.json().state, 'already_used')
r = await call(w, 'POST', 'claim', { token: OTHER, body: { token: 'Z'.repeat(32), agreement_accepted: true } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'already_used')

// --- v1.5: per-tier quantity (11_tier_quantity.sql) ---
{
  // book: the database's tier_sold_out is a 409 with its message (no number in it)
  let w = world({ tkt_book: () => sqlError('tier_sold_out', 'GA is sold out') })
  let r = await call(w, 'POST', 'book', { token: MEMBER, body: { event_id: EV, mode: 'reserve', items: [{ tier_id: 'ga', qty: 1 }], name: 'Ada', email: 'ada@example.com' } })
  assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'tier_sold_out'); assert.equal(r.json().message, 'GA is sold out')
  // quote for a guest: sold_out per tier, never a count (even if the database sent one)
  const tq = () => ({ event: { id: EV }, capacity: null, spots_left: null, tiers: [{ id: 'ga', name: 'GA', notes: null, price_cents: 2000, discount_cents: 0, due_cents: 2000, sold_out: true, quantity: 3, taken: 3 },
                                                    { id: 'vip', name: 'VIP', notes: null, price_cents: 4000, discount_cents: 0, due_cents: 4000, sold_out: false }] })
  const stock = () => [{ id: 'ga', name: 'GA', quantity: 3, taken: 3, left: 0, sold_out: true }, { id: 'vip', name: 'VIP', quantity: null, taken: 1, left: null, sold_out: false }]
  w = world({ tkt_quote: tq, tkt_tier_stock: stock }, { managers: [ADMIN] })
  for (const token of [undefined, MEMBER]) {
    r = await call(w, 'GET', 'quote', { token, query: `?event_id=${EV}` })
    assert.equal(r.statusCode, 200)
    assert.deepEqual(r.json().tiers.map((t) => Object.keys(t).sort()), [0, 1].map(() => ['discount_cents', 'due_cents', 'id', 'name', 'notes', 'price_cents', 'sold_out']), 'guest tier fields')
    assert.deepEqual(r.json().tiers.map((t) => t.sold_out), [true, false])
  }
  assert.equal(w.did('tkt_tier_stock').length, 0, 'guests never trigger a stock read')
  // quote for the event's manager / an admin: quantity + remaining per tier
  r = await call(w, 'GET', 'quote', { token: ADMIN, query: `?event_id=${EV}` })
  assert.deepEqual(r.json().tiers.map((t) => [t.id, t.sold_out, t.quantity, t.remaining]), [['ga', true, 3, 0], ['vip', false, null, null]])
  // the event-wide numbers: guests get max_order + sold_out, never capacity / spots_left; the manager keeps them
  {
    const cq = () => ({ event: { id: EV }, capacity: 30, spots_left: 4, taken: 26, rsvp_enabled: true, tiers: [] })
    const cw = world({ tkt_quote: cq, tkt_tier_stock: () => [] }, { managers: [ADMIN] })
    for (const token of [undefined, MEMBER]) {
      const g = (await call(cw, 'GET', 'quote', { token, query: '?event_id=' + EV })).json()
      assert.equal(g.capacity, undefined); assert.equal(g.spots_left, undefined); assert.equal(g.taken, undefined); assert.equal(g.max_order, 10, 'a whole order is always allowed while anything is left'); assert.equal(g.sold_out, false); assert.equal(g.rsvp_enabled, true)
      assert.doesNotMatch(JSON.stringify(g), /"(capacity|spots_left|taken|remaining|quantity)"/)
    }
    const m = (await call(cw, 'GET', 'quote', { token: ADMIN, query: '?event_id=' + EV })).json(); assert.equal(m.capacity, 30); assert.equal(m.spots_left, 4); assert.equal(m.max_order, 10, 'the picker ignores the host count too')
    const ts = await call(cw, 'GET', 'tier-stock', { token: ADMIN, query: '?event_id=' + EV }); assert.equal(ts.statusCode, 200); assert.equal(ts.json().capacity, 30, 'a host / admin still gets the ticket total (tier-stock)')
    const big = (await call(world({ tkt_quote: () => ({ event: { id: EV }, capacity: 300, spots_left: 250, tiers: [] }) }), 'GET', 'quote', { query: '?event_id=' + EV })).json(); assert.equal(big.max_order, 10); assert.equal(big.spots_left, undefined)
    const one = (await call(world({ tkt_quote: () => ({ event: { id: EV }, capacity: 30, spots_left: 1, tiers: [] }) }), 'GET', 'quote', { query: '?event_id=' + EV })).json(); assert.equal(one.max_order, 10, 'one spot left still allows a whole order (it is accepted, then sold out)'); assert.equal(one.sold_out, false)
    const none = (await call(world({ tkt_quote: () => ({ event: { id: EV }, capacity: null, spots_left: null, tiers: [] }) }), 'GET', 'quote', { query: '?event_id=' + EV })).json(); assert.equal(none.max_order, 10); assert.equal(none.sold_out, false)
    const full = (await call(world({ tkt_quote: () => ({ event: { id: EV }, capacity: 30, spots_left: 0, tiers: [] }) }), 'GET', 'quote', { query: '?event_id=' + EV })).json(); assert.equal(full.max_order, 0); assert.equal(full.sold_out, true)
    const tiersOut = (await call(world({ tkt_quote: tq }), 'GET', 'quote', { query: '?event_id=' + EV })).json(); assert.equal(tiersOut.sold_out, false, 'one tier left: not sold out')
    // an older "Only N spots left" message never reaches the guest with its number
    const fw = world({ tkt_book: () => sqlError('full', 'Only 3 spots left') })
    const fr = await call(fw, 'POST', 'book', { token: MEMBER, body: { event_id: EV, mode: 'reserve', items: [{ tier_id: 'ga', qty: 4 }], name: 'Ada', email: 'ada@example.com' } })
    assert.equal(fr.statusCode, 409); assert.equal(fr.json().error, 'full'); assert.doesNotMatch(fr.json().message, /\d/); assert.equal(fr.json().message, 'This event is full')
  }
  // tier-stock: manager only
  r = await call(w, 'GET', 'tier-stock', { token: MEMBER, query: `?event_id=${EV}` }); assert.equal(r.statusCode, 403)
  r = await call(w, 'GET', 'tier-stock', { query: `?event_id=${EV}` }); assert.equal(r.statusCode, 401)
  r = await call(w, 'GET', 'tier-stock', { token: ADMIN, query: `?event_id=${EV}` }); assert.equal(r.statusCode, 200)
  assert.deepEqual(r.json().tiers[0], { id: 'ga', name: 'GA', quantity: 3, taken: 3, remaining: 0, sold_out: true })
  assert.equal(r.json().capacity, null, 'tier-stock also carries the host-only ticket total (null = none)')
  w = world({ tkt_tier_stock: () => Response.json({ message: 'function does not exist' }, { status: 404 }) }, { managers: [ADMIN] })
  r = await call(w, 'GET', 'tier-stock', { token: ADMIN, query: `?event_id=${EV}` }); assert.equal(r.statusCode, 503); assert.equal(r.json().error, 'not_ready')
}
console.log('ticket action tests PASSED')
