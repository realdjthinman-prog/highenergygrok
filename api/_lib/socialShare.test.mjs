// Share out: pure helpers (api/_lib/socialShare.js) and /api/social-import/share* with every outside service mocked.
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import sharp from 'sharp'
import handler, { offendingItem } from '../social-import/[action].js'
import { authorizeUrl, importEnv, safeReturnTo, sealToken, signState, verifyState, withQuery } from './socialImport.js'
import { GraphError } from './meta.js'
import {
  captionIssue, contentHash, defaultCaption, evenTrim, frameFor, parseShareRequest, prepareImages, render, shareFailure, ShareError, FRAME_PORTRAIT,
} from './socialShare.js'

const UID = '00000000-0000-4000-a000-000000000002'
const EV1 = 'eeeeeeee-0000-4000-9000-000000000001', EV2 = 'eeeeeeee-0000-4000-9000-000000000002', EV3 = 'eeeeeeee-0000-4000-9000-000000000003'
const IGC = '11111111-0000-4000-8000-000000000001', FBC = '11111111-0000-4000-8000-000000000002'
const KEY = Buffer.alloc(32, 7).toString('base64')
const R2 = 'https://pub-0123456789abcdef0123456789abcdef.r2.dev'
const ENV = {
  META_SHARE_ENABLED: '1', META_APP_ID: '123', META_APP_SECRET: 'appsecret', META_IMPORT_STATE_SECRET: 's'.repeat(40), META_IMPORT_TOKEN_KEY: KEY,
  SUPABASE_SERVICE_ROLE_KEY: 'svc', R2_PUBLIC_BASE: R2, META_GRAPH_VERSION: 'v27.0',
}
const TALL = await sharp({ create: { width: 900, height: 1600, channels: 3, background: '#a03' } }).jpeg().toBuffer()   // 9:16
const WIDE = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#03a' } }).png().toBuffer()   // 4:3
const dims = async (b) => { const m = await sharp(b).metadata(); return [m.width, m.height, m.format] }

// ── parseShareRequest ──
{
  const bad = (b, re, o) => assert.throws(() => parseShareRequest(b, o), (e) => e instanceof ShareError && e.code === 'validation' && re.test(e.message))
  bad(null, /JSON/)
  bad({ connection_ids: [], event_ids: [EV1] }, /at least one connected/)
  bad({ connection_ids: ['x'], event_ids: [EV1] }, /connection ids/)
  bad({ connection_ids: [IGC, FBC, '11111111-0000-4000-8000-000000000003', '11111111-0000-4000-8000-000000000004', '11111111-0000-4000-8000-000000000005'], event_ids: [EV1] }, /at most 4/)
  bad({ connection_ids: [IGC] }, /at least one flyer/)
  bad({ connection_ids: [IGC], event_ids: Array.from({ length: 11 }, (_, i) => `eeeeeeee-0000-4000-9000-0000000000${String(i).padStart(2, '0')}`) }, /at most 10/)
  bad({ connection_ids: [IGC], event_ids: [EV1, EV1] }, /twice/)
  bad({ connection_ids: [IGC], flyer_keys: ['https://evil.example/x.jpg'] }, /uploaded images/)
  bad({ connection_ids: [IGC], flyer_keys: [`u/${UID}/clip.mp4`] }, /uploaded images/)
  bad({ connection_ids: [IGC], items: [{ event_id: EV1, flyer_key: `u/${UID}/a.jpg` }] }, /\{event_id\} or \{flyer_key\}/)
  bad({ connection_ids: [IGC], event_ids: [EV1], caption: 5 }, /caption is text/)
  bad({ connection_ids: [IGC], event_ids: [EV1], idempotency_key: 'short' }, /idempotency_key/)
  const r = parseShareRequest({ connection_ids: [IGC, IGC.toUpperCase(), FBC], items: [{ flyer_key: `u/${UID}/a.jpg` }, { event_id: EV2 }, { event_id: EV1 }], caption: ' Hi\r\nthere \u0007' })
  assert.deepEqual(r.connectionIds, [IGC, FBC], 'deduped, order kept')
  assert.deepEqual(r.items.map(i => i.id || i.key), [`u/${UID}/a.jpg`, EV2, EV1], 'picked order kept')
  assert.deepEqual(r.eventIds, [EV2, EV1]); assert.deepEqual(r.flyerKeys, [`u/${UID}/a.jpg`])
  assert.equal(r.caption, 'Hi\nthere')
  assert.equal(parseShareRequest({ event_ids: [EV1] }, { needConnections: false }).caption, null, 'no caption = default')
  assert.equal(parseShareRequest({ connection_ids: [IGC], event_ids: [EV1], caption: '' }).caption, '', "'' = no caption")
  assert.notEqual(contentHash(r.items, 'a'), contentHash(r.items, 'b')); assert.match(contentHash(r.items, ''), /^[0-9a-f]{32}$/)
}

// ── frames: pad, never crop; carousel slides share one ratio ──
{
  assert.deepEqual(frameFor('instagram', 900, 1600, { carousel: true }), { mode: 'pad', ...FRAME_PORTRAIT })
  assert.deepEqual(frameFor('instagram', 1200, 900, { carousel: true }), { mode: 'pad', ...FRAME_PORTRAIT }, 'wide slide in a carousel -> 4:5 too')
  assert.equal(frameFor('instagram', 1080, 1350).mode, 'as_is', 'exact 4:5 single as is')
  assert.equal(frameFor('instagram', 1200, 900).mode, 'as_is', '4:3 single as is')
  assert.deepEqual(frameFor('instagram', 900, 1600), { mode: 'pad', width: 1080, height: 1350 }, 'too tall -> 4:5 pad')
  assert.deepEqual(frameFor('instagram', 3000, 1000), { mode: 'pad', width: 1080, height: 566 }, 'too wide -> 1.91:1 pad')
  assert.equal(frameFor('facebook_page', 900, 1600, { carousel: true }).mode, 'as_is', 'Facebook keeps the flyer as is')
  assert.deepEqual(await dims(await render(TALL, frameFor('instagram', 900, 1600, { carousel: true }))), [1080, 1350, 'jpeg'])
  assert.deepEqual(await dims(await render(WIDE, frameFor('facebook_page', 1200, 900))), [1200, 900, 'jpeg'], 'PNG -> JPEG, size kept')
}

// ── captions: event rows only, our link, platform limits ──
{
  const cards = [{ id: EV1, title: 'Promo Friday', event_date: '2026-12-11', start_time: '21:00', venue: 'Club A', ticket_pricing_tiers: [{ name: 'General Admission', price: 0 }] },
                 { id: EV2, title: 'Promo Saturday', event_date: '2026-12-12', venue: 'Club A' }]
  const items = [{ type: 'event', id: EV2 }, { type: 'key', key: `u/${UID}/a.jpg` }, { type: 'event', id: EV1 }]
  const c = defaultCaption(cards, items, { origin: 'https://highenergy.app', now: new Date('2026-12-08T12:00:00Z') })
  assert.ok(c.indexOf('Promo Saturday') < c.indexOf('Promo Friday'), 'picked order')
  assert.ok(c.includes(`https://highenergy.app/e/${EV1}`) && c.includes(`https://highenergy.app/e/${EV2}`), 'event links on highenergy.app')
  assert.ok(!/general admission/i.test(c) && !/#/.test(c), 'no generic tier label, no hashtags: ' + c)
  assert.equal(defaultCaption(cards, [{ type: 'key', key: `u/${UID}/a.jpg` }], { origin: 'https://highenergy.app' }), '', 'an upload alone adds nothing')
}

// ── captions from the event descriptions (user, 2026-12-08) ──
{
  const now = new Date('2026-12-08T12:00:00Z'), O = { origin: 'https://highenergy.app', now }
  const L1 = `https://highenergy.app/e/${EV1}`, L2 = `https://highenergy.app/e/${EV2}`, L3 = `https://highenergy.app/e/${EV3}`
  const cards = [{ id: EV1, title: 'Promo Friday', event_date: '2026-12-11', start_time: '21:00', venue: 'Club A', description: '  Doors 9 PM. All night techno.\nNo re-entry.  ' },
                 { id: EV2, title: 'Promo Saturday', event_date: '2026-12-12', venue: 'Club A', description: 'Saturday house party' },
                 { id: EV3, title: 'No Desc Sunday', event_date: '2026-12-13', start_time: '20:00', venue: 'Hall B', description: '   ' }]
  const it = (...ids) => ids.map(id => ({ type: 'event', id }))
  const one = defaultCaption(cards, it(EV1), O)
  assert.equal(one, `Doors 9 PM. All night techno.\nNo re-entry.\n\n${L1}`, 'one event: description verbatim (trimmed) + blank line + link')
  const oneEmpty = defaultCaption(cards, it(EV3), O)
  assert.equal(oneEmpty, `No Desc Sunday\nSun, Dec 13 at 8 PM\nHall B\n${L3}`, 'empty description: built-from-fields fallback')
  const two = defaultCaption(cards, [{ type: 'event', id: EV2 }, { type: 'key', key: `u/${UID}/a.jpg` }, { type: 'event', id: EV1 }], O)
  assert.equal(two, `Promo Saturday · Sat, Dec 12\nSaturday house party\n${L2}\n\nPromo Friday · Fri, Dec 11\nDoors 9 PM. All night techno.\nNo re-entry.\n${L1}`, 'several: picked order, title · date / description / link')
  const mixed = defaultCaption(cards, it(EV1, EV3), O)
  assert.equal(mixed, `Promo Friday · Fri, Dec 11\nDoors 9 PM. All night techno.\nNo re-entry.\n${L1}\n\nNo Desc Sunday\nSun, Dec 13 at 8 PM\nHall B\n${L3}`, 'mixed: fallback only for the empty one')
  // over 2200: descriptions trimmed evenly with an ellipsis; title lines and links stay
  const big = [0, 1, 2].map(i => ({ id: `eeeeeeee-0000-4000-9000-00000000010${i}`, title: `Big ${i}`, event_date: '2026-12-1' + i, description: (i === 1 ? 'short ' : 'lorem ipsum ').repeat(400).slice(0, i === 1 ? 300 : 3000) }))
  const fitted = defaultCaption(big, it(...big.map(c => c.id)), O)
  assert.ok(fitted.length <= 2200, 'within IG limit: ' + fitted.length)
  for (const c of big) { assert.ok(fitted.includes(`${c.title} · `), 'title line kept'); assert.ok(fitted.includes(`https://highenergy.app/e/${c.id}`), 'link kept') }
  assert.ok(fitted.includes('short short short') && fitted.includes(big[1].description.trim()), 'a short description is not cut')
  assert.equal((fitted.match(/\u2026/g) || []).length, 2, 'the two long descriptions are trimmed')
  const long = fitted.split('\n\n')
  assert.ok(Math.abs(long[0].length - long[2].length) <= 1, 'trimmed evenly')
  const oneBig = defaultCaption([big[0]], it(big[0].id), O)
  assert.ok(oneBig.length <= 2200 && oneBig.endsWith(`\u2026\n\nhttps://highenergy.app/e/${big[0].id}`), 'one long description trimmed, link kept')
  assert.ok(!/#/.test(fitted))
  assert.equal(captionIssue('x'.repeat(2201), ['facebook_page']), null)
  assert.equal(captionIssue('x'.repeat(2201), ['facebook_page', 'instagram']).code, 'caption_too_long')
  assert.equal(captionIssue(Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' '), ['instagram']).code, 'too_many_hashtags')
  assert.equal(captionIssue('x'.repeat(5001), ['facebook_page']).code, 'caption_too_long')
}

// ── errors ──
{
  assert.deepEqual(shareFailure(new GraphError('meta_invalid', 'Error validating access token', { graphCode: 190 })), { code: 'needs_reconnect', message: 'Error validating access token', markReauth: true })
  assert.equal(shareFailure(new GraphError('meta_invalid', 'perm', { graphCode: 200 })).markReauth, false)
  assert.equal(shareFailure(new GraphError('meta_rate_limited', 'limit', { transient: true })).code, 'meta_rate_limited')
  assert.ok(!shareFailure(new GraphError('meta_error', 'bad token EAAABBBBCCCCDDDDEEEEFFFFGGGG')).message.includes('EAAA'), 'tokens redacted')
}

// ── connect asks for the publish permissions only with META_SHARE_ENABLED ──
{
  const off = new URL(authorizeUrl(importEnv({ ...ENV, META_SHARE_ENABLED: '' }), { provider: 'facebook', state: 's' }))
  assert.ok(!off.searchParams.get('scope').includes('pages_manage_posts'), 'import only scopes')
  assert.equal(off.searchParams.get('auth_type'), 'rerequest', 'rerequest on every connect (as the original site)')
  const on = new URL(authorizeUrl(importEnv(ENV), { provider: 'facebook', state: 's' }))
  assert.ok(on.searchParams.get('scope').includes('pages_manage_posts') && on.searchParams.get('scope').includes('instagram_content_publish'))
  assert.ok(on.searchParams.get('scope').includes('pages_show_list'), 'import permissions kept')
  assert.equal(on.searchParams.get('auth_type'), 'rerequest')
  const ig = new URL(authorizeUrl(importEnv({ ...ENV, META_IG_APP_ID: '9', META_IG_APP_SECRET: 'x' }), { provider: 'instagram', state: 's' }))
  assert.equal(ig.searchParams.get('scope'), 'instagram_business_basic,instagram_business_content_publish')
}

// ── fakes ──
const CARDS = [{ id: EV1, title: 'Promo Friday', event_date: '2026-12-11', start_time: '21:00', venue: 'Club A', flyer_url: `${R2}/u/${UID}/a.jpg` },
               { id: EV2, title: 'Promo Saturday', event_date: '2026-12-12', venue: 'Club A', flyer_url: `${R2}/u/${UID}/b.jpg`, description: 'Saturday house party. Doors 10 PM.' }]
function fakeDb({ beginError = null, replay = false } = {}) {
  const db = { calls: [], finished: [], marked: [] }
  const conns = {
    [IGC]: { id: IGC, owner_id: UID, platform: 'instagram', auth_kind: 'facebook_login', account_id: '17841400000000001', page_id: '777', status: 'active', token_ciphertext: sealToken('EAAPAGETOKENIG1234567890abcdef', KEY) },
    [FBC]: { id: FBC, owner_id: UID, platform: 'facebook_page', auth_kind: 'facebook_login', account_id: '777', page_id: '777', status: 'active', token_ciphertext: sealToken('EAAPAGETOKENFB1234567890abcdef', KEY) },
  }
  db.svc = async (fn, a) => {
    db.calls.push([fn, a])
    if (fn === 'social_share_begin') {
      if (beginError) { const { ApiError } = await import('../social-import/[action].js'); throw new ApiError(beginError[0], beginError[1], 'x') }
      const r = a.p_req
      const posts = r.connection_ids.map((id, i) => ({ id: `post-${i}`, connection_id: id, platform: conns[id].platform, auth_kind: 'facebook_login', account_id: conns[id].account_id,
        username: conns[id].platform === 'instagram' ? 'club_ig' : 'Club Page', kind: (r.event_ids.length + r.flyer_keys.length) === 1 ? 'photo' : conns[id].platform === 'instagram' ? 'carousel' : 'album' }))
      const cards = r.event_ids.map(e => CARDS.find(c => c.id === e))
      if (r.check_only) return { check_only: true, posts: posts.map(({ id, ...p }) => p), cards, used_24h: 3, max_per_day: r.max_per_day }
      if (replay) return { request_id: 'req-1', replay: true, posts: [{ id: 'post-0', status: 'posted', permalink: 'https://www.instagram.com/p/OLD/' }] }
      return { request_id: 'req-1', replay: false, posts, cards }
    }
    if (fn === 'social_share_finish') { db.finished.push(a); return { id: a.p_id, status: a.p_status } }
    if (fn === 'social_connection_token') return conns[a.p_connection_id]
    if (fn === 'social_connection_mark') { db.marked.push(a); return { ok: true } }
    throw new Error(`unexpected svc ${fn}`)
  }
  return db
}
function fakeNet({ creator = true, igStatus = 'FINISHED', fbToken = 'ok' } = {}) {
  const calls = [], hosts = new Set()
  const fetch = async (url, init = {}) => {
    const u = new URL(url); hosts.add(u.hostname)
    const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop()
      if (fn === 'he_can_create') return J(creator)
      if (fn === 'my_share_connections') return J([{ id: IGC, platform: 'instagram', username: 'club_ig', can_publish: true, needs_reconnect: false, missing_scopes: [] },
                                                    { id: '11111111-0000-4000-8000-000000000009', platform: 'instagram', username: 'old_ig', can_publish: false, needs_reconnect: true, missing_scopes: ['instagram_content_publish'] }])
      return J({ message: 'no' }, 400)
    }
    if (u.hostname === 'graph.facebook.com') {
      assert.ok(u.pathname.startsWith('/v27.0/'), 'configured Graph version')
      const p = u.pathname.replace(/^\/v\d+\.\d+\//, '')
      const body = init.body ? JSON.parse(init.body) : {}
      const token = body.access_token || u.searchParams.get('access_token')
      calls.push({ method: init.method || 'GET', p, body: { ...body, access_token: undefined }, token })
      if (p.startsWith('777') && fbToken === 'dead') return J({ error: { message: 'Error validating access token', code: 190 } }, 400)
      if (p.endsWith('/content_publishing_limit')) return J({ data: [{ quota_usage: 2, config: { quota_total: 100 } }] })
      if (p === '17841400000000001/media') return J({ id: `c${calls.length}` })
      if (p === '17841400000000001/media_publish') return J({ id: '1789000' })
      if (/^c\d+$/.test(p)) return J({ id: p, status_code: igStatus })
      if (p === '1789000') return J({ id: p, permalink: 'https://www.instagram.com/p/NEW/' })
      if (p === '777/photos') return J({ id: `ph${calls.length}` })
      if (p === '777/feed') return J({ id: '777_555' })
      if (p === '777_555') return J({ permalink_url: 'https://www.facebook.com/777/posts/555' })
      return J({ error: { message: `no route ${p}`, code: 100 } }, 400)
    }
    if (u.hostname.endsWith('r2.dev')) return new Response(TALL, { headers: { 'content-type': 'image/jpeg' } })
    throw new Error(`unexpected fetch ${url}`)
  }
  return { fetch, calls, hosts }
}
function req(method, url, { body, headers = {} } = {}) {
  const r = Readable.from([body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body))])
  r.method = method; r.url = url; r.headers = { 'content-type': 'application/json', ...headers }; r.query = { action: new URL(url, 'http://x').pathname.split('/').pop() }
  return r
}
function res() {
  const h = {}
  return { statusCode: 200, headers: h, body: '', writableEnded: false, setHeader(k, v) { h[k.toLowerCase()] = v }, end(b) { this.body = b || ''; this.writableEnded = true }, json() { return JSON.parse(this.body) } }
}
const store = () => { const s = { puts: [] }; s.put = async (k, b) => { s.puts.push([k, b]); return `${R2}/${k}` }; s.del = async () => {}; return s }
const user = async (t) => (t === 'tok' ? { id: UID } : null)
const auth = { authorization: 'Bearer tok' }
const logs = []
async function call(r, deps) { const out = res(); await handler(r, out, { userFromToken: user, sleep: async () => {}, log: (o) => logs.push(o), ...deps }); return out }
const SHARE = { connection_ids: [IGC, FBC], items: [{ event_id: EV1 }, { flyer_key: `u/${UID}/c.jpg` }] }

// ── prepareImages: our storage only, frames per platform, dry run uploads nothing ──
{
  const net = fakeNet(), st = store()
  const items = parseShareRequest(SHARE).items
  const urls = await prepareImages(items, CARDS, ['instagram', 'facebook_page'], { store: st, fetch: net.fetch, env: ENV })
  assert.equal(urls.instagram.length, 2); assert.equal(urls.facebook_page.length, 2)
  assert.ok([...net.hosts].every(h => h.endsWith('r2.dev')), 'flyers only from our R2 (the upload key goes R2 first, then Supabase)')
  for (const [k, b] of st.puts) {
    assert.match(k, /^social\/share\/[0-9a-f]{32}-(pad1080x1350|fit2048)\.jpg$/)
    if (k.includes('pad')) assert.deepEqual((await dims(b)).slice(0, 2), [1080, 1350])
  }
  assert.equal(st.puts.length, 2, 'same flyer + frame -> one file')
  const dry = store()
  const d = await prepareImages(items, CARDS, ['instagram'], { store: dry, fetch: net.fetch, env: ENV, dryRun: true })
  assert.equal(dry.puts.length, 0); assert.match(d.instagram[0], /^https:\/\/dry-run\.invalid\/social\/share\//)
  await assert.rejects(prepareImages([{ type: 'event', id: EV1 }], [{ id: EV1, flyer_url: 'https://evil.example/x.jpg' }], ['instagram'], { store: st, fetch: net.fetch, env: ENV }),
    (e) => e.code === 'no_flyer', 'a flyer off our hosts is refused')
}

// ── dark, gate ──
{
  let o = await call(req('POST', '/api/social-import/share', { body: SHARE, headers: auth }), { env: { ...ENV, META_SHARE_ENABLED: '' }, svc: fakeDb().svc, fetch: fakeNet().fetch })
  assert.equal(o.statusCode, 503); assert.equal(o.json().error, 'share_disabled')
  o = await call(req('POST', '/api/social-import/share', { body: SHARE }), { env: ENV, svc: fakeDb().svc, fetch: fakeNet().fetch })
  assert.equal(o.statusCode, 401)
  o = await call(req('POST', '/api/social-import/share', { body: SHARE, headers: auth }), { env: ENV, svc: fakeDb().svc, fetch: fakeNet({ creator: false }).fetch })
  assert.equal(o.statusCode, 403); assert.equal(o.json().error, 'he_cannot_create')
  o = await call(req('POST', '/api/social-import/share', { body: { ...SHARE, items: [] }, headers: auth }), { env: ENV, svc: fakeDb().svc, fetch: fakeNet().fetch })
  assert.equal(o.statusCode, 400); assert.equal(o.json().error, 'validation')
  for (const [st, code] of [[409, 'needs_reconnect'], [403, 'not_event_owner'], [429, 'rate_limited'], [409, 'duplicate_share']]) {
    o = await call(req('POST', '/api/social-import/share', { body: SHARE, headers: auth }), { env: ENV, svc: fakeDb({ beginError: [st, code] }).svc, fetch: fakeNet().fetch })
    assert.equal(o.statusCode, st); assert.equal(o.json().error, code)
  }
  const db = fakeDb()
  o = await call(req('POST', '/api/social-import/share', { body: { ...SHARE, caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') }, headers: auth }), { env: ENV, svc: db.svc, fetch: fakeNet().fetch })
  assert.equal(o.json().error, 'too_many_hashtags')
  assert.ok(db.calls.every(([, a]) => a.p_req?.check_only), 'rejected before any row is written')
}

// ── share: IG carousel + FB multi-photo, default caption, outcome recorded ──
{
  const db = fakeDb(), net = fakeNet(), st = store()
  const o = await call(req('POST', '/api/social-import/share', { body: SHARE, headers: auth }), { env: ENV, svc: db.svc, fetch: net.fetch, store: st })
  assert.equal(o.statusCode, 200, o.body)
  const j = o.json()
  assert.deepEqual(j.posts.map(p => [p.platform, p.kind, p.status, p.permalink]),
    [['instagram', 'carousel', 'posted', 'https://www.instagram.com/p/NEW/'], ['facebook_page', 'album', 'posted', 'https://www.facebook.com/777/posts/555']])
  assert.ok(j.caption.includes(`https://highenergy.app/e/${EV1}`) && j.caption.includes('Promo Friday'))
  const begin = db.calls.find(([fn, a]) => fn === 'social_share_begin' && !a.p_req.check_only)[1].p_req
  assert.equal(begin.caption, j.caption); assert.match(begin.content_hash, /^[0-9a-f]{32}$/); assert.equal(begin.max_per_day, 25); assert.equal(begin.dry_run, false)
  const ig = net.calls.filter(c => c.p.startsWith('1784') || /^c\d+$/.test(c.p) || c.p === '1789000')
  assert.equal(ig[0].p, '17841400000000001/content_publishing_limit', 'quota first')
  const kids = ig.filter(c => c.body.is_carousel_item)
  assert.equal(kids.length, 2); assert.ok(kids.every(c => c.body.image_url.startsWith(`${R2}/social/share/`) && c.body.image_url.includes('pad1080x1350')))
  const car = ig.find(c => c.body.media_type === 'CAROUSEL')
  assert.equal(car.body.children.split(',').length, 2); assert.equal(car.body.caption, j.caption)
  assert.ok(ig.some(c => c.p === '17841400000000001/media_publish'))
  assert.ok(net.calls.filter(c => c.p.startsWith('17841') || c.p.startsWith('c')).every(c => c.token === 'EAAPAGETOKENIG1234567890abcdef'), 'IG uses its own decrypted token')
  const fb = net.calls.filter(c => c.p.startsWith('777'))
  assert.deepEqual(fb.filter(c => c.p === '777/photos').map(c => c.body.published), [false, false])
  const feed = fb.find(c => c.p === '777/feed'); assert.equal(feed.body.attached_media.length, 2); assert.equal(feed.body.message, j.caption)
  assert.ok(fb.every(c => c.token === 'EAAPAGETOKENFB1234567890abcdef'))
  assert.deepEqual(db.finished.map(f => [f.p_id, f.p_status, f.p_external_id]), [['post-0', 'posted', '1789000'], ['post-1', 'posted', '777_555']])
  assert.ok(!JSON.stringify(logs).includes('EAAP') && !JSON.stringify(logs).includes('Promo Friday'), 'no tokens or captions in logs')
}

// ── a failed IG container fails that post only (never fewer slides); a dead FB token -> needs_reconnect + marked ──
{
  const db = fakeDb(), net = fakeNet({ igStatus: 'ERROR', fbToken: 'dead' })
  const o = await call(req('POST', '/api/social-import/share', { body: SHARE, headers: auth }), { env: ENV, svc: db.svc, fetch: net.fetch, store: store() })
  const j = o.json()
  assert.deepEqual(j.posts.map(p => [p.status, p.error_code]), [['failed', 'meta_error'], ['failed', 'needs_reconnect']])
  assert.ok(!net.calls.some(c => c.p.endsWith('media_publish')), 'nothing published')
  assert.deepEqual(db.marked.map(m => [m.p_id, m.p_status]), [[FBC, 'reauth_needed']])
  assert.deepEqual(db.finished.map(f => f.p_status), ['failed', 'failed'])
}

// ── replay, dry run ──
{
  let o = await call(req('POST', '/api/social-import/share', { body: { ...SHARE, idempotency_key: 'tap-00000001' }, headers: auth }), { env: ENV, svc: fakeDb({ replay: true }).svc, fetch: fakeNet().fetch })
  assert.equal(o.json().replay, true); assert.equal(o.json().posts[0].permalink, 'https://www.instagram.com/p/OLD/')
  const db = fakeDb(), net = fakeNet(), st = store()
  o = await call(req('POST', '/api/social-import/share', { body: { ...SHARE, caption: 'Custom words' }, headers: auth }), { env: { ...ENV, META_SHARE_DRY_RUN: '1' }, svc: db.svc, fetch: net.fetch, store: st })
  const j = o.json()
  assert.equal(j.dry_run, true); assert.equal(j.caption, 'Custom words')
  assert.equal(net.calls.length, 0, 'no Graph calls'); assert.equal(st.puts.length, 0, 'no uploads')
  assert.ok(j.posts.every(p => p.status === 'posted'))
  assert.equal(db.calls.find(([fn, a]) => fn === 'social_share_begin' && !a.p_req.check_only)[1].p_req.dry_run, true)
}

// ── preview ──
{
  const db = fakeDb()
  const o = await call(req('POST', '/api/social-import/share-preview', { body: { items: [{ event_id: EV2 }, { event_id: EV1 }], connection_ids: [IGC] }, headers: auth }), { env: ENV, svc: db.svc, fetch: fakeNet().fetch })
  const j = o.json()
  assert.equal(o.statusCode, 200, o.body)
  assert.ok(j.default_caption.indexOf('Promo Saturday') < j.default_caption.indexOf('Promo Friday'))
  assert.equal(j.caption_issue, null); assert.deepEqual(j.kind, { instagram: 'carousel', facebook_page: 'album' })
  assert.equal(j.default_caption, `Promo Saturday · Sat, Dec 12\nSaturday house party. Doors 10 PM.\nhttps://highenergy.app/e/${EV2}\n\nPromo Friday\nFri, Dec 11 at 9 PM\nClub A\nhttps://highenergy.app/e/${EV1}`, 'preview default = description captions')
  assert.deepEqual(j.accounts.map(a => [a.username, a.can_publish, a.needs_reconnect, a.selected]), [['club_ig', true, false, true], ['old_ig', false, true, false]])
  assert.equal(j.used_24h, 3)
  assert.ok(db.calls.every(([fn, a]) => fn === 'social_share_begin' && a.p_req.check_only), 'preview writes nothing')
}

// ── status, connect with share only, data-deletion GET / HEAD ──
{
  let o = await call(req('GET', '/api/social-import/status', { headers: auth }), { env: ENV, fetch: fakeNet().fetch })
  assert.equal(o.json().share.enabled, true); assert.ok(o.json().share.scopes.facebook.includes('pages_manage_posts'))
  o = await call(req('POST', '/api/social-import/connect', { body: {}, headers: auth }), { env: ENV, fetch: fakeNet().fetch, svc: fakeDb().svc })
  assert.equal(o.statusCode, 200, 'connect works with only share switched on')
  assert.ok(new URL(o.json().url).searchParams.get('scope').includes('instagram_content_publish'))
  for (const a of ['data-deletion', 'deauthorize']) {
    o = await call(req('GET', `/api/social-import/${a}`), { env: ENV })
    assert.equal(o.statusCode, 200, `${a} GET answers 200 (Meta's URL check)`); assert.equal(o.json().ok, true)
    o = await call(req('HEAD', `/api/social-import/${a}`), { env: ENV })
    assert.equal(o.statusCode, 200); assert.equal(o.body, '')
    o = await call(req('PUT', `/api/social-import/${a}`), { env: ENV })
    assert.equal(o.statusCode, 405)
  }
}
console.log('socialShare: all tests passed')

// ── return_to on connect: allow-listed relative paths, carried in the signed state ──
{
  for (const ok of ['/me/events?share=1', '/profile', '/import', '/', '/me/calendar?tab=upcoming&x=1']) assert.equal(safeReturnTo(ok), ok, ok)
  for (const no of ['//evil.example', '/\\evil.example', 'https://evil.example/me/events', 'me/events', '/admin/access', '/me/events#x', '/me/events?a=b%2Fc',
                    '/../profile', '/me/events?', '/me/events?a=<b>', ' /profile', '/' + 'a'.repeat(300)]) assert.equal(safeReturnTo(no), null, no)
  assert.equal(withQuery('/me/events?share=1', { connected: '2' }), '/me/events?share=1&connected=2')
  assert.equal(withQuery('/import', { error: 'csrf' }), '/import?error=csrf')
  const secret = 's'.repeat(40)
  const st = signState({ userId: UID, provider: 'facebook', nonce: 'n1', returnTo: '/me/events?share=1' }, secret)
  assert.equal(verifyState(st, { secret, cookieNonce: 'n1' }).returnTo, '/me/events?share=1')
  assert.deepEqual([verifyState(st, { secret, cookieNonce: 'other' }).code, verifyState(st, { secret, cookieNonce: 'other' }).returnTo], ['csrf', '/me/events?share=1'])
  assert.equal(verifyState(signState({ userId: UID, provider: 'facebook', nonce: 'n1' }, secret), { secret, cookieNonce: 'n1' }).returnTo, undefined)

  const dryEnv = { ...ENV, META_IMPORT_DRY_RUN: '1' }
  let o = await call(req('POST', '/api/social-import/connect', { body: { return_to: 'https://evil.example/' }, headers: auth }), { env: dryEnv, fetch: fakeNet().fetch, svc: fakeDb().svc })
  assert.equal(o.statusCode, 400); assert.equal(o.json().error, 'validation')
  o = await call(req('POST', '/api/social-import/connect', { body: { return_to: '/me/events?share=1' }, headers: auth }), { env: dryEnv, fetch: fakeNet().fetch, svc: fakeDb().svc })
  assert.equal(o.statusCode, 200, o.body)
  const state = new URL(o.json().url).searchParams.get('state')
  const nonce = /he_si_csrf=([^;]+)/.exec(o.headers['set-cookie'])[1]
  const cb = (qs, cookie) => call(req('GET', `/api/social-import/callback?${qs}`, { headers: cookie ? { cookie: `he_si_csrf=${cookie}` } : {} }), { env: dryEnv, fetch: fakeNet().fetch, svc: fakeDb().svc, store: store(), waitUntil: () => {} })
  o = await cb(`error=access_denied&state=${encodeURIComponent(state)}`, nonce)
  assert.equal(o.headers.location, 'https://highenergy.app/me/events?share=1&error=access_denied', 'denied -> return_to')
  o = await cb(`code=DRYRUN&state=${encodeURIComponent(state)}`, 'wrong')
  assert.equal(o.headers.location, 'https://highenergy.app/me/events?share=1&error=csrf', 'csrf -> return_to (signed state)')
  o = await cb(`code=DRYRUN&state=${encodeURIComponent(state)}`, nonce)
  assert.match(o.headers.location, /^https:\/\/highenergy\.app\/me\/events\?share=1&(connected=\d|error=[a-z_]+)$/, o.headers.location)
  o = await call(req('POST', '/api/social-import/connect', { body: {}, headers: auth }), { env: dryEnv, fetch: fakeNet().fetch, svc: fakeDb().svc })
  const s2 = new URL(o.json().url).searchParams.get('state')
  o = await cb(`error=access_denied&state=${encodeURIComponent(s2)}`)
  assert.equal(o.headers.location, 'https://highenergy.app/import?error=access_denied', 'no return_to -> default')
}

// ── status: flat share flags + connect_enabled ──
{
  let o = await call(req('GET', '/api/social-import/status', { headers: auth }), { env: { ...ENV, META_IMPORT_ENABLED: '' }, fetch: fakeNet().fetch })
  let j = o.json()
  assert.equal(j.enabled, false); assert.equal(j.share_enabled, true); assert.equal(j.share_dry_run, false); assert.equal(j.connect_enabled, true)
  o = await call(req('GET', '/api/social-import/status', { headers: auth }), { env: { ...ENV, META_SHARE_ENABLED: '', META_IMPORT_ENABLED: '1', META_IMPORT_STATE_SECRET: '' }, fetch: fakeNet().fetch })
  j = o.json()
  assert.equal(j.share_enabled, false); assert.equal(j.connect_enabled, false, 'missing state secret')
}

// ── offending item in errors ──
{
  assert.deepEqual(offendingItem('{"event_id": "eeeeeeee-0000-4000-9000-000000000001"}'), { event_id: EV1 })
  assert.deepEqual(offendingItem(`{"flyer_key": "u/${UID}/x.jpg"}`), { flyer_key: `u/${UID}/x.jpg` })
  assert.equal(offendingItem('{"event_id": "nope"}'), null); assert.equal(offendingItem(''), null); assert.equal(offendingItem(null), null)
  // the service RPC call fails the way PostgREST reports a raised exception: details = code, hint = offending item
  const net = fakeNet()
  const fetch = async (url, init) => new URL(url).pathname === '/rest/v1/rpc/social_share_begin'
    ? new Response(JSON.stringify({ code: '22023', details: 'not_shareable', hint: `{"event_id": "${EV2}"}`, message: 'This event cannot be shared' }), { status: 400, headers: { 'content-type': 'application/json' } })
    : net.fetch(url, init)
  const svc = undefined
  const o = await call(req('POST', '/api/social-import/share-preview', { body: { event_ids: [EV2] }, headers: auth }), { env: { ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'svc' }, svc, fetch })
  assert.equal(o.statusCode, 422)
  assert.deepEqual(o.json().details, { event_id: EV2 })
  assert.equal(o.json().error, 'not_shareable')
}

// ── item order: the picked order of `items` is kept (events and uploads interleaved) ──
{
  const r = parseShareRequest({ connection_ids: [IGC], items: [{ event_id: EV2 }, { flyer_key: `u/${UID}/a.jpg` }, { event_id: EV1 }] })
  assert.deepEqual(r.items.map(i => i.id || i.key), [EV2, `u/${UID}/a.jpg`, EV1])
  const e = parseShareRequest({ connection_ids: [IGC], event_ids: [EV2, EV1] })
  assert.deepEqual(e.eventIds, [EV2, EV1])
}
