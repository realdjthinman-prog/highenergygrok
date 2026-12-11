import assert from 'node:assert/strict'
import { buildNotifyEmail, drainSocialNotify, detroitTime } from './socialNotify.js'

const card = (i, o = {}) => ({ id: `e${i}`, title: `Night ${i}`, event_date: `2026-12-1${i}`, start_time: '21:00', venue: 'Club Alpha', city: 'Detroit', flyer_url: '/f.jpg', entertainers: [], promoters: [], ticket_pricing_tiers: null, ticket_price_raw: null, ...o })
const item = (o = {}) => ({ id: 7, kind: 'scheduled', attempt: 1, set: { id: 's1', name: 'Friday & <Saturday>', status: 'scheduled', platforms: ['facebook', 'instagram'], scheduled_for: '2026-12-12T02:30:00Z', caption: null, include_hashtags: false },
  events: [card(1), card(2)], created_by_email: 'boss@example.test', targets: ['facebook: Brand Page', 'instagram: @brand'], admin_emails: ['admin@example.test'], ...o })

// ── time in Detroit ──
assert.equal(detroitTime('2026-12-12T02:30:00Z'), 'Fri, Dec 11, 9:30 PM EST', 'UTC instant shown in Detroit time')
assert.equal(detroitTime('2026-07-04T01:00:00Z'), 'Fri, Jul 3, 9:00 PM EDT', 'daylight time')
assert.equal(detroitTime('nope'), null); assert.equal(detroitTime(null), null)

// ── scheduled mail ──
{
  const m = buildNotifyEmail(item(), { origin: 'https://highenergy.app', now: Date.parse('2026-12-10T12:00:00Z') })
  assert.equal(m.subject, 'Post scheduled for Fri, Dec 11, 9:30 PM EST: Friday & <Saturday>')
  assert.match(m.text, /Scheduled for: Fri, Dec 11, 9:30 PM EST/); assert.match(m.text, /Platforms: Facebook, Instagram/)
  assert.match(m.text, /Accounts: facebook: Brand Page, instagram: @brand/); assert.match(m.text, /Scheduled by: boss@example\.test/)
  assert.match(m.text, /2 events:/); assert.match(m.text, /- Fri, Dec 11 · Night 1 @ Club Alpha/)
  assert.match(m.text, /Caption:\n.*Night 1/s, 'auto caption is built from the cards')
  assert.match(m.text, /Open the social admin: https:\/\/highenergy\.app\/admin\/social/)
  assert.match(m.html, /href="https:\/\/highenergy\.app\/admin\/social"/)
  assert.ok(m.html.includes('Friday &amp; &lt;Saturday&gt;') && !m.html.includes('<Saturday>'), 'html-escaped')
}
// custom caption override is used and trimmed to a snippet
{
  const long = 'x'.repeat(400)
  const m = buildNotifyEmail(item({ set: { ...item().set, caption: long } }))
  const cap = m.text.split('Caption:\n')[1].split('\n')[0]
  assert.equal(cap.length, 281); assert.ok(cap.endsWith('…'))
}
// no targets / no creator / post-now wording / custom origin
{
  const m = buildNotifyEmail(item({ targets: [], created_by_email: null, set: { ...item().set, scheduled_for: '2026-12-10T12:00:30Z' } }), { origin: 'https://site.test/', now: Date.parse('2026-12-10T12:00:00Z') })
  assert.match(m.text, /Accounts: The default Page/); assert.match(m.text, /Scheduled by: An admin/); assert.match(m.text, /posts on the next run/)
  assert.match(m.text, /https:\/\/site\.test\/admin\/social$/)
}
// many events are listed in part
{
  const m = buildNotifyEmail(item({ events: Array.from({ length: 12 }, (_, i) => card(i % 9 + 1, { id: `x${i}` })) }))
  assert.match(m.text, /12 events:/); assert.match(m.text, /…and 2 more/)
}
// ── roundup draft mail ──
{
  const m = buildNotifyEmail(item({ kind: 'roundup_draft', created_by_email: null, set: { id: 's2', name: 'This weekend, Dec 10', status: 'draft', platforms: [], scheduled_for: null, weekend_start: '2026-12-10' } }))
  assert.equal(m.subject, 'Weekend roundup ready to approve: This weekend, Dec 10')
  assert.match(m.text, /Weekend: Thu, Dec 10 – Sun, Dec 13/); assert.match(m.text, /nothing posts until you approve/i); assert.match(m.text, /Review and approve:/)
}

// ── drain ──
const ENV = { RESEND_API_KEY: 're_k' }
function world(items, { resend = [200], rpcFail = false } = {}) {
  const calls = { rpc: [], mail: [] }
  const svc = async (fn, body) => { calls.rpc.push({ fn, body }); if (rpcFail && fn === 'social_notify_claim') throw new Error('social_notify_claim failed (404)'); return fn === 'social_notify_claim' ? items : { ok: true } }
  const fetch = async (url, init) => { const b = JSON.parse(init.body); calls.mail.push({ url, to: b.to, subject: b.subject, key: init.headers['Idempotency-Key'] }); const st = resend[Math.min(calls.mail.length - 1, resend.length - 1)]; return Response.json(st === 200 ? { id: 'm' } : { message: 'x' }, { status: st }) }
  return { svc, fetch, calls }
}
const run = (w, env = ENV, extra = {}) => drainSocialNotify({ svc: w.svc, env, fetch: w.fetch, origin: 'https://highenergy.app', log: () => {}, ...extra })
{ // no key: nothing is claimed (rows stay queued)
  const w = world([item()]); const r = await run(w, {})
  assert.equal(r.skipped, 'no_resend_key'); assert.equal(w.calls.rpc.length, 0); assert.equal(w.calls.mail.length, 0)
}
{ // sends to the DB admins, records success
  const w = world([item(), item({ id: 8, kind: 'roundup_draft', set: { id: 's2', name: 'R', platforms: [], scheduled_for: null, weekend_start: '2026-12-10' } })]); const r = await run(w)
  assert.deepEqual(r, { claimed: 2, sent: 2, failed: 0 })
  assert.deepEqual(w.calls.mail.map(m => m.to), [['admin@example.test'], ['admin@example.test']]); assert.equal(w.calls.mail[0].key, 'social-notify/7/1')
  assert.deepEqual(w.calls.rpc.filter(c => c.fn === 'social_notify_finish').map(c => c.body), [{ p_id: 7, p_ok: true, p_error: null }, { p_id: 8, p_ok: true, p_error: null }])
}
{ // ADMIN_NOTIFY_EMAILS overrides the database list
  const w = world([item()]); await run(w, { ...ENV, ADMIN_NOTIFY_EMAILS: 'dj@example.test, other@example.test' })
  assert.deepEqual(w.calls.mail[0].to, ['dj@example.test', 'other@example.test'])
}
{ // Resend failure is recorded for retry; one bad mail does not stop the next
  const w = world([item(), item({ id: 9 })], { resend: [500, 200] }); const r = await run(w)
  assert.deepEqual(r, { claimed: 2, sent: 1, failed: 1 })
  const fin = w.calls.rpc.filter(c => c.fn === 'social_notify_finish').map(c => c.body)
  assert.equal(fin[0].p_ok, false); assert.match(fin[0].p_error, /^resend 500/); assert.equal(fin[1].p_ok, true)
}
{ // nobody to mail: recorded, no request
  const w = world([item({ admin_emails: [] })]); const r = await run(w)
  assert.equal(r.failed, 1); assert.equal(r.no_recipients, 1); assert.equal(w.calls.mail.length, 0)
  assert.match(w.calls.rpc.find(c => c.fn === 'social_notify_finish').body.p_error, /no admin e-mail/)
}
{ // RPC not deployed yet / not configured: a quiet skip, never a throw
  const r = await run(world([], { rpcFail: true })); assert.equal(r.skipped, 'rpc_unavailable')
  assert.equal((await drainSocialNotify({ svc: null, env: ENV, fetch, origin: 'x' })).skipped, 'no_service_key')
}
{ // an item that cannot render does not throw and is recorded
  const w = world([{ id: 3, kind: 'scheduled', set: null, events: null, admin_emails: ['a@example.test'] }]); const r = await run(w)
  assert.equal(r.claimed, 1); assert.equal(w.calls.rpc.filter(c => c.fn === 'social_notify_finish').length, 1)
}
console.log('api/_lib/socialNotify: ok')
