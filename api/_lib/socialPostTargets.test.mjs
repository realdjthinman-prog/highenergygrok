// /api/social/post with posting targets picked at /admin/social (Supabase RPCs and Meta Graph mocked), plus the admin-only
// posting connect on /api/social-import/connect.
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import handler from '../social/[action].js'
import importHandler from '../social-import/[action].js'
import { sealToken } from './socialImport.js'

const KEY = Buffer.alloc(32, 5).toString('base64')
const SVC = 'service-role-secret-key-xyz', ADMIN = 'admin-jwt', MEMBER = 'member-jwt'
const ADMIN_ID = '00000000-0000-4000-a000-000000000013'
const SET = '5e700000-0000-4000-8000-000000000001'
const TOK = { A: 'EAAPAGEAAAA1234567890abcdefghijk', B: 'EAAPAGEBBBB1234567890abcdefghijk', IG: 'EAAPAGEIGIG1234567890abcdefghijk', ENV: 'EAAENVENVEN1234567890abcdefghijk' }
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, CRON_SECRET: 'cron', META_IMPORT_TOKEN_KEY: KEY, PUBLIC_SITE_ORIGIN: 'https://site.test' }
const ENV_LEGACY = { ...ENV, META_APP_ID: '1', META_APP_SECRET: 's', META_PAGE_ID: '9999', META_IG_BUSINESS_ID: '8888', META_SYSTEM_USER_TOKEN: TOK.ENV }
const FULL = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish']
const card = (i) => ({ id: `eeeeeeee-0000-4000-8000-00000000000${i}`, title: `Night ${i}`, event_date: '2026-12-11', start_time: '21:00', venue: 'Club Alpha', city: 'Detroit',
  flyer_url: `/storage/flyers/${i}.jpg`, flyer_hash: `h${i}`, entertainers: [], promoters: [], ticket_pricing_tiers: null, ticket_price_raw: null, shareable: true })
const target = (id, platform, account, token, o = {}) => ({ connection_id: id, platform, auth_kind: 'facebook_login', account_id: account, display_name: `Acct ${account}`,
  status: 'active', scopes: FULL, token_ciphertext: sealToken(token, KEY), token_kind: 'page', enabled: true, owner_is_admin: true, ...o })

function world({ targets = null, graph = {}, mediaRows = {} } = {}) {
  const calls = { rpc: [], graph: [] }
  const deliveries = []
  const finishes = []
  const rpcs = {
    social_post_begin: (b) => ({ set: { id: SET, name: 'S', caption: null, include_hashtags: false }, events: [card(1)],
      posts: (b.p_platforms || ['facebook', 'instagram']).map((p, i) => ({ id: `post-${p}-${i}`, set_id: SET, platform: p, kind: 'photo', status: 'posting' })) }),
    social_post_finish: (b) => { finishes.push(b); return { set_status: b.p_ok ? 'posted' : 'failed' } },
    social_post_status: () => ({ set_status: 'x', posts: [] }),
    social_post_targets_for: targets === null ? undefined : (b) => targets.filter(t => (b.p_platform === 'facebook' ? 'facebook_page' : 'instagram') === t.platform),
    social_post_delivery_begin: (b) => {
      const prev = deliveries.find(d => d.account_id === b.p_account_id && d.platform === b.platform_hint && ['posting', 'posted'].includes(d.status))
        || deliveries.find(d => d.account_id === b.p_account_id && ['posting', 'posted'].includes(d.status))
      if (prev) return { skip: true, id: prev.id, status: prev.status, external_id: prev.external_id, permalink: prev.permalink }
      const d = { id: `d${deliveries.length}`, post_id: b.p_post_id, account_id: b.p_account_id, label: b.p_label, status: 'posting' }; deliveries.push(d); return { skip: false, id: d.id }
    },
    social_post_delivery_finish: (b) => { const d = deliveries.find(x => x.id === b.p_id); if (d.status !== 'posted') Object.assign(d, { status: b.p_ok ? 'posted' : 'failed', external_id: b.p_external_id, permalink: b.p_permalink, error: b.p_error }); return { id: d.id, status: d.status } },
    social_post_target_list: () => (targets || []).map(t => ({ id: t.connection_id, platform: t.platform, enabled: true, can_post: t.scopes.includes('pages_manage_posts') })),
  }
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
      const h = rpcs[fn]; if (!h) return Response.json({ code: 'PGRST202', message: `Could not find the function public.${fn}` }, { status: 404 })
      return Response.json(await h(body, auth))
    }
    if (u.host === 'graph.facebook.com') {
      const path = u.pathname.replace(/^\/v\d+\.\d+\//, ''); const method = init.method || 'GET'
      const params = method === 'GET' ? Object.fromEntries(u.searchParams) : JSON.parse(init.body)
      calls.graph.push({ method, path, token: params.access_token, params })
      const page = path.split('/')[0]
      if (graph[page]) { const o = graph[page](method, path); if (o) return Response.json(o[1], { status: o[0] }) }
      if (method === 'POST' && path.endsWith('/photos')) return Response.json({ id: `ph_${page}`, post_id: `${page}_1` })
      if (method === 'GET' && /_1$/.test(path)) return Response.json({ permalink_url: `https://www.facebook.com/${path}` })
      if (method === 'GET' && path.endsWith('/content_publishing_limit')) return Response.json({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })
      if (method === 'POST' && path.endsWith('/media')) return Response.json({ id: `c_${page}` })
      if (method === 'GET' && path.startsWith('c_')) return Response.json({ status_code: 'FINISHED' })
      if (method === 'POST' && path.endsWith('/media_publish')) return Response.json({ id: `m_${page}` })
      if (method === 'GET' && path.startsWith('m_')) return Response.json({ permalink: `https://www.instagram.com/p/${path}/` })
      return Response.json({ error: { code: 100, message: `no route ${method} ${path}` } }, { status: 400 })
    }
    throw new Error(`unexpected fetch ${url}`)
  }
  return { fetch, calls, deliveries, finishes }
}
const r2 = { head: async () => ({ bytes: 1 }), put: async () => ({}), publicUrl: (k) => `https://pub-a.r2.dev/${k}` }
const logs = []
function req(method, action, { token, body } = {}) {
  return { method, url: `/api/social/${action}`, query: { action }, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body ? JSON.stringify(body) : undefined }
}
function res() { return { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } } }
async function post(w, body, env = ENV) {
  const r = res(); await handler(req('POST', 'post', { token: ADMIN, body: { set_id: SET, ...body } }), r, { env, fetch: w.fetch, r2, log: (o) => logs.push(JSON.stringify(o)), sleep: async () => {} }); return r
}
const noTokenLeak = (w, r) => {
  const all = JSON.stringify([r.body, logs, w.deliveries, w.finishes])
  for (const t of Object.values(TOK)) assert.ok(!all.includes(t), 'no token in responses, logs or the database')
}

// ── two picked Pages + one IG account: each posted with its own token; env ids ignored ──
{
  const w = world({ targets: [target('ca', 'facebook_page', '1001', TOK.A), target('cb', 'facebook_page', '1002', TOK.B), target('ci', 'instagram', '2001', TOK.IG)] })
  const r = await post(w, {}, ENV_LEGACY)
  assert.equal(r.statusCode, 200, r.body)
  const j = r.json()
  const fb = j.results.find(x => x.platform === 'facebook'), ig = j.results.find(x => x.platform === 'instagram')
  assert.equal(fb.status, 'posted'); assert.deepEqual(fb.targets.map(t => [t.account_id, t.status]), [['1001', 'posted'], ['1002', 'posted']])
  assert.equal(ig.status, 'posted'); assert.deepEqual(ig.targets.map(t => [t.account_id, t.status]), [['2001', 'posted']])
  const byPage = (p) => [...new Set(w.calls.graph.filter(c => c.path.startsWith(p)).map(c => c.token))]
  assert.deepEqual(byPage('1001'), [TOK.A]); assert.deepEqual(byPage('1002'), [TOK.B]); assert.deepEqual(byPage('2001'), [TOK.IG])
  assert.ok(!w.calls.graph.some(c => c.path.startsWith('9999') || c.path.startsWith('8888') || c.token === TOK.ENV), 'env Page / token not used when targets are picked')
  assert.deepEqual(w.deliveries.map(d => [d.account_id, d.status]), [['1001', 'posted'], ['1002', 'posted'], ['2001', 'posted']])
  assert.ok(w.finishes.every(f => f.p_ok === true))
  noTokenLeak(w, r)
}

// ── a picked Page without posting permission: the others still post; clear reconnect message; retry only does the failed one ──
{
  const w = world({ targets: [target('ca', 'facebook_page', '1001', TOK.A), target('cb', 'facebook_page', '1002', TOK.B, { scopes: ['pages_show_list', 'pages_read_engagement'] })] })
  let r = await post(w, { platforms: ['facebook'] })
  let fb = r.json().results[0]
  assert.equal(fb.status, 'failed')
  assert.match(fb.error, /^reconnect_for_posting: Acct 1002: Acct 1002 is missing posting permission \(pages_manage_posts\)\. Reconnect with posting permission/)
  assert.match(fb.error, /posted to Acct 1001/)
  assert.deepEqual(fb.targets.map(t => [t.account_id, t.status, t.code ?? null]), [['1001', 'posted', null], ['1002', 'failed', 'reconnect_for_posting']])
  assert.ok(!w.calls.graph.some(c => c.path.startsWith('1002')), 'no Graph call for an account missing the permission')
  // admin reconnects 1002 with posting permission, posts again: 1001 is not posted twice
  w.calls.graph.length = 0
  const fixed = world({ targets: [target('ca', 'facebook_page', '1001', TOK.A), target('cb', 'facebook_page', '1002', TOK.B)] })
  fixed.deliveries.push(...w.deliveries)
  r = await post(fixed, { platforms: ['facebook'] })
  fb = r.json().results[0]
  assert.equal(fb.status, 'posted'); assert.deepEqual(fb.targets.map(t => [t.account_id, t.status]), [['1001', 'skipped'], ['1002', 'posted']])
  assert.ok(!fixed.calls.graph.some(c => c.path.startsWith('1001')), '1001 not posted twice')
  noTokenLeak(fixed, r)
}

// ── Meta rejects a stored token -> reconnect message, no token in the error ──
{
  const w = world({ targets: [target('ca', 'facebook_page', '1001', TOK.A)], graph: { 1001: (m) => (m === 'POST' ? [400, { error: { code: 190, message: `Error validating access token ${TOK.A}` } }] : null) } })
  const r = await post(w, { platforms: ['facebook'] })
  const fb = r.json().results[0]
  assert.equal(fb.status, 'failed'); assert.equal(fb.targets[0].code, 'reconnect_for_posting'); assert.match(fb.error, /Reconnect with posting permission/)
  assert.equal(w.deliveries[0].status, 'failed')
  noTokenLeak(w, r)
}

// ── Instagram Login connection / non-admin owner / unreadable token ──
{
  const w = world({ targets: [target('ci', 'instagram', '2001', TOK.IG, { auth_kind: 'instagram_login' }), target('cj', 'instagram', '2002', TOK.IG, { owner_is_admin: false }),
                              target('ck', 'instagram', '2003', TOK.IG, { token_ciphertext: sealToken(TOK.IG, Buffer.alloc(32, 1).toString('base64')) })] })
  const r = await post(w, { platforms: ['instagram'] })
  const ig = r.json().results[0]
  assert.deepEqual(ig.targets.map(t => t.code), ['unsupported', 'not_allowed', 'reconnect'])
  assert.equal(w.calls.graph.length, 0)
}

// ── fallbacks: RPC not deployed -> env ids (unchanged behaviour); nothing at all -> meta_not_configured ──
{
  const w = world({ targets: null })
  const r = await post(w, { platforms: ['facebook'] }, ENV_LEGACY)
  assert.equal(r.json().results[0].status, 'posted')
  assert.ok(w.calls.graph.every(c => c.token === TOK.ENV) && w.calls.graph.some(c => c.path.startsWith('9999')), 'env Page with the env token')
  assert.equal(w.deliveries.length, 0)
  const e = world({ targets: [] })
  const n = await post(e, { platforms: ['instagram'] })
  assert.match(n.json().results[0].error, /^meta_not_configured: No Instagram account to post to\. Connect one with posting permission under Admin → Posting accounts\. Or set META_/)
  assert.equal(e.calls.graph.length, 0)
}

// ── dry run with picked accounts: Graph calls logged, nothing sent, nothing booked ──
{
  const w = world({ targets: [target('ca', 'facebook_page', '1001', TOK.A)] })
  const r = await post(w, { platforms: ['facebook'] }, { ...ENV, META_DRY_RUN: '1' })
  const fb = r.json().results[0]
  assert.equal(fb.dry_run, true); assert.equal(fb.targets[0].status, 'dry_run'); assert.ok(fb.calls.length > 0)
  assert.equal(w.calls.graph.length, 0); assert.equal(w.deliveries.length, 0)
  assert.ok(w.finishes.every(f => f.p_ok === false && /^dry_run:/.test(f.p_error)))
  noTokenLeak(w, r)
}

// ── meta-status lists the picked accounts (no tokens) ──
{
  const w = world({ targets: [target('ca', 'facebook_page', '1001', TOK.A)] })
  const r = res(); await handler(req('GET', 'meta-status', { token: ADMIN }), r, { env: ENV, fetch: w.fetch, r2, log: () => {} })
  const j = r.json()
  assert.equal(j.posting.source, 'connections'); assert.equal(j.posting.ready, 1); assert.ok(!r.body.includes('v1.'))
}

// ── posting connect: admins only, Facebook only, publish scopes, back to /admin/social ──
{
  const IENV = { META_IMPORT_ENABLED: '1', META_APP_ID: '123', META_APP_SECRET: 'appsecret', META_IMPORT_STATE_SECRET: 's'.repeat(40), META_IMPORT_TOKEN_KEY: KEY, SUPABASE_SERVICE_ROLE_KEY: 'svc' }
  const ireq = (method, url, { body, headers = {} } = {}) => { const r = Readable.from([Buffer.from(body ? JSON.stringify(body) : '')]); r.method = method; r.url = url; r.headers = { 'content-type': 'application/json', ...headers }; r.query = { action: new URL(url, 'http://x').pathname.split('/').pop() }; return r }
  const ires = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } })
  const net = (admin) => async (url, init = {}) => {
    const u = new URL(url)
    if (u.pathname === '/rest/v1/rpc/he_can_create') return Response.json(true)
    if (u.pathname === '/rest/v1/rpc/he_is_admin') return Response.json(admin)
    throw new Error(`unexpected fetch ${url}`)
  }
  const userFromToken = async (t) => (t === 'tok' ? { id: '00000000-0000-4000-a000-000000000002' } : null)
  const go = async (body, admin, env = IENV) => { const o = ires(); await importHandler(ireq('POST', '/api/social-import/connect', { body, headers: { authorization: 'Bearer tok' } }), o, { env, fetch: net(admin), userFromToken }); return o }
  let o = await go({ provider: 'facebook', purpose: 'posting' }, false)
  assert.equal(o.statusCode, 403, 'promoters cannot ask for publish permissions')
  o = await go({ provider: 'instagram', purpose: 'posting' }, true, { ...IENV, META_IG_APP_ID: 'x', META_IG_APP_SECRET: 'y' })
  assert.equal(o.statusCode, 400)
  o = await go({ provider: 'facebook', purpose: 'nope' }, true); assert.equal(o.statusCode, 400)
  o = await go({ provider: 'facebook', purpose: 'posting' }, true)
  assert.equal(o.statusCode, 200); assert.equal(o.json().purpose, 'posting')
  const u = new URL(o.json().url)
  assert.ok(u.searchParams.get('scope').split(',').includes('pages_manage_posts') && u.searchParams.get('scope').includes('instagram_content_publish'))
  o = await go({ provider: 'facebook' }, false)
  assert.ok(!new URL(o.json().url).searchParams.get('scope').includes('pages_manage_posts'), 'the import connect is unchanged')
  // dry run: connect -> callback lands on /admin/social and the stored scopes include the publish permissions
  const DENV = { ...IENV, META_IMPORT_DRY_RUN: '1' }
  o = await go({ provider: 'facebook', purpose: 'posting' }, true, DENV)
  const cb = new URL(o.json().url); const nonce = /he_si_csrf=([^;]+)/.exec(o.headers['set-cookie'])[1]
  const ups = []
  const svc = async (fn, a) => { if (fn === 'social_connection_upsert') { ups.push(a); return { id: `0000000${ups.length}-0000-4000-8000-000000000001` } } if (fn === 'social_connection_token') return null; return [] }
  const c = ires(); await importHandler(ireq('GET', cb.pathname + cb.search, { headers: { cookie: `he_si_csrf=${nonce}` } }), c, { env: DENV, fetch: async (x) => { throw new Error(`network ${x}`) }, svc, waitUntil: () => {} })
  assert.equal(c.statusCode, 302); assert.equal(c.headers.location, 'https://highenergy.app/admin/social?connected=2')
  assert.ok(ups.length === 2 && ups.every(a => a.p_scopes.includes('pages_manage_posts') && a.p_scopes.includes('instagram_content_publish')))
  // an error on a posting connect also goes back to /admin/social
  const st = new URL(o.json().url).searchParams.get('state')
  const e = ires(); await importHandler(ireq('GET', `/api/social-import/callback?error=access_denied&state=${encodeURIComponent(st)}`, { headers: { cookie: `he_si_csrf=${nonce}` } }), e, { env: DENV, svc })
  assert.equal(e.headers.location, 'https://highenergy.app/admin/social?error=access_denied')
}
console.log('social posting targets: all tests passed')

// ── picked Instagram account: an animated video flyer is posted as a Reel ──
{
  const { readFileSync } = await import('node:fs')
  const nye = readFileSync('/workspace/pass-fix/ig-reel-check/nye.mp4')
  const VID = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1797605731081-o6igiwdk.mp4'
  const id1 = card(1).id
  const w = world({ targets: [target('ci', 'instagram', '2001', TOK.IG)], mediaRows: { [id1]: { flyer_media_type: 'video', flyer_media_url: VID } } })
  const f = async (url, init) => (String(url) === VID ? new Response(nye, { status: 200 }) : w.fetch(url, init))
  const r = res()
  await handler(req('POST', 'post', { token: ADMIN, body: { set_id: SET, platforms: ['instagram'] } }), r, { env: ENV, fetch: f, r2, log: () => {}, sleep: async () => {} })
  const j = r.json()
  assert.equal(j.results.find(x => x.platform === 'instagram').status, 'posted')
  const m = w.calls.graph.filter(c => c.method === 'POST' && c.path === '2001/media')
  assert.equal(m.length, 1); assert.equal(m[0].params.media_type, 'REELS'); assert.match(m[0].params.video_url, /social\/reels/)
  assert.equal(m[0].token, TOK.IG)
  noTokenLeak(w, r)
  console.log('social posting targets reels: ok')
}

// ── picked Instagram account: pending Reel requeues container, resumes via post/tick without duplicates, and records ERROR if IG rejects ──
{
  const { readFileSync } = await import('node:fs')
  const nye = readFileSync('/workspace/pass-fix/ig-reel-check/nye.mp4')
  const VID = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/1797605731081-o6igiwdk.mp4'
  const id1 = card(1).id
  let state2001 = 'IN_PROGRESS'
  let savedPostError = null
  const patched = []
  const w = world({
    targets: [target('ci1', 'instagram', '2001', TOK.IG), target('ci2', 'instagram', '2002', TOK.A)],
    mediaRows: { [id1]: { flyer_media_type: 'video', flyer_media_url: VID } },
    graph: {
      c_2001: (m) => m === 'GET' ? [200, { status_code: state2001, ...(state2001 === 'ERROR' ? { status: 'video codec error' } : {}) }] : null,
      c_2002: (m) => m === 'GET' ? [200, { status_code: 'FINISHED' }] : null,
    },
  })
  const origFetch = w.fetch
  const f = async (url, init) => {
    const u = String(url)
    if (u === VID) return new Response(nye, { status: 200 })
    if (u.includes('/rest/v1/social_posts?') && init?.method === 'PATCH') { patched.push(JSON.parse(init.body)); return new Response('', { status: 204 }) }
    if (u.endsWith('/rest/v1/rpc/social_post_begin')) {
      const r = await origFetch(url, init)
      const data = await r.json()
      for (const p of data.posts) if (p.platform === 'instagram') p.error = savedPostError
      return Response.json(data)
    }
    if (u.endsWith('/rest/v1/rpc/social_post_finish')) {
      const body = JSON.parse(init.body)
      savedPostError = body.p_ok ? null : body.p_error
      return origFetch(url, init)
    }
    return origFetch(url, init)
  }
  let now = 1000
  const sleep = async (ms) => { now += ms }
  // Attempt 1: 2001 stays IN_PROGRESS (pending), 2002 finishes and posts immediately
  let r = res()
  await handler(req('POST', 'post', { token: ADMIN, body: { set_id: SET, platforms: ['instagram'] } }), r, { env: ENV, fetch: f, r2, log: () => {}, now: () => now, sleep })
  let j = r.json()
  assert.equal(j.results[0].status, 'scheduled')
  assert.equal(j.results[0].pending_reel, true)
  assert.equal(w.finishes[0].p_requeue, true)
  assert.match(w.finishes[0].p_error, /\[ig_reel:2001=c_2001\]/)
  assert.equal(patched.length, 1)
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === '2001/media').length, 1)
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === '2002/media_publish').length, 1)
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === '2001/media_publish').length, 0)

  // Attempt 2: 2001 finishes -> 2001 publishes using c_2001 (no duplicate container), 2002 is skipped (no duplicate post!)
  state2001 = 'FINISHED'
  now = 1000
  r = res()
  await handler(req('POST', 'post', { token: ADMIN, body: { set_id: SET, platforms: ['instagram'] } }), r, { env: ENV, fetch: f, r2, log: () => {}, now: () => now, sleep })
  j = r.json()
  assert.equal(j.results[0].status, 'posted')
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === '2001/media').length, 1, 'no duplicate container for 2001')
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === '2001/media_publish').length, 1, '2001 published once')
  assert.equal(w.calls.graph.filter(c => c.method === 'POST' && c.path === '2002/media_publish').length, 1, '2002 still published only once')
  assert.equal(w.finishes[1].p_ok, true)
  noTokenLeak(w, r)

  // Separate case: Instagram reports ERROR on resume -> row fails with IG error, not requeued
  let errSaved = 'reel_processing: Instagram is still processing the video [ig_reel:2001=c_2001]'
  const wErr = world({
    targets: [target('ci1', 'instagram', '2001', TOK.IG)],
    mediaRows: { [id1]: { flyer_media_type: 'video', flyer_media_url: VID } },
    graph: { c_2001: (m) => m === 'GET' ? [200, { status_code: 'ERROR', status: 'video codec error' }] : null },
  })
  const fErr = async (url, init) => {
    const u = String(url)
    if (u.endsWith('/rest/v1/rpc/social_post_begin')) {
      const rr = await wErr.fetch(url, init)
      const data = await rr.json()
      data.posts[0].error = errSaved
      return Response.json(data)
    }
    return wErr.fetch(url, init)
  }
  r = res()
  await handler(req('POST', 'post', { token: ADMIN, body: { set_id: SET, platforms: ['instagram'] } }), r, { env: ENV, fetch: fErr, r2, log: () => {}, sleep: async () => {} })
  j = r.json()
  assert.equal(j.results[0].status, 'failed')
  assert.match(j.results[0].error, /ERROR: video codec error/)
  assert.equal(wErr.finishes[0].p_ok, false)
  assert.equal(wErr.finishes[0].p_requeue, false)
  assert.equal(wErr.calls.graph.filter(c => c.method === 'POST' && c.path === '2001/media').length, 0, 'did not create new container')
  console.log('social posting targets pending reels: ok')
}
