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

async function call(o = {}) {
  const calls = [], logs = []
  const env = o.env ?? ENV
  const auth = Object.hasOwn(o, 'auth') ? o.auth : SECRET
  const query = o.query ?? 'username=vdj_wada'
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    calls.push({ u, init })
    const a = String(init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return a === ADMIN || a === MEMBER
      ? Response.json({ id: '00000000-0000-4000-a000-000000000013' }) : new Response('{}', { status: 401 })
    if (u.pathname === '/rest/v1/rpc/he_is_admin') return Response.json(a === ADMIN)
    if (u.pathname === '/rest/v1/rpc/social_post_targets_for') {
      if (o.dbError) throw new Error('db failed ' + TOKEN + ' ' + SECRET)
      assert.deepEqual(JSON.parse(init.body), { p_platform: 'instagram' })
      if (o.targets === null) return Response.json({ code: 'PGRST202', message: 'missing' }, { status: 404 })
      return Response.json(o.targets ?? [target()])
    }
    if (u.host === 'graph.facebook.com') {
      if (o.graph) return o.graph()
      return Response.json({ business_discovery: profile, id: '2001' }, { headers: {
        'x-app-usage': '{"call_count":3,"total_time":1,"total_cputime":1}',
        'x-business-use-case-usage': '{"2001":[{"type":"instagram","call_count":2}]}',
      } })
    }
    if (u.pathname === '/rest/v1/discovery_sources' && init.method === 'PATCH') {
      assert.equal(a, SECRET)
      assert.ok(JSON.parse(init.body).last_checked_at)
      return new Response(null, { status: 204 })
    }
    throw new Error('unexpected request to ' + u.host + u.pathname)
  }
  const params = new URLSearchParams(query)
  const q = { action: 'instagram-discovery' }
  for (const [k, v] of params) q[k] = Object.hasOwn(q, k) ? [].concat(q[k], v) : v
  const req = { method: o.method || 'GET', url: '/api/social/instagram-discovery?' + query, query: q,
    headers: auth == null ? {} : { authorization: 'Bearer ' + auth } }
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' } }
  await handler(req, res, { env, fetch, log: (l) => logs.push(l) })
  assert.equal(res.headers['cache-control'], 'no-store')
  const all = res.body + JSON.stringify(logs)
  for (const t of [TOKEN, USER_TOKEN, SECRET, KEY, ENV.SUPABASE_SERVICE_ROLE_KEY]) assert.ok(!all.includes(t), 'secret leaked')
  const graph = calls.filter(c => c.u.host === 'graph.facebook.com')
  return { status: res.statusCode, body: JSON.parse(res.body), calls, graph, logs }
}

// Bearer secret: one read-only Graph call, public fields only.
{
  const r = await call()
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.graph.length, 1)
  const g = r.graph[0]
  assert.equal(g.init.method, 'GET')
  assert.equal(g.u.pathname, '/v24.0/2001')
  assert.equal(g.init.headers.Authorization, 'Bearer ' + USER_TOKEN)
  assert.deepEqual([...g.u.searchParams.keys()], ['fields'])
  assert.equal(g.u.searchParams.get('fields'), 'business_discovery.username(vdj_wada){username,name,followers_count,media_count,media.limit(12){id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_url,media_type,thumbnail_url}}}')
  assert.deepEqual(r.calls.filter(c => c.u.host !== 'graph.facebook.com').map(c => c.u.pathname), ['/rest/v1/rpc/social_post_targets_for', '/rest/v1/discovery_sources'])
  assert.equal(r.body.account.name, 'VDJ Wada')
  assert.equal(r.body.account.media.length, 2)
  assert.equal(r.body.account.media[0].thumbnail_url, 'https://cdn.test/thumb.jpg')
  assert.deepEqual(r.body.account.media[1].children, [{ media_url: 'https://cdn.test/a.jpg', media_type: 'IMAGE' }])
  assert.ok(!JSON.stringify(r.body).includes('hidden'))
  assert.ok(!JSON.stringify(r.body).includes('paging'))
  assert.equal(r.body.usage['x-app-usage'].call_count, 3)
  assert.equal(r.body.usage['x-business-use-case-usage']['2001'][0].call_count, 2)
}

// Admin works with or without the secret; everyone else is refused.
assert.equal((await call({ auth: ADMIN })).status, 200)
const noSecret = { ...ENV }; delete noSecret.IG_DISCOVERY_SECRET
assert.equal((await call({ auth: ADMIN, env: noSecret })).status, 200)
for (const auth of [null, '', 'wrong', MEMBER, 'cron-secret']) {
  const r = await call({ auth })
  assert.ok([401, 403].includes(r.status), String(auth) + ': ' + r.status)
  assert.equal(r.graph.length, 0)
}
for (const value of [undefined, '', '   ']) {
  const env = { ...ENV, IG_DISCOVERY_SECRET: value }
  for (const auth of [SECRET, value ?? '', null]) {
    const r = await call({ env, auth })
    assert.equal(r.status, 401)
    assert.equal(r.graph.length, 0)
  }
}

// The discovery secret does not unlock other social actions.
{
  const res = { statusCode: 0, setHeader() {}, end() {} }
  await handler({ method: 'GET', url: '/api/social/meta-status', query: { action: 'meta-status' }, headers: { authorization: 'Bearer ' + SECRET } },
    res, { env: ENV, fetch: async () => new Response('{}', { status: 401 }) })
  assert.equal(res.statusCode, 401)
}

// Method, username and limit validation happen before any data lookup.
{
  const r = await call({ method: 'POST' })
  assert.equal(r.status, 405)
}
for (const name of ['', '@vdj_wada', 'a'.repeat(31), 'bad name', 'x){id}', 'a,b', 'a/b', 'émile', 'abc\n']) {
  const r = await call({ query: 'username=' + encodeURIComponent(name) })
  assert.equal(r.status, 400, name)
  assert.equal(r.calls.length, 0)
}
assert.equal((await call({ query: '' })).status, 400)
assert.equal((await call({ query: 'username=a&username=b' })).status, 400)
for (const limit of ['', '0', '26', '-1', '1.5', 'abc', '100']) {
  const r = await call({ query: 'username=vdj_wada&limit=' + encodeURIComponent(limit) })
  assert.equal(r.status, 400, limit)
  assert.equal(r.calls.length, 0)
}
{
  const r = await call({ query: 'username=' + 'a'.repeat(26) + '._12' + '&limit=25' })
  assert.equal(r.status, 200)
  assert.ok(r.graph[0].u.searchParams.get('fields').includes('media.limit(25)'))
}

// Meta errors preserve redacted details and usage; rate limits return 429.
{
  const r = await call({ graph: () => Response.json({ error: { code: 10, error_subcode: 33, message: 'permission denied ' + TOKEN + ' access_token=another' } },
    { status: 400, headers: { 'x-app-usage': '{"call_count":9}' } }) })
  assert.equal(r.status, 502)
  assert.deepEqual(r.body.meta, { code: 10, subcode: 33, message: 'permission denied [redacted] access_token=[redacted]' })
  assert.equal(r.body.usage['x-app-usage'].call_count, 9)
}
assert.equal((await call({ graph: () => Response.json({ error: { code: 4, message: 'limit' } }, { status: 400 }) })).status, 429)
assert.equal((await call({ graph: () => { throw new Error('network ' + TOKEN) } })).status, 502)
assert.equal((await call({ graph: () => new Response('bad gateway', { status: 502 }) })).status, 502)
assert.equal((await call({ dbError: true })).status, 500)

// Connection problems and legacy fallback.
for (const targets of [[], [target({ status: 'revoked' })], [target({ token_ciphertext: 'broken' })]]) {
  const r = await call({ targets })
  assert.equal(r.status, 503)
  assert.equal(r.graph.length, 0)
}
{
  const legacy = { ...ENV, META_APP_ID: '1', META_APP_SECRET: 's', META_PAGE_ID: '9999', META_IG_BUSINESS_ID: '8888', META_SYSTEM_USER_TOKEN: 'legacy-token-value', META_GRAPH_VERSION: 'v25.0' }
  const r = await call({ targets: null, env: legacy })
  assert.equal(r.status, 200)
  assert.equal(r.graph[0].u.pathname, '/v25.0/8888')
}

// The same encrypted value keeps the Page token for posting and import.
{
  const t = target()
  assert.match(t.token_ciphertext, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  assert.ok(!t.token_ciphertext.includes(USER_TOKEN))
  assert.equal(openToken(t.token_ciphertext, KEY), TOKEN)
  assert.equal(openConnectionTokens(t.token_ciphertext, KEY).userToken, USER_TOKEN)
  const plan = resolveTargets('instagram', [t], {})
  assert.equal(tokenFor(plan.targets[0], { meta: {}, tokenKey: KEY, openToken }), TOKEN)
  const legacy = sealToken(TOKEN, KEY)
  assert.equal(openToken(legacy, KEY), TOKEN)
  assert.deepEqual(openConnectionTokens(legacy, KEY), { token: TOKEN, userToken: null, userExpiresAt: null })
  const account = { platform: 'instagram', token_kind: 'page', token: TOKEN }
  assert.equal(openConnectionTokens(sealConnectionToken(account, { userToken: USER_TOKEN }, KEY), KEY).userToken, null)
}
{
  const r = await call({ targets: [target({ token_kind: 'user', token_ciphertext: sealToken(USER_TOKEN, KEY) })] })
  assert.equal(r.status, 200)
  assert.equal(r.graph[0].init.headers.Authorization, 'Bearer ' + USER_TOKEN)
}
// Legacy, declined, and expired connections ask for a reconnect without stopping posting.
for (const t of [
  target({ scopes: SCOPES.filter(s => s !== 'instagram_manage_insights') }),
  target({ token_ciphertext: sealToken(TOKEN, KEY) }),
  target({ token_ciphertext: bundle(new Date(Date.now() - 1000).toISOString()) }),
]) {
  const r = await call({ targets: [t] })
  assert.equal(r.status, 503)
  assert.equal(r.body.error, 'reconnect_for_discovery')
  assert.match(r.body.message, /Reconnect to enable Instagram lookups/)
  assert.equal(r.graph.length, 0)
  assert.equal(resolveTargets('instagram', [t], {}).targets[0].problem, null)
  if (!t.scopes.includes('instagram_manage_insights')) assert.match(r.body.message, /instagram_manage_insights/)
}
{
  const r = await call({ targets: [target({ connection_id: 'old', scopes: SCOPES.filter(s => s !== 'instagram_manage_insights') }), target()] })
  assert.equal(r.status, 200)
  assert.equal(r.graph[0].init.headers.Authorization, 'Bearer ' + USER_TOKEN)
}
{
  const r = await call({ graph: () => Response.json({ error: { code: 190, message: 'expired ' + USER_TOKEN + ' ' + TOKEN } }, { status: 400 }) })
  assert.equal(r.status, 502)
  assert.match(r.body.message, /Reconnect to enable Instagram lookups/)
  assert.equal(r.body.meta.message, 'expired [redacted] [redacted]')
}

// Admin status reports flags only and refuses non-admins and the sweep secret.
async function statusCall(auth, method = 'GET') {
  const connections = [target({ connection_id: 'ready' }), target({ connection_id: 'old', scopes: SCOPES.filter(s => s !== 'instagram_manage_insights') })]
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const a = String(init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return a === ADMIN || a === MEMBER ? Response.json({ id: '00000000-0000-4000-a000-000000000013' }) : new Response('{}', { status: 401 })
    if (u.pathname === '/rest/v1/rpc/he_is_admin') return Response.json(a === ADMIN)
    if (u.pathname === '/rest/v1/rpc/social_post_target_list') return Response.json(connections.map(c => ({ id: c.connection_id, platform: 'instagram', status: 'active' })))
    if (u.pathname === '/rest/v1/social_connections') {
      assert.equal(a, ADMIN)
      return Response.json(connections.map(c => ({ id: c.connection_id, scopes: c.scopes })))
    }
    if (u.pathname === '/rest/v1/rpc/social_connection_token') {
      const id = JSON.parse(init.body).p_connection_id
      return Response.json(connections.find(c => c.connection_id === id))
    }
    throw new Error('unexpected request ' + u.pathname)
  }
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k,v) { this.headers[k] = v }, end(b) { this.body = b || '' } }
  await handler({ method, url: '/api/social/instagram-discovery-status', query: { action: 'instagram-discovery-status' }, headers: auth ? { authorization: 'Bearer ' + auth } : {} },
    res, { env: ENV, fetch, log() {} })
  for (const secret of [TOKEN, USER_TOKEN, KEY, 'token_ciphertext']) assert.ok(!res.body.includes(secret))
  return { status: res.statusCode, body: JSON.parse(res.body) }
}
{
  const r = await statusCall(ADMIN)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.connections[0].ready, true)
  assert.equal(r.body.connections[1].ready, false)
  assert.deepEqual(r.body.connections[1].missing_scopes, ['instagram_manage_insights'])
  assert.match(r.body.connections[1].message, /Reconnect to enable Instagram lookups/)
  for (const auth of [null, MEMBER, SECRET]) assert.ok([401,403].includes((await statusCall(auth)).status))
  assert.equal((await statusCall(ADMIN, 'POST')).status, 405)
}

{
  const r = await call({ targets: [target({ scopes: SCOPES.filter(s => s !== 'instagram_manage_insights') })],
    env: { ...ENV, META_APP_ID: '111', META_IMPORT_APP_ID: '222', META_IMPORT_APP_SECRET: 'private-app-secret' } })
  assert.equal(r.body.meta_app_id, '222')
  assert.equal(r.body.meta_app_url, 'https://developers.facebook.com/apps/222/')
  assert.ok(!JSON.stringify(r.body).includes('private-app-secret'))
}

console.log('instagramDiscovery tests passed')
