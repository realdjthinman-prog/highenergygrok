// Door charges (api/_lib/doorCharges.js). No network: Supabase and Stripe are faked.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import handler from '../rsvp/[action].js'
import { resetLimits } from './rateLimit.js'

const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex')
const SVC = 'service-role-secret-key-xyz'
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_PUBLISHABLE_KEY: 'pk_test_fakekey12345', STRIPE_WEBHOOK_SECRET: 'whsec_test_' + 'y'.repeat(24) }
const HOST = 'host-jwt', OTHER = 'other-jwt'
const ID = { [HOST]: '00000000-0000-4000-a000-0000000000aa', [OTHER]: '00000000-0000-4000-a000-0000000000bb' }
const EV = 'eeeeeeee-0000-4000-8000-000000000001', EV2 = 'eeeeeeee-0000-4000-8000-000000000002'
const CH = '55555555-0000-4000-8000-000000000001', TOK = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'
const SESSION = '33333333-0000-4000-8000-000000000001', KEY = 'k'.repeat(43)
const DOOR = { cookie: 'he_door=' + KEY, 'x-door': '1' }

function world({ managers = [HOST], allowCollect = true, chargeEvent = EV, begin = null } = {}) {
  const calls = [], pis = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return ID[auth] ? Response.json({ id: ID[auth], email: 'x@example.com' }) : new Response('{}', { status: 401 })
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.push({ fn, body })
      if (fn === 'he_is_admin') return Response.json(false)
      if (fn === 'he_can_manage') return Response.json(managers.includes(auth))
      if (auth !== SVC) return Response.json({ message: 'permission denied' }, { status: 401 })
      if (fn === 'door_session_check') return Response.json(body.p_session_hash === sha(KEY) ? { session_id: SESSION, ctx_kind: 'event', ctx_id: EV, allow_collect: allowCollect, staff_name: 'Jo' } : null)
      if (fn === 'door_charge_create') return Response.json({ charge_id: CH, token: TOK, event_id: body.p_event_id, amount_cents: body.p_amount_cents, people: body.p_people, state: 'open' })
      if (fn === 'door_charge_status') return Response.json({ charge_id: CH, token: TOK, event_id: chargeEvent, amount_cents: 1500, people: 1, state: 'paid', seats: 1, admitted: 0 })
      if (fn === 'door_charge_cancel') return Response.json({ charge_id: CH, token: TOK, event_id: chargeEvent, state: 'canceled' })
      if (fn === 'door_charge_admit') return Response.json({ charge_id: CH, token: TOK, event_id: chargeEvent, state: 'paid', admitted_now: body.p_count ?? 1 })
      if (fn === 'door_charge_public') return Response.json(body.p_token === TOK ? { event_id: EV, title: 'NYE Ball', amount_cents: 1500, people: 1, state: 'open' } : null)
      if (fn === 'door_charge_begin') return Response.json(begin || { order_id: 'o1', event_id: EV, pending_seat_ids: ['s1'], total_due_cents: 1500, amount_cents: 1500, first_view_id: '7Fq2Lm9xKp0ZaBcDeFgHiJ', title: 'NYE Ball' })
      return Response.json({ message: 'no rpc ' + fn }, { status: 404 })
    }
    if (u.pathname.startsWith('/rest/v1/')) return Response.json([])
    throw new Error('unexpected fetch ' + url)
  }
  const stripe = { paymentIntents: { create: async (p, o) => { pis.push({ p, o }); return { id: 'pi_door_1', client_secret: 'pi_door_1_secret', amount: p.amount } } } }
  return { fetch, calls, pis, stripe, did: (fn) => calls.filter((c) => c.fn === fn) }
}
const mkReq = (method, action, { token, body, query = '', headers = {} } = {}) => ({ method, url: '/api/rsvp/' + action + query, query: { action },
  headers: { host: 'highenergy.app', 'x-forwarded-for': '203.0.113.' + Math.floor(Math.random() * 250), ...headers, ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: body ? JSON.stringify(body) : undefined,
  async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)) } })
const mkRes = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body || 'null') } })
async function call(w, method, action, opts = {}) { resetLimits(); const r = mkRes(); await handler(mkReq(method, action, opts), r, { env: ENV, fetch: w.fetch, log: () => {}, stripe: w.stripe }); return r }

// host creates
let w = world()
let r = await call(w, 'POST', 'door-charge-create', { token: HOST, body: { event_id: EV, amount_cents: 1500, people: 1 } })
assert.equal(r.statusCode, 200, r.body)
assert.equal(r.json().url, 'https://highenergy.app/pay/door/' + TOK)
assert.equal(w.did('door_charge_create')[0].body.p_kind, 'host')
// bounds
for (const bad of [{ amount_cents: 49 }, { amount_cents: 100001 }, { amount_cents: 15.5 }, { amount_cents: 1500, people: 11 }, { amount_cents: 1500, people: 0 }]) {
  r = await call(world(), 'POST', 'door-charge-create', { token: HOST, body: { event_id: EV, people: 1, ...bad } })
  assert.equal(r.statusCode, 400, JSON.stringify(bad) + ' ' + r.body)
}
// not the manager
r = await call(world(), 'POST', 'door-charge-create', { token: OTHER, body: { event_id: EV, amount_cents: 1500 } })
assert.equal(r.statusCode, 403, r.body)
r = await call(world(), 'POST', 'door-charge-create', { body: { event_id: EV, amount_cents: 1500 } })
assert.equal(r.statusCode, 401, r.body)
// door staff phone: only when payment is on
w = world({ allowCollect: true })
r = await call(w, 'POST', 'door-charge-create', { headers: DOOR, body: { event_id: EV, amount_cents: 4000, people: 3 } })
assert.equal(r.statusCode, 200, r.body)
assert.equal(w.did('door_charge_create')[0].body.p_kind, 'staff')
assert.equal(w.did('door_charge_create')[0].body.p_created_by, SESSION)
r = await call(world({ allowCollect: false }), 'POST', 'door-charge-create', { headers: DOOR, body: { event_id: EV, amount_cents: 4000 } })
assert.equal(r.statusCode, 403, r.body)
// staff of another event
r = await call(world(), 'POST', 'door-charge-create', { headers: DOOR, body: { event_id: EV2, amount_cents: 4000 } })
assert.equal(r.statusCode, 403, r.body)
// status / admit / cancel check the charge's event
r = await call(world(), 'GET', 'door-charge-status', { token: HOST, query: '?charge_id=' + CH })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().state, 'paid')
r = await call(world({ chargeEvent: EV2 }), 'GET', 'door-charge-status', { headers: DOOR, query: '?charge_id=' + CH })
assert.equal(r.statusCode, 403, r.body)
w = world()
r = await call(w, 'POST', 'door-charge-admit', { token: HOST, body: { charge_id: CH, count: 2 } })
assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('door_charge_admit')[0].body.p_count, 2)
r = await call(world(), 'POST', 'door-charge-admit', { token: HOST, body: { charge_id: CH, count: 0 } })
assert.equal(r.statusCode, 400)
r = await call(world(), 'POST', 'door-charge-cancel', { token: HOST, body: { charge_id: CH } })
assert.equal(r.statusCode, 200, r.body)

// guest page
r = await call(world(), 'GET', 'charge', { query: '?token=' + TOK })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().amount_cents, 1500); assert.equal(r.json().publishable_key, 'pk_test_fakekey12345')
r = await call(world(), 'GET', 'charge', { query: '?token=short' })
assert.equal(r.statusCode, 404)
// guest intent: amount from DB, client amount ignored
w = world()
r = await call(w, 'POST', 'charge-intent', { body: { token: TOK, amount_cents: 50 } })
assert.equal(r.statusCode, 200, r.body)
assert.equal(w.pis[0].p.amount, 1500)
assert.equal(r.json().amount_cents, 1500)
assert.ok(r.json().access, 'guest gets an access key')
assert.equal(w.pis[0].p.metadata.kind, 'event')
assert.equal(w.pis[0].p.metadata.seat_ids, 's1')
const sentHash = w.did('door_charge_begin')[0].body.p_access_hash
assert.match(sentHash, /^[0-9a-f]{64}$/)
// retry with same access key sends the same hash
w = world()
r = await call(w, 'POST', 'charge-intent', { body: { token: TOK }, headers: { 'x-ticket-access': r.json().access } })
assert.equal(w.did('door_charge_begin')[0].body.p_access_hash, sentHash)
// signed-in guest pays as holder
w = world()
r = await call(w, 'POST', 'charge-intent', { token: OTHER, body: { token: TOK } })
assert.equal(r.statusCode, 200, r.body)
assert.equal(w.did('door_charge_begin')[0].body.p_user_id, ID[OTHER])
assert.equal(r.json().access, undefined)
// mismatch between seats and charge amount is refused
r = await call(world({ begin: { order_id: 'o1', pending_seat_ids: ['s1'], total_due_cents: 100, amount_cents: 1500, first_view_id: '7Fq2Lm9xKp0ZaBcDeFgHiJ' } }), 'POST', 'charge-intent', { body: { token: TOK } })
assert.equal(r.statusCode, 409, r.body)

console.log('door charge API tests passed')
