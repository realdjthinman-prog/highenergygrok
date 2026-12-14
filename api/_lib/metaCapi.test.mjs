// Meta Conversions API (api/_lib/metaCapi.js) and its use by the Stripe webhook / checkout in api/rsvp/[action].js. No network: Meta, Supabase and
// Stripe are faked. Run: node api/_lib/metaCapi.test.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import Stripe from 'stripe'
import handler from '../rsvp/[action].js'
import { attrMeta, purchaseReturnPath, buildPurchase, sendPurchase, hashEmail, metaConfig } from './metaCapi.js'

const sha = (s) => createHash('sha256').update(s).digest('hex')
const EV = 'eeeeeeee-0000-4000-8000-000000000001'
const SID = 'cs_live_a1B2c3D4e5F6g7H8i9J0'
const FBP = 'fb.1.1765000000000.1234567890', FBC = 'fb.1.1765000000000.AbCdEf_-123'
const SECRET = 'EAAB-super-secret-token'
const ENV = { META_PIXEL_ID: '123456789012345', META_CAPI_TOKEN: SECRET }
const session = (over = {}) => ({ id: SID, object: 'checkout.session', payment_status: 'paid', amount_total: 3000, currency: 'usd', customer_details: { email: '  Ada@Example.COM ' },
  metadata: { event_id: EV, m_eid: 'ic-12345678', m_fbp: FBP, m_fbc: FBC, m_ip: '203.0.113.9', m_ua: 'Mozilla/5.0 test', m_ev: EV }, ...over })

// --- config: off unless both are set ---
assert.equal(metaConfig({}), null); assert.equal(metaConfig({ META_PIXEL_ID: '123456789012345' }), null); assert.equal(metaConfig({ META_CAPI_TOKEN: 'x' }), null)
assert.equal(metaConfig({ VITE_META_PIXEL_ID: '123456789012345', META_CAPI_TOKEN: 't' }).pixelId, '123456789012345', 'VITE_META_PIXEL_ID is reused')
assert.equal(metaConfig({ META_PIXEL_ID: 'abc', META_CAPI_TOKEN: 't' }), null, 'a pixel id is digits')
assert.equal(metaConfig({ ...ENV }).version, 'v26.0'); assert.equal(metaConfig({ ...ENV, META_CAPI_VERSION: 'v25.0' }).version, 'v25.0'); assert.equal(metaConfig({ ...ENV, META_CAPI_VERSION: '../x' }).version, 'v26.0')
assert.equal(metaConfig({ ...ENV, META_TEST_EVENT_CODE: 'TEST123' }).testCode, 'TEST123')

// --- hashing: trimmed + lower-cased sha256 ---
assert.equal(hashEmail('  Ada@Example.COM '), sha('ada@example.com')); assert.equal(hashEmail('nope'), null); assert.equal(hashEmail(null), null)

// --- the event ---
let b = buildPurchase(session(), { testCode: null, now: 1765000100000 })
let e = b.data[0]
assert.equal(e.event_name, 'Purchase'); assert.equal(e.event_id, SID, 'dedupe id = the Stripe session id'); assert.equal(e.action_source, 'website')
assert.equal(e.event_time, 1765000100); assert.equal(e.event_source_url, 'https://highenergy.app/e/' + EV)
assert.deepEqual(e.custom_data, { value: 30, currency: 'USD', content_ids: [EV], content_type: 'product', content_name: 'Ticket' })
assert.deepEqual(e.user_data, { em: [sha('ada@example.com')], fbp: FBP, fbc: FBC, client_ip_address: '203.0.113.9', client_user_agent: 'Mozilla/5.0 test' })
assert.ok(!('test_event_code' in b)); assert.equal(buildPurchase(session(), { testCode: 'T1' }).test_event_code, 'T1')
assert.ok(!JSON.stringify(b).includes('Ada@'), 'no plain email')
// nothing to send: unpaid, no amount, free, bad id, opted out
assert.equal(buildPurchase(session({ payment_status: 'unpaid' })), null); assert.equal(buildPurchase(session({ amount_total: 0 })), null); assert.equal(buildPurchase(session({ id: 'x' })), null)
assert.equal(buildPurchase(session({ metadata: { m_off: '1', event_id: EV } })), null, 'opted out on that device')
// bad attribution values are dropped, the event still goes
e = buildPurchase(session({ metadata: { event_id: EV, m_fbp: '<script>', m_fbc: 'x', m_ip: 'not an ip!', m_ua: '' } })).data[0]
assert.deepEqual(e.user_data, { em: [sha('ada@example.com')] })
e = buildPurchase(session({ metadata: {} })).data[0]; assert.equal(e.event_source_url, 'https://highenergy.app'); assert.ok(!('content_ids' in e.custom_data))

// --- attrMeta (checkout request -> Stripe metadata) ---
const rq = { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'user-agent': 'Mozilla/5.0 test' } }
assert.deepEqual(attrMeta(rq, {}), {}); assert.deepEqual(attrMeta(rq, null), {}); assert.deepEqual(attrMeta(rq, { attr: 'x' }), {}, 'no attr = nothing added (Pixel off)')
assert.deepEqual(attrMeta(rq, { attr: { eid: 'ic-12345678', fbp: FBP, fbc: FBC } }, EV), { m_eid: 'ic-12345678', m_fbp: FBP, m_fbc: FBC, m_ip: '203.0.113.9', m_ua: 'Mozilla/5.0 test', m_ev: EV })
assert.deepEqual(attrMeta(rq, { attr: { off: 1 } }), { m_off: '1' })
assert.deepEqual(attrMeta(rq, { attr: { eid: 'bad id!', fbp: FBP } }), {}, 'no valid event id, nothing')
assert.deepEqual(attrMeta(rq, { attr: { eid: 'ic-12345678', fbp: 'zzz', fbc: 'y'.repeat(900) } }, 'nope'), { m_eid: 'ic-12345678', m_ip: '203.0.113.9', m_ua: 'Mozilla/5.0 test' })
for (const v of Object.values(attrMeta(rq, { attr: { eid: 'ic-12345678', fbp: FBP, fbc: FBC } }, EV))) assert.ok(typeof v === 'string' && v.length <= 500, 'Stripe metadata values are strings under 500 chars')

// --- the return path the browser Pixel reads ---
const meta = { m_eid: 'ic-12345678' }
assert.equal(purchaseReturnPath('/t/abc?paid=1', meta, 3000, 'usd'), '/t/abc?paid=1&sid={CHECKOUT_SESSION_ID}&pv=3000&pc=usd')
assert.equal(purchaseReturnPath('/t/abc?paid=1#a=KEY', meta, 3000, 'USD'), '/t/abc?paid=1&sid={CHECKOUT_SESSION_ID}&pv=3000&pc=usd#a=KEY', 'the access key stays in the hash')
assert.equal(purchaseReturnPath('/t/abc?paid=1', {}, 3000), '/t/abc?paid=1', 'Pixel off: unchanged'); assert.equal(purchaseReturnPath('/t/abc?paid=1', meta, 0), '/t/abc?paid=1')

// --- sendPurchase: never throws, secret never logged ---
const logs = []; const log = (o) => logs.push(o)
let sent = []
const okFetch = async (url, init) => { sent.push({ url, init }); return Response.json({ events_received: 1 }) }
assert.deepEqual(await sendPurchase(session(), { env: {}, fetch: okFetch, log }), { sent: false, reason: 'off' }); assert.equal(sent.length, 0)
let r = await sendPurchase(session(), { env: ENV, fetch: okFetch, log }); assert.deepEqual(r, { sent: true, reason: 'ok' })
assert.equal(sent[0].url, 'https://graph.facebook.com/v26.0/123456789012345/events'); assert.ok(!sent[0].url.includes(SECRET), 'token not in the URL')
let body = JSON.parse(sent[0].init.body); assert.equal(body.access_token, SECRET); assert.equal(body.data[0].event_id, SID); assert.equal(sent[0].init.method, 'POST')
sent = []; r = await sendPurchase(session(), { env: ENV, fetch: okFetch, log, livemode: false }); assert.equal(r.reason, 'stripe_test_mode', 'Stripe test payments are not sent to the real pixel'); assert.equal(sent.length, 0)
sent = []; r = await sendPurchase(session(), { env: { ...ENV, META_TEST_EVENT_CODE: 'TEST9' }, fetch: okFetch, log, livemode: false }); assert.equal(r.sent, true); assert.equal(JSON.parse(sent[0].init.body).test_event_code, 'TEST9')
r = await sendPurchase(session(), { env: ENV, fetch: async () => Response.json({ error: { message: 'Invalid token ' + SECRET } }, { status: 400 }), log }); assert.deepEqual(r, { sent: false, reason: 'status_400' })
r = await sendPurchase(session(), { env: ENV, fetch: async () => { throw new Error('boom ' + SECRET) }, log }); assert.equal(r.reason, 'error')
const t0 = Date.now(); r = await sendPurchase(session(), { env: ENV, fetch: (u, i) => new Promise((_, rej) => { const k = setTimeout(() => {}, 5000); i.signal.addEventListener('abort', () => { clearTimeout(k); rej(new DOMException('t', 'TimeoutError')) }) }), log, timeoutMs: 60 })
assert.equal(r.reason, 'error'); assert.ok(Date.now() - t0 < 1500, 'short timeout')
r = await sendPurchase(null, { env: ENV, fetch: okFetch, log }); assert.equal(r.sent, false)
r = await sendPurchase(session(), { env: ENV, fetch: okFetch, log: () => { throw new Error('log broke') } }); assert.equal(r.sent, true)
assert.ok(!JSON.stringify(logs).includes(SECRET), 'the token never reaches a log'); assert.ok(!JSON.stringify(logs).includes('ada@'), 'no email in logs'); assert.ok(!JSON.stringify(logs).includes('203.0.113'), 'no IP in logs')

// --- the Stripe webhook: Purchase is sent after the order is applied, and can never break the 2xx ---
const real = new Stripe('sk_test_fake')
const WHSEC = 'whsec_test_' + 'x'.repeat(24), SVC = 'service-role-secret-key-xyz'
const W_ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, STRIPE_SECRET_KEY: 'sk_live_fake', STRIPE_WEBHOOK_SECRET: WHSEC, ...ENV }
const RES = 'aaaaaaaa-0000-4000-8000-000000000001'
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(x) { this.body = x || '' }, json() { return JSON.parse(this.body) } })
async function hook(sess, { livemode = true, env = W_ENV, metaFetch = okFetch, rpcStatus = 'applied' } = {}) {
  const ev = { id: 'evt_' + Math.random().toString(36).slice(2), object: 'event', type: 'checkout.session.completed', livemode, data: { object: sess } }
  const payload = JSON.stringify(ev)
  const rq2 = { method: 'POST', url: '/api/rsvp/webhook', query: { action: 'webhook' }, headers: { host: 'highenergy.app', 'stripe-signature': real.webhooks.generateTestHeaderString({ payload, secret: WHSEC }) } }
  rq2[Symbol.asyncIterator] = async function* () { yield Buffer.from(payload) }
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    if (u.host === 'graph.facebook.com') return metaFetch(url, init)
    if (u.pathname.startsWith('/rest/v1/rpc/')) return Response.json({ status: rpcStatus, pay_status: 'paid' })
    throw new Error('unexpected fetch ' + url)
  }
  const rs = res(); await handler(rq2, rs, { env, fetch, log, stripe: { webhooks: real.webhooks }, now: () => Date.now() }); return rs
}
const legacy = session({ metadata: { reservation_id: RES, event_id: EV, tier_id: 'ga', m_eid: 'ic-12345678', m_ev: EV, m_fbp: FBP } })
sent = []; let rs = await hook(legacy)
assert.equal(rs.statusCode, 200, rs.body); assert.deepEqual(rs.json(), { received: true, status: 'applied' }); assert.equal(sent.length, 1, 'one Purchase sent'); assert.equal(JSON.parse(sent[0].init.body).data[0].event_id, SID)
sent = []; rs = await hook(legacy, { env: { ...W_ENV, META_CAPI_TOKEN: '' } }); assert.equal(rs.statusCode, 200); assert.equal(sent.length, 0, 'no token: skipped silently')
sent = []; rs = await hook(legacy, { livemode: false }); assert.equal(rs.statusCode, 200); assert.equal(sent.length, 0, 'Stripe test mode: not sent')
sent = []; rs = await hook({ ...legacy, payment_status: 'unpaid' }); assert.equal(rs.statusCode, 200); assert.equal(sent.length, 0, 'unpaid: not sent')
rs = await hook(legacy, { metaFetch: async () => { throw new Error('meta down') } }); assert.equal(rs.statusCode, 200, 'Meta down: still 2xx'); assert.deepEqual(rs.json(), { received: true, status: 'applied' })
rs = await hook(legacy, { metaFetch: async () => new Response('x', { status: 500 }) }); assert.equal(rs.statusCode, 200)
const t1 = Date.now(); rs = await hook(legacy, { metaFetch: (u, i) => new Promise((_, rej) => { const k = setTimeout(() => {}, 5000); i.signal.addEventListener('abort', () => { clearTimeout(k); rej(new DOMException('t', 'TimeoutError')) }) }) })
assert.equal(rs.statusCode, 200); assert.ok(Date.now() - t1 < 6000, 'a hanging Meta call is cut off')
console.log('meta capi tests PASSED')
