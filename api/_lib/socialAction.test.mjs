import assert from 'node:assert/strict'
import handler from '../social/[action].js'

const TOKEN = 'EAAmetatoken1234567890abcdefghijk'
const SVC = 'service-role-secret-key-xyz'
const CRON = 'cron-secret-abc'
const ADMIN = 'admin-jwt', MEMBER = 'member-jwt'
const ADMIN_ID = '00000000-0000-4000-a000-000000000013'
const SET = '5e700000-0000-4000-8000-000000000001'
const card = (i, extra = {}) => ({ id: `eeeeeeee-0000-4000-8000-00000000000${i}`, title: `Night ${i}`, event_date: '2026-12-11', start_time: '21:00', venue: 'Club Alpha', city: 'Detroit',
  flyer_url: `/storage/flyers/${i}.jpg`, flyer_hash: `h${i}`, entertainers: [], promoters: [], ticket_pricing_tiers: null, ticket_price_raw: null, shareable: true, ...extra })
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, CRON_SECRET: CRON, META_APP_ID: '1', META_APP_SECRET: 'appsecret', META_PAGE_ID: 'PAGE', META_IG_BUSINESS_ID: 'IG',
  META_SYSTEM_USER_TOKEN: TOKEN, PUBLIC_SITE_ORIGIN: 'https://site.test' }

function world({ rpcs = {}, graph = [], mediaRows = {} } = {}) {
  const calls = { rpc: [], graph: [] }
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return auth === ADMIN || auth === MEMBER ? Response.json({ id: auth === ADMIN ? ADMIN_ID : '00000000-0000-4000-a000-000000000011' }) : new Response('{}', { status: 401 })
    if (u.pathname === '/rest/v1/events') { // animated-flyer lookup: image flyers unless a test says otherwise
      const ids = (u.searchParams.get('id') || '').replace(/^in\.\(|\)$/g, '').split(',').filter(Boolean)
      return Response.json(ids.map(id => ({ id, ...(mediaRows[id] || { flyer_media_type: 'image', flyer_media_url: null }) })))
    }
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.rpc.push({ fn, body, auth })
      if (fn === 'he_is_admin') return Response.json(auth === ADMIN)
      const h = rpcs[fn]; if (!h) return Response.json({ message: `no rpc ${fn}` }, { status: 404 })
      const out = await h(body, auth)
      return out instanceof Response ? out : Response.json(out)
    }
    if (u.host === 'graph.facebook.com') {
      const path = u.pathname.replace(/^\/v\d+\.\d+\//, ''); const method = init.method || 'GET'
      const params = method === 'GET' ? Object.fromEntries(u.searchParams) : JSON.parse(init.body)
      calls.graph.push({ method, path, params })
      for (const [k, fn] of graph) { const [m, re] = k.split(' '); if (m === method && new RegExp(re).test(path)) { const o = await fn(params); return Array.isArray(o) ? Response.json(o[1], { status: o[0] }) : Response.json(o) } }
      return Response.json({ error: { code: 100, message: `no route ${method} ${path}` } }, { status: 400 })
    }
    throw new Error(`unexpected fetch ${url}`)
  }
  return { fetch, calls }
}
const r2 = { head: async () => ({ bytes: 1 }), put: async () => ({}), publicUrl: (k) => `https://pub-a.r2.dev/${k}` }
function req(method, action, { token, body, query = '' } = {}) {
  return { method, url: `/api/social/${action}${query}`, query: { action }, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body ? JSON.stringify(body) : undefined }
}
function res() { return { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } } }
const logs = []
const deps = (w, extra = {}) => ({ env: ENV, fetch: w.fetch, r2, log: (o) => logs.push(JSON.stringify(o)), sleep: async () => {}, ...extra })
async function call(w, method, action, opts = {}, extra = {}) { const r = res(); await handler(req(method, action, opts), r, deps(w, extra)); return r }

const igGraph = [
  ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
  ['POST IG/media$', (p) => ({ id: p.media_type === 'CAROUSEL' ? 'car' : `c${Math.random().toString(36).slice(2, 6)}` })],
  ['GET ^c', () => ({ status_code: 'FINISHED' })],
  ['POST IG/media_publish$', () => ({ id: 'm1' })],
  ['GET m1$', () => ({ permalink: 'https://www.instagram.com/p/x/' })],
]
const fbGraph = [
  ['POST PAGE/photos$', () => ({ id: `ph${Math.random().toString(36).slice(2, 6)}` })],
  ['POST PAGE/feed$', () => ({ id: 'PAGE_9' })],
  ['GET PAGE_9$', () => ({ permalink_url: 'https://www.facebook.com/PAGE/posts/9' })],
]
const posting = (platform, id) => ({ id, set_id: SET, platform, kind: platform === 'facebook' ? 'album' : 'carousel', status: 'posting' })

// ── routing + auth ──
{
  const w = world()
  assert.equal((await call(w, 'GET', 'nope')).statusCode, 404)
  assert.equal((await call(w, 'GET', 'meta-status')).statusCode, 401, 'no token')
  assert.equal((await call(w, 'GET', 'meta-status', { token: 'garbage' })).statusCode, 401)
  for (const [m, a] of [['GET', 'meta-status'], ['POST', 'caption'], ['POST', 'preview'], ['GET', 'slide'], ['POST', 'post'], ['GET', 'status']]) {
    const r = await call(w, m, a, { token: MEMBER, body: { set_id: SET, event_ids: [card(1).id] }, query: `?set_id=${SET}&event_id=${card(1).id}` })
    assert.equal(r.statusCode, 403, `${a} non-admin 403`)
  }
  assert.equal(w.calls.rpc.filter(c => c.fn !== 'he_is_admin').length, 0, 'no RPC beyond the admin check for a non-admin')
  assert.equal(w.calls.graph.length, 0)
}
// ── meta-status ──
{
  const w = world({ graph: [['GET ^PAGE$', () => ({ id: 'PAGE', name: 'HE', instagram_business_account: { id: 'IG' } })], ['GET ^IG$', () => ({ id: 'IG', username: 'he' })]] })
  const r = await call(w, 'GET', 'meta-status', { token: ADMIN })
  assert.equal(r.statusCode, 200); const j = r.json()
  assert.equal(j.configured, true); assert.equal(j.token.valid, true); assert.equal(j.r2.configured, true)
  assert.ok(!r.body.includes(TOKEN) && !r.body.includes('appsecret') && !r.body.includes(SVC), 'no secrets in the response')
}
// ── caption: flyer fields only ──
{
  const w = world({ rpcs: { social_event_cards: (b, auth) => { assert.equal(auth, ADMIN, 'cards read as the admin'); return b.p_event_ids.map((id, i) => card(i + 1, { ticket_pricing_tiers: [{ name: 'General Admission', price: 0, quantity: 100 }] })) } } })
  const r = await call(w, 'POST', 'caption', { token: ADMIN, body: { event_ids: [card(1).id, card(2).id] } })
  const j = r.json()
  assert.equal(r.statusCode, 200); assert.match(j.caption, /^✨ Night 1\n/); assert.match(j.caption, /https:\/\/site\.test\/e\//)
  assert.doesNotMatch(j.caption, /free|general admission|#|\$/i, j.caption)
  assert.equal((await call(w, 'POST', 'caption', { token: ADMIN, body: { event_ids: [] } })).statusCode, 400)
  assert.equal((await call(w, 'POST', 'caption', { token: ADMIN, body: { event_ids: Array.from({ length: 11 }, (_, i) => card(1).id.replace(/1$/, String(i).padStart(1))) } })).statusCode, 400)
}
// ── preview ──
{
  const w = world({ rpcs: { social_event_cards: (b) => b.p_event_ids.map((id, i) => card(i + 1)) } })
  const r = await call(w, 'POST', 'preview', { token: ADMIN, body: { event_ids: [card(1).id] } })
  const j = r.json()
  assert.equal(r.statusCode, 200); assert.equal(j.slides[0].feed.url, `https://pub-a.r2.dev/social/slides/${card(1).id}/h1-feed.jpg`); assert.equal(j.slides[0].story.height, 1920)
  const s = await call(w, 'GET', 'slide', { token: ADMIN, query: `?event_id=${card(1).id}&size=story` })
  assert.equal(s.statusCode, 302); assert.match(s.headers.location, /h1-story\.jpg$/)
}
// ── post now: idempotency conflict -> 409 and Graph is NOT called ──
{
  const w = world({ rpcs: { social_post_begin: () => Response.json({ code: '55000', message: 'conflict: facebook already has a posted post for this set' }, { status: 400 }) } })
  const r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET, platforms: ['facebook'] } })
  assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'conflict')
  assert.equal(w.calls.graph.length, 0, 'no Graph call on conflict')
  assert.equal(w.calls.rpc.find(c => c.fn === 'social_post_begin').auth, SVC, 'post_begin runs as the service role')
  assert.equal(w.calls.rpc.find(c => c.fn === 'social_post_begin').body.p_actor, ADMIN_ID, 'actor recorded')
  for (const [msg, code] of [['needs_review: x', 409], ['not_ready: x', 409], ['validation: x', 400], ['not_found: x', 404], ['event_not_shareable: x', 422]]) {
    const w2 = world({ rpcs: { social_post_begin: () => Response.json({ message: msg }, { status: 400 }) } })
    assert.equal((await call(w2, 'POST', 'post', { token: ADMIN, body: { set_id: SET } })).statusCode, code, msg)
  }
  assert.equal((await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET, platforms: ['tiktok'] } })).statusCode, 400)
}
// ── post now: FB album + IG carousel, finish recorded with the caption ──
{
  const finishes = []
  const w = world({
    rpcs: {
      social_post_begin: () => ({ set: { id: SET, caption: null, include_hashtags: false }, posts: [posting('facebook', 'p-fb'), posting('instagram', 'p-ig')], events: [card(1), card(2)] }),
      social_post_finish: (b) => { finishes.push(b); return { set_status: finishes.length === 2 ? 'posted' : 'posting' } },
      social_post_status: () => ({ set_id: SET, set_status: 'posted', posts: [] }),
    },
    graph: [...fbGraph, ...igGraph],
  })
  const r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } })
  const j = r.json()
  assert.equal(r.statusCode, 200); assert.equal(j.set_status, 'posted')
  assert.deepEqual(j.results.map(x => `${x.platform}:${x.status}`), ['facebook:posted', 'instagram:posted'])
  assert.deepEqual(finishes.map(f => [f.p_id, f.p_ok, f.p_external_id]), [['p-fb', true, 'PAGE_9'], ['p-ig', true, 'm1']])
  assert.match(finishes[0].p_caption, /^✨ Night 1\n/); assert.equal(finishes[0].p_caption, finishes[1].p_caption)
  assert.equal(w.calls.graph.filter(c => c.path === 'PAGE/feed').length, 1); assert.equal(w.calls.graph.filter(c => c.path === 'IG/media_publish').length, 1)
  assert.deepEqual(w.calls.graph.filter(c => c.path === 'PAGE/photos').map(c => c.params.url), [card(1), card(2)].map(c => `https://pub-a.r2.dev/social/slides/${c.id}/${c.flyer_hash}-feed.jpg`), 'R2 feed slides in set order')
}
// ── post now: Graph failure is recorded as failed (never left posting), other platform still runs ──
{
  const finishes = []
  const w = world({
    rpcs: {
      social_post_begin: () => ({ set: { id: SET, caption: 'Override text' }, posts: [posting('facebook', 'p-fb'), posting('instagram', 'p-ig')], events: [card(1)] }),
      social_post_finish: (b) => { finishes.push(b); return { set_status: 'failed' } },
      social_post_status: () => ({ set_id: SET, set_status: 'failed', posts: [] }),
    },
    graph: [['POST PAGE/photos$', () => [400, { error: { code: 190, message: `bad token ${TOKEN}` } }]], ...igGraph],
  })
  logs.length = 0
  const r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } })
  const j = r.json()
  assert.equal(r.statusCode, 200)
  assert.equal(j.results[0].status, 'failed'); assert.match(j.results[0].error, /^meta_invalid:/); assert.equal(j.results[1].status, 'posted')
  assert.equal(finishes[0].p_ok, false); assert.equal(finishes[0].p_requeue, false); assert.equal(finishes[0].p_caption, 'Override text', 'override used as is')
  assert.ok(![r.body, ...logs, JSON.stringify(finishes)].some(s => s.includes(TOKEN) || s.includes(SVC)), 'token scrubbed from errors, logs, DB')
}
// ── Instagram caption over 2200 fails before Graph ──
{
  const finishes = []
  const w = world({ rpcs: { social_post_begin: () => ({ set: { id: SET, caption: 'x'.repeat(2300) }, posts: [posting('instagram', 'p-ig')], events: [card(1)] }),
    social_post_finish: (b) => { finishes.push(b); return { set_status: 'failed' } }, social_post_status: () => ({}) } })
  await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } })
  assert.match(finishes[0].p_error, /^validation: .*2300 characters/); assert.equal(w.calls.graph.length, 0)
}
// ── Meta not configured: fails clearly, no Graph ──
{
  const finishes = []
  const w = world({ rpcs: { social_post_begin: () => ({ set: { id: SET }, posts: [posting('facebook', 'p-fb')], events: [card(1)] }), social_post_finish: (b) => { finishes.push(b); return {} }, social_post_status: () => ({}) } })
  await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } }, { env: { ...ENV, META_SYSTEM_USER_TOKEN: '' } })
  assert.match(finishes[0].p_error, /^meta_not_configured: .*META_SYSTEM_USER_TOKEN/); assert.equal(w.calls.graph.length, 0)
}
// ── dry run: Graph calls logged, nothing sent to Meta, row closed as dry_run (not "posted") ──
{
  const finishes = []
  const w = world({ rpcs: { social_post_begin: () => ({ set: { id: SET }, posts: [posting('facebook', 'p-fb'), posting('instagram', 'p-ig')], events: [card(1), card(2)] }),
    social_post_finish: (b) => { finishes.push(b); return { set_status: 'failed' } }, social_post_status: () => ({ set_status: 'failed', posts: [] }) } })
  logs.length = 0
  const r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } }, { env: { ...ENV, META_DRY_RUN: '1' }, r2: null })
  const j = r.json()
  assert.equal(w.calls.graph.length, 0, 'no request reaches Meta'); assert.equal(j.dry_run, true)
  assert.ok(j.results.every(x => x.dry_run && x.calls.length > 0)); assert.ok(j.results[0].calls.some(c => c.path === 'PAGE/feed'))
  assert.ok(finishes.every(f => f.p_ok === false && /^dry_run:/.test(f.p_error)), 'never marked posted')
  assert.ok(logs.some(l => l.includes('dry_run_call')) && logs.every(l => !l.includes(TOKEN)))
}
// ── tick: cron secret, roundup, claim, rate limit requeues ──
{
  const w = world()
  assert.equal((await call(w, 'GET', 'tick')).statusCode, 401)
  assert.equal((await call(w, 'GET', 'tick', { token: 'wrong' })).statusCode, 401)
  assert.equal((await call(w, 'GET', 'tick', { token: ADMIN })).statusCode, 401, 'an admin JWT is not the cron secret')
  assert.equal((await call(w, 'GET', 'tick', { token: CRON }, { env: { ...ENV, CRON_SECRET: '' } })).statusCode, 401, 'no secret configured -> refuse')
  assert.equal(w.calls.rpc.length, 0)
  const finishes = []
  const w2 = world({
    rpcs: {
      social_posts_mark_stuck: (b) => { assert.equal(b.p_minutes, 15); return 0 },
      social_roundup_ensure: () => ({ roundup: 'created', id: SET }),
      social_posts_claim_due: (b) => { assert.ok(b.p_limit <= 5); return [{ post: posting('instagram', 'p-ig'), set: { id: SET }, events: [card(1)] }, { post: posting('facebook', 'p-fb'), set: { id: SET }, events: [card(1)] }] },
      social_post_finish: (b) => { finishes.push(b); return {} },
    },
    graph: [['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 50, config: { quota_total: 50 } }] })], ['POST PAGE/photos$', () => ({ id: 'ph', post_id: 'PAGE_1' })], ['GET PAGE_1$', () => ({ permalink_url: 'https://fb/1' })]],
  })
  const r = await call(w2, 'GET', 'tick', { token: CRON })
  assert.equal(r.statusCode, 200); const j = r.json()
  assert.deepEqual({ roundup: j.roundup, claimed: j.claimed, posted: j.posted, requeued: j.requeued, failed: j.failed }, { roundup: 'created', claimed: 2, posted: 1, requeued: 1, failed: 0 })
  assert.deepEqual(w2.calls.rpc.map(c => c.fn).slice(0, 3), ['social_posts_mark_stuck', 'social_roundup_ensure', 'social_posts_claim_due'])
  assert.ok(w2.calls.rpc.every(c => c.auth === SVC))
  assert.equal(finishes.find(f => f.p_id === 'p-ig').p_requeue, true, 'IG quota -> requeue')
  assert.equal(finishes.find(f => f.p_id === 'p-fb').p_ok, true)
}
// ── finish failing does not throw out of the handler (row is left for mark_stuck, never re-posted) ──
{
  const finishCalls = []
  const w = world({ rpcs: { social_post_begin: () => ({ set: { id: SET }, posts: [posting('facebook', 'p-fb')], events: [card(1)] }),
    social_post_finish: (b) => { finishCalls.push(b); return Response.json({ message: 'boom' }, { status: 500 }) }, social_post_status: () => ({}) }, graph: [['POST PAGE/photos$', () => ({ id: 'ph', post_id: 'PAGE_1' })], ['GET PAGE_1$', () => ({})]] })
  const r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } })
  assert.equal(r.statusCode, 200)
  assert.equal(w.calls.graph.filter(c => c.method === 'POST').length, 1, 'published exactly once even though finish failed')
  assert.ok(finishCalls.length === 2 && finishCalls.every(f => f.p_ok === true), 'a published row is never recorded as failed')
  assert.equal(r.json().results[0].status, 'posted'); assert.match(r.json().results[0].warning, /could not be saved/)
}
// ── notify: admin e-mail alerts for scheduled posts (Resend) ──
{
  const queued = [{ id: 11, kind: 'scheduled', attempt: 1, set: { id: SET, name: 'Weekend', status: 'scheduled', platforms: ['facebook'], scheduled_for: '2026-12-12T02:30:00Z', caption: 'Come party' }, events: [card(1)], created_by_email: 'admin@example.test', targets: [], admin_emails: ['admin@example.test'] }]
  const finishes = []
  const mails = []
  const w = world({ rpcs: { social_notify_claim: () => queued, social_notify_finish: (b) => { finishes.push(b); return { ok: true } } } })
  const inner = w.fetch
  const withResend = { ...w, fetch: async (url, init) => { if (String(url).startsWith('https://api.resend.com/')) { mails.push(JSON.parse(init.body)); return Response.json({ id: 'em_1' }) } return inner(url, init) } }
  const envOn = { ...ENV, RESEND_API_KEY: 're_test', ADMIN_NOTIFY_EMAILS: 'owner@example.test' }
  // no auth needed: it takes no input; it can only send what the database queued
  let r = await call(withResend, 'POST', 'notify', {}, { env: envOn })
  assert.equal(r.statusCode, 200); assert.deepEqual(r.json(), { claimed: 1, sent: 1, failed: 0 })
  assert.deepEqual(mails[0].to, ['owner@example.test']); assert.match(mails[0].subject, /^Post scheduled for Fri, Dec 11, 9:30 PM EST: Weekend$/); assert.match(mails[0].text, /Come party/)
  assert.deepEqual(finishes, [{ p_id: 11, p_ok: true, p_error: null }])
  assert.equal((await call(withResend, 'DELETE', 'notify', {}, { env: envOn })).statusCode, 405)
  // a body / query cannot change who is mailed or what is sent
  mails.length = 0
  r = await call(withResend, 'POST', 'notify', { body: { to: 'evil@example.test', set_id: 'x' }, query: '?to=evil@example.test' }, { env: envOn })
  assert.ok(mails.every(m => m.to.every(a => a === 'owner@example.test')))
  // not configured: 200 with a skip, nothing claimed, nothing sent
  const w2 = world({ rpcs: { social_notify_claim: () => { throw new Error('must not claim without a key') } } })
  r = await call(w2, 'GET', 'notify', {}, { env: ENV })
  assert.equal(r.statusCode, 200); assert.equal(r.json().skipped, 'no_resend_key'); assert.equal(w2.calls.rpc.length, 0)
  // the migration is not applied yet: a quiet skip, never a 500
  const w3 = world({})
  r = await call(w3, 'GET', 'notify', {}, { env: envOn })
  assert.equal(r.statusCode, 200); assert.equal(r.json().skipped, 'rpc_unavailable')
  // tick backstop: drains too, and a notify failure never changes the tick result
  const w4 = world({ rpcs: { social_posts_mark_stuck: () => 0, social_roundup_ensure: () => ({ roundup: 'skipped' }), social_posts_claim_due: () => [], social_notify_claim: () => queued, social_notify_finish: () => ({ ok: true }) } })
  const w4m = { ...w4, fetch: async (url, init) => String(url).startsWith('https://api.resend.com/') ? Response.json({ id: 'e' }) : w4.fetch(url, init) }
  r = await call(w4m, 'GET', 'tick', { token: CRON }, { env: envOn })
  assert.equal(r.statusCode, 200); assert.equal(r.json().notify.sent, 1); assert.equal(r.json().claimed, 0)
  const w5 = world({ rpcs: { social_posts_mark_stuck: () => 0, social_roundup_ensure: () => ({ roundup: 'skipped' }), social_posts_claim_due: () => [], social_notify_claim: () => queued, social_notify_finish: () => ({ ok: true }) } })
  const w5m = { ...w5, fetch: async (url, init) => String(url).startsWith('https://api.resend.com/') ? Response.json({ message: 'down' }, { status: 503 }) : w5.fetch(url, init) }
  r = await call(w5m, 'GET', 'tick', { token: CRON }, { env: envOn })
  assert.equal(r.statusCode, 200); assert.equal(r.json().notify.failed, 1)
}

// ── Instagram: a single event with an animated video flyer posts a Reel; no video -> picture; video failure -> failed, no picture ──
{
  const { readFileSync } = await import('node:fs')
  const nye = readFileSync('/workspace/pass-fix/ig-reel-check/nye.mp4')
  const VID = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1797605731081-o6igiwdk.mp4'
  const id1 = card(1).id
  const puts = []
  const r2v = { ...r2, head: async (k) => (k.startsWith('social/slides/') ? { bytes: 1 } : null), put: async (k, b) => { puts.push(k) } }
  const reelGraph = [...fbGraph,
    ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
    ['POST IG/media$', (p) => ({ id: p.media_type === 'REELS' ? 'reelc' : 'imgc' })],
    ['GET ^(reelc|imgc)$', () => ({ status_code: 'FINISHED' })],
    ['POST IG/media_publish$', () => ({ id: 'm1' })],
    ['GET m1$', () => ({ permalink: 'https://www.instagram.com/reel/x/' })],
  ]
  const mk = (media, videoBody = nye) => {
    const finishes = []
    const w = world({ mediaRows: { [id1]: media }, graph: reelGraph, rpcs: {
      social_post_begin: () => ({ set: { id: SET, caption: null, include_hashtags: false }, posts: [posting('facebook', 'p-fb'), posting('instagram', 'p-ig')], events: [card(1)] }),
      social_post_finish: (b) => { finishes.push(b); return { set_status: 'posted' } },
      social_post_status: () => ({}),
    } })
    const fetched = []
    w.fetch2 = async (url, init) => { if (String(url) === VID) { fetched.push(url); return videoBody ? new Response(videoBody, { status: 200 }) : new Response('nope', { status: 404 }) } return w.fetch(url, init) }
    return { w, finishes, fetched }
  }
  // video event
  let { w, finishes } = mk({ flyer_media_type: 'video', flyer_media_url: VID })
  let r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } }, { fetch: w.fetch2, r2: r2v })
  let j = r.json()
  assert.deepEqual(j.results.map(x => `${x.platform}:${x.status}`), ['facebook:posted', 'instagram:posted'])
  const igMedia = w.calls.graph.filter(c => c.method === 'POST' && c.path === 'IG/media')
  assert.equal(igMedia.length, 1); assert.equal(igMedia[0].params.media_type, 'REELS')
  assert.match(igMedia[0].params.video_url, new RegExp(`^https://pub-a\\.r2\\.dev/social/reels/${id1}/[0-9a-f]{16}\\.mp4$`))
  assert.equal(igMedia[0].params.cover_url, `https://pub-a.r2.dev/social/slides/${id1}/h1-feed.jpg`, 'static poster slide is the cover')
  assert.match(igMedia[0].params.caption, /Night 1/, 'caption kept')
  assert.equal(puts.length, 1)
  assert.equal(w.calls.graph.filter(c => c.path === 'PAGE/photos').length, 1, 'Facebook still posts the picture')
  assert.equal(finishes.find(f => f.p_id === 'p-ig').p_permalink, 'https://www.instagram.com/reel/x/')

  // image event: picture as before
  ;({ w } = mk({ flyer_media_type: 'image', flyer_media_url: null }))
  r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } }, { fetch: w.fetch2, r2: r2v })
  const img = w.calls.graph.filter(c => c.method === 'POST' && c.path === 'IG/media')
  assert.equal(img.length, 1); assert.equal(img[0].params.media_type, undefined); assert.match(img[0].params.image_url, /social\/slides/)

  // gif event: picture (GIF is not a Reel video)
  ;({ w } = mk({ flyer_media_type: 'gif', flyer_media_url: 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/x/a.gif' }))
  r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } }, { fetch: w.fetch2, r2: r2v })
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === 'IG/media')[0].params.media_type, undefined)

  // video cannot be loaded: Instagram row fails with the reason, and no picture is posted instead
  ;({ w, finishes } = mk({ flyer_media_type: 'video', flyer_media_url: VID }, null))
  r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET } }, { fetch: w.fetch2, r2: r2v })
  j = r.json()
  assert.deepEqual(j.results.map(x => `${x.platform}:${x.status}`), ['facebook:posted', 'instagram:failed'])
  assert.match(j.results[1].error, /could not load the animated flyer video.*picture was not posted instead/)
  assert.equal(w.calls.graph.filter(c => c.path === 'IG/media').length, 0)
  assert.equal(finishes.find(f => f.p_id === 'p-ig').p_ok, false)

  // Instagram rejects the video (processing ERROR): failed, nothing published, no picture fallback
  {
    const finishes2 = []
    const w2 = world({ mediaRows: { [id1]: { flyer_media_type: 'video', flyer_media_url: VID } }, rpcs: {
      social_post_begin: () => ({ set: { id: SET }, posts: [posting('instagram', 'p-ig')], events: [card(1)] }),
      social_post_finish: (b) => { finishes2.push(b); return {} }, social_post_status: () => ({}),
    }, graph: [
      ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
      ['POST IG/media$', () => ({ id: 'reelc' })],
      ['GET ^reelc$', () => ({ status_code: 'ERROR', status: 'bad video' })],
    ] })
    const f2 = async (url, init) => (String(url) === VID ? new Response(nye, { status: 200 }) : w2.fetch(url, init))
    r = await call(w2, 'POST', 'post', { token: ADMIN, body: { set_id: SET } }, { fetch: f2, r2: r2v })
    assert.equal(r.json().results[0].status, 'failed')
    assert.match(finishes2[0].p_error, /could not process the video/)
    assert.equal(w2.calls.graph.filter(c => c.method === 'POST' && c.path === 'IG/media').length, 1, 'no second (picture) container')
    assert.equal(w2.calls.graph.filter(c => c.path === 'IG/media_publish').length, 0)
  }
  console.log('api/social reels: ok')
}

// ── Instagram Reel pending container: requeues without failing, then resumes & publishes without duplicate container ──
{
  const { readFileSync } = await import('node:fs')
  const nye = readFileSync('/workspace/pass-fix/ig-reel-check/nye.mp4')
  const VID = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1797605731081-o6igiwdk.mp4'
  const id1 = card(1).id
  const r2v = { ...r2, head: async (k) => (k.startsWith('social/slides/') ? { bytes: 1 } : null), put: async () => ({}) }
  let phase = 'processing'
  let savedError = null
  const finishes = []
  const patched = []
  const w = world({
    mediaRows: { [id1]: { flyer_media_type: 'video', flyer_media_url: VID } },
    rpcs: {
      social_post_begin: () => ({ set: { id: SET }, posts: [{ ...posting('instagram', 'p-ig'), error: savedError }], events: [card(1)] }),
      social_post_finish: (b) => { finishes.push(b); if (!b.p_ok) savedError = b.p_error; else savedError = null; return { set_status: b.p_ok ? 'posted' : b.p_requeue ? 'scheduled' : 'failed' } },
      social_post_status: () => ({ set_status: savedError ? 'scheduled' : 'posted', posts: [{ id: 'p-ig', platform: 'instagram', kind: 'photo', status: savedError ? 'scheduled' : 'posted', error: savedError }] }),
    },
    graph: [
      ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
      ['POST IG/media$', () => ({ id: 'reel_pend_1' })],
      ['GET ^reel_pend_1$', () => ({ status_code: phase === 'processing' ? 'IN_PROGRESS' : 'FINISHED' })],
      ['POST IG/media_publish$', () => ({ id: 'rm_pend_1' })],
      ['GET ^rm_pend_1$', () => ({ permalink: 'https://www.instagram.com/reel/pend1/' })],
    ],
  })
  const f = async (url, init) => {
    if (String(url) === VID) return new Response(nye, { status: 200 })
    if (String(url).includes('/rest/v1/social_posts?') && init?.method === 'PATCH') { patched.push(JSON.parse(init.body)); return new Response('', { status: 204 }) }
    return w.fetch(url, init)
  }
  let now = 1000
  const sleep = async (ms) => { now += ms }
  // Attempt 1: still IN_PROGRESS at deadline -> requeued as scheduled with saved container id
  let r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET, platforms: ['instagram'] } }, { fetch: f, r2: r2v, now: () => now, sleep })
  let j = r.json()
  assert.equal(j.results[0].status, 'scheduled')
  assert.equal(j.results[0].pending_reel, true)
  assert.equal(j.posts[0].pending_reel, true)
  assert.ok(!j.posts[0].error.includes('[ig_reel:'), 'internal container tag is stripped from API response')
  assert.equal(finishes[0].p_ok, false); assert.equal(finishes[0].p_requeue, true)
  assert.match(finishes[0].p_error, /\[ig_reel:IG=reel_pend_1\]/)
  assert.equal(patched.length, 1, 'scheduled_for pulled back to now()')
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === 'IG/media').length, 1)
  assert.equal(w.calls.graph.filter(c => c.path === 'IG/media_publish').length, 0)

  // Attempt 2: Instagram finished processing -> resumes saved container without creating a second one, and publishes!
  phase = 'done'
  now = 1000
  r = await call(w, 'POST', 'post', { token: ADMIN, body: { set_id: SET, platforms: ['instagram'] } }, { fetch: f, r2: r2v, now: () => now, sleep })
  j = r.json()
  assert.equal(j.results[0].status, 'posted')
  assert.equal(j.results[0].permalink, 'https://www.instagram.com/reel/pend1/')
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === 'IG/media').length, 1, 'no duplicate container created')
  assert.equal(w.calls.graph.filter(c => c.path === 'IG/media_publish').length, 1, 'published exactly once')
  assert.equal(finishes[1].p_ok, true)
  console.log('api/social pending reel resume: ok')
}

console.log('api/social handler: ok')
