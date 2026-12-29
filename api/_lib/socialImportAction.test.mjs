// /api/social-import/* with every outside service mocked (Supabase RPCs, Meta Graph, the CDN, analyse-flyer, storage).
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createHmac } from 'node:crypto'
import sharp from 'sharp'
import handler from '../social-import/[action].js'
import { authorizeUrl, b64u, FB_SCOPES, importEnv, openConnectionTokens, openToken, signState } from './socialImport.js'

const UID = '00000000-0000-4000-a000-000000000002'
const OTHER = '00000000-0000-4000-a000-000000000004'
const KEY = Buffer.alloc(32, 3).toString('base64')
const BASE_ENV = {
  META_IMPORT_ENABLED: '1', META_APP_ID: '123', META_APP_SECRET: 'appsecret', META_IMPORT_STATE_SECRET: 's'.repeat(40), META_IMPORT_TOKEN_KEY: KEY,
  META_IMPORT_VERIFY_TOKEN: 'verify-me', CRON_SECRET: 'cron', SUPABASE_SERVICE_ROLE_KEY: 'svc', R2_PUBLIC_BASE: 'https://pub-0123456789abcdef0123456789abcdef.r2.dev',
  META_GRAPH_VERSION: 'v27.0', META_IMPORT_CLASSIFIER: 'heuristic',
}
const JPG = await sharp({ create: { width: 40, height: 50, channels: 3, background: '#a03' } }).jpeg().toBuffer()

function req(method, url, { body, headers = {}, raw } = {}) {
  const buf = raw ?? (body === undefined ? Buffer.alloc(0) : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
  const r = Readable.from([buf])
  r.method = method; r.url = url; r.headers = { 'content-type': 'application/json', ...headers }; r.query = { action: new URL(url, 'http://x').pathname.split('/').pop() }
  return r
}
function res() {
  const h = {}
  return { statusCode: 200, headers: h, body: '', writableEnded: false, setHeader(k, v) { h[k.toLowerCase()] = v }, end(b) { this.body = b || ''; this.writableEnded = true },
           json() { return JSON.parse(this.body) } }
}

// fake service RPCs (in memory)
function fakeDb() {
  const db = { conns: [], items: [], calls: [], drafted: [], deleted: [] }
  db.svc = async (fn, a) => {
    db.calls.push([fn, a])
    switch (fn) {
      case 'social_connection_upsert': {
        if (a.p_owner === OTHER) { const e = new Error('x'); throw Object.assign(e, { status: 403 }) }
        const c = { id: `0000000${db.conns.length}-0000-4000-8000-00000000000${db.conns.length}`, owner_id: a.p_owner, platform: a.p_platform, auth_kind: a.p_auth_kind,
          account_id: a.p_account_id, page_id: a.p_page_id, status: 'active', username: a.p_username, token_ciphertext: a.p_token_ciphertext, token_kind: a.p_token_kind,
          token_expires_at: a.p_token_expires_at, can_create: true, meta_user_id: a.p_meta_user_id }
        db.conns.push(c); return { id: c.id }
      }
      case 'social_connections_due': return db.conns.filter(c => c.status === 'active').map(c => c.id)
      case 'social_connection_token': return db.conns.find(c => c.id === a.p_connection_id) || null
      case 'social_import_known_media': return db.items.filter(i => a.p_media_ids.includes(i.media_id)).map(i => i.media_id)
      case 'social_import_upsert_item': { const dup = db.items.find(i => i.media_id === a.p_item.media_id); if (dup) return { id: dup.id, inserted: false }
        const it = { id: `i${db.items.length}`, connection_id: a.p_connection_id, ...a.p_item }; db.items.push(it); return { id: it.id, inserted: true } }
      case 'social_connection_mark': return { ok: true }
      case 'social_import_enqueue': return a.p_account_ids.filter(id => db.conns.some(c => c.account_id === id)).length
      case 'social_import_item_drafted': db.drafted.push(a); return { status: 'drafted' }
      case 'social_connection_disconnect': { const c = db.conns.find(x => x.id === a.p_id); c.status = 'revoked'; return { items_deleted: 2, storage_keys: [`u/${c.owner_id}/social-ig-1-0.jpg`, 'u/evil/x.jpg'] } }
      case 'social_import_delete_meta_user': db.deleted.push(a); return { connections_deleted: 1, items_deleted: 3, storage_keys: [`u/${UID}/social-fb-1_2-0.jpg`, '../etc'] }
      case 'social_import_deletion_status': return { status: 'completed', completed_at: '2026-12-07T21:00:00Z', connections_deleted: 1, items_deleted: 3 }
      default: throw new Error(`unexpected svc ${fn}`)
    }
  }
  return db
}

// fake network: Graph, CDN, user RPCs, analyse-flyer
function fakeNet({ creator = true, item = null, analyse = null } = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url); calls.push({ url: u, init })
    const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop()
      if (fn === 'he_can_create') return J(creator)
      if (fn === 'he_is_admin') return J(false)
      if (fn === 'import_item_for_draft') return item ? J(item) : J({ message: 'No such import item', details: 'not_found', code: 'P0002' }, 400)
      if (fn === 'my_social_connections') return J([{ id: '00000000-0000-4000-8000-000000000000', status: 'active', last_synced_at: new Date().toISOString() }])
      return J({ message: 'no', details: 'x' }, 400)
    }
    if (u.hostname === 'graph.facebook.com') {
      const p = u.pathname.replace(/^\/v\d+\.\d+\//, '')
      if (p === 'oauth/access_token') return J(u.searchParams.get('grant_type') === 'fb_exchange_token' ? { access_token: 'EAALONGUSERTOKEN1234567890abcdef', expires_in: 5184000 } : { access_token: 'EAASHORT1234567890abcdefghij' })
      if (p === 'me') return J({ id: '5550001', name: 'Promo' })
      if (p === 'me/permissions') return J({ data: [{ permission: 'pages_show_list', status: 'granted' }, { permission: 'instagram_basic', status: 'granted' }, { permission: 'x', status: 'declined' }] })
      if (p === 'debug_token') return J({ data: { data_access_expires_at: 1900000000 } })
      if (p === 'me/accounts') return J({ data: [{ id: '777', name: 'Club Page', access_token: 'EAAPAGETOKEN1234567890abcdefgh', instagram_business_account: { id: '17841400000000001', username: 'club_ig' } }] })
      if (p === '777/subscribed_apps') return J({ success: true })
      if (p === '17841400000000001/media') return J({ data: [
        { id: '9001', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/f.jpg', permalink: 'https://www.instagram.com/p/A/', caption: 'SAT DEC 19 doors 9pm $20 tickets link in bio', timestamp: new Date().toISOString() },
        { id: '9002', media_type: 'IMAGE', media_url: 'https://evil.example/x.jpg', permalink: 'https://www.instagram.com/p/B/', caption: 'hi', timestamp: new Date().toISOString() },
        { id: '9003', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/old.jpg', caption: 'old', timestamp: '2020-01-01T00:00:00+0000' }] })
      if (p === '17841400000000001/stories') return J({ data: [] })
      if (p === '777/posts') return J({ data: [] })
      return J({ error: { message: `no route ${p}`, code: 100 } }, 400)
    }
    if (u.hostname.endsWith('cdninstagram.com') || u.hostname.endsWith('r2.dev')) return new Response(JPG, { headers: { 'content-type': 'image/jpeg', 'content-length': String(JPG.length) } })
    if (u.pathname === '/functions/v1/analyse-flyer') return analyse ? analyse(init) : J({ title: 'Night', event_date: '2026-12-19', year_inferred: true })
    throw new Error(`unexpected fetch ${url}`)
  }
  return { fetch, calls }
}
const store = () => { const s = { puts: [], dels: [] }; s.put = async (k, b) => { s.puts.push([k, b.length]); return `${BASE_ENV.R2_PUBLIC_BASE}/${k}` }; s.del = async (k) => { s.dels.push(...k) }; return s }
const user = (id = UID) => async (t) => (t === 'tok' ? { id, token: t } : null)
async function call(r, deps) { const out = res(); await handler(r, out, deps); return out }
const auth = { authorization: 'Bearer tok' }

// ── dark by default ──
{
  const db = fakeDb(), net = fakeNet()
  const o = await call(req('POST', '/api/social-import/connect', { body: {}, headers: auth }), { env: { ...BASE_ENV, META_IMPORT_ENABLED: '' }, fetch: net.fetch, svc: db.svc, userFromToken: user() })
  assert.equal(o.statusCode, 503); assert.equal(o.json().error, 'import_disabled')
  const w = await call(req('GET', '/api/social-import/tick', { headers: { authorization: 'Bearer cron' } }), { env: { ...BASE_ENV, META_IMPORT_ENABLED: '' }, svc: db.svc })
  assert.deepEqual(w.json(), { skipped: 'import_disabled' })
}

// ── connect: gate + state + CSRF cookie ──
let state, nonce
{
  const db = fakeDb()
  let o = await call(req('POST', '/api/social-import/connect', { body: {} }), { env: BASE_ENV, fetch: fakeNet().fetch, svc: db.svc, userFromToken: user() })
  assert.equal(o.statusCode, 401)
  o = await call(req('POST', '/api/social-import/connect', { body: {}, headers: auth }), { env: BASE_ENV, fetch: fakeNet({ creator: false }).fetch, svc: db.svc, userFromToken: user() })
  assert.equal(o.statusCode, 403); assert.equal(o.json().error, 'he_cannot_create')
  o = await call(req('POST', '/api/social-import/connect', { body: { provider: 'instagram' }, headers: auth }), { env: BASE_ENV, fetch: fakeNet().fetch, svc: db.svc, userFromToken: user() })
  assert.equal(o.json().error, 'provider_unavailable', 'Instagram Login only when META_IG_APP_* are set')
  o = await call(req('POST', '/api/social-import/connect', { body: { provider: 'facebook' }, headers: auth }), { env: BASE_ENV, fetch: fakeNet().fetch, svc: db.svc, userFromToken: user(), now: () => Date.now() })
  assert.equal(o.statusCode, 200)
  const u = new URL(o.json().url)
  assert.equal(u.hostname, 'www.facebook.com'); state = u.searchParams.get('state')
  nonce = /he_si_csrf=([^;]+)/.exec(o.headers['set-cookie'])[1]
  assert.match(o.headers['set-cookie'], /HttpOnly; Secure; SameSite=Lax/)
}

// ── callback: CSRF, exchange, encrypted storage, webhook subscribe ──
{
  const db = fakeDb(), net = fakeNet(); const waits = []
  const deps = { env: BASE_ENV, fetch: net.fetch, svc: db.svc, store: store(), waitUntil: (p) => waits.push(p) }
  let o = await call(req('GET', `/api/social-import/callback?code=abc&state=${encodeURIComponent(state)}`), deps)
  assert.equal(o.statusCode, 302); assert.match(o.headers.location, /\/import\?error=csrf$/, 'no cookie -> refused')
  o = await call(req('GET', `/api/social-import/callback?code=abc&state=${encodeURIComponent(state)}`, { headers: { cookie: 'he_si_csrf=wrong' } }), deps)
  assert.match(o.headers.location, /error=csrf/)
  o = await call(req('GET', '/api/social-import/callback?error=access_denied&error_reason=user_denied'), deps)
  assert.match(o.headers.location, /error=access_denied/)
  o = await call(req('GET', `/api/social-import/callback?code=abc&state=${encodeURIComponent(state)}`, { headers: { cookie: `he_si_csrf=${nonce}` } }), deps)
  assert.equal(o.statusCode, 302); assert.equal(o.headers.location, 'https://highenergy.app/import?connected=2')
  assert.match(o.headers['set-cookie'], /Max-Age=0/, 'CSRF cookie cleared')
  assert.deepEqual(db.conns.map(c => [c.platform, c.account_id, c.page_id, c.token_kind]), [['facebook_page', '777', null, 'page'], ['instagram', '17841400000000001', '777', 'page']])
  for (const c of db.conns) {
    assert.ok(!c.token_ciphertext.includes('EAA'), 'only ciphertext reaches the database')
    assert.equal(openToken(c.token_ciphertext, KEY), 'EAAPAGETOKEN1234567890abcdefgh')
    assert.equal(c.meta_user_id, '5550001')
  }
  const up = db.calls.find(c => c[0] === 'social_connection_upsert')[1]
  assert.deepEqual(up.p_scopes, ['pages_show_list', 'instagram_basic']); assert.equal(up.p_data_access_expires_at, new Date(1900000000 * 1000).toISOString()); assert.equal(up.p_owner, UID)
  assert.ok(net.calls.some(c => c.url.pathname.endsWith('/777/subscribed_apps') && c.init.method === 'POST'), 'Page subscribed to the feed webhook')
  assert.ok(net.calls.filter(c => c.url.hostname === 'graph.facebook.com').every(c => c.url.pathname.startsWith('/v27.0/')), 'configured Graph version')
  assert.equal(waits.length, 1, 'first sync started in the background'); await waits[0]
  assert.equal(db.items.length, 1, 'background sync imported the one recent CDN image')
  // replayed state with another user's (forged) payload
  const forged = signState({ userId: OTHER, provider: 'facebook', nonce: 'n1' }, 'x'.repeat(40))
  o = await call(req('GET', `/api/social-import/callback?code=abc&state=${encodeURIComponent(forged)}`, { headers: { cookie: 'he_si_csrf=n1' } }), deps)
  assert.match(o.headers.location, /error=bad_state/)
}

// ── sync (tick): dedupe, CDN allow-list, lookback, classifier ──
{
  const db = fakeDb(), net = fakeNet(), st = store()
  const deps = { env: BASE_ENV, fetch: net.fetch, svc: db.svc, store: st }
  await db.svc('social_connection_upsert', { p_owner: UID, p_platform: 'instagram', p_account_id: '17841400000000001', p_page_id: '777', p_token_kind: 'page', p_auth_kind: 'facebook_login',
    p_token_ciphertext: (await import('./socialImport.js')).sealToken('EAAPAGETOKEN1234567890abcdefgh', KEY) })
  let o = await call(req('GET', '/api/social-import/tick', { headers: { authorization: 'Bearer nope' } }), deps)
  assert.equal(o.statusCode, 401)
  o = await call(req('GET', '/api/social-import/tick', { headers: { authorization: 'Bearer cron' } }), deps)
  const j = o.json()
  assert.equal(j.synced, 1); assert.equal(j.new, 1); assert.equal(j.results[0].fetched, 2, 'the 2020 post is outside the lookback'); assert.equal(j.results[0].item_errors, 1, 'non-Meta CDN host refused')
  assert.equal(db.items[0].media_id, '9001'); assert.equal(db.items[0].is_flyer, true); assert.equal(db.items[0].classify_method, 'heuristic')
  assert.equal(db.items[0].media[0].key, `u/${UID}/social-ig-9001-0.jpg`); assert.match(db.items[0].media[0].sha256, /^[0-9a-f]{64}$/)
  assert.ok(!net.calls.some(c => c.url.hostname === 'evil.example'), 'never fetched the foreign host')
  assert.ok(!JSON.stringify(j).includes('EAA'), 'no token in the response')
  o = await call(req('GET', '/api/social-import/tick', { headers: { authorization: 'Bearer cron' } }), deps)
  assert.equal(o.json().new, 0, 'second run: deduped'); assert.equal(st.puts.length, 1, 'image copied once')
}

// ── webhook ──
{
  const db = fakeDb(); const waits = []
  db.conns.push({ id: 'c1', account_id: '777', platform: 'facebook_page', status: 'active' })
  const deps = { env: BASE_ENV, fetch: fakeNet().fetch, svc: db.svc, store: store(), waitUntil: (p) => waits.push(p) }
  let o = await call(req('GET', '/api/social-import/webhook?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=verify-me'), deps)
  assert.equal(o.statusCode, 200); assert.equal(o.body, '1158201444')
  o = await call(req('GET', '/api/social-import/webhook?hub.mode=subscribe&hub.challenge=1&hub.verify_token=wrong'), deps)
  assert.equal(o.statusCode, 403)
  const body = Buffer.from(JSON.stringify({ object: 'page', entry: [{ id: '777', time: 1, changes: [{ field: 'feed', value: { item: 'photo', verb: 'add', post_id: '777_1' } }] }] }))
  o = await call(req('POST', '/api/social-import/webhook', { raw: body, headers: { 'x-hub-signature-256': 'sha256=' + 'a'.repeat(64) } }), deps)
  assert.equal(o.statusCode, 401, 'bad signature refused')
  const sig = 'sha256=' + createHmac('sha256', 'appsecret').update(body).digest('hex')
  o = await call(req('POST', '/api/social-import/webhook', { raw: body, headers: { 'x-hub-signature-256': sig } }), deps)
  assert.deepEqual(o.json(), { ok: true, queued: 1 }); assert.equal(waits.length, 1)
  assert.deepEqual(db.calls.find(c => c[0] === 'social_import_enqueue')[1], { p_platform: 'facebook_page', p_account_ids: ['777'] })
  o = await call(req('POST', '/api/social-import/webhook', { raw: body, headers: { 'x-hub-signature-256': sig } }), { ...deps, env: { ...BASE_ENV, META_IMPORT_ENABLED: '' } })
  assert.deepEqual(o.json(), { ok: true, queued: 0, ignored: true }, 'dark: acknowledged, nothing queued')
}

// ── draft: our copy -> analyse-flyer as the user -> cached ──
{
  const media = [{ key: `u/${UID}/social-ig-9001-0.jpg`, url: `${BASE_ENV.R2_PUBLIC_BASE}/u/${UID}/social-ig-9001-0.jpg`, mime: 'image/jpeg', width: 40, height: 50, sha256: 'ab' }]
  const item = { id: '00000000-0000-4000-9000-000000000001', platform: 'instagram', permalink: 'https://www.instagram.com/p/A/', caption: 'cap', media, cover_index: 0, owner_id: UID, analysis: null }
  let seen = null
  const net = fakeNet({ item, analyse: async (init) => { seen = init; return new Response(JSON.stringify({ title: 'Night', event_date: '2026-12-19' }), { status: 200 }) } })
  const db = fakeDb()
  const deps = { env: BASE_ENV, fetch: net.fetch, svc: db.svc, userFromToken: user() }
  let o = await call(req('POST', '/api/social-import/draft', { body: { item_id: item.id }, headers: auth }), deps)
  const j = o.json()
  assert.equal(o.statusCode, 200, o.body); assert.equal(j.analysis.title, 'Night'); assert.equal(j.flyer.key, media[0].key); assert.equal(j.source.source_column, 'instagram_post_url')
  assert.equal(seen.headers.Authorization, 'Bearer tok', 'analyse-flyer runs as the user (its role gate applies)')
  assert.ok(JSON.parse(seen.body).imageBase64.length > 100); assert.equal(JSON.parse(seen.body).mimeType, 'image/jpeg')
  assert.equal(db.drafted[0].p_owner, UID); assert.equal(db.drafted[0].p_index, 0)
  assert.ok(!('caption' in j.analysis), 'the caption is never merged into the flyer fields')
  // cached
  const net2 = fakeNet({ item: { ...item, analysis: { title: 'Cached' }, analysis_index: 0 }, analyse: async () => { throw new Error('should not be called') } })
  o = await call(req('POST', '/api/social-import/draft', { body: { item_id: item.id }, headers: auth }), { ...deps, fetch: net2.fetch })
  assert.equal(o.json().cached, true); assert.equal(o.json().analysis.title, 'Cached')
  // gate from analyse-flyer
  const net3 = fakeNet({ item, analyse: async () => new Response(JSON.stringify({ code: 'he_cannot_create', error: 'no' }), { status: 403 }) })
  o = await call(req('POST', '/api/social-import/draft', { body: { item_id: item.id }, headers: auth }), { ...deps, fetch: net3.fetch })
  assert.equal(o.statusCode, 403); assert.equal(o.json().error, 'he_cannot_create')
  // someone else's key / foreign URL in the row is refused
  const net4 = fakeNet({ item: { ...item, media: [{ key: `u/${OTHER}/x.jpg`, url: `${BASE_ENV.R2_PUBLIC_BASE}/u/${OTHER}/x.jpg` }] } })
  o = await call(req('POST', '/api/social-import/draft', { body: { item_id: item.id }, headers: auth }), { ...deps, fetch: net4.fetch })
  assert.equal(o.json().error, 'no_media')
  o = await call(req('POST', '/api/social-import/draft', { body: { item_id: item.id, media_index: 4 }, headers: auth }), deps)
  assert.equal(o.json().error, 'validation')
  o = await call(req('POST', '/api/social-import/draft', { body: { item_id: item.id }, headers: auth }), { ...deps, fetch: fakeNet({ item: null }).fetch })
  assert.equal(o.statusCode, 404); assert.equal(o.json().error, 'not_found')
}

// ── disconnect ──
{
  const db = fakeDb(), net = fakeNet(), st = store()
  const { sealToken } = await import('./socialImport.js')
  db.conns.push({ id: '00000000-0000-4000-8000-0000000000aa', owner_id: UID, platform: 'facebook_page', account_id: '777', status: 'active', token_ciphertext: sealToken('EAAPAGETOKEN1234567890abcdefgh', KEY) })
  net.fetch.bind(null)
  const routes = net.fetch
  const fetch = async (url, init) => (new URL(url).pathname.endsWith('/777/subscribed_apps') && init?.method === 'DELETE' ? new Response('{"success":true}') : routes(url, init))
  let o = await call(req('POST', '/api/social-import/disconnect', { body: { connection_id: '00000000-0000-4000-8000-0000000000aa' }, headers: auth }), { env: BASE_ENV, fetch, svc: db.svc, store: st, userFromToken: user(OTHER) })
  assert.equal(o.statusCode, 404, 'not yours')
  o = await call(req('POST', '/api/social-import/disconnect', { body: { connection_id: '00000000-0000-4000-8000-0000000000aa' }, headers: auth }), { env: BASE_ENV, fetch, svc: db.svc, store: st, userFromToken: user() })
  assert.deepEqual(o.json(), { id: '00000000-0000-4000-8000-0000000000aa', status: 'revoked', items_deleted: 2, images_deleted: 1, meta_revoked: true, meta_note: 'page_unsubscribed' })
  assert.deepEqual(st.dels, [`u/${UID}/social-ig-1-0.jpg`], 'only the owner\'s import copies are deleted')
}

// ── Meta data deletion callback ──
{
  const db = fakeDb(), st = store()
  const payload = b64u(JSON.stringify({ algorithm: 'HMAC-SHA256', issued_at: 1, user_id: '5550001' }))
  const sr = `${b64u(createHmac('sha256', 'appsecret').update(payload).digest())}.${payload}`
  let o = await call(req('POST', '/api/social-import/data-deletion', { body: `signed_request=${sr}`, headers: { 'content-type': 'application/x-www-form-urlencoded' } }), { env: { ...BASE_ENV, META_IMPORT_ENABLED: '' }, svc: db.svc, store: st })
  const j = o.json()
  assert.equal(o.statusCode, 200, o.body); assert.match(j.confirmation_code, /^[0-9A-F]{24}$/)
  assert.equal(j.url, `https://highenergy.app/api/social-import/deletion-status?code=${j.confirmation_code}`, 'works even while the feature is dark')
  assert.equal(db.deleted[0].p_meta_user_id, '5550001'); assert.deepEqual(st.dels, [`u/${UID}/social-fb-1_2-0.jpg`])
  o = await call(req('POST', '/api/social-import/data-deletion', { body: 'signed_request=abc.def', headers: { 'content-type': 'application/x-www-form-urlencoded' } }), { env: BASE_ENV, svc: db.svc, store: st })
  assert.equal(o.statusCode, 400)
  o = await call(req('GET', `/api/social-import/deletion-status?code=${j.confirmation_code}`), { env: BASE_ENV, svc: db.svc })
  assert.match(o.headers['content-type'], /text\/html/); assert.match(o.body, /Status: <b>completed<\/b>/)
}

// ── Meta data deletion / deauthorize: GET / HEAD answer 200 for Meta's dashboard URL check; other methods stay POST only ──
{
  const db = fakeDb()
  for (const [a, src] of [['data-deletion', 'data_deletion'], ['deauthorize', 'deauthorize']]) {
    let o = await call(req('GET', `/api/social-import/${a}`), { env: BASE_ENV, svc: db.svc, store: store() })
    assert.equal(o.statusCode, 200, `${a} GET answers 200 (Meta's URL check)`); assert.match(o.headers['content-type'], /application\/json/)
    assert.deepEqual(o.json(), { ok: true, callback: src, method: 'POST signed_request' })
    o = await call(req('HEAD', `/api/social-import/${a}`), { env: BASE_ENV, svc: db.svc, store: store() })
    assert.equal(o.statusCode, 200, `${a} HEAD answers 200`); assert.equal(o.body, '')
    o = await call(req('PUT', `/api/social-import/${a}`), { env: BASE_ENV, svc: db.svc, store: store() })
    assert.equal(o.statusCode, 405, `${a} PUT stays 405`)
    o = await call(req('POST', `/api/social-import/${a}`, { body: 'signed_request=abc.def', headers: { 'content-type': 'application/x-www-form-urlencoded' } }), { env: BASE_ENV, svc: db.svc, store: store() })
    assert.equal(o.statusCode, 400, `${a} POST with a bad signed_request stays 400`)
  }
  assert.equal(db.deleted.length, 0, 'GET / HEAD / bad POST delete nothing')
}

// ── dry run: connect -> callback without Meta ──
{
  const db = fakeDb(); const env = { ...BASE_ENV, META_IMPORT_DRY_RUN: '1' }
  let o = await call(req('POST', '/api/social-import/connect', { body: {}, headers: auth }), { env, fetch: fakeNet().fetch, svc: db.svc, userFromToken: user() })
  const u = new URL(o.json().url); assert.equal(u.pathname, '/api/social-import/callback'); assert.equal(o.json().dry_run, true)
  const n = /he_si_csrf=([^;]+)/.exec(o.headers['set-cookie'])[1]
  const noNet = async (url) => { throw new Error(`network in dry run: ${url}`) }
  const waits = []
  o = await call(req('GET', u.pathname + u.search, { headers: { cookie: `he_si_csrf=${n}` } }), { env, fetch: noNet, svc: db.svc, store: store(), waitUntil: (p) => waits.push(p) })
  assert.equal(o.headers.location, 'https://highenergy.app/import?connected=2')
  const first = await waits[0]
  assert.equal(first.reduce((k, r) => k + r.new, 0), 4, 'two fake posts per connection')
  const t = await call(req('GET', '/api/social-import/tick', { headers: { authorization: 'Bearer cron' } }), { env, fetch: noNet, svc: db.svc, store: store() })
  assert.equal(t.json().dry_run, true); assert.equal(t.json().new, 0, 'tick: nothing new'); assert.equal(db.items.filter(i => i.is_flyer).length, 2, 'the fake flyers are flyers')
}

// ── sync now: rate limit ──
{
  const db = fakeDb()
  const o = await call(req('POST', '/api/social-import/sync', { body: {}, headers: auth }), { env: BASE_ENV, fetch: fakeNet().fetch, svc: db.svc, userFromToken: user() })
  assert.equal(o.statusCode, 429); assert.equal(o.json().error, 'too_soon')
}
// ── callback: me/accounts empty -> Pages through the business portfolio ──
async function connectState(env = BASE_ENV) {
  const o = await call(req('POST', '/api/social-import/connect', { body: { provider: 'facebook' }, headers: auth }), { env, fetch: fakeNet().fetch, svc: fakeDb().svc, userFromToken: user() })
  return { state: new URL(o.json().url).searchParams.get('state'), nonce: /he_si_csrf=([^;]+)/.exec(o.headers['set-cookie'])[1] }
}
// graph: `biz` describes the business portfolio; `perms` the /me/permissions rows
function bizNet({ accounts = [], businesses = [], owned = {}, client = {}, pageTokens = {}, perms, granular } = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url); calls.push(u)
    const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
    if (u.hostname !== 'graph.facebook.com') throw new Error(`unexpected fetch ${u.hostname}`)
    const p = u.pathname.replace(/^\/v\d+\.\d+\//, '')
    if (p === 'oauth/access_token') return J({ access_token: 'EAALONGUSERTOKEN1234567890abcdef', expires_in: 5184000 })
    if (p === 'me') return J({ id: '5550001', name: 'Promo' })
    if (p === 'me/permissions') return J({ data: perms || [{ permission: 'pages_show_list', status: 'granted' }, { permission: 'instagram_basic', status: 'granted' }, { permission: 'business_management', status: 'declined' }] })
    if (p === 'debug_token') return J({ data: granular ? { granular_scopes: granular } : {} })
    if (p === 'me/accounts') return J({ data: accounts })
    if (p === 'me/businesses') return J({ data: businesses })
    let m = /^(\d+)\/(owned_pages|client_pages)$/.exec(p)
    if (m) return J({ data: (m[2] === 'owned_pages' ? owned : client)[m[1]] || [] })
    m = /^(\d+)$/.exec(p)
    // Real Graph: a Page node has no `tasks` field (only the me/accounts edge does)
    if (m && /(^|,)tasks(,|$)/.test(u.searchParams.get('fields') || '')) return J({ error: { message: '(#100) Tried accessing nonexisting field (tasks)', code: 100 } }, 400)
    if (m && /access_token/.test(u.searchParams.get('fields') || '')) return pageTokens[m[1]] ? J(pageTokens[m[1]]) : J({ error: { message: 'no access', code: 100 } }, 400)
    if (p.endsWith('/subscribed_apps')) return J({ success: true })
    return J({ error: { message: `no route ${p}`, code: 100 } }, 400)
  }
  return { fetch, calls }
}
{
  const { state, nonce } = await connectState()
  const cb = (net, db, logs) => call(req('GET', `/api/social-import/callback?code=abc&state=${encodeURIComponent(state)}`, { headers: { cookie: `he_si_csrf=${nonce}` } }),
    { env: BASE_ENV, fetch: net.fetch, svc: db.svc, store: store(), waitUntil: () => {}, log: (o) => logs.push(o) })
  const IG = { id: '17841400000000009', username: 'biz_ig', name: 'Biz IG' }

  // 1. empty me/accounts, business-owned Page with its token -> connected (Page + linked IG)
  let db = fakeDb(), logs = []
  let net = bizNet({ businesses: [{ id: '900', name: 'Portfolio' }], owned: { 900: [{ id: '778', name: 'Biz Page', access_token: 'EAABIZPAGETOKEN1234567890abcdef', instagram_business_account: IG }] } })
  let o = await cb(net, db, logs)
  assert.equal(o.headers.location, 'https://highenergy.app/import?connected=2', o.headers.location)
  assert.deepEqual(db.conns.map(c => [c.platform, c.account_id]), [['facebook_page', '778'], ['instagram', '17841400000000009']])
  assert.equal(openToken(db.conns[0].token_ciphertext, KEY), 'EAABIZPAGETOKEN1234567890abcdef')
  assert.equal(logs.filter(l => l.callback_no_pages).length, 0)

  // 2. business Page without access_token (client_pages) -> token via GET /{page-id}; same page in owned + client listed once
  db = fakeDb(); logs = []
  net = bizNet({ businesses: [{ id: '900' }], owned: { 900: [{ id: '779', name: 'Shared Page' }] }, client: { 900: [{ id: '779', name: 'Shared Page' }] },
    pageTokens: { 779: { id: '779', access_token: 'EAADIRECTPAGETOKEN1234567890abc' } } })
  o = await cb(net, db, logs)
  assert.equal(o.headers.location, 'https://highenergy.app/import?connected=1', o.headers.location)
  assert.equal(db.conns.length, 1); assert.equal(openToken(db.conns[0].token_ciphertext, KEY), 'EAADIRECTPAGETOKEN1234567890abc')
  assert.equal(net.calls.filter(u => u.pathname.endsWith('/779') && u.searchParams.get('fields')?.startsWith('access_token')).length, 1, 'one token lookup')

  // 3. nothing anywhere -> no_pages with missing= (declined business_management, absent pages_read_engagement), diagnostics logged, no tokens
  db = fakeDb(); logs = []
  net = bizNet({ businesses: [{ id: '900' }] })
  o = await cb(net, db, logs)
  assert.equal(o.headers.location, 'https://highenergy.app/import?error=no_pages&missing=business_management%2Cpages_read_engagement', o.headers.location)
  const d = logs.find(l => l.callback_no_pages)
  assert.deepEqual([d.me_accounts, d.businesses, d.business_pages], [0, 1, 0])
  assert.deepEqual(d.granted, ['pages_show_list', 'instagram_basic']); assert.deepEqual(d.declined, ['business_management'])
  assert.ok(!JSON.stringify(logs).includes('EAA'), 'no tokens in logs')

  // 4. me/accounts has a usable Page -> no business lookup at all
  db = fakeDb(); logs = []
  net = bizNet({ accounts: [{ id: '777', name: 'Club Page', access_token: 'EAAPAGETOKEN1234567890abcdefgh' }], businesses: [{ id: '900' }] })
  o = await cb(net, db, logs)
  assert.equal(o.headers.location, 'https://highenergy.app/import?connected=1')
  assert.ok(!net.calls.some(u => u.pathname.endsWith('/me/businesses')), 'fallback only when needed')

  // 5. business edge errors are tolerated (still no_pages, error noted without tokens)
  db = fakeDb(); logs = []
  const base = bizNet({ businesses: [{ id: '900' }] })
  const failing = { fetch: async (url, init) => /\/900\/(owned|client)_pages/.test(new URL(url).pathname) ? new Response(JSON.stringify({ error: { message: 'Unsupported get request', code: 100 } }), { status: 400 }) : base.fetch(url, init) }
  o = await cb(failing, db, logs)
  assert.match(o.headers.location, /error=no_pages/)
  assert.equal(logs.find(l => l.callback_no_pages).lookup_errors.length, 2)
}


// ── granular_scopes: Pages / businesses Facebook granted the permission for ──
{
  const { state, nonce } = await connectState()
  const cb = (net, db, logs) => call(req('GET', `/api/social-import/callback?code=abc&state=${encodeURIComponent(state)}`, { headers: { cookie: `he_si_csrf=${nonce}` } }),
    { env: BASE_ENV, fetch: net.fetch, svc: db.svc, store: store(), waitUntil: () => {}, log: (o) => logs.push(o) })

  // 7. me/accounts empty, but pages_show_list was granted for a specific Page -> fetched directly -> connected
  let db = fakeDb(), logs = []
  let net = bizNet({ granular: [{ scope: 'pages_show_list', target_ids: ['781'] }, { scope: 'business_management', target_ids: ['900'] }, { scope: 'public_profile' }],
    pageTokens: { 781: { id: '781', name: 'Granular Page', access_token: 'EAAGRANULARPAGETOKEN1234567890ab' } } })
  let o = await cb(net, db, logs)
  assert.equal(o.headers.location, 'https://highenergy.app/import?connected=1', o.headers.location)
  assert.equal(db.conns[0].account_id, '781'); assert.equal(openToken(db.conns[0].token_ciphertext, KEY), 'EAAGRANULARPAGETOKEN1234567890ab')
  assert.ok(!net.calls.some(u => u.pathname.endsWith('/me/businesses')), 'found the Page before the business lookup')

  // 8. me/businesses empty, business_management granted for a business -> its owned_pages searched -> connected
  db = fakeDb(); logs = []
  net = bizNet({ granular: [{ scope: 'business_management', target_ids: ['901'] }], owned: { 901: [{ id: '782', name: 'Portfolio Page', access_token: 'EAAPORTFOLIOPAGETOKEN123456789ab' }] } })
  o = await cb(net, db, logs)
  assert.equal(o.headers.location, 'https://highenergy.app/import?connected=1', o.headers.location)
  assert.equal(db.conns[0].account_id, '782')

  // 9. the live case: everything granted, me/accounts 0, one business with 0 pages, granular targets empty -> no_pages, counts logged
  db = fakeDb(); logs = []
  net = bizNet({ businesses: [{ id: '900' }], perms: ['pages_show_list', 'business_management', 'instagram_basic', 'pages_read_engagement', 'pages_manage_metadata', 'public_profile'].map(p => ({ permission: p, status: 'granted' })),
    granular: [{ scope: 'pages_show_list', target_ids: [] }, { scope: 'business_management', target_ids: ['900'] }, { scope: 'instagram_basic', target_ids: [] }, { scope: 'public_profile' }] })
  o = await cb(net, db, logs)
  assert.equal(o.headers.location, 'https://highenergy.app/import?error=no_pages', o.headers.location)
  const d = logs.find(l => l.callback_no_pages)
  assert.deepEqual(d.granular, { pages_show_list: 0, business_management: 1, instagram_basic: 0, public_profile: 'all' })
  assert.deepEqual([d.granular_page_targets, d.granular_business_targets, d.businesses_from_granular], [0, 1, 0])
  assert.ok(!JSON.stringify(d).includes('900') && !JSON.stringify(d).includes('EAA'), 'counts only: no ids, no tokens')
}

// Admin posting callback keeps the long-lived user token only for the Instagram connection.
{
  const db = fakeDb(), net = fakeNet(); const waits = []
  const postingState = signState({ userId: UID, provider: 'facebook', nonce: 'post-n', purpose: 'posting' }, BASE_ENV.META_IMPORT_STATE_SECRET)
  const fetch = async (url, init) => {
    const u = new URL(url)
    if (u.hostname === 'graph.facebook.com' && u.pathname.endsWith('/me/permissions')) {
      return Response.json({ data: [...FB_SCOPES, 'pages_manage_posts', 'instagram_content_publish', 'instagram_manage_insights'].map(permission => ({ permission, status: 'granted' })) })
    }
    return net.fetch(url, init)
  }
  const o = await call(req('GET', '/api/social-import/callback?code=abc&state=' + encodeURIComponent(postingState), { headers: { cookie: 'he_si_csrf=post-n' } }),
    { env: BASE_ENV, fetch, svc: db.svc, store: store(), waitUntil: p => waits.push(p) })
  assert.equal(o.statusCode, 302)
  assert.equal(db.conns.length, 2, o.headers.location)
  const page = db.conns.find(c => c.platform === 'facebook_page')
  const ig = db.conns.find(c => c.platform === 'instagram')
  assert.equal(openToken(page.token_ciphertext, KEY), 'EAAPAGETOKEN1234567890abcdefgh')
  assert.equal(openConnectionTokens(page.token_ciphertext, KEY).userToken, null)
  assert.equal(openToken(ig.token_ciphertext, KEY), 'EAAPAGETOKEN1234567890abcdefgh')
  const saved = openConnectionTokens(ig.token_ciphertext, KEY)
  assert.equal(saved.userToken, 'EAALONGUSERTOKEN1234567890abcdef')
  assert.ok(Date.parse(saved.userExpiresAt) > Date.now())
  assert.equal(ig.token_kind, 'page')
  assert.equal(ig.token_expires_at, null, 'Page posting token does not inherit the user token expiry')
  for (const c of db.calls.filter(c => c[0] === 'social_connection_upsert')) {
    assert.ok(c[1].p_scopes.includes('instagram_manage_insights'))
    assert.ok(!JSON.stringify(c[1]).includes('EAALONGUSERTOKEN'))
  }
  await Promise.all(waits)
  const media = net.calls.find(c => c.url.pathname.endsWith('/17841400000000001/media'))
  assert.ok(media, 'background import still runs')
  assert.ok(!JSON.stringify([media.url.toString(), media.init]).includes('EAALONGUSERTOKEN'), 'import sync keeps using the Page token')

  const cfg = importEnv(BASE_ENV)
  const posting = new URL(authorizeUrl(cfg, { provider: 'facebook', state: 's', purpose: 'posting' }))
  assert.ok(posting.searchParams.get('scope').split(',').includes('instagram_manage_insights'))
  const importing = new URL(authorizeUrl(cfg, { provider: 'facebook', state: 's' }))
  assert.ok(!importing.searchParams.get('scope').split(',').includes('instagram_manage_insights'))
}


// Reconnect after disconnect reuses the earliest revoked row for the same owner + account, so posting targets stay attached.
{
  const db = fakeDb(), net = fakeNet(); const waits = []
  const OLD = '8733f53c-36c2-4720-affc-f5f28960be4d'
  const patches = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    if (u.pathname === '/rest/v1/social_connections') {
      if ((init.method || 'GET') === 'PATCH') { patches.push({ url: u.toString(), body: JSON.parse(init.body) }); return new Response(null, { status: 204 }) }
      if (u.searchParams.get('status') === 'neq.revoked') return Response.json([])
      if (u.searchParams.get('status') === 'eq.revoked') return Response.json([{ id: OLD }])
      return Response.json([])
    }
    return net.fetch(url, init)
  }
  const state = signState({ userId: UID, provider: 'facebook', nonce: 'rev-n' }, BASE_ENV.META_IMPORT_STATE_SECRET)
  const o = await call(req('GET', '/api/social-import/callback?code=abc&state=' + encodeURIComponent(state), { headers: { cookie: 'he_si_csrf=rev-n' } }),
    { env: BASE_ENV, fetch, svc: db.svc, store: store(), waitUntil: p => waits.push(p) })
  assert.equal(o.statusCode, 302)
  assert.ok(patches.length >= 1, 'revoked connection is restored before upsert')
  assert.ok(patches.every(p => p.url.includes('status=eq.revoked')))
  assert.deepEqual(patches[0].body, { status: 'active', disconnected_at: null })
  assert.ok(patches.some(p => p.url.includes(OLD)))
  await Promise.all(waits)
}

// A live connection for that account is left alone: do not revive a revoked duplicate beside it.
{
  const db = fakeDb(), net = fakeNet(); const waits = []
  const patches = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    if (u.pathname === '/rest/v1/social_connections') {
      if ((init.method || 'GET') === 'PATCH') { patches.push(u.toString()); return new Response(null, { status: 204 }) }
      if (u.searchParams.get('status') === 'neq.revoked') return Response.json([{ id: '9de30d2f-3249-436f-8eff-b3281d0e48be' }])
      return Response.json([{ id: '8733f53c-36c2-4720-affc-f5f28960be4d' }])
    }
    return net.fetch(url, init)
  }
  const state = signState({ userId: UID, provider: 'facebook', nonce: 'live-n' }, BASE_ENV.META_IMPORT_STATE_SECRET)
  const o = await call(req('GET', '/api/social-import/callback?code=abc&state=' + encodeURIComponent(state), { headers: { cookie: 'he_si_csrf=live-n' } }),
    { env: BASE_ENV, fetch, svc: db.svc, store: store(), waitUntil: p => waits.push(p) })
  assert.equal(o.statusCode, 302)
  assert.equal(patches.length, 0, 'live row means no revive')
  await Promise.all(waits)
}

console.log('social-import action: all tests passed')
