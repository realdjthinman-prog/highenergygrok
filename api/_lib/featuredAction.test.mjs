// Featured events actions of api/rsvp/[action].js (api/_lib/featuredActions.js). No network: Supabase and Stripe are faked; the webhook
// signature is made and checked by the real stripe-node library.
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import handler from '../rsvp/[action].js'

const SVC = 'service-role-secret-key-xyz'
const WHSEC = 'whsec_test_' + 'x'.repeat(24)
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: WHSEC, VERCEL_ENV: 'preview' }
const ADMIN = 'admin-jwt', OWNER = 'owner-jwt', OTHER = 'other-jwt'
const ID = { [ADMIN]: '00000000-0000-4000-a000-000000000013', [OWNER]: '00000000-0000-4000-a000-000000000014', [OTHER]: '00000000-0000-4000-a000-000000000015' }
const EV = 'eeeeeeee-0000-4000-8000-000000000001'
const FID = 'ffffffff-0000-4000-8000-000000000001'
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
      if (fn === 'he_is_admin') return Response.json(auth === ADMIN)
      if (fn === 'he_can_manage') return Response.json(auth === ADMIN || auth === OWNER)
      if (auth !== SVC) return Response.json({ message: 'permission denied' }, { status: 401 })
      const h = rpcs[fn]; if (!h) return Response.json({ message: `Could not find the function public.${fn}`, code: 'PGRST202' }, { status: 404 })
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
      create: async (p, o) => { log.push(['create', p, o]); if (over.createFails) throw new Error('stripe down'); return { id: 'cs_test_f1', url: 'https://checkout.stripe.com/c/pay/cs_test_f1' } },
      retrieve: async (id) => { log.push(['retrieve', id]); return over.session || { id, status: 'open', payment_status: 'unpaid' } },
      expire: async (id) => { log.push(['expire', id]); return { id, status: 'expired' } },
    } },
  }
}
const req = (method, action, { token, body, query = '', headers = {}, raw } = {}) => {
  const r = { method, url: `/api/rsvp/${action}${query}`, query: { action }, headers: { host: 'highenergygrok-git-feat.vercel.app', ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } }
  if (raw !== undefined) r[Symbol.asyncIterator] = async function* () { yield Buffer.from(raw) }
  else r.body = body ? JSON.stringify(body) : undefined
  return r
}
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } })
async function call(w, method, action, opts = {}, { env = ENV, stripe = fakeStripe() } = {}) {
  const r = res(); await handler(req(method, action, opts), r, { env, fetch: w.fetch, log: () => {}, stripe, now: () => Date.UTC(2026, 11, 14, 17, 0, 0) }); return r
}
const sqlError = (code, msg) => Response.json({ message: `${code}: ${msg}` }, { status: 400 })
const body = { event_id: EV, start_day: '2026-12-18', end_day: '2026-12-20' }

// --- GET featured: before the SQL is applied, nothing is featured and the answer is still 200 (no console noise in the browser) ---
let w = world()
let r = await call(w, 'GET', 'featured')
assert.equal(r.statusCode, 200)
assert.deepEqual(r.json(), { ids: [], price_per_day_cents: 0, currency: 'usd' })
assert.match(r.headers['cache-control'], /s-maxage=60/)
r = await call(w, 'GET', 'featured', {}, { env: {} })            // no service key at all
assert.equal(r.statusCode, 200); assert.deepEqual(r.json().ids, [])
// after: ids + price; previews include test-mode rows, production does not
w = world({ featured_active: (b) => [{ event_id: EV }, { event_id: 'nope' }].concat(b.p_include_test ? [{ event_id: FID }] : []), featured_price: () => ({ price_per_day_cents: 500, currency: 'usd' }) })
r = await call(w, 'GET', 'featured')
assert.deepEqual(r.json(), { ids: [EV, FID], price_per_day_cents: 500, currency: 'usd' })
r = await call(w, 'GET', 'featured', {}, { env: { ...ENV, VERCEL_ENV: 'production' } })
assert.deepEqual(r.json().ids, [EV])
r = await call(w, 'GET', 'featured', { query: '?fresh=1' })
assert.equal(r.headers['cache-control'], 'no-store')

// --- featured-start: who may ---
const free = { id: FID, event_id: EV, status: 'active', start_day: '2026-12-18', end_day: '2026-12-20', days: 3, price_per_day_cents: 0, amount_cents: 0, currency: 'usd', event_title: 'Best Night' }
w = world({ featured_start: () => free })
r = await call(w, 'POST', 'featured-start', { body })
assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'featured-start', { token: OTHER, body })
assert.equal(r.statusCode, 403)
assert.ok(!w.calls.some(c => c.fn === 'featured_start'), 'never reaches the database for someone else’s event')
r = await call(w, 'POST', 'featured-start', { token: OWNER, body: { ...body, end_day: '2026-12-17' } })
assert.equal(r.statusCode, 400)
r = await call(w, 'POST', 'featured-start', { token: OWNER, body: { ...body, event_id: 'x' } })
assert.equal(r.statusCode, 400)

// --- free path: live at once, no Stripe ---
let st = fakeStripe()
r = await call(w, 'POST', 'featured-start', { token: OWNER, body: { ...body, price: 1, amount_cents: 1 } }, { stripe: st })
assert.equal(r.statusCode, 200, r.body)
assert.equal(r.json().free, true); assert.equal(r.json().purchase.status, 'active')
assert.equal(st.log.length, 0, 'no Stripe call when free')
assert.deepEqual(w.calls.find(c => c.fn === 'featured_start').body, { p_event_id: EV, p_user_id: ID[OWNER], p_start_day: '2026-12-18', p_end_day: '2026-12-20' }, 'the price never comes from the browser')
// free works with no Stripe keys at all
r = await call(w, 'POST', 'featured-start', { token: OWNER, body }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } })
assert.equal(r.statusCode, 200); assert.equal(r.json().free, true)
// database refusals map to statuses
for (const [code, status] of [['forbidden', 403], ['closed', 409], ['conflict', 409], ['validation', 400], ['not_found', 404]]) {
  r = await call(world({ featured_start: () => sqlError(code, 'no') }), 'POST', 'featured-start', { token: OWNER, body })
  assert.equal(r.statusCode, status, code)
}
// not deployed yet: a clear 503
r = await call(world(), 'POST', 'featured-start', { token: OWNER, body })
assert.equal(r.statusCode, 503); assert.equal(r.json().error, 'not_ready')

// --- paid path (test mode) ---
const pending = { ...free, status: 'pending', price_per_day_cents: 1000, amount_cents: 3000 }
w = world({ featured_start: () => pending, featured_attach: () => null, featured_release: () => null })
st = fakeStripe()
r = await call(w, 'POST', 'featured-start', { token: OWNER, body }, { stripe: st })
assert.equal(r.statusCode, 200, r.body)
assert.deepEqual(r.json(), { ok: true, free: false, url: 'https://checkout.stripe.com/c/pay/cs_test_f1', id: FID, amount_cents: 3000, days: 3 })
const [, params, opts] = st.log.find(x => x[0] === 'create')
assert.equal(params.line_items[0].quantity, 3, 'quantity = whole days')
assert.equal(params.line_items[0].price_data.unit_amount, 1000, 'price per day from the database')
assert.deepEqual(params.metadata, { kind: 'featured', featured_id: FID, event_id: EV, days: '3' })
assert.deepEqual(params.payment_intent_data.metadata, params.metadata)
assert.equal(params.success_url, `https://highenergygrok-git-feat.vercel.app/me/events?featured=paid&fid=${FID}`)
assert.equal(opts.idempotencyKey, `featured-${FID}`)
assert.deepEqual(w.calls.find(c => c.fn === 'featured_attach').body, { p_id: FID, p_session_id: 'cs_test_f1' })
// no Stripe keys on this deployment: the paid path fails clearly and releases the row; the free path keeps working (above)
w = world({ featured_start: () => pending, featured_release: () => null })
r = await call(w, 'POST', 'featured-start', { token: OWNER, body }, { env: { SUPABASE_SERVICE_ROLE_KEY: SVC } })
assert.equal(r.statusCode, 503); assert.equal(r.json().error, 'payments_off'); assert.match(r.json().message, /not set up/)
assert.ok(w.calls.some(c => c.fn === 'featured_release'))
// a LIVE key never charges for featuring unless FEATURED_LIVE_PAYMENTS=on
w = world({ featured_start: () => pending, featured_release: () => null })
st = fakeStripe()
r = await call(w, 'POST', 'featured-start', { token: OWNER, body }, { env: { ...ENV, STRIPE_SECRET_KEY: 'sk_live_x' }, stripe: st })
assert.equal(r.statusCode, 503); assert.match(r.json().message, /not switched on/)
assert.equal(st.log.length, 0, 'no live checkout')
// Stripe down: released, 502
w = world({ featured_start: () => pending, featured_release: () => null })
r = await call(w, 'POST', 'featured-start', { token: OWNER, body }, { stripe: fakeStripe({ createFails: true }) })
assert.equal(r.statusCode, 502); assert.ok(w.calls.some(c => c.fn === 'featured_release'))

// --- cancel: only the buyer's own open checkout ---
w = world({ featured_pending_lookup: (b) => (b.p_user_id === ID[OWNER] ? { id: FID, status: 'pending', stripe_session_id: 'cs_test_f1' } : null), featured_release: () => null })
st = fakeStripe()
r = await call(w, 'POST', 'featured-cancel', { token: OTHER, body: { id: FID } }, { stripe: st })
assert.equal(r.statusCode, 404)
r = await call(w, 'POST', 'featured-cancel', { token: OWNER, body: { id: FID } }, { stripe: st })
assert.deepEqual(r.json(), { status: 'expired' }); assert.deepEqual(st.log[0], ['expire', 'cs_test_f1'])

// --- webhook: featured sessions go to featured_stripe_apply, never the ticket path ---
async function hook(w, event) {
  const raw = JSON.stringify(event)
  const sig = real.webhooks.generateTestHeaderString({ payload: raw, secret: WHSEC })
  return call(w, 'POST', 'webhook', { raw, headers: { 'stripe-signature': sig } })
}
w = world({ featured_stripe_apply: (b) => ({ status: b.p_type === 'checkout.session.completed' ? 'active' : 'expired', featured_id: b.p_featured_id }) })
r = await hook(w, { id: 'evt_f1', type: 'checkout.session.completed', livemode: false, data: { object: { id: 'cs_test_f1', object: 'checkout.session', payment_status: 'paid', payment_intent: 'pi_f1', amount_total: 3000, metadata: { kind: 'featured', featured_id: FID } } } })
assert.equal(r.statusCode, 200, r.body); assert.deepEqual(r.json(), { received: true, status: 'active' })
const ap = w.calls.find(c => c.fn === 'featured_stripe_apply').body
assert.deepEqual(ap, { p_stripe_event: 'evt_f1', p_type: 'checkout.session.completed', p_featured_id: FID, p_session_id: 'cs_test_f1', p_payment_intent: 'pi_f1', p_amount: 3000, p_paid: true, p_livemode: false })
assert.ok(!w.calls.some(c => c.fn.startsWith('rsvp_') || c.fn.startsWith('tkt_')), 'no ticket RPCs for a featured session')
r = await hook(w, { id: 'evt_f2', type: 'checkout.session.expired', data: { object: { id: 'cs_test_f1', metadata: { kind: 'featured', featured_id: FID } } } })
assert.deepEqual(r.json(), { received: true, status: 'expired' })

// --- admin: price + stop; everyone else refused ---
w = world({ featured_admin_list: () => ({ price: { price_per_day_cents: 0, currency: 'usd' }, purchases: [{ id: FID }] }), featured_admin_set_price: (b) => ({ price_per_day_cents: b.p_cents, currency: 'usd' }), featured_admin_stop: (b) => ({ id: b.p_id, status: 'stopped' }) })
r = await call(w, 'GET', 'featured-admin', { token: OWNER }); assert.equal(r.statusCode, 403)
r = await call(w, 'GET', 'featured-admin', { token: ADMIN }); assert.equal(r.statusCode, 200); assert.equal(r.json().purchases.length, 1); assert.equal(r.json().mode, 'test')
r = await call(w, 'POST', 'featured-admin', { token: ADMIN, body: { op: 'price', cents: 1500 } }); assert.equal(r.json().price.price_per_day_cents, 1500)
r = await call(w, 'POST', 'featured-admin', { token: ADMIN, body: { op: 'price', cents: -1 } }); assert.equal(r.statusCode, 400)
r = await call(w, 'POST', 'featured-admin', { token: ADMIN, body: { op: 'price', cents: 1.5 } }); assert.equal(r.statusCode, 400)
r = await call(w, 'POST', 'featured-admin', { token: ADMIN, body: { op: 'stop', id: FID } }); assert.deepEqual(r.json(), { id: FID, status: 'stopped' })
r = await call(w, 'POST', 'featured-admin', { token: OWNER, body: { op: 'price', cents: 0 } }); assert.equal(r.statusCode, 403)

// --- featured-mine: before the SQL, an empty list ---
r = await call(world(), 'GET', 'featured-mine', { token: OWNER }); assert.deepEqual(r.json(), { purchases: [] })

console.log('featured action tests passed')
