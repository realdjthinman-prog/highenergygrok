// E-mail reminders + marketing (api/_lib/emailMarketing.js) driven through the real handler api/rsvp/[action].js with a fake network:
// no database, no Resend, nothing sent. The rules the user set are asserted here: nothing sends without a press of Send / the reminders switch,
// a test goes only to the admin's own address, every marketing e-mail carries the one-click unsubscribe, no address -> no marketing send.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import handler from '../rsvp/[action].js'
import { cleanFilter, verifySvix } from './emailMarketing.js'

const SVC = 'service-role-secret-key-xyz'
const ADMIN = 'admin-jwt', MEMBER = 'member-jwt', PHONE = 'phone-jwt'
const ID = { [ADMIN]: '00000000-0000-4000-a000-000000000013', [MEMBER]: '00000000-0000-4000-a000-000000000014', [PHONE]: '00000000-0000-4000-a000-000000000015' }
const ACCT = { [ADMIN]: { email: 'boss@highenergy.test' }, [MEMBER]: { email: 'Ada@Example.com' }, [PHONE]: { email: '', user_metadata: { contact_email: 'phone@example.com' } } }
const EV = 'eeeeeeee-0000-4000-8000-000000000001', CAMP = 'cccccccc-0000-4000-8000-000000000001'
const T1 = '11111111-1111-4111-8111-111111111111', T2 = '22222222-2222-4222-8222-222222222222'
const EVENT = { id: EV, title: 'Afro Plus Dancehall', flyer_url: 'https://cdn.example/f.jpg', venue: 'Club Test', venue_address: '1 Main St, Detroit', event_date: '2027-01-07', start_time: '21:00:00', end_time: '02:00:00', event_tz: 'America/Detroit', rsvp_enabled: true, sell_tickets: false }
const NOW = Date.parse('2027-01-06T20:00:00Z')

function world(rpcs = {}, { resend = null } = {}) {
  const calls = [], sent = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return ID[auth] ? Response.json({ id: ID[auth], ...ACCT[auth] }) : new Response('{}', { status: 401 })
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.push({ fn, body, auth })
      if (fn === 'he_is_admin') return Response.json(auth === ADMIN)
      if (auth !== SVC) return Response.json({ message: 'permission denied' }, { status: 401 })
      const h = rpcs[fn]; if (!h) return Response.json({ message: 'no rpc ' + fn }, { status: 404 })
      const out = await h(body)
      return out instanceof Response ? out : Response.json(out)
    }
    if (u.hostname === 'api.resend.com') {
      const body = JSON.parse(init.body); sent.push({ path: u.pathname, body, headers: init.headers })
      if (resend) return resend(u.pathname, body)
      return u.pathname.endsWith('/batch') ? Response.json({ data: body.map((_, i) => ({ id: 'rid_' + sent.length + '_' + i })) }) : Response.json({ id: 'rid_single' })
    }
    throw new Error('unexpected fetch ' + url)
  }
  return { fetch, calls, sent }
}
const req = (method, action, { token, body, query = '', headers = {} } = {}) => ({ method, url: '/api/rsvp/' + action + query, query: { action }, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } })
const logs = []
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, RESEND_API_KEY: 're_test_key', CRON_SECRET: 'cron-secret', RESEND_WEBHOOK_SECRET: 'whsec_' + Buffer.from('webhook-key').toString('base64') }
async function call(w, method, action, opts, env = ENV) { const r = res(); await handler(req(method, action, opts), r, { env, fetch: w.fetch, log: (o) => logs.push(o), now: () => NOW }); return r }
const base = { email_event_public: () => EVENT, email_config_get: () => ({ reminders_enabled: false, reminder_lead_hours: 24, mailing_address: '1 Main St, Detroit, MI 48201' }) }

// ── the filter is cleaned ──
assert.deepEqual(cleanFilter({ mode: 'weird', event_ids: [EV, 'nope', 5], series_ids: ['grp-1', ''], exclude_rsvped: false }), { mode: 'past', event_ids: [EV], series_ids: ['grp-1'], exclude_rsvped: false })
assert.equal(cleanFilter(null).exclude_rsvped, true, 'people already RSVP’d are left out unless the admin says otherwise')
assert.equal(cleanFilter({ mode: 'everyone' }).mode, 'everyone')

// ── consent: never defaults on, own address vs typed, a missing database never breaks the booking ──
{
  let w = world({ email_consent_set: (b) => ({ ok: true, marketing_opt_in: b.p_opt_in }) })
  let r = await call(w, 'POST', 'email-consent', { token: MEMBER, body: { opt_in: true, source: 'rsvp' } })
  assert.equal(r.statusCode, 200); assert.equal(r.json().marketing_opt_in, true)
  assert.deepEqual(w.calls.find(c => c.fn === 'email_consent_set').body, { p_user_id: ID[MEMBER], p_email: 'ada@example.com', p_opt_in: true, p_source: 'rsvp', p_own: true }, 'the account’s own address, lower-cased')
  r = await call(w, 'POST', 'email-consent', { token: MEMBER, body: { opt_in: true, source: 'checkout', email: 'Friend@Example.com' } })
  assert.equal(w.calls.at(-1).body.p_own, false, 'a typed address that is not the account’s is not "own"'); assert.equal(w.calls.at(-1).body.p_email, 'friend@example.com')
  r = await call(w, 'POST', 'email-consent', { token: MEMBER, body: { source: 'evil', opt_in: 'yes' } })
  assert.equal(w.calls.at(-1).body.p_opt_in, false, 'only a real true opts in'); assert.equal(w.calls.at(-1).body.p_source, 'other')
  r = await call(w, 'POST', 'email-consent', { token: PHONE, body: { opt_in: true, source: 'signup' } })
  assert.equal(w.calls.at(-1).body.p_email, 'phone@example.com', 'a phone-only account uses its contact_email'); assert.equal(w.calls.at(-1).body.p_own, true)
  r = await call(w, 'POST', 'email-consent', { body: { opt_in: true } }); assert.equal(r.statusCode, 401)
  r = await call(w, 'GET', 'email-consent', { token: MEMBER }); assert.equal(r.statusCode, 405)
  w = world({ email_consent_set: () => ({ ok: false, marketing_opt_in: false, blocked: 'suppressed' }) })
  r = await call(w, 'POST', 'email-consent', { token: MEMBER, body: { opt_in: true } }); assert.equal(r.json().blocked, 'suppressed'); assert.equal(r.json().ok, false)
  w = world({})   // SQL not applied: PostgREST 404 -> 200 with not_ready, never an error the booking would see
  r = await call(w, 'POST', 'email-consent', { token: MEMBER, body: { opt_in: true } }); assert.equal(r.statusCode, 200); assert.equal(r.json().not_ready, true)
  w = world({ email_consent_mine: () => ({ opt_in: true, unsubscribed: false, suppressed: false }) })
  r = await call(w, 'GET', 'email-consent-mine', { token: MEMBER }); assert.deepEqual(r.json(), { opt_in: true, unsubscribed: false, suppressed: false, email: 'ada@example.com' })
}

// ── one-click unsubscribe: POST works with no sign-in and no JSON body; GET only redirects (a mail scanner opening the link must not unsubscribe) ──
{
  const w = world({ email_unsubscribe: (b) => b.p_token === T1 })
  let r = await call(w, 'POST', 'email-unsub', { query: '?t=' + T1, body: undefined }); assert.equal(r.statusCode, 200); assert.equal(r.json().ok, true)
  r = await call(w, 'GET', 'email-unsub', { query: '?t=' + T1 }); assert.equal(r.statusCode, 302); assert.equal(r.headers.location, 'https://highenergy.app/email/unsubscribe?t=' + T1)
  assert.equal(w.calls.filter(c => c.fn === 'email_unsubscribe').length, 1, 'GET did not unsubscribe')
  r = await call(w, 'POST', 'email-unsub', { query: '?t=' + T2 }); assert.equal(r.statusCode, 404)
  r = await call(w, 'POST', 'email-unsub', { query: '?t=junk' }); assert.equal(r.statusCode, 400)
}

// ── .ics ──
{
  const w = world(base)
  const r = await call(w, 'GET', 'email-ics', { query: '?event_id=' + EV })
  assert.equal(r.statusCode, 200); assert.match(r.headers['content-type'], /^text\/calendar/); assert.match(r.body, /BEGIN:VCALENDAR/); assert.match(r.body, /SUMMARY:Afro Plus Dancehall/); assert.match(r.body, /DTSTART:20270107T210000/)
  assert.equal((await call(world({ email_event_public: () => null }), 'GET', 'email-ics', { query: '?event_id=' + EV })).statusCode, 404)
}

// ── admin only ──
for (const [m, a] of [['GET', 'email-settings'], ['GET', 'email-options'], ['POST', 'email-audience'], ['POST', 'email-preview'], ['POST', 'email-test'], ['POST', 'email-send'], ['POST', 'email-drain'], ['GET', 'email-campaigns']]) {
  const w = world(base)
  assert.equal((await call(w, m, a, { token: MEMBER, body: m === 'POST' ? {} : undefined })).statusCode, 403, a + ' refuses a non-admin')
  assert.equal((await call(w, m, a, { body: m === 'POST' ? {} : undefined })).statusCode, 401, a + ' refuses a signed-out caller')
}

// ── settings: reminders cannot be switched on without Resend + the cron secret ──
{
  const w = world({ ...base, email_config_set: () => ({}), email_audience_count: () => ({ count: 3 }), email_reminder_stats: () => ({ sent: 0 }) })
  let r = await call(w, 'POST', 'email-settings', { token: ADMIN, body: { reminders_enabled: true } }, { SUPABASE_SERVICE_ROLE_KEY: SVC })
  assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'not_configured')
  r = await call(w, 'POST', 'email-settings', { token: ADMIN, body: { reminders_enabled: true, reminder_lead_hours: 99 } }); assert.equal(r.statusCode, 400)
  r = await call(w, 'POST', 'email-settings', { token: ADMIN, body: { reminders_enabled: true, mailing_address: ' 1 Main St ' } }); assert.equal(r.statusCode, 200)
  assert.deepEqual(w.calls.find(c => c.fn === 'email_config_set').body, { p_user_id: ID[ADMIN], p_reminders: true, p_lead: null, p_address: '1 Main St' })
  assert.deepEqual(r.json().env, { resend: true, cron: true, webhook: true, from: 'High Energy Events <notify@highenergy.app>', reply_to: null }); assert.ok(!JSON.stringify(r.json()).includes('re_test_key'), 'no secret in the answer')
  r = await call(w, 'GET', 'email-settings', { token: ADMIN }); assert.equal(w.calls.filter(c => c.fn === 'email_config_set').length, 1, 'a GET changes nothing')
}

// ── preview: the marketing e-mail has the unsubscribe link, the address (or its placeholder), the flyer, the utm-tagged button ──
{
  const w = world({ ...base, email_audience_count: () => ({ count: 7 }) })
  let r = await call(w, 'POST', 'email-preview', { token: ADMIN, body: { event_id: EV, subject: 'Back again', message: 'See you <b>there</b>', filter: { mode: 'past', event_ids: [EV] } } })
  const p = r.json()
  assert.equal(p.count, 7); assert.equal(p.has_address, true); assert.match(p.subject, /Back again/)
  assert.match(p.html, /utm_source=email/); assert.match(p.html, /Unsubscribe/); assert.match(p.html, /1 Main St, Detroit, MI 48201/); assert.match(p.html, /cdn\.example\/f\.jpg/)
  assert.ok(!p.html.includes('<b>there</b>'), 'the admin’s words are escaped'); assert.match(p.html, /&lt;b&gt;there&lt;\/b&gt;/)
  const noAddr = world({ ...base, email_config_get: () => ({ mailing_address: '' }), email_audience_count: () => ({ count: 1 }) })
  r = await call(noAddr, 'POST', 'email-preview', { token: ADMIN, body: { event_id: EV, subject: 'x' } }); assert.equal(r.json().has_address, false); assert.match(r.json().html, /Your mailing address/)
  r = await call(w, 'POST', 'email-preview', { token: ADMIN, body: { event_id: EV, kind: 'reminder' } }); assert.match(r.json().subject, /Reminder: Afro Plus Dancehall is tomorrow/); assert.match(r.json().html, /Open my ticket/)
  assert.equal(w.sent.length, 0, 'previewing sends nothing')
}

// ── test send: ONLY to the admin's own account address ──
{
  const w = world({ ...base, email_log_test: () => null })
  const r = await call(w, 'POST', 'email-test', { token: ADMIN, body: { event_id: EV, subject: 'Hi', message: 'm', to: 'guest@example.com', email: 'guest@example.com' } })
  assert.equal(r.statusCode, 200); assert.equal(r.json().sent_to, 'boss@highenergy.test')
  assert.equal(w.sent.length, 1); assert.equal(w.sent[0].path, '/emails'); assert.deepEqual(w.sent[0].body.to, ['boss@highenergy.test']); assert.match(w.sent[0].body.subject, /^\[TEST\] /)
  assert.ok(!w.sent[0].body.headers, 'a test carries no List-Unsubscribe (it has no real token)')
  const none = await call(world(base), 'POST', 'email-test', { token: ADMIN, body: { event_id: EV, subject: 'Hi' } }, { SUPABASE_SERVICE_ROLE_KEY: SVC }); assert.equal(none.statusCode, 503)
}

// ── Send: count check, address check, batch with per-person unsubscribe headers, per-recipient outcome ──
{
  const items = [{ id: 1, email: 'a@example.com', name: 'A', unsub_token: T1 }, { id: 2, email: 'b@example.com', name: 'B', unsub_token: T2 }]
  const finish = []
  const rpcs = { ...base, email_audience_count: () => ({ count: 2 }), email_campaign_start: () => ({ campaign_id: CAMP, queued: 2 }),
    email_campaign_claim: () => ({ campaign: { id: CAMP, name: 'Jan', subject: 'Back again', message: 'hello', event_id: EV, status: 'sending' }, items, remaining: 2 }),
    email_send_finish: (b) => { finish.push(b); return null } }
  const body = { event_id: EV, subject: 'Back again', message: 'hello', filter: { mode: 'past', event_ids: [EV] }, expected_count: 2 }
  let w = world(rpcs)
  let r = await call(w, 'POST', 'email-send', { token: ADMIN, body })
  assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().sent, 2); assert.equal(r.json().remaining, 0); assert.equal(r.json().status, 'sent')
  assert.equal(w.sent.length, 1); assert.equal(w.sent[0].path, '/emails/batch'); assert.equal(w.sent[0].body.length, 2)
  assert.equal(w.sent[0].body[0].headers['List-Unsubscribe'], '<https://highenergy.app/api/rsvp/email-unsub?t=' + T1 + '>', 'each recipient has their own one-click link')
  assert.equal(w.sent[0].body[1].headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click'); assert.match(w.sent[0].body[1].html, new RegExp('email/unsubscribe\\?t=' + T2))
  assert.deepEqual(w.sent[0].body.map(m => m.to), [['a@example.com'], ['b@example.com']]); assert.equal(w.sent[0].headers['x-batch-validation'], 'permissive')
  assert.deepEqual(finish.map(f => [f.p_id, f.p_ok]), [[1, true], [2, true]]); assert.ok(finish.every(f => /^rid_/.test(f.p_provider_id)))
  assert.ok(!JSON.stringify(logs).includes('a@example.com'), 'addresses are never logged')
  // the audience moved since the page showed it: nothing is queued or sent
  w = world({ ...rpcs, email_audience_count: () => ({ count: 5 }) })
  r = await call(w, 'POST', 'email-send', { token: ADMIN, body }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'count_changed'); assert.equal(r.json().count, 5)
  assert.equal(w.sent.length, 0); assert.ok(!w.calls.some(c => c.fn === 'email_campaign_start'))
  r = await call(w, 'POST', 'email-send', { token: ADMIN, body: { ...body, expected_count: undefined } }); assert.equal(r.statusCode, 409, 'no count shown = no send')
  // no Resend key / no subject
  w = world(rpcs); r = await call(w, 'POST', 'email-send', { token: ADMIN, body }, { SUPABASE_SERVICE_ROLE_KEY: SVC }); assert.equal(r.statusCode, 503); assert.ok(!w.calls.some(c => c.fn === 'email_campaign_start'))
  r = await call(world(rpcs), 'POST', 'email-send', { token: ADMIN, body: { ...body, subject: '  ' } }); assert.equal(r.statusCode, 400)
  // no mailing address: the database refuses at start, and a drain refuses before it claims anyone
  w = world({ ...rpcs, email_config_get: () => ({ mailing_address: '' }), email_campaign_start: () => Response.json({ message: 'no_address: Add the mailing address before sending marketing e-mail' }, { status: 400 }) })
  r = await call(w, 'POST', 'email-send', { token: ADMIN, body }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'no_address'); assert.equal(w.sent.length, 0)
  r = await call(w, 'POST', 'email-drain', { token: ADMIN, body: { campaign_id: CAMP } }); assert.equal(r.statusCode, 409); assert.ok(!w.calls.some(c => c.fn === 'email_campaign_claim'), 'nobody is claimed without an address')
  // Resend rate-limits: the rows go back to the queue (retry), nothing is marked failed
  finish.length = 0
  w = world(rpcs, { resend: () => Response.json({ message: 'rate limit' }, { status: 429 }) })
  r = await call(w, 'POST', 'email-send', { token: ADMIN, body }); assert.equal(r.json().sent, 0); assert.equal(r.json().retry, 2); assert.equal(r.json().remaining, 2)
  assert.ok(finish.every(f => f.p_ok === false && f.p_retry === true))
  // one address rejected, the other accepted
  finish.length = 0
  w = world(rpcs, { resend: () => Response.json({ data: [{ id: 'rid_ok' }], errors: [{ index: 1, message: 'invalid recipient' }] }) })
  r = await call(w, 'POST', 'email-send', { token: ADMIN, body }); assert.equal(r.json().sent, 1); assert.equal(r.json().failed, 1)
  assert.deepEqual(finish.map(f => [f.p_id, f.p_ok, f.p_retry]), [[1, true, false], [2, false, false]])
  // the event went private between Send and the first batch: those rows fail for good, nothing is sent
  finish.length = 0
  let evCalls = 0
  w = world({ ...rpcs, email_event_public: () => (evCalls++ === 0 ? EVENT : null) })
  r = await call(w, 'POST', 'email-send', { token: ADMIN, body }); assert.equal(r.json().failed, 2); assert.equal(w.sent.length, 0)
  assert.deepEqual(finish.map(f => [f.p_id, f.p_ok, f.p_retry]), [[1, false, false], [2, false, false]])
}

// ── daily reminders (cron) ──
{
  const items = [{ id: 11, email: 'a@example.com', name: 'Ada Lovelace', ticket_path: '/ticket/' + 'a'.repeat(32), event: EVENT }]
  const finish = []
  let claimed = 0
  const rpcs = { ...base, email_config_get: () => ({ reminders_enabled: true, reminder_lead_hours: 24, mailing_address: '1 Main St' }), email_campaigns_list: () => [],
    email_reminder_claim: () => ({ enabled: true, items: claimed++ ? [] : items, remaining: 1 }), email_send_finish: (b) => { finish.push(b); return null } }
  let w = world(rpcs)
  let r = await call(w, 'GET', 'email-reminders', {}); assert.equal(r.statusCode, 401)
  r = await call(w, 'GET', 'email-reminders', { headers: { authorization: 'Bearer wrong' } }); assert.equal(r.statusCode, 401)
  assert.equal(w.sent.length, 0)
  r = await call(w, 'GET', 'email-reminders', { headers: { authorization: 'Bearer cron-secret' } })
  assert.equal(r.statusCode, 200, r.body); assert.deepEqual(r.json().reminders, { enabled: true, sent: 1, failed: 0, retry: 0 })
  assert.equal(w.sent.length, 1); assert.equal(w.sent[0].body[0].to[0], 'a@example.com'); assert.match(w.sent[0].body[0].subject, /^Reminder: Afro Plus Dancehall is tomorrow$/)
  assert.ok(!w.sent[0].body[0].headers, 'a reminder about your own booking has no marketing unsubscribe header')
  assert.match(w.sent[0].body[0].html, /\/ticket\/a{32}/); assert.match(w.sent[0].body[0].html, /Add to Google Calendar/); assert.match(w.sent[0].body[0].html, /email-ics\?event_id=/)
  assert.deepEqual(finish.map(f => [f.p_id, f.p_ok]), [[11, true]])
  // OFF by default: nothing is claimed, nothing is sent
  claimed = 0; finish.length = 0
  w = world({ ...rpcs, email_config_get: () => ({ reminders_enabled: false }) })
  r = await call(w, 'GET', 'email-reminders', { headers: { authorization: 'Bearer cron-secret' } }); assert.deepEqual(r.json().reminders, { enabled: false })
  assert.equal(w.sent.length, 0); assert.ok(!w.calls.some(c => c.fn === 'email_reminder_claim'))
  // on in the database but no Resend key: skipped, nothing claimed (so nothing is marked as sent)
  w = world(rpcs); r = await call(w, 'GET', 'email-reminders', { headers: { authorization: 'Bearer cron-secret' } }, { SUPABASE_SERVICE_ROLE_KEY: SVC, CRON_SECRET: 'cron-secret' })
  assert.equal(r.json().reminders.skipped, 'no_resend_key'); assert.ok(!w.calls.some(c => c.fn === 'email_reminder_claim'))
  // an unfinished campaign (page closed before the last batch) is finished by the cron; only campaigns an admin already sent
  claimed = 0
  const camp = { campaign: { id: CAMP, name: 'Jan', subject: 'S', message: '', event_id: EV, status: 'sending' }, items: [{ id: 5, email: 'z@example.com', name: null, unsub_token: T1 }], remaining: 1 }
  w = world({ ...rpcs, email_campaigns_list: () => [{ id: CAMP, status: 'sending' }, { id: T2, status: 'sent' }], email_campaign_claim: () => camp })
  r = await call(w, 'GET', 'email-reminders', { headers: { authorization: 'Bearer cron-secret' } })
  assert.equal(r.json().campaigns.length, 1); assert.equal(r.json().campaigns[0].sent, 1)
}

// ── Resend webhook: bounces and complaints suppress; a transient bounce does not; the signature is checked ──
{
  const sign = (id, ts, raw, secret = ENV.RESEND_WEBHOOK_SECRET) => 'v1,' + createHmac('sha256', Buffer.from(secret.replace('whsec_', ''), 'base64')).update(id + '.' + ts + '.' + raw).digest('base64')
  const hook = async (payload, { good = true } = {}) => {
    const w = world({ email_provider_event: () => true })
    const raw = JSON.stringify(payload), ts = String(Math.floor(NOW / 1000)), r = res()
    const rq = { method: 'POST', url: '/api/rsvp/email-webhook', query: { action: 'email-webhook' }, headers: { 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': good ? sign('msg_1', ts, raw) : 'v1,AAAA' }, rawBody: Buffer.from(raw) }
    await handler(rq, r, { env: ENV, fetch: w.fetch, log: () => {}, now: () => NOW })
    return { r, w }
  }
  let o = await hook({ type: 'email.bounced', data: { email_id: 'rid_9', bounce: { type: 'Permanent' } } })
  assert.equal(o.r.statusCode, 200); assert.deepEqual(o.w.calls.find(c => c.fn === 'email_provider_event').body, { p_provider_id: 'rid_9', p_status: 'bounced' })
  o = await hook({ type: 'email.complained', data: { email_id: 'rid_8' } }); assert.equal(o.w.calls.find(c => c.fn === 'email_provider_event').body.p_status, 'complained')
  o = await hook({ type: 'email.delivered', data: { email_id: 'rid_7' } }); assert.equal(o.w.calls.find(c => c.fn === 'email_provider_event').body.p_status, 'delivered')
  o = await hook({ type: 'email.bounced', data: { email_id: 'rid_6', bounce: { type: 'Transient' } } }); assert.equal(o.r.json().ignored !== undefined, true, 'a soft bounce does not suppress'); assert.ok(!o.w.calls.some(c => c.fn === 'email_provider_event'))
  o = await hook({ type: 'email.opened', data: {} }); assert.equal(o.r.statusCode, 200); assert.ok(!o.w.calls.length)
  o = await hook({ type: 'email.bounced', data: { email_id: 'rid_5' } }, { good: false }); assert.equal(o.r.statusCode, 401); assert.ok(!o.w.calls.length)
  const raw = '{}'; const ts = '1000'
  assert.equal(verifySvix({ id: 'm', timestamp: ts, signature: sign('m', ts, raw), secret: ENV.RESEND_WEBHOOK_SECRET, raw, now: 1000 * 1000 }), true)
  assert.equal(verifySvix({ id: 'm', timestamp: ts, signature: sign('m', ts, raw), secret: ENV.RESEND_WEBHOOK_SECRET, raw, now: 1000 * 1000 + 10 * 60 * 1000 }), false, 'a replay older than 5 minutes is refused')
  assert.equal(verifySvix({ id: 'm', timestamp: ts, signature: 'v1,x ' + sign('m', ts, raw), secret: ENV.RESEND_WEBHOOK_SECRET, raw, now: 1000 * 1000 }), true, 'any one of several signatures may match')
  const w = world({}); const rr = await call(w, 'POST', 'email-webhook', { body: {} }, { SUPABASE_SERVICE_ROLE_KEY: SVC }); assert.equal(rr.statusCode, 503)
}
console.log('email marketing actions: ok')
