// Stripe checkout / webhook / refund actions of api/rsvp/[action].js. No network: Supabase and the Stripe API are faked; the webhook
// signature is made and checked by the real stripe-node library (generateTestHeaderString / constructEvent).
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import handler, { siteOrigin, paymentsOn } from '../rsvp/[action].js'

const SVC = 'service-role-secret-key-xyz'
const WHSEC = 'whsec_test_' + 'x'.repeat(24)
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: WHSEC }
const ADMIN = 'admin-jwt', MEMBER = 'member-jwt', OTHER = 'other-jwt'
const ID = { [ADMIN]: '00000000-0000-4000-a000-000000000013', [MEMBER]: '00000000-0000-4000-a000-000000000014', [OTHER]: '00000000-0000-4000-a000-000000000015' }
const EV = 'eeeeeeee-0000-4000-8000-000000000001'
const RES = 'rrrrrrrr-0000-4000-8000-000000000001'.replace(/r/g, 'a')
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
const real = new Stripe('sk_test_fake')

function world(rpcs = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return ID[auth] ? Response.json({ id: ID[auth] }) : new Response('{}', { status: 401 })
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.push({ fn, body, auth })
      if (fn === 'he_is_admin' || fn === 'he_can_manage') return Response.json(auth === ADMIN)
      if (auth !== SVC) return Response.json({ message: 'permission denied' }, { status: 401 })
      const h = rpcs[fn]; if (!h) return Response.json({ message: `no rpc ${fn}` }, { status: 404 })
      const out = await h(body)
      return out instanceof Response ? out : Response.json(out)
    }
    throw new Error(`unexpected fetch ${url}`)
  }
  return { fetch, calls }
}
function fakeStripe(over = {}) {
  const log = []
  return {
    log, webhooks: real.webhooks,
    checkout: { sessions: {
      create: async (p, o) => { log.push(['create', p, o]); if (over.createFails) throw new Error('stripe down'); return { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' } },
      retrieve: async (id) => { log.push(['retrieve', id]); return over.session || { id, status: 'open', payment_status: 'unpaid' } },
      expire: async (id) => { log.push(['expire', id]); if (over.expireFails) throw new Error('already complete'); return { id, status: 'expired' } },
    } },
    refunds: { create: async (p, o) => { log.push(['refund', p, o]); return { id: 're_1', status: 'succeeded', amount: 3000 } } },
  }
}
const req = (method, action, { token, body, query = '', headers = {}, raw } = {}) => {
  const r = { method, url: `/api/rsvp/${action}${query}`, query: { action }, headers: { host: 'highenergygrok.vercel.app', ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } }
  if (raw !== undefined) r[Symbol.asyncIterator] = async function* () { yield Buffer.from(raw) }
  else r.body = body ? JSON.stringify(body) : undefined
  return r
}
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } })
const logs = []
async function call(w, method, action, opts = {}, { env = ENV, stripe = fakeStripe() } = {}) {
  const r = res(); await handler(req(method, action, opts), r, { env, fetch: w.fetch, log: (o) => logs.push(o), stripe, now: () => Date.UTC(2026, 11, 9, 16, 0, 0) }); return r
}
const sqlError = (code, msg) => Response.json({ message: `${code}: ${msg}` }, { status: 400 })
const startOut = { reservation_id: RES, token: TOKEN, event_id: EV, event_title: 'Best Night', name: 'Ada', email: 'ada@example.com', party_size: 2, tier_id: 'ga', tier_name: 'GA', tier_price: 15, tier_notes: 'Before 11PM', unit_amount: 1500, currency: 'usd' }

// --- config: on only with BOTH keys ---
let w = world()
let r = await call(w, 'GET', 'config'); assert.deepEqual(r.json(), { payments: true, mode: 'test' })
r = await call(w, 'GET', 'config', {}, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } }); assert.deepEqual(r.json(), { payments: false, mode: null })
r = await call(w, 'GET', 'config', {}, { env: { ...ENV, STRIPE_WEBHOOK_SECRET: '' } }); assert.equal(r.json().payments, false, 'no webhook secret, no payments')
r = await call(w, 'GET', 'config', {}, { env: { ...ENV, STRIPE_SECRET_KEY: 'sk_live_x' } }); assert.equal(r.json().mode, 'live')
assert.equal(paymentsOn({}), false)

// --- origin for Stripe's return links ---
assert.equal(siteOrigin({ headers: { host: 'highenergygrok.vercel.app' } }), 'https://highenergygrok.vercel.app')
assert.equal(siteOrigin({ headers: { 'x-forwarded-host': 'highenergygrok-git-feat-x-energy-b257.vercel.app' } }), 'https://highenergygrok-git-feat-x-energy-b257.vercel.app')
assert.equal(siteOrigin({ headers: { host: 'localhost:5173' } }), 'http://localhost:5173')
assert.equal(siteOrigin({ headers: { host: 'evil.example.com' } }), 'https://highenergy.app', 'a foreign host falls back to the site')
assert.equal(siteOrigin({ headers: { host: 'highenergy.app' } }), 'https://highenergy.app')
assert.equal(siteOrigin({ headers: { host: 'www.highenergy.app' } }), 'https://highenergy.app', 'www is not the site host, so it falls back to the apex')
assert.equal(siteOrigin({ headers: { host: 'www.highenergy.app' } }, { SITE_URL: 'https://highenergy.app' }), 'https://highenergy.app')

// --- checkout ---
w = world({ rsvp_checkout_start: (b) => ({ ...startOut, party_size: b.p_party_size }), rsvp_checkout_attach: () => true, rsvp_checkout_release: () => true })
let st = fakeStripe()
r = await call(w, 'POST', 'checkout', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com', party_size: 2, tier_id: 'ga', price: 1, unit_amount: 1 } }, { stripe: st })
assert.equal(r.statusCode, 200, r.body)
assert.deepEqual(r.json(), { ok: true, url: 'https://checkout.stripe.com/c/pay/cs_test_1', token: TOKEN, event_id: EV })
const [, params, opts] = st.log.find(x => x[0] === 'create')
assert.equal(params.mode, 'payment')
// Stripe 2026-09-30.endive removed payment_method_types for Checkout Sessions (400); allowed_payment_method_types replaces it
assert.deepEqual(params.allowed_payment_method_types, ['card'], 'cards only, via allowed_payment_method_types')
assert.ok(!('payment_method_types' in params), 'payment_method_types is rejected by the pinned Stripe API version')
assert.equal(params.line_items[0].quantity, 2, 'quantity = guests')
assert.equal(params.line_items[0].price_data.unit_amount, 1500, 'price from the database, never the body')
assert.equal(params.line_items[0].price_data.product_data.name, 'Best Night · GA')
assert.deepEqual(params.metadata, { reservation_id: RES, event_id: EV, tier_id: 'ga' })
assert.deepEqual(params.payment_intent_data.metadata, params.metadata)
// Meta Pixel attribution (body.attr) rides in the metadata; without it nothing is added (asserted above)
{
  const st2 = fakeStripe()
  const r2 = await call(w, 'POST', 'checkout', { token: MEMBER, headers: { 'x-real-ip': '198.51.100.7', 'user-agent': 'UA/2' }, body: { event_id: EV, name: 'Ada', email: 'ada@example.com', party_size: 2, tier_id: 'ga', attr: { eid: 'ic-abcdef1234', fbp: 'fb.1.1765000000000.99' } } }, { stripe: st2 })
  assert.equal(r2.statusCode, 200, r2.body)
  const p2 = st2.log.find(x => x[0] === 'create')[1]
  assert.deepEqual(p2.metadata, { reservation_id: RES, event_id: EV, tier_id: 'ga', m_eid: 'ic-abcdef1234', m_fbp: 'fb.1.1765000000000.99', m_ip: '198.51.100.7', m_ua: 'UA/2', m_ev: EV })
  assert.equal(p2.success_url, 'https://highenergygrok.vercel.app/ticket/' + TOKEN + '?paid=1&sid={CHECKOUT_SESSION_ID}&pv=3000&pc=usd')
}
assert.equal(params.client_reference_id, RES)
assert.equal(params.customer_email, 'ada@example.com')
assert.equal(params.success_url, `https://highenergygrok.vercel.app/ticket/${TOKEN}?paid=1`)
assert.equal(params.cancel_url, `https://highenergygrok.vercel.app/ticket/${TOKEN}?checkout=cancel`)
assert.equal(params.expires_at, Math.floor(Date.UTC(2026, 11, 9, 16, 0, 0) / 1000) + 31 * 60, '31 minutes')
assert.equal(opts.idempotencyKey, `checkout-${RES}`)
const startCall = w.calls.find(c => c.fn === 'rsvp_checkout_start')
assert.equal(startCall.body.p_user_id, ID[MEMBER]); assert.equal(startCall.body.p_tier_id, 'ga'); assert.ok(!('p_price' in startCall.body))
assert.deepEqual(w.calls.find(c => c.fn === 'rsvp_checkout_attach').body, { p_reservation_id: RES, p_session_id: 'cs_test_1', p_expires_at: new Date(params.expires_at * 1000).toISOString() })
// refusals
r = await call(w, 'POST', 'checkout', { body: { event_id: EV, name: 'Ada', email: 'a@b.co', tier_id: 'ga' } }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'checkout', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'a@b.co' } }); assert.equal(r.statusCode, 400, 'a tier is required')
r = await call(w, 'POST', 'checkout', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'a@b.co', tier_id: 'ga' } }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } })
assert.equal(r.statusCode, 503); assert.equal(r.json().error, 'payments_off')
w = world({ rsvp_checkout_start: () => sqlError('closed', 'Ticket sales are off for this event') })
r = await call(w, 'POST', 'checkout', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'a@b.co', tier_id: 'ga' } })
assert.equal(r.statusCode, 409); assert.equal(r.json().message, 'Ticket sales are off for this event')
// Stripe down: the hold is released at once
w = world({ rsvp_checkout_start: () => startOut, rsvp_checkout_release: () => true })
r = await call(w, 'POST', 'checkout', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'a@b.co', tier_id: 'ga' } }, { stripe: fakeStripe({ createFails: true }) })
assert.equal(r.statusCode, 502); assert.ok(w.calls.some(c => c.fn === 'rsvp_checkout_release' && c.body.p_reservation_id === RES))

// --- webhook: signature on the raw body ---
const applied = []
w = world({ rsvp_stripe_apply: (b) => { applied.push(b); return { status: applied.filter(x => x.p_stripe_event === b.p_stripe_event).length > 1 ? 'duplicate' : 'applied', pay_status: 'paid' } } })
const completed = { id: 'evt_1', object: 'event', type: 'checkout.session.completed', data: { object: { id: 'cs_test_1', object: 'checkout.session', metadata: { reservation_id: RES, event_id: EV, tier_id: 'ga' }, client_reference_id: RES, payment_intent: 'pi_1', amount_total: 3000, currency: 'usd', payment_status: 'paid', status: 'complete' } } }
// odd spacing on purpose: the signature is over these exact bytes, so a re-serialised body would fail
const payload = JSON.stringify(completed, null, 3)
const sig = real.webhooks.generateTestHeaderString({ payload, secret: WHSEC })
r = await call(w, 'POST', 'webhook', { raw: payload, headers: { 'stripe-signature': sig, 'content-type': 'application/json' } })
assert.equal(r.statusCode, 200, r.body); assert.deepEqual(r.json(), { received: true, status: 'applied' })
assert.deepEqual(applied[0], { p_stripe_event: 'evt_1', p_type: 'checkout.session.completed', p_reservation_id: RES, p_session_id: 'cs_test_1', p_payment_intent: 'pi_1', p_amount: 3000, p_currency: 'usd', p_paid: true })
r = await call(w, 'POST', 'webhook', { raw: payload, headers: { 'stripe-signature': sig } })
assert.equal(r.json().status, 'duplicate', 'Stripe retries are applied once')
// bad / missing / other-secret signatures never reach the database
const n = applied.length
r = await call(w, 'POST', 'webhook', { raw: payload, headers: { 'stripe-signature': 't=1,v1=deadbeef' } }); assert.equal(r.statusCode, 400)
r = await call(w, 'POST', 'webhook', { raw: payload }); assert.equal(r.statusCode, 400)
r = await call(w, 'POST', 'webhook', { raw: payload.replace('3000', '1'), headers: { 'stripe-signature': sig } }); assert.equal(r.statusCode, 400, 'tampered body')
r = await call(w, 'POST', 'webhook', { raw: payload, headers: { 'stripe-signature': real.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' }) } }); assert.equal(r.statusCode, 400, 'other secret')
r = await call(w, 'POST', 'webhook', { raw: payload, headers: { 'stripe-signature': real.webhooks.generateTestHeaderString({ payload, secret: WHSEC, timestamp: Math.floor(Date.now() / 1000) - 3600 }) } }); assert.equal(r.statusCode, 400, 'old signature (replay)')
r = await call(w, 'POST', 'webhook', { raw: payload, headers: { 'stripe-signature': sig } }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } }); assert.equal(r.statusCode, 503, 'no keys')
assert.equal(applied.length, n, 'refused webhooks never touch the database')
// expired + refunded + ignored types
const send = async (ev) => { const p = JSON.stringify(ev); return call(w, 'POST', 'webhook', { raw: p, headers: { 'stripe-signature': real.webhooks.generateTestHeaderString({ payload: p, secret: WHSEC }) } }) }
r = await send({ id: 'evt_2', type: 'checkout.session.expired', data: { object: { id: 'cs_test_2', metadata: { reservation_id: RES }, payment_status: 'unpaid', status: 'expired' } } })
assert.equal(r.statusCode, 200); assert.equal(applied.at(-1).p_type, 'checkout.session.expired'); assert.equal(applied.at(-1).p_paid, false)
r = await send({ id: 'evt_3', type: 'charge.refunded', data: { object: { id: 'ch_1', payment_intent: 'pi_1', amount: 3000, amount_refunded: 3000, refunded: true } } })
assert.deepEqual(applied.at(-1), { p_stripe_event: 'evt_3', p_type: 'charge.refunded', p_payment_intent: 'pi_1', p_amount_refunded: 3000, p_fully_refunded: true })
r = await send({ id: 'evt_4', type: 'charge.refunded', data: { object: { id: 'ch_1', payment_intent: 'pi_1', amount: 3000, amount_refunded: 1000, refunded: false } } })
assert.equal(applied.at(-1).p_fully_refunded, false, 'partial refund')
const m = applied.length
r = await send({ id: 'evt_5', type: 'customer.created', data: { object: {} } })
assert.deepEqual(r.json(), { received: true, status: 'ignored' }); assert.equal(applied.length, m)
r = await call(w, 'GET', 'webhook'); assert.equal(r.statusCode, 405)

// --- ticket read-back while pending (?sync=1) ---
let pay = 'pending'
w = world({ rsvp_ticket: () => ({ token: TOKEN, pay_status: pay, event: { id: EV } }), rsvp_pay_lookup: () => ({ reservation_id: RES, user_id: ID[MEMBER], pay_status: pay, stripe_session_id: 'cs_test_1' }), rsvp_stripe_apply: (b) => { pay = 'paid'; return { status: 'applied', pay_status: 'paid', got: b } } })
r = await call(w, 'GET', 'ticket', { query: `?token=${TOKEN}` }); assert.equal(r.json().pay_status, 'pending'); assert.ok(!w.calls.some(c => c.fn === 'rsvp_pay_lookup'), 'no sync without ?sync=1')
r = await call(w, 'GET', 'ticket', { query: `?token=${TOKEN}&sync=1` }, { stripe: fakeStripe({ session: { id: 'cs_test_1', status: 'complete', payment_status: 'paid', metadata: { reservation_id: RES }, payment_intent: 'pi_1', amount_total: 3000, currency: 'usd' } }) })
assert.equal(r.json().pay_status, 'paid'); assert.equal(w.calls.find(c => c.fn === 'rsvp_stripe_apply').body.p_stripe_event, null, 'a read-back is not logged as a Stripe event')
pay = 'pending'
r = await call(w, 'GET', 'ticket', { query: `?token=${TOKEN}&sync=1` }); assert.equal(r.json().pay_status, 'pending', 'still open at Stripe')

// --- cancel (buyer left the Stripe page) ---
w = world({ rsvp_pay_lookup: () => ({ reservation_id: RES, user_id: ID[MEMBER], event_id: EV, pay_status: 'pending', stripe_session_id: 'cs_test_1' }), rsvp_checkout_release: (b) => b.p_user_id === ID[MEMBER], rsvp_stripe_apply: () => ({ status: 'applied', pay_status: 'paid' }) })
st = fakeStripe()
r = await call(w, 'POST', 'cancel', { token: MEMBER, body: { token: TOKEN } }, { stripe: st })
assert.deepEqual(r.json(), { pay_status: 'expired', event_id: EV }); assert.deepEqual(st.log[0], ['expire', 'cs_test_1'])
r = await call(w, 'POST', 'cancel', { token: OTHER, body: { token: TOKEN } }); assert.equal(r.statusCode, 404, 'not your ticket')
r = await call(w, 'POST', 'cancel', { body: { token: TOKEN } }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'cancel', { token: MEMBER, body: { token: TOKEN } }, { stripe: fakeStripe({ expireFails: true, session: { id: 'cs_test_1', status: 'complete', payment_status: 'paid' } }) })
assert.equal(r.json().pay_status, 'paid', 'paid just before leaving: recorded, not released')

// --- admin: sell switch, orders, refund ---
w = world({ rsvp_set_sell: (b) => ({ id: b.p_event_id, sell_tickets: b.p_on }), rsvp_orders: () => ({ totals: { orders: 1, gross: 3000 }, orders: [] }),
  rsvp_pay_lookup: () => ({ reservation_id: RES, pay_status: 'paid', stripe_payment_intent: 'pi_1', amount_total: 3000 }), rsvp_stripe_apply: (b) => ({ status: 'applied', pay_status: b.p_fully_refunded ? 'refunded' : 'paid' }) })
for (const tok of [undefined, MEMBER]) {
  r = await call(w, 'POST', 'sell', { token: tok, body: { event_id: EV, on: true } }); assert.equal(r.statusCode, tok ? 403 : 401, 'sell: admins only')
  r = await call(w, 'GET', 'orders', { token: tok, query: `?event_id=${EV}` }); assert.equal(r.statusCode, tok ? 403 : 401, 'orders: admins only')
  r = await call(w, 'POST', 'refund', { token: tok, body: { token: TOKEN } }); assert.equal(r.statusCode, tok ? 403 : 401, 'refund: admins only')
}
assert.ok(!w.calls.some(c => ['rsvp_set_sell', 'rsvp_orders', 'rsvp_pay_lookup'].includes(c.fn)), 'refused callers reach nothing')
r = await call(w, 'POST', 'sell', { token: ADMIN, body: { event_id: EV, on: true } }); assert.deepEqual(r.json(), { id: EV, sell_tickets: true })
r = await call(w, 'POST', 'sell', { token: ADMIN, body: { event_id: EV, on: true } }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } }); assert.equal(r.statusCode, 409, 'cannot switch on without keys')
r = await call(w, 'POST', 'sell', { token: ADMIN, body: { event_id: EV, on: false } }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } }); assert.equal(r.statusCode, 200, 'can always switch off')
r = await call(w, 'GET', 'orders', { token: ADMIN, query: `?event_id=${EV}` }); assert.equal(r.json().totals.gross, 3000)
st = fakeStripe()
r = await call(w, 'POST', 'refund', { token: ADMIN, body: { token: TOKEN } }, { stripe: st })
assert.deepEqual(r.json(), { pay_status: 'refunded' })
assert.deepEqual(st.log[0][1], { payment_intent: 'pi_1', metadata: { reservation_id: RES } }); assert.equal(st.log[0][2].idempotencyKey, `refund-${RES}`, 'a double tap refunds once')
w = world({ rsvp_pay_lookup: () => ({ reservation_id: RES, pay_status: null }) })
r = await call(w, 'POST', 'refund', { token: ADMIN, body: { token: TOKEN } }); assert.equal(r.statusCode, 409, 'a free ticket cannot be refunded')

// --- the free flow does not need Stripe at all ---
w = world({ rsvp_reserve: (b) => ({ token: TOKEN, name: b.p_name, party_size: 1, event_id: b.p_event_id }) })
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com' } }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC }, stripe: null })
assert.equal(r.statusCode, 200)
// the door refuses a refunded ticket with the database's message
w = world({ rsvp_ticket: () => ({ token: TOKEN, event: { id: EV, title: 'Night' } }), rsvp_checkin: () => sqlError('refunded', 'Refunded. This ticket is void') })
r = await call(w, 'POST', 'checkin', { token: ADMIN, body: { token: TOKEN } })
assert.equal(r.statusCode, 409); assert.deepEqual(r.json(), { error: 'refunded', message: 'Refunded. This ticket is void' })
w = world({ rsvp_ticket: () => ({ token: TOKEN, event: { id: EV, title: 'Night' } }), rsvp_checkin: () => sqlError('unpaid', 'Not paid. This ticket is not valid') })
r = await call(w, 'POST', 'checkin', { token: ADMIN, body: { token: TOKEN } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'unpaid')
console.log('stripe action tests PASSED')
