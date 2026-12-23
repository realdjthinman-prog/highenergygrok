// TikTok Events API (api/_lib/tiktokEvents.js) and its use by the Stripe webhook / checkout. No network: TikTok, Meta, Supabase and Stripe are
// faked. Run: node --import ./scripts/extless-loader.mjs api/_lib/tiktokEvents.test.mjs
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import { tiktokConfig, tiktokAttrMeta, buildPurchase, sendPurchase, ENDPOINT } from './tiktokEvents.js'
import { attrMeta, purchaseReturnPath, hashEmail } from './metaCapi.js'

const PID = 'DCLTQ93C77U232159SJ0', SECRET = 'tiktok-secret-token-value', EV = '552742ab-024b-4184-9423-0a79ceb35ddf'
const SID = 'cs_live_a1B2c3D4e5F6g7H8i9J0'
const ENV = { TIKTOK_PIXEL_ID: PID, TIKTOK_EVENTS_API_TOKEN: SECRET }
const logs = [], log = (x) => logs.push(x)

// --- config: off unless pixel + token ---
assert.equal(tiktokConfig({}), null); assert.equal(tiktokConfig({ TIKTOK_PIXEL_ID: PID }), null); assert.equal(tiktokConfig({ TIKTOK_EVENTS_API_TOKEN: SECRET }), null)
assert.equal(tiktokConfig({ VITE_TIKTOK_PIXEL_ID: PID, TIKTOK_EVENTS_API_TOKEN: SECRET }).pixelId, PID, 'falls back to the browser pixel id')
assert.equal(tiktokConfig({ TIKTOK_PIXEL_ID: 'bad id', TIKTOK_EVENTS_API_TOKEN: SECRET }), null)

// --- attr -> metadata ---
const rq = { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'user-agent': 'Mozilla/5.0 test' } }
assert.deepEqual(tiktokAttrMeta(rq, {}), {}); assert.deepEqual(tiktokAttrMeta(rq, { attr: { eid: 'ic-12345678' } }), {}, 'Meta-only attr adds nothing for TikTok')
assert.deepEqual(tiktokAttrMeta(rq, { attr: { tt: 1, ttclid: 'E.C.P.abc123', ttp: 'ttpCookie123' } }, EV), { tt_on: '1', tt_clid: 'E.C.P.abc123', tt_ttp: 'ttpCookie123', tt_ip: '203.0.113.9', tt_ua: 'Mozilla/5.0 test', tt_ev: EV })
assert.deepEqual(tiktokAttrMeta(rq, { attr: { off: 1 } }), { tt_off: '1' })
assert.deepEqual(tiktokAttrMeta(rq, { attr: { tt: 1, ttclid: 'bad click!', ttp: 'x' } }), { tt_on: '1', tt_ip: '203.0.113.9', tt_ua: 'Mozilla/5.0 test' })
for (const v of Object.values(tiktokAttrMeta(rq, { attr: { tt: 1, ttclid: 'E.C.P.abc123' } }, EV))) assert.ok(typeof v === 'string' && v.length <= 500)
// Meta attr parsing ignores the TikTok keys
assert.deepEqual(attrMeta(rq, { attr: { tt: 1, ttclid: 'E.C.P.abc123' } }), {}, 'Meta unchanged when only TikTok is on')
// return link carries sid when only TikTok is watching, unchanged otherwise
assert.equal(purchaseReturnPath('/t/abc?paid=1', { tt_on: '1' }, 2500), '/t/abc?paid=1&sid={CHECKOUT_SESSION_ID}&pv=2500&pc=usd')
assert.equal(purchaseReturnPath('/t/abc?paid=1', {}, 2500), '/t/abc?paid=1')
assert.equal(purchaseReturnPath('/t/abc?paid=1', { tt_off: '1' }, 2500), '/t/abc?paid=1')

// --- payload ---
const session = (extra = {}) => ({ id: SID, object: 'checkout.session', payment_status: 'paid', amount_total: 2500, currency: 'usd',
  customer_details: { email: '  Ada@Example.com ' }, metadata: { event_id: EV, tt_on: '1', tt_clid: 'E.C.P.abc123', tt_ttp: 'ttpCookie123', tt_ip: '203.0.113.9', tt_ua: 'UA', tt_ev: EV }, ...extra })
let b = buildPurchase(session(), { now: 1766500000000 })
assert.equal(b.event_source, 'web'); assert.equal(b.data.length, 1)
const e = b.data[0]
assert.equal(e.event, 'Purchase'); assert.equal(e.event_id, SID, 'same id as the browser Purchase'); assert.equal(e.event_time, 1766500000)
assert.equal(e.user.email, hashEmail('ada@example.com')); assert.ok(!JSON.stringify(b).includes('Ada@'), 'email only hashed')
assert.equal(e.user.ttclid, 'E.C.P.abc123'); assert.equal(e.user.ttp, 'ttpCookie123'); assert.equal(e.user.ip, '203.0.113.9'); assert.equal(e.user.user_agent, 'UA')
assert.equal(e.page.url, 'https://highenergy.app/e/' + EV); assert.equal(e.properties.value, 25); assert.equal(e.properties.currency, 'USD')
assert.deepEqual(e.properties.content_ids, [EV])
b = buildPurchase(session({ metadata: { event_id: EV, m_ip: '198.51.100.2', m_ua: 'M' } })); assert.equal(b.data[0].user.ip, '198.51.100.2', 'falls back to the Meta-stored IP')
assert.equal(buildPurchase(session({ metadata: { m_off: '1' } })), null, 'opted out (Meta key)')
assert.equal(buildPurchase(session({ metadata: { tt_off: '1' } })), null, 'opted out (TikTok key)')
assert.equal(buildPurchase(session({ payment_status: 'unpaid' })), null); assert.equal(buildPurchase(session({ amount_total: 0 })), null)
assert.equal(buildPurchase(session({ id: 'nope' })), null)
assert.equal(buildPurchase(session(), { testCode: 'TEST123' }).test_event_code, 'TEST123')

// --- sending ---
let sent = []
const okFetch = async (url, init) => { sent.push({ url, init }); return Response.json({ code: 0, message: 'OK' }) }
let r = await sendPurchase(session(), { env: {}, fetch: okFetch, log }); assert.equal(r.reason, 'off'); assert.equal(sent.length, 0)
r = await sendPurchase(session(), { env: ENV, fetch: okFetch, log }); assert.deepEqual(r, { sent: true, reason: 'ok' })
assert.equal(sent[0].url, ENDPOINT); assert.equal(sent[0].init.headers['Access-Token'], SECRET)
assert.ok(!sent[0].url.includes(SECRET), 'token not in the URL')
let body = JSON.parse(sent[0].init.body); assert.equal(body.event_source_id, PID); assert.equal(body.test_event_code, undefined)
sent = []; r = await sendPurchase(session(), { env: ENV, fetch: okFetch, log, livemode: false }); assert.equal(r.reason, 'stripe_test_mode')
sent = []; r = await sendPurchase(session(), { env: { ...ENV, TIKTOK_TEST_EVENT_CODE: 'TEST123' }, fetch: okFetch, log, livemode: false }); assert.equal(r.sent, true); assert.equal(JSON.parse(sent[0].init.body).test_event_code, 'TEST123')
r = await sendPurchase(session(), { env: ENV, fetch: async () => Response.json({ code: 40001, message: 'No permission ' + SECRET }), log }); assert.deepEqual(r, { sent: false, reason: 'code_40001' }, 'HTTP 200 with non-zero code is an error')
r = await sendPurchase(session(), { env: ENV, fetch: async () => Response.json({ message: 'bad ' + SECRET }, { status: 401 }), log }); assert.deepEqual(r, { sent: false, reason: 'status_401' })
r = await sendPurchase(session(), { env: ENV, fetch: async () => { throw new Error('boom ' + SECRET) }, log }); assert.equal(r.reason, 'error')
const t0 = Date.now(); r = await sendPurchase(session(), { env: ENV, fetch: (u, i) => new Promise((_, rej) => { const k = setTimeout(() => {}, 5000); i.signal.addEventListener('abort', () => { clearTimeout(k); rej(new DOMException('t', 'TimeoutError')) }) }), log, timeoutMs: 60 })
assert.equal(r.reason, 'error'); assert.ok(Date.now() - t0 < 1500)
r = await sendPurchase(session(), { env: ENV, fetch: okFetch, log: () => { throw new Error('log broke') } }); assert.equal(r.sent, true)
assert.ok(!JSON.stringify(logs).includes(SECRET), 'token never logged'); assert.ok(!JSON.stringify(logs).includes('ada@') && !JSON.stringify(logs).includes('Ada@'), 'no email in logs'); assert.ok(!JSON.stringify(logs).includes('203.0.113'), 'no IP in logs')

// --- the Stripe webhook sends the TikTok Purchase too, and never breaks the 2xx ---
const { default: handler } = await import('../rsvp/[action].js')
const real = new Stripe('sk_test_fake')
const WHSEC = 'whsec_test_' + 'x'.repeat(24), SVC = 'service-role-secret-key-xyz'
const W_ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, STRIPE_SECRET_KEY: 'sk_live_fake', STRIPE_WEBHOOK_SECRET: WHSEC, META_PIXEL_ID: '123456789012345', META_CAPI_TOKEN: 'meta-secret', ...ENV }
const RES = 'aaaaaaaa-0000-4000-8000-000000000001'
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(x) { this.body = x || '' }, json() { return JSON.parse(this.body) } })
let meta = [], tt = []
async function hook(sess, { livemode = true, env = W_ENV, ttFetch = async (u, i) => { tt.push({ u, i }); return Response.json({ code: 0 }) } } = {}) {
  const ev = { id: 'evt_' + Math.random().toString(36).slice(2), object: 'event', type: 'checkout.session.completed', livemode, data: { object: sess } }
  const payload = JSON.stringify(ev)
  const rq2 = { method: 'POST', url: '/api/rsvp/webhook', query: { action: 'webhook' }, headers: { host: 'highenergy.app', 'stripe-signature': real.webhooks.generateTestHeaderString({ payload, secret: WHSEC }) } }
  rq2[Symbol.asyncIterator] = async function* () { yield Buffer.from(payload) }
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    if (u.host === 'graph.facebook.com') { meta.push({ url, init }); return Response.json({ events_received: 1 }) }
    if (u.host === 'business-api.tiktok.com') return ttFetch(url, init)
    if (u.pathname.startsWith('/rest/v1/rpc/')) return Response.json({ status: 'applied', pay_status: 'paid' })
    throw new Error('unexpected fetch ' + url)
  }
  const rs = res(); await handler(rq2, rs, { env, fetch, log, stripe: { webhooks: real.webhooks }, now: () => Date.now() }); return rs
}
const legacy = session({ metadata: { reservation_id: RES, event_id: EV, tier_id: 'ga', m_eid: 'ic-12345678', m_ev: EV, tt_on: '1', tt_clid: 'E.C.P.abc123' } })
tt = []; meta = []; let rs = await hook(legacy)
assert.equal(rs.statusCode, 200, rs.body); assert.equal(meta.length, 1, 'Meta still sent'); assert.equal(tt.length, 1, 'TikTok sent')
assert.equal(JSON.parse(tt[0].i.body).data[0].event_id, SID); assert.equal(JSON.parse(meta[0].init.body).data[0].event_id, SID, 'same dedupe id on both')
meta = []; tt = []; rs = await hook(legacy, { env: { ...W_ENV, TIKTOK_EVENTS_API_TOKEN: '' } }); assert.equal(meta.length, 1); assert.equal(tt.length, 0, 'TikTok off without token')
meta = []; tt = []; rs = await hook(legacy, { livemode: false }); assert.equal(tt.length, 0, 'Stripe test mode not sent')
tt = []; rs = await hook(legacy, { ttFetch: async () => { throw new Error('tiktok down') } }); assert.equal(rs.statusCode, 200, 'TikTok down: still 2xx')
tt = []; rs = await hook(legacy, { ttFetch: async () => Response.json({ code: 40105, message: 'bad token' }) }); assert.equal(rs.statusCode, 200)
meta = []; tt = []; rs = await hook({ ...legacy, metadata: { ...legacy.metadata, tt_off: '1', m_off: '1' } }); assert.equal(tt.length, 0, 'opted out: not sent'); assert.equal(meta.length, 0)
console.log('tiktok events tests PASSED')
