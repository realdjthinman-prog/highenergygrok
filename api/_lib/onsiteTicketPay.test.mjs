import assert from 'node:assert/strict'
import handler from '../rsvp/[action].js'
import { normalizePhone, smsConfigured, buildTicketSms } from './ticketSms.js'

const EV = '552742ab-024b-4184-9423-0a79ceb35ddf'
const ORD = '11111111-1111-4111-8111-111111111111'
const S1 = '22222222-2222-4222-8222-222222222222'
const VIEW = '7Fq2Lm9xKp0ZaBcDeFgHiJ'

function mockReq(method, action, { body, headers = {}, query = {} } = {}) {
  const qs = new URLSearchParams(query).toString()
  const raw = body ? JSON.stringify(body) : ''
  return {
    method,
    url: `/api/rsvp/${action}${qs ? '?' + qs : ''}`,
    query: { action, ...query },
    headers: { 'content-type': 'application/json', host: 'highenergy.app', ...headers },
    async *[Symbol.asyncIterator]() { if (raw) yield Buffer.from(raw) },
  }
}

function mockRes() {
  const headers = {}
  let statusCode = 200
  let body = ''
  return {
    setHeader(k, v) { headers[k.toLowerCase()] = v },
    end(s = '') { body = String(s) },
    get statusCode() { return statusCode },
    set statusCode(v) { statusCode = v },
    json() { return JSON.parse(body || 'null') },
    headers,
  }
}

async function runAction(deps, method, action, opts = {}) {
  const req = mockReq(method, action, opts)
  const res = mockRes()
  await handler(req, res, deps)
  return res
}

// 1. Phone normalization + SMS builder
assert.equal(normalizePhone('(313) 555-1234'), '+13135551234')
assert.equal(normalizePhone('1-313-555-1234'), '+13135551234')
assert.equal(normalizePhone('+447700900123'), '+447700900123')
assert.equal(normalizePhone('12345'), null)
assert.equal(normalizePhone(''), null)
assert.equal(smsConfigured({}), false)
assert.equal(smsConfigured({ TWILIO_ACCOUNT_SID: 'AC123', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM_NUMBER: '+13135550000' }), true)
const smsBody = buildTicketSms({
  ev: { id: EV, title: "NEW YEAR'S EVE BALL", event_date: '2026-12-31', venue_name: 'Club Caribbean' },
  seats: [{ view_id: VIEW, paid_cents: 2000 }],
  viewId: VIEW,
  access: 'abc123',
})
assert.match(smsBody, /\$20 paid/)
assert.match(smsBody, /highenergy\.app\/t\/7Fq2Lm9xKp0ZaBcDeFgHiJ#a=abc123/)

// 2. Full on-site guest payment + confirm + receipt flow
{
  let storedAccessHash = ''
  let storedEmail = ''
  let seatStatus = 'pending'
  const piStore = new Map()
  const resendCalls = []
  const twilioCalls = []
  const appliedCalls = []

  const envBase = {
    SUPABASE_SERVICE_ROLE_KEY: 'svc_test_key',
    STRIPE_SECRET_KEY: 'sk_test_fakekey12345',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_fakekey12345',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_123456789012345678901234',
    RESEND_API_KEY: 're_test_12345',
  }

  const makeDeps = (envExtra = {}) => ({
    env: { ...envBase, ...envExtra },
    log: () => {},
    stripe: {
      paymentIntents: {
        async create(params) {
          const pi = {
            id: 'pi_test_nye_001',
            client_secret: 'pi_test_nye_001_secret_xyz',
            status: 'requires_payment_method',
            amount: params.amount,
            metadata: params.metadata,
          }
          piStore.set(pi.id, pi)
          return pi
        },
        async retrieve(id) {
          return piStore.get(id)
        },
      },
    },
    fetch: async (url, init = {}) => {
      const u = new URL(String(url))
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = u.pathname.split('/').pop()
        const args = JSON.parse(init.body || '{}')
        if (fn === 'tkt_quote') {
          return Response.json({
            max_order: 10,
            sold_out: false,
            tiers: [
              { id: 'adm', name: 'ADM', price_cents: 2000, sold_out: false },
              { id: 'vip', name: 'VIP', price_cents: 10000, notes: '4 tix + table + no min spend', sold_out: false },
            ],
          })
        }
        if (fn === 'tkt_guest_book') {
          storedAccessHash = args.p_access_hash
          storedEmail = args.p_email
          return Response.json({
            order_id: ORD,
            pending_seat_ids: [S1],
            total_due_cents: 2000,
            first_view_id: VIEW,
            title: "NEW YEAR'S EVE BALL",
          })
        }
        if (fn === 'tkt_seats_lookup') {
          return Response.json([{
            id: S1,
            order_id: ORD,
            holder_id: null,
            access_key_hash: storedAccessHash,
            kind: 'event',
            status: seatStatus,
            price_cents: 2000,
            discount_cents: 0,
            view_id: VIEW,
          }])
        }
        if (fn === 'tkt_stripe_apply') {
          appliedCalls.push(args)
          if (args.p_paid) seatStatus = 'paid'
          return Response.json({ status: 'applied', seats: 1, first_view_id: VIEW })
        }
        if (fn === 'tkt_seats_json') {
          return Response.json([{
            seat_id: S1,
            order_id: ORD,
            view_id: VIEW,
            view_path: '/t/' + VIEW,
            status: seatStatus,
            price_cents: 2000,
            paid_cents: 2000,
            tier_name: 'ADM',
            event: { id: EV, title: "NEW YEAR'S EVE BALL", event_date: '2026-12-31', start_time: '21:30', venue_name: 'Club Caribbean', venue_address: '15331 Fenkell Ave, Detroit, MI' },
          }])
        }
        return Response.json(null)
      }
      if (u.pathname.startsWith('/rest/v1/reservations')) {
        if (init.method === 'PATCH') {
          const patch = JSON.parse(init.body)
          if (patch.email) storedEmail = patch.email
          return new Response(null, { status: 204 })
        }
        return Response.json([{ id: ORD, email: storedEmail, name: 'Guest', user_id: null }])
      }
      if (u.pathname.startsWith('/rest/v1/ticket_seats')) {
        return Response.json([{ id: S1 }])
      }
      if (u.host === 'api.resend.com') {
        resendCalls.push(JSON.parse(init.body))
        return Response.json({ id: 'em_test_1' })
      }
      if (u.host === 'api.twilio.com') {
        twilioCalls.push(init.body)
        return Response.json({ sid: 'SM_test_1' })
      }
      return Response.json({})
    },
  })

  // Quote includes publishable_key + express + sms_receipts
  const deps = makeDeps()
  const qRes = await runAction(deps, 'GET', 'quote', { query: { event_id: EV } })
  assert.equal(qRes.statusCode, 200)
  assert.equal(qRes.json().express, true)
  assert.equal(qRes.json().publishable_key, 'pk_test_fakekey12345')
  assert.equal(qRes.json().sms_receipts, false)

  // Mode mismatch hides publishable_key
  const depsMismatch = makeDeps({ STRIPE_PUBLISHABLE_KEY: 'pk_live_wrongmode123' })
  const qMis = await runAction(depsMismatch, 'GET', 'quote', { query: { event_id: EV } })
  assert.equal(qMis.json().express, false)
  assert.equal(qMis.json().publishable_key, null)

  // tkt-intent creates guest PaymentIntent with NO email or phone before paying
  const iRes = await runAction(deps, 'POST', 'tkt-intent', {
    body: { event_id: EV, items: [{ tier_id: 'adm', qty: 1 }] },
  })
  assert.equal(iRes.statusCode, 200)
  const intent = iRes.json()
  assert.equal(intent.client_secret, 'pi_test_nye_001_secret_xyz')
  assert.equal(intent.amount_cents, 2000)
  assert.equal(intent.view_id, VIEW)
  assert.ok(intent.access && intent.access.length >= 16)
  assert.match(storedEmail, /@guest\.highenergy\.invalid$/)

  // Mark PI succeeded (simulating Stripe client confirmation) and call tkt-confirm
  piStore.get('pi_test_nye_001').status = 'succeeded'

  // Wrong access key is rejected
  const badConfirm = await runAction(deps, 'POST', 'tkt-confirm', {
    headers: { 'x-ticket-access': 'wrong-key' },
    body: { view_id: VIEW, payment_intent: 'pi_test_nye_001' },
  })
  assert.equal(badConfirm.statusCode, 403)

  // Valid access key confirms payment
  const okConfirm = await runAction(deps, 'POST', 'tkt-confirm', {
    headers: { 'x-ticket-access': intent.access },
    body: { view_id: VIEW, payment_intent: 'pi_test_nye_001' },
  })
  assert.equal(okConfirm.statusCode, 200)
  assert.equal(okConfirm.json().state, 'paid')
  assert.equal(seatStatus, 'paid')
  assert.equal(appliedCalls.length, 1)

  // Phone receipt when Twilio is not configured -> 503 sms_off
  const phoneOff = await runAction(deps, 'POST', 'guest-receipt', {
    headers: { 'x-ticket-access': intent.access },
    body: { view_id: VIEW, channel: 'phone', phone: '(313) 555-1234' },
  })
  assert.equal(phoneOff.statusCode, 503)
  assert.equal(phoneOff.json().error, 'sms_off')

  // Email receipt updates placeholder email and sends via Resend
  const emailOk = await runAction(deps, 'POST', 'guest-receipt', {
    headers: { 'x-ticket-access': intent.access },
    body: { view_id: VIEW, channel: 'email', email: 'buyer@example.com' },
  })
  assert.equal(emailOk.statusCode, 200)
  assert.equal(emailOk.json().sent, true)
  assert.equal(storedEmail, 'buyer@example.com')
  assert.equal(resendCalls.length, 1)
  assert.deepEqual(resendCalls[0].to, ['buyer@example.com'])

  // Phone receipt when Twilio IS configured -> sends SMS via Twilio REST API
  const depsTwilio = makeDeps({
    TWILIO_ACCOUNT_SID: 'ACtest123',
    TWILIO_AUTH_TOKEN: 'authtest456',
    TWILIO_FROM_NUMBER: '+13135550000',
  })
  const phoneOk = await runAction(depsTwilio, 'POST', 'guest-receipt', {
    headers: { 'x-ticket-access': intent.access },
    body: { view_id: VIEW, channel: 'phone', phone: '313-555-1234' },
  })
  assert.equal(phoneOk.statusCode, 200)
  assert.equal(phoneOk.json().to, '+13135551234')
  assert.equal(twilioCalls.length, 1)
  assert.match(twilioCalls[0], /To=%2B13135551234/)
}

console.log('onsiteTicketPay tests PASSED')
