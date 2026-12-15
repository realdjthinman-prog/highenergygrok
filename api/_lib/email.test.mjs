import assert from 'node:assert/strict'
import { parseEmails, emailEnv, adminRecipients, sendEmail, sendBatch, esc, DEFAULT_FROM } from './email.js'

// ── parsing / env ──
assert.deepEqual(parseEmails(' A@x.com, b@y.org;a@x.com\nnot-an-email, c@d '), ['a@x.com', 'b@y.org'])
assert.deepEqual(parseEmails(undefined), [])
assert.equal(emailEnv({}).configured, false)
assert.equal(emailEnv({ RESEND_API_KEY: '  re_x ' }).key, 're_x')
assert.equal(emailEnv({}).from, DEFAULT_FROM); assert.match(DEFAULT_FROM, /<notify@highenergy\.app>/)
assert.equal(emailEnv({ RESEND_FROM: 'HE <hi@highenergy.app>' }).from, 'HE <hi@highenergy.app>')
assert.deepEqual(adminRecipients({ ADMIN_NOTIFY_EMAILS: 'o@x.com, p@x.com' }, ['db@x.com']), ['o@x.com', 'p@x.com'], 'env list wins')
assert.deepEqual(adminRecipients({}, ['DB@x.com', 'db@x.com']), ['db@x.com'], 'falls back to the admin accounts')
assert.deepEqual(adminRecipients({ ADMIN_NOTIFY_EMAILS: 'garbage' }, ['db@x.com']), ['db@x.com'], 'an unusable env list falls back')
assert.deepEqual(adminRecipients({}, null), [])
assert.equal(esc(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')

const logs = []; const log = (o) => logs.push(JSON.stringify(o))
const ENV = { RESEND_API_KEY: 're_secretkey123' }
const msg = { to: ['admin@x.com'], subject: 'Hello', html: '<b>hi</b>', text: 'hi', idempotencyKey: 'k/1' }

// ── no key: a logged no-op, never a throw, never a network call ──
{
  let called = 0
  const r = await sendEmail(msg, { env: {}, fetch: async () => { called++; return Response.json({}) }, log })
  assert.deepEqual(r, { ok: false, skipped: 'no_resend_key' }); assert.equal(called, 0)
}
// ── no recipients / empty message ──
{
  let called = 0; const f = async () => { called++; return Response.json({}) }
  assert.equal((await sendEmail({ ...msg, to: 'bad' }, { env: ENV, fetch: f, log })).skipped, 'no_recipients')
  assert.equal((await sendEmail({ to: 'a@x.com', subject: 'x' }, { env: ENV, fetch: f, log })).skipped, 'empty_message')
  assert.equal(called, 0)
}
// ── happy path: the Resend REST request ──
{
  let seen
  const r = await sendEmail(msg, { env: { ...ENV, RESEND_FROM: 'HE <notify@highenergy.app>', RESEND_REPLY_TO: 'me@highenergy.app' }, log,
    fetch: async (url, init) => { seen = { url, init, body: JSON.parse(init.body) }; return Response.json({ id: 'em_1' }, { status: 200 }) } })
  assert.deepEqual(r, { ok: true, status: 200, id: 'em_1' })
  assert.equal(seen.url, 'https://api.resend.com/emails'); assert.equal(seen.init.method, 'POST')
  assert.equal(seen.init.headers.Authorization, 'Bearer re_secretkey123'); assert.equal(seen.init.headers['Idempotency-Key'], 'k/1')
  assert.deepEqual(seen.body, { from: 'HE <notify@highenergy.app>', to: ['admin@x.com'], subject: 'Hello', html: '<b>hi</b>', text: 'hi', reply_to: 'me@highenergy.app' })
}
// ── failures never throw; 429/5xx are retryable, other 4xx are not; the key never reaches the logs ──
{
  const mk = (status, body) => async () => Response.json(body, { status })
  const r429 = await sendEmail(msg, { env: ENV, fetch: mk(429, { message: 'slow down' }), log })
  assert.equal(r429.ok, false); assert.equal(r429.retryable, true); assert.match(r429.error, /^resend 429: slow down/)
  const r500 = await sendEmail(msg, { env: ENV, fetch: mk(500, { message: 'oops' }), log }); assert.equal(r500.retryable, true)
  const r403 = await sendEmail(msg, { env: ENV, fetch: mk(403, { name: 'validation_error', message: 'The highenergy.app domain is not verified. key re_secretkey123' }), log })
  assert.equal(r403.retryable, false); assert.match(r403.error, /domain is not verified/); assert.ok(!r403.error.includes('re_secretkey123'), 'key scrubbed from the error')
  const rNet = await sendEmail(msg, { env: ENV, fetch: async () => { throw new Error('socket hang up re_secretkey123') }, log })
  assert.equal(rNet.ok, false); assert.equal(rNet.retryable, true); assert.ok(!rNet.error.includes('re_secretkey123'))
  const rBadLog = await sendEmail(msg, { env: ENV, fetch: mk(200, { id: 'x' }), log: () => { throw new Error('log broke') } })
  assert.equal(rBadLog.ok, false, 'a throwing logger is caught too (the call still never throws)')
}
// ── headers pass through (List-Unsubscribe) ──
{
  let sentBody = null
  await sendEmail({ ...msg, headers: { 'List-Unsubscribe': '<https://x.test/u>' } }, { env: ENV, fetch: async (u, i) => { sentBody = JSON.parse(i.body); return Response.json({ id: 'x' }) }, log })
  assert.deepEqual(sentBody.headers, { 'List-Unsubscribe': '<https://x.test/u>' })
}
// ── batch: order kept, a rejected one does not sink the rest, nothing leaves without a key, never throws ──
{
  const m = (to) => ({ to, subject: 'S', html: '<p>x</p>', headers: { 'List-Unsubscribe': '<https://x.test/u>' } })
  assert.equal((await sendBatch([m('a@x.com')], { env: {}, fetch: async () => { throw new Error('no network') }, log })).skipped, 'no_resend_key')
  let call = null
  const ok = await sendBatch([m('a@x.com'), m('b@x.com')], { env: ENV, idempotencyKey: 'k', log, fetch: async (u, i) => { call = { u, i, body: JSON.parse(i.body) }; return Response.json({ data: [{ id: 'one' }, { id: 'two' }] }) } })
  assert.match(call.u, /\/emails\/batch$/); assert.equal(call.i.headers['x-batch-validation'], 'permissive'); assert.equal(call.i.headers['Idempotency-Key'], 'k')
  assert.deepEqual(ok.results, [{ ok: true, id: 'one' }, { ok: true, id: 'two' }]); assert.deepEqual(call.body[1].headers, { 'List-Unsubscribe': '<https://x.test/u>' })
  const mixed = await sendBatch([m('a@x.com'), m('not-an-address'), m('c@x.com')], { env: ENV, log, fetch: async (u, i) => Response.json({ data: [{ id: 'one' }], errors: [{ index: 1, message: 'bounced before' }] }) })
  assert.deepEqual(mixed.results.map((r) => r.ok), [true, false, false]); assert.equal(mixed.results[1].retryable, false); assert.equal(mixed.results[2].error, 'bounced before')
  const limited = await sendBatch([m('a@x.com')], { env: ENV, log, fetch: async () => Response.json({ message: 'slow down re_secretkey123' }, { status: 429 }) })
  assert.equal(limited.results[0].retryable, true); assert.ok(!JSON.stringify(limited).includes('re_secretkey123'))
  const boom = await sendBatch([m('a@x.com')], { env: ENV, log, fetch: async () => { throw new Error('socket') } }); assert.equal(boom.results[0].retryable, true)
  assert.deepEqual((await sendBatch([], { env: ENV, log })).results, [])
}
assert.ok(!logs.join('\n').includes('re_secretkey123'), 'the API key is never logged')
assert.ok(!logs.join('\n').includes('admin@x.com'), 'recipient addresses are never logged')
console.log('api/_lib/email: ok')
