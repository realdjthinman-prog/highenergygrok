import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import handler from '../rsvp/[action].js'
import { skipReason, mailboxLabel } from './inboundEmail.js'

const SECRET = 'whsec_' + Buffer.from('webhook-key').toString('base64')
const ENV = { RESEND_API_KEY: 're_test_key', RESEND_WEBHOOK_SECRET: SECRET, ADMIN_NOTIFY_EMAILS: 'owner@example.com' }
const sign = (id, ts, raw) => 'v1,' + createHmac('sha256', Buffer.from(SECRET.replace('whsec_', ''), 'base64')).update(id + '.' + ts + '.' + raw).digest('base64')

assert.equal(skipReason({ from: 'Mail Delivery <MAILER-DAEMON@example.com>', subject: 'x' }), 'bounce')
assert.equal(skipReason({ from: 'a@b.c', subject: 'Undeliverable: hello' }), 'bounce')
assert.equal(skipReason({ from: 'notify@highenergy.app', subject: 'Fwd', headers: { 'X-HE-Forwarded': 'abc' } }), 'own_forward')
assert.equal(skipReason({ from: 'High Energy Events <notify@highenergy.app>', subject: 'test to support' }), null, 'a test from notify@ is still forwarded')
assert.equal(skipReason({ from: 'Customer <c@example.com>', subject: 'Question', headers: [{ name: 'Auto-Submitted', value: 'no' }] }), null)
assert.equal(mailboxLabel({ to: ['Support <support@highenergy.app>'] }), 'support@')
assert.equal(mailboxLabel({ to: ['x@example.com'], received_for: ['reports@highenergy.app'] }), 'reports@')

function world({ received, attachments = [] }) {
  const sent = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    if (u.hostname === 'api.resend.com' && u.pathname === '/emails') { sent.push({ body: JSON.parse(init.body), headers: init.headers }); return Response.json({ id: 'fwd_1' }) }
    if (u.pathname.endsWith('/attachments')) return Response.json({ data: attachments })
    if (u.pathname.startsWith('/emails/receiving/')) return Response.json(received)
    if (u.hostname === 'cdn.example') return new Response(Buffer.from('PDF'))
    throw new Error('unexpected ' + url)
  }
  return { fetch, sent }
}
async function post(w, payload, { good = true } = {}) {
  const raw = JSON.stringify(payload)
  const ts = String(Math.floor(Date.now() / 1000))
  const req = { method: 'POST', url: '/api/rsvp/email-webhook', query: { action: 'email-webhook' }, rawBody: Buffer.from(raw),
    headers: { 'svix-id': 'msg_in_1', 'svix-timestamp': ts, 'svix-signature': good ? sign('msg_in_1', ts, raw) : 'v1,AAAA' } }
  const res = { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b || '' } }
  await handler(req, res, { env: ENV, fetch: w.fetch, log: () => {} })
  return { status: res.statusCode, json: JSON.parse(res.body || '{}') }
}

const payload = { type: 'email.received', created_at: '2026-12-30T15:00:00Z', data: { email_id: 'rcv_1', from: 'Cust <cust@example.com>', to: ['support@highenergy.app'], subject: 'Help' } }
{
  const w = world({ received: { id: 'rcv_1', from: 'Cust <cust@example.com>', to: ['support@highenergy.app'], subject: 'Help', text: 'Where are my tickets?', html: '<p>Where are my tickets?</p>', headers: {}, attachments: [{ id: 'a1' }] },
    attachments: [{ id: 'a1', filename: 'receipt.pdf', content_type: 'application/pdf', download_url: 'https://cdn.example/a1' }] })
  const bad = await post(w, payload, { good: false })
  assert.equal(bad.status, 401)
  assert.equal(w.sent.length, 0)
  const r = await post(w, payload)
  assert.equal(r.status, 200, JSON.stringify(r.json))
  assert.equal(r.json.forwarded, true)
  const m = w.sent[0]
  assert.deepEqual(m.body.to, ['owner@example.com'])
  assert.equal(m.body.subject, '[support@] Help')
  assert.equal(m.body.reply_to, 'cust@example.com')
  assert.match(m.body.text, /From: Cust <cust@example.com>/)
  assert.match(m.body.text, /Where are my tickets\?/)
  assert.equal(m.body.attachments[0].filename, 'receipt.pdf')
  assert.equal(Buffer.from(m.body.attachments[0].content, 'base64').toString(), 'PDF')
  assert.equal(m.body.headers['X-HE-Forwarded'], 'rcv_1')
  assert.equal(m.headers['Idempotency-Key'], 'inbound-forward-rcv_1')
  assert.match(m.body.from, /notify@highenergy\.app/)
}
{
  const w = world({ received: { id: 'rcv_2', from: 'x@example.com', to: ['support@highenergy.app'], subject: '[support@] Help', headers: { 'x-he-forwarded': 'rcv_1' } } })
  const r = await post(w, { ...payload, data: { ...payload.data, email_id: 'rcv_2' } })
  assert.equal(r.json.skipped, 'own_forward')
  assert.equal(w.sent.length, 0)
}
console.log('inboundEmail.test.mjs: all passed')
