import assert from 'node:assert/strict'
import handler from '../social/[action].js'
import { sealToken, sealConnectionToken, openToken, openConnectionTokens } from './socialImport.js'
import { tokenFor, resolveTargets } from './socialTargets.js'

const KEY = Buffer.alloc(32, 7).toString('base64')
const SECRET = 'discovery-test-secret-1234567890'
const TOKEN = 'plain-page-token-for-discovery-tests'
const USER_TOKEN = 'long-lived-user-token-for-discovery-tests'
const SCOPES = ['instagram_basic', 'instagram_content_publish', 'pages_read_engagement', 'instagram_manage_insights']
const bundle = (expiresAt = new Date(Date.now() + 86400000).toISOString()) => sealConnectionToken({ platform: 'instagram', token_kind: 'page', token: TOKEN }, { userToken: USER_TOKEN, expiresAt }, KEY, { posting: true })
const ADMIN = 'admin-jwt', MEMBER = 'member-jwt'
const ENV = { SUPABASE_SERVICE_ROLE_KEY: 'service-role-test', META_IMPORT_TOKEN_KEY: KEY, IG_DISCOVERY_SECRET: SECRET, CRON_SECRET: 'cron-secret' }
const target = (o = {}) => ({ connection_id: 'ci', platform: 'instagram', auth_kind: 'facebook_login', account_id: '2001', username: 'brand',
  status: 'active', scopes: SCOPES,
  token_ciphertext: bundle(), enabled: true, owner_is_admin: true, ...o })

const profile = {
  id: '3001', username: 'vdj_wada', name: 'VDJ Wada', followers_count: 100, media_count: 2, private_field: 'hidden',
  media: { paging: { next: 'https://graph.facebook.com/?access_token=' + TOKEN }, data: [
    { id: '1', caption: 'WORLD MUSIC NIGHT', media_type: 'VIDEO', thumbnail_url: 'https://cdn.test/thumb.jpg', permalink: 'https://www.instagram.com/reel/abc/', timestamp: '2026-12-28T12:00:00+0000' },
    { id: '2', media_type: 'CAROUSEL_ALBUM', media_url: 'https://cdn.test/a.jpg', children: { data: [{ media_url: 'https://cdn.test/a.jpg', media_type: 'IMAGE', extra: 'hidden' }] } },
  ] },
}


import { evaluateSources, OWNER_ID } from './sweepHealth.js'
import { readFileSync } from 'node:fs'

const DAY = 86400000
function fixture() {
  const s = {
    now: Date.parse('2027-01-05T16:00:00Z'),
    checked: 'recent', events: true, reviews: false,
    metaError: null, targets: [target({ token_ciphertext: bundle('2030-01-01T00:00:00Z') })],
    xai: 200, xaiBlocked: false, dbError: false, stateError: false, emailFail: false,
    audit: [], emails: [], calls: [], env: {},
  }
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    s.calls.push({ u, init })
    if (u.pathname === '/rest/v1/rpc/social_post_targets_for') return Response.json(s.targets)
    if (u.host === 'graph.facebook.com') return s.metaError
      ? Response.json({ error: s.metaError }, { status: 400 })
      : Response.json({ business_discovery: profile, id: '2001' })
    if (u.host === 'api.x.ai') {
      assert.equal(u.pathname, '/v1/api-key')
      assert.equal(init.method, 'GET')
      return Response.json({ api_key_blocked: s.xaiBlocked, team_blocked: false, api_key_disabled: false }, { status: s.xai })
    }
    if (u.pathname === '/auth/v1/admin/users/' + OWNER_ID) return Response.json({ id: OWNER_ID, email: 'owner@example.com' })
    if (u.host === 'api.resend.com') {
      if (s.emailFail) return Response.json({ message: 'failed' }, { status: 500 })
      s.emails.push(JSON.parse(init.body))
      return Response.json({ id: 'email-' + s.emails.length })
    }
    if (u.pathname === '/rest/v1/admin_audit_log') {
      if (s.stateError) return Response.json({}, { status: 500 })
      if (init.method === 'POST') {
        const row = JSON.parse(init.body)
        s.audit.push({ id: s.audit.length + 1, ...row })
        return new Response(null, { status: 201 })
      }
      const action = u.searchParams.get('action').slice(3)
      return Response.json(s.audit.filter(a => a.action === action).slice(-1))
    }
    if (u.pathname === '/rest/v1/discovery_sources') {
      if (init.method === 'PATCH') return new Response(null, { status: 204 })
      if (s.dbError) return Response.json({}, { status: 500 })
      if (s.checked == null) return Response.json([])
      const value = s.checked === 'recent' ? new Date(s.now - 3 * 3600000).toISOString() : s.checked
      return Response.json([{ last_checked_at: value }])
    }
    if (u.pathname === '/rest/v1/events') {
      assert.equal(u.searchParams.get('source'), 'eq.sweep')
      assert.equal(u.searchParams.get('or'), '(inserted_via.is.null,inserted_via.neq.sweep_backfill)')
      return Response.json(s.events ? [{ id: 'event' }] : [])
    }
    if (u.pathname === '/rest/v1/event_review_queue') return Response.json(s.reviews ? [{ id: 'review' }] : [])
    throw new Error('unexpected request ' + u.host + u.pathname)
  }
  s.call = async (o = {}) => {
    const query = o.query || ''
    const action = o.action || 'sweep-health'
    const auth = Object.hasOwn(o, 'auth') ? o.auth : 'cron-secret'
    const env = { ...ENV, RESEND_API_KEY: 'resend-test-key', XAI_API_KEY: 'xai-test-key', ...s.env }
    const req = { method: o.method || 'GET', url: '/api/social/' + action + (query ? '?' + query : ''), query: { action },
      headers: auth == null ? {} : { authorization: 'Bearer ' + auth } }
    const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b || '' } }
    await handler(req, res, { env, fetch, now: () => s.now, log() {} })
    for (const secret of [TOKEN, USER_TOKEN, SECRET, KEY, 'resend-test-key', 'xai-test-key', 'cron-secret']) {
      assert.ok(!res.body.includes(secret), 'secret leaked')
    }
    return { status: res.statusCode, body: JSON.parse(res.body) }
  }
  return s
}

// Daily schedule: 16:00 UTC = 11 AM Detroit in winter, 12 PM in summer.
{
  const v = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
  assert.deepEqual(v.crons.find(c => c.path === '/api/social/sweep-health'), { path: '/api/social/sweep-health', schedule: '0 16 * * *' })
}

// Authentication and method checks.
{
  const s = fixture()
  for (const auth of [null, '', 'wrong', SECRET]) assert.equal((await s.call({ auth })).status, 401)
  assert.equal((await s.call({ auth: 'wrong', query: 'dry_run=1' })).status, 401)
  assert.equal((await s.call({ method: 'POST' })).status, 405)
  assert.equal((await s.call({ query: 'dry_run=true' })).status, 400)
  assert.equal((await s.call({ query: 'dryrun=1' })).status, 400)
  assert.equal((await s.call({ query: 'dry_run=1&test_email=1' })).status, 400)
  assert.equal((await s.call({ query: 'test_email=1' })).status, 405)
  s.env = { CRON_SECRET: '' }
  assert.equal((await s.call()).status, 401)
  assert.equal(s.calls.length, 0)
}

// Healthy run: one cheap lookup, no emails, no sweep heartbeat.
{
  const s = fixture()
  const r = await s.call()
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(s.emails.length, 0)
  const graph = s.calls.filter(c => c.u.host === 'graph.facebook.com')
  assert.equal(graph.length, 1)
  assert.match(graph[0].u.searchParams.get('fields'), /business_discovery\.username\(club_caribbean_\)/)
  assert.match(graph[0].u.searchParams.get('fields'), /media\.limit\(1\)/)
  assert.equal(s.calls.filter(c => c.init.method === 'PATCH').length, 0)
  assert.equal(s.audit.length, 0)
}

// Dry run previews without sending or writing. The sweep secret can only use diagnostic modes.
{
  const s = fixture()
  s.metaError = { code: 190, message: 'Expired token ' + USER_TOKEN }
  const r = await s.call({ query: 'dry_run=1', auth: SECRET })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.would_send.length, 1)
  assert.match(r.body.would_send[0].text, /Reconnect Facebook for posting/)
  assert.equal(s.emails.length, 0)
  assert.equal(s.audit.length, 0)
  assert.equal(s.calls.filter(c => c.init.method === 'PATCH').length, 0)
  s.env = { VERCEL_ENV: 'preview' }
  assert.equal((await s.call()).body.mode, 'dry_run')
  assert.equal(s.emails.length, 0)
}

// Expired tokens and missing permissions alert once per day; recovery is sent once.
for (const code of [190, 10, 200]) {
  const s = fixture()
  s.metaError = { code, message: ' failure <script>' }
  let r = await s.call()
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(s.emails.length, 1)
  const mail = s.emails[0]
  assert.deepEqual(mail.to, ['owner@example.com'])
  assert.equal(mail.from, 'High Energy Events <notify@highenergy.app>')
  assert.match(mail.subject, /^High Energy event sweep: Instagram/)
  assert.match(mail.text, /https:\/\/highenergy\.app\/admin\/social/)
  assert.match(mail.text, /https:\/\/highenergy\.app\/admin\/discovery/)
  assert.ok(!mail.html.includes('<script>'))
  if (code !== 190) assert.match(mail.subject, /permission/)
  await s.call()
  assert.equal(s.emails.length, 1)

  s.now += DAY - 30 * 60000 // Hobby cron jitter: earlier on the following Detroit day.
  await s.call()
  assert.equal(s.emails.length, 2)

  s.metaError = null
  await s.call()
  assert.equal(s.emails.length, 3)
  assert.match(s.emails[2].subject, /^High Energy event sweep: recovered/)
  await s.call()
  assert.equal(s.emails.length, 3)

  // Flapping on the same day does not repeat the alert.
  s.metaError = { code, message: 'failure' }
  await s.call()
  assert.equal(s.emails.length, 3)
  s.metaError = null
  await s.call()
  assert.equal(s.emails.length, 3)
}

// Missing connection or saved permissions.
for (const targets of [[], [target({ scopes: [] })]]) {
  const s = fixture()
  s.targets = targets
  const r = await s.call()
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(s.emails.length, 1)
  assert.match(s.emails[0].text, /Reconnect Facebook for posting/)
}

// No sweep: grace period before the first run, then alerts.
{
  const now = Date.parse('2026-12-31T16:00:00Z')
  assert.equal(evaluateSources({ now, lastChecked: null, recentEvents: 0, recentReviews: 0 }).sweep.status, 'ok')
  assert.equal(evaluateSources({ now: now + DAY, lastChecked: null, recentEvents: 0, recentReviews: 0 }).sweep.status, 'fail')
  const s = fixture()
  s.checked = new Date(s.now - 37 * 3600000).toISOString()
  s.events = false
  await s.call()
  assert.deepEqual(s.emails.map(e => e.subject), ['High Energy event sweep: daily sweep has not run'])
  s.checked = 'recent'
  s.events = true
  await s.call()
  assert.match(s.emails[1].subject, /recovered/)
}

// Four quiet days: review queue entries count as new events.
{
  const s = fixture()
  s.events = false
  s.reviews = true
  await s.call()
  assert.equal(s.emails.length, 0)
  s.reviews = false
  await s.call()
  assert.deepEqual(s.emails.map(e => e.subject), ['High Energy event sweep: no new events in 4 days'])

  // Stopping the sweep does not falsely report that new events recovered.
  s.checked = new Date(s.now - 40 * 3600000).toISOString()
  s.now += 1000
  await s.call()
  assert.ok(!s.emails.some(e => /recovered/.test(e.subject)))

  s.checked = 'recent'
  s.events = true
  await s.call()
  assert.equal(s.emails.filter(e => /recovered/.test(e.subject)).length, 2)

  const initial = evaluateSources({ now: Date.parse('2026-12-31T16:00:00Z'), lastChecked: '2026-12-31T13:00:00Z', recentEvents: 0, recentReviews: 0 })
  assert.equal(initial.events.status, 'ok')
}

// xAI failures and missing keys.
{
  const s = fixture()
  s.xai = 401
  await s.call()
  assert.equal(s.emails[0].subject, 'High Energy event sweep: flyer reading is failing')
  const t = fixture()
  t.xaiBlocked = true
  await t.call()
  assert.equal(t.emails.length, 1)
  const u = fixture()
  u.env = { XAI_API_KEY: '' }
  await u.call()
  assert.equal(u.emails[0].subject, 'High Energy event sweep: flyer reading is not configured')
}

// Failed email delivery is retried; database failures do not produce false recoveries.
{
  const s = fixture()
  s.xai = 500
  s.emailFail = true
  assert.equal((await s.call()).status, 502)
  assert.equal(s.audit.length, 0)
  s.emailFail = false
  assert.equal((await s.call()).status, 200)
  assert.equal(s.emails.length, 1)

  s.dbError = true
  await s.call()
  assert.equal(s.emails.length, 2)
  assert.match(s.emails[1].subject, /could not read event data/)

  const t = fixture()
  t.checked = new Date(t.now - 40 * 3600000).toISOString()
  await t.call()
  t.now += 1000
  t.dbError = true
  const r = await t.call({ query: 'dry_run=1' })
  assert.ok(!r.body.would_send.some(n => n.kind === 'recovered'))

  const u = fixture()
  u.stateError = true
  assert.equal((await u.call({ query: 'dry_run=1' })).status, 503)
  assert.equal(u.emails.length, 0)
  u.stateError = false
  u.metaError = { code: 190, message: 'expired' }
  u.env = { RESEND_API_KEY: '' }
  const missing = await u.call()
  assert.equal(missing.status, 502)
  assert.deepEqual(missing.body.missing_env, ['RESEND_API_KEY'])
  assert.equal(u.audit.length, 0)
}

// Test email goes only to the owner, is marked TEST, and does not change alert state.
{
  const s = fixture()
  s.metaError = { code: 190, message: 'expired' }
  const r = await s.call({ method: 'POST', query: 'test_email=1', auth: SECRET })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(s.emails.length, 1)
  assert.deepEqual(s.emails[0].to, ['owner@example.com'])
  assert.match(s.emails[0].subject, /TEST/)
  assert.match(s.emails[0].text, /^TEST/)
  assert.deepEqual(s.audit.map(a => a.action), ['sweep_health_test_email'])
  assert.equal((await s.call({ method: 'POST', query: 'test_email=1' })).body.skipped, 'already_sent_today')
  assert.equal(s.emails.length, 1)
}

// The external sweep records which known source it checked.
{
  const s = fixture()
  const r = await s.call({ action: 'instagram-discovery', query: 'username=club_caribbean_&limit=1', auth: SECRET })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const patches = s.calls.filter(c => c.init.method === 'PATCH')
  assert.equal(patches.length, 1)
  assert.equal(patches[0].u.searchParams.get('handle'), 'eq.club_caribbean_')
  assert.equal(patches[0].u.searchParams.get('platform'), 'eq.instagram')
  assert.equal(JSON.parse(patches[0].init.body).last_checked_at, new Date(s.now).toISOString())
}

console.log('sweepHealth tests passed')

// alertRecipient: ADMIN_NOTIFY_EMAILS wins over the owner login e-mail
{
  const { alertRecipient } = await import('./sweepHealth.js')
  const db = { owner: async () => 'owner@example.com' }
  const assert = (await import('node:assert/strict')).default
  assert.equal(await alertRecipient({ env: { ADMIN_NOTIFY_EMAILS: 'A@x.com, b@y.com' } }, db), 'a@x.com,b@y.com')
  assert.equal(await alertRecipient({ env: {} }, db), 'owner@example.com')
  console.log('alertRecipient ok')
}
