// Short guest checkout (user, 2026-12-23): a signed-out guest pays without typing a name or email first; Stripe collects them, and the
// payment copies them onto the order before the ticket e-mail. Supabase and Stripe are faked.
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import handler from '../rsvp/[action].js'
import { accessHash } from './ticketCode.js'

const SVC = 'service-role-secret-key-xyz'
const WHSEC = 'whsec_test_' + 'y'.repeat(24)
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: WHSEC }
const EV = 'eeeeeeee-0000-4000-8000-000000000001'
const ORDER = 'aaaaaaaa-0000-4000-8000-000000000001'
const S1 = '11111111-0000-4000-8000-000000000001'
const VIEW = '7Fq2Lm9xKp0ZaBcDeFgHiJ'
const NOW = Date.UTC(2026, 11, 23, 20, 0, 0)
const real = new Stripe('sk_test_fake')

function world({ order, seats }) {
  const calls = [], rest = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.push({ fn, body })
      if (fn === 'tkt_guest_book') return Response.json({ order_id: ORDER, email: body.p_email, name: body.p_name, first_view_id: VIEW, total_due_cents: 2000, pending_seat_ids: [S1], line_items: [{ name: 'ADM', unit_cents: 2000, qty: 1 }] })
      if (fn === 'tkt_seats_lookup') return Response.json(seats())
      if (fn === 'tkt_attach_session') return Response.json(null)
      if (fn === 'tkt_stripe_apply') return Response.json(body.p_type === 'card' ? { status: 'applied' } : { status: calls.filter((c) => c.fn === 'tkt_stripe_apply' && c.body.p_type === 'checkout.session.completed').length > 1 ? 'duplicate' : 'applied' })
      if (fn === 'tkt_seats_json') return Response.json([])
      return Response.json({ message: `no rpc ${fn}` }, { status: 404 })
    }
    if (u.pathname === '/rest/v1/reservations') {
      rest.push({ m: init.method || 'GET', q: u.search, body: init.body ? JSON.parse(init.body) : null })
      if ((init.method || 'GET') === 'PATCH') { Object.assign(order, JSON.parse(init.body)); return new Response(null, { status: 204 }) }
      return Response.json([{ id: ORDER, user_id: null, ...order }])
    }
    if (u.pathname === '/rest/v1/ticket_seats') {
      rest.push({ m: init.method || 'GET', q: u.search, body: init.body ? JSON.parse(init.body) : null })
      if ((init.method || 'GET') === 'PATCH') return new Response(null, { status: 204 })
      return Response.json([{ id: S1, order_id: ORDER }])
    }
    if (u.pathname === '/rest/v1/user_calendar_entries') return new Response(null, { status: 201 })
    throw new Error(`unexpected fetch ${url} ${auth === SVC}`)
  }
  return { fetch, calls, rest, did: (fn) => calls.filter((c) => c.fn === fn) }
}
function fakeStripe(sessions = {}, charge = null) {
  const log = []
  return { log, webhooks: real.webhooks,
    checkout: { sessions: { create: async (p) => { log.push(p); return { id: 'cs_new', url: 'https://checkout.stripe.com/c/pay/cs_new' } }, retrieve: async (id) => sessions[id] || { id, status: 'expired' }, expire: async (id) => ({ id, status: 'expired' }) } },
    paymentIntents: { retrieve: async (id) => ({ id, latest_charge: { billing_details: charge, payment_method_details: { card: { brand: 'visa', last4: '4242' } } } }) } }
}
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } })
async function call(w, method, action, { body, query = '', headers = {}, raw } = {}, stripe = fakeStripe()) {
  const q = { method, url: `/api/rsvp/${action}${query}`, query: { action }, headers: { host: 'highenergy.app', ...headers } }
  if (raw !== undefined) q[Symbol.asyncIterator] = async function* () { yield Buffer.from(raw) }
  else q.body = body ? JSON.stringify(body) : undefined
  const r = res(); await handler(q, r, { env: ENV, fetch: w.fetch, log: () => {}, stripe, now: () => NOW }); return r
}

// 1. guest-book with no name / email: placeholder order, Stripe not given an email, session marked short
let order = { email: '', name: '' }
let w = world({ order, seats: () => [] })
let st = fakeStripe()
let r = await call(w, 'POST', 'guest-book', { body: { event_id: EV, items: [{ tier_id: 'adm', qty: 1 }] } }, st)
assert.equal(r.statusCode, 200, r.body)
const gb = w.did('tkt_guest_book')[0].body
assert.equal(gb.p_name, 'Guest')
assert.match(gb.p_email, /^pending-[0-9a-f]{20}@guest\.highenergy\.invalid$/, 'placeholder email passes the NOT NULL / length checks')
order.email = gb.p_email; order.name = 'Guest'
assert.equal(st.log[0].customer_email, undefined, 'Stripe asks for the email itself')
assert.equal(st.log[0].metadata.guest, '1'); assert.equal(st.log[0].metadata.short, '1')
const ak = /#a=([A-Za-z0-9_-]{32})$/.exec(st.log[0].success_url)[1]

// older page that still sends name + email keeps the old behaviour (email prefilled at Stripe)
w = world({ order: {}, seats: () => [] }); st = fakeStripe()
r = await call(w, 'POST', 'guest-book', { body: { event_id: EV, items: [{ tier_id: 'adm', qty: 1 }], name: 'Ada', email: 'ada@example.com' } }, st)
assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('tkt_guest_book')[0].body.p_email, 'ada@example.com')
assert.equal(st.log[0].customer_email, 'ada@example.com'); assert.equal(st.log[0].metadata.short, undefined)
r = await call(w, 'POST', 'guest-book', { body: { event_id: EV, items: [{ tier_id: 'adm', qty: 1 }], email: 'nope' } })
assert.equal(r.statusCode, 400, 'a bad email is still refused')

// 2. webhook: Stripe's email + name saved onto the order and seats before the ticket e-mail
const seatRow = (status) => [{ seat_id: S1, order_id: ORDER, holder_id: null, kind: 'event', status, raw_status: status, access_key_hash: accessHash(ak), view_id: VIEW, session_id: 'cs_new' }]
w = world({ order, seats: () => seatRow('paid') })
const session = { id: 'cs_new', metadata: { seat_ids: S1, guest: '1', short: '1' }, payment_intent: 'pi_1', payment_status: 'paid', status: 'complete', customer_details: { email: 'Buyer@Example.com', name: 'Bea Buyer' } }
const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object: session } })
r = await call(w, 'POST', 'webhook', { raw: payload, headers: { 'stripe-signature': real.webhooks.generateTestHeaderString({ payload, secret: WHSEC }) } })
assert.equal(r.statusCode, 200, r.body)
assert.deepEqual(order, { email: 'buyer@example.com', name: 'Bea Buyer' }, 'order gets the Stripe email and name')
assert.ok(w.rest.some((x) => x.m === 'PATCH' && x.q.includes('order_id=eq.' + ORDER) && x.body.holder_name === 'Bea Buyer'), 'seats get the name for the door list')

// name missing from customer_details: the charge billing name
order = { email: 'pending-aaaaaaaaaaaaaaaaaaaa@guest.highenergy.invalid', name: 'Guest' }
w = world({ order, seats: () => seatRow('paid') })
const s2 = { ...session, customer_details: { email: 'c@example.com', name: null } }
const p2 = JSON.stringify({ id: 'evt_2', type: 'checkout.session.completed', data: { object: s2 } })
r = await call(w, 'POST', 'webhook', { raw: p2, headers: { 'stripe-signature': real.webhooks.generateTestHeaderString({ payload: p2, secret: WHSEC }) } }, fakeStripe({}, { name: 'Card Holder', email: null }))
assert.equal(order.email, 'c@example.com'); assert.equal(order.name, 'Card Holder', 'falls back to the charge billing name')

// 3. paid ticket page: guest-after says whether an email is still missing; guest-email saves one only while missing
order = { email: 'pending-bbbbbbbbbbbbbbbbbbbb@guest.highenergy.invalid', name: 'Guest' }
w = world({ order, seats: () => seatRow('paid') })
r = await call(w, 'GET', 'guest-after', { query: `?view_id=${VIEW}`, headers: { 'x-ticket-access': ak } })
assert.equal(r.statusCode, 200, r.body); assert.deepEqual(r.json(), { guest: true, paid: true, needs_email: true })
r = await call(w, 'GET', 'guest-after', { query: `?view_id=${VIEW}`, headers: { 'x-ticket-access': 'Z'.repeat(32) } })
assert.equal(r.statusCode, 403, 'another browser cannot ask')
r = await call(w, 'POST', 'guest-email', { body: { view_id: VIEW, email: 'late@example.com' }, headers: { 'x-ticket-access': ak } })
assert.equal(r.statusCode, 200, r.body); assert.equal(order.email, 'late@example.com')
r = await call(w, 'POST', 'guest-email', { body: { view_id: VIEW, email: 'other@example.com' }, headers: { 'x-ticket-access': ak } })
assert.equal(r.json().saved, false); assert.equal(order.email, 'late@example.com', 'an existing email is never replaced')

console.log('short guest checkout tests PASSED')
