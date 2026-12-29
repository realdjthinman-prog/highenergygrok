import assert from 'node:assert/strict'
import { createGraph, mapGraphError, metaEnv, metaStatus, redact , formatPendingReelError, parsePendingReelContainers, isPendingReelError, stripPendingReelTag } from './meta.js'

const TOKEN = 'EAAtesttokenvalue1234567890abcdefXYZ'
// Mock Graph: routes by method + path suffix; records every call.
function mockGraph(routes) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const method = init.method || 'GET'
    const path = u.pathname.replace(/^\/v\d+\.\d+\//, '')
    const params = method === 'GET' ? Object.fromEntries(u.searchParams) : JSON.parse(init.body)
    calls.push({ method, path, params, version: u.pathname.split('/')[1] })
    for (const [k, fn] of routes) {
      const [m, re] = k.split(' ')
      if (m === method && new RegExp(re).test(path)) {
        const out = await fn(params, calls)
        const [status, body] = Array.isArray(out) ? out : [200, out]
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
      }
    }
    return new Response(JSON.stringify({ error: { message: `no route ${method} ${path}`, code: 100 } }), { status: 400 })
  }
  return { fetch, calls }
}
const logs = []
const opts = (fetch, extra = {}) => ({ token: TOKEN, fetch, log: (l) => logs.push(JSON.stringify(l)), sleep: async () => {}, ...extra })
const urls = (n) => Array.from({ length: n }, (_, i) => `https://pub-x.r2.dev/social/slides/e${i}/h-feed.jpg`)

// ── Facebook multi-photo: unpublished photos, then ONE feed post with attached_media ──
{
  let n = 0
  const g = mockGraph([
    ['POST PAGE/photos$', (p) => { assert.equal(p.published, false); assert.equal(p.access_token, TOKEN); return { id: `ph${++n}` } }],
    ['POST PAGE/feed$', (p) => { assert.deepEqual(p.attached_media, [{ media_fbid: 'ph1' }, { media_fbid: 'ph2' }, { media_fbid: 'ph3' }]); assert.equal(p.message, 'cap'); return { id: 'PAGE_99' } }],
    ['GET PAGE_99$', () => ({ permalink_url: 'https://www.facebook.com/PAGE/posts/99' })],
  ])
  const r = await createGraph(opts(g.fetch)).postFacebook({ pageId: 'PAGE', imageUrls: urls(3), caption: 'cap' })
  assert.deepEqual(r, { external_id: 'PAGE_99', permalink: 'https://www.facebook.com/PAGE/posts/99', kind: 'album' })
  assert.deepEqual(g.calls.map(c => `${c.method} ${c.path}`), ['POST PAGE/photos', 'POST PAGE/photos', 'POST PAGE/photos', 'POST PAGE/feed', 'GET PAGE_99'])
  assert.equal(g.calls[0].version, 'v24.0', 'default version')
  assert.equal(g.calls.filter(c => c.path.endsWith('/feed')).length, 1, 'one public post')
}
// ── Facebook single image: a normal photo post ──
{
  const g = mockGraph([
    ['POST PAGE/photos$', (p) => { assert.equal(p.published, true); assert.equal(p.caption, 'one'); return { id: 'ph', post_id: 'PAGE_7' } }],
    ['GET PAGE_7$', () => [500, { error: { message: 'down', code: 2 } }]],
  ])
  const r = await createGraph(opts(g.fetch)).postFacebook({ pageId: 'PAGE', imageUrls: urls(1), caption: 'one' })
  assert.equal(r.kind, 'photo'); assert.equal(r.external_id, 'PAGE_7'); assert.equal(r.permalink, 'https://www.facebook.com/PAGE/posts/7', 'built permalink when lookup fails')
  assert.equal(g.calls.filter(c => c.method === 'POST').length, 1, 'no feed call for a single image')
}
// ── Instagram carousel: children -> poll -> carousel container -> poll until FINISHED -> publish -> permalink ──
{
  let n = 0; const polls = {}
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 3, config: { quota_total: 50 } }] })],
    ['POST IG/media$', (p) => {
      if (p.media_type === 'CAROUSEL') { assert.equal(p.children, 'c1,c2'); assert.equal(p.caption, 'cap'); return { id: 'car' } }
      assert.equal(p.is_carousel_item, true); assert.equal(p.caption, undefined, 'children carry no caption'); return { id: `c${++n}` }
    }],
    ['GET ^(c1|c2|car)$', (p, calls) => {
      const id = calls[calls.length - 1].path; polls[id] = (polls[id] || 0) + 1
      assert.equal(p.fields, 'status_code,status')
      return { status_code: id === 'car' && polls[id] < 3 ? 'IN_PROGRESS' : 'FINISHED' }
    }],
    ['POST IG/media_publish$', (p) => { assert.equal(p.creation_id, 'car'); return { id: 'm1' } }],
    ['GET m1$', () => ({ permalink: 'https://www.instagram.com/p/abc/' })],
  ])
  const sleeps = []
  const r = await createGraph(opts(g.fetch, { sleep: async (ms) => sleeps.push(ms) })).postInstagram({ igId: 'IG', imageUrls: urls(2), caption: 'cap' })
  assert.deepEqual(r, { external_id: 'm1', permalink: 'https://www.instagram.com/p/abc/', kind: 'carousel' })
  assert.equal(polls.car, 3, 'polled the carousel until FINISHED')
  assert.deepEqual(sleeps, [1000, 2000], 'backoff between polls')
  const order = g.calls.map(c => `${c.method} ${c.path}`)
  assert.ok(order.indexOf('POST IG/media_publish') > order.lastIndexOf('GET car'), 'publish only after FINISHED')
  assert.equal(g.calls.filter(c => c.path === 'IG/media_publish').length, 1)
}
// ── Instagram single image ──
{
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [] })],
    ['POST IG/media$', (p) => { assert.equal(p.image_url, urls(1)[0]); assert.equal(p.caption, 'solo'); assert.equal(p.is_carousel_item, undefined); return { id: 'k' } }],
    ['GET ^k$', () => ({ status_code: 'FINISHED' })],
    ['POST IG/media_publish$', () => ({ id: 'm2' })],
    ['GET m2$', () => ({ permalink: 'https://www.instagram.com/p/x/' })],
  ])
  const r = await createGraph(opts(g.fetch)).postInstagram({ igId: 'IG', imageUrls: urls(1), caption: 'solo' })
  assert.equal(r.kind, 'photo'); assert.equal(r.external_id, 'm2')
}
// ── container ERROR fails; nothing is published ──
{
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
    ['POST IG/media$', () => ({ id: 'bad' })],
    ['GET ^bad$', () => ({ status_code: 'ERROR', status: 'Error: 2207026' })],
    ['POST IG/media_publish$', () => { throw new Error('must not publish') }],
  ])
  await assert.rejects(createGraph(opts(g.fetch)).postInstagram({ igId: 'IG', imageUrls: urls(1), caption: 'x' }), (e) => e.code === 'meta_error' && /ERROR/.test(e.message))
  assert.equal(g.calls.filter(c => c.path.endsWith('media_publish')).length, 0)
}
// ── poll timeout -> meta_timeout, nothing published ──
{
  let t = 0
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [] })],
    ['POST IG/media$', () => ({ id: 'slow' })],
    ['GET ^slow$', () => ({ status_code: 'IN_PROGRESS' })],
  ])
  await assert.rejects(createGraph(opts(g.fetch, { now: () => t, sleep: async (ms) => { t += ms } })).postInstagram({ igId: 'IG', imageUrls: urls(1), caption: 'x', maxWaitMs: 10000 }),
    (e) => e.code === 'meta_timeout')
  assert.ok(t <= 10000, 'stopped at the deadline')
}
// ── a failed carousel child fails the whole post (never posts fewer flyers than the admin picked) ──
{
  let n = 0
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [] })],
    ['POST IG/media$', () => (++n === 2 ? [400, { error: { message: 'Invalid image', code: 100, error_subcode: 2207052 } }] : { id: `c${n}` })],
  ])
  await assert.rejects(createGraph(opts(g.fetch)).postInstagram({ igId: 'IG', imageUrls: urls(3), caption: 'x' }), (e) => e.code === 'meta_error' && e.graphCode === 100)
  assert.equal(g.calls.filter(c => c.params.media_type === 'CAROUSEL').length, 0)
}
// ── retry: transient failures retried only on calls that create nothing public ──
{
  let n = 0
  const g = mockGraph([
    ['POST PAGE/photos$', () => (++n === 1 ? [500, { error: { message: 'temporarily unavailable', code: 2, is_transient: true } }] : { id: `ph${n}` })],
    ['POST PAGE/feed$', () => ({ id: 'PAGE_1' })],
    ['GET PAGE_1$', () => ({ permalink_url: 'https://fb/1' })],
  ])
  const r = await createGraph(opts(g.fetch)).postFacebook({ pageId: 'PAGE', imageUrls: urls(2), caption: 'x' })
  assert.equal(r.external_id, 'PAGE_1'); assert.equal(g.calls.filter(c => c.path === 'PAGE/photos').length, 3, 'unpublished photo retried once')
}
{
  const g = mockGraph([
    ['POST PAGE/photos$', () => ({ id: 'ph' })],
    ['POST PAGE/feed$', () => [500, { error: { message: 'unknown', code: 1, is_transient: true } }]],
  ])
  await assert.rejects(createGraph(opts(g.fetch)).postFacebook({ pageId: 'PAGE', imageUrls: urls(2), caption: 'x' }), (e) => e.code === 'meta_error' && e.transient)
  assert.equal(g.calls.filter(c => c.path === 'PAGE/feed').length, 1, 'the public feed post is never retried blindly (could double-post)')
}
{
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [] })],
    ['POST IG/media$', () => ({ id: 'k' })], ['GET ^k$', () => ({ status_code: 'FINISHED' })],
    ['POST IG/media_publish$', () => [500, { error: { message: 'x', code: 2, is_transient: true } }]],
  ])
  await assert.rejects(createGraph(opts(g.fetch)).postInstagram({ igId: 'IG', imageUrls: urls(1), caption: 'x' }))
  assert.equal(g.calls.filter(c => c.path === 'IG/media_publish').length, 1, 'media_publish is never retried blindly')
}
// ── quota exhausted -> meta_rate_limited before any container ──
{
  const g = mockGraph([['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 50, config: { quota_total: 50 } }] })]])
  await assert.rejects(createGraph(opts(g.fetch)).postInstagram({ igId: 'IG', imageUrls: urls(1), caption: 'x' }), (e) => e.code === 'meta_rate_limited')
  assert.equal(g.calls.length, 1)
}
// ── error mapping ──
assert.equal(mapGraphError(400, { error: { code: 190, message: 'Error validating access token' } }).code, 'meta_invalid')
assert.equal(mapGraphError(403, { error: { code: 200, message: 'Permissions error' } }).code, 'meta_invalid')
assert.equal(mapGraphError(400, { error: { code: 4, message: 'Application request limit reached' } }).code, 'meta_rate_limited')
assert.equal(mapGraphError(400, { error: { code: 9, error_subcode: 2207042, message: 'limit' } }).code, 'meta_rate_limited')
assert.equal(mapGraphError(400, { error: { code: 100, message: 'bad' } }).code, 'meta_error')
// ── secrets never leak: logs, errors ──
{
  const g = mockGraph([['POST PAGE/photos$', () => [400, { error: { code: 190, message: `Invalid OAuth access token - Cannot parse access token ${TOKEN}` } }]]])
  logs.length = 0
  await assert.rejects(createGraph(opts(g.fetch)).postFacebook({ pageId: 'PAGE', imageUrls: urls(1), caption: 'x' }), (e) => e.code === 'meta_invalid' && !e.message.includes(TOKEN))
  assert.ok(logs.length > 0 && logs.every(l => !l.includes(TOKEN)), 'token never logged')
  assert.ok(logs.some(l => l.includes('[redacted]') || !l.includes('access_token')), 'redacted')
}
assert.ok(!redact({ access_token: 'abc123secret', x: 1 }).includes('abc123secret'))
assert.ok(!redact('url?access_token=abc123secret&y=1').includes('abc123secret'))
// ── dry run: logs the calls, never touches the network ──
{
  logs.length = 0
  const fetch = async () => { throw new Error('dry run must not fetch') }
  const g = createGraph({ token: TOKEN, fetch, dryRun: true, log: (l) => logs.push(JSON.stringify(l)), sleep: async () => {} })
  const fb = await g.postFacebook({ pageId: 'PAGE', imageUrls: urls(2), caption: 'c' })
  const ig = await g.postInstagram({ igId: 'IG', imageUrls: urls(2), caption: 'c' })
  assert.match(fb.external_id, /^PAGE_dry/); assert.match(ig.external_id, /^dry_media_/)
  assert.ok(logs.some(l => l.includes('"path":"PAGE/feed"')) && logs.some(l => l.includes('"path":"IG/media_publish"')), 'calls logged')
  assert.ok(logs.every(l => l.includes('"dry_run":true') && !l.includes(TOKEN)))
  assert.ok(createGraph({ dryRun: true, fetch }), 'dry run works without a token')
}
// ── validation ──
await assert.rejects(createGraph(opts(async () => { throw new Error('no') })).postFacebook({ pageId: 'P', imageUrls: urls(11), caption: '' }), (e) => e.code === 'validation')
await assert.rejects(createGraph(opts(async () => { throw new Error('no') })).postFacebook({ pageId: 'P', imageUrls: ['http://insecure/x.jpg'], caption: '' }), (e) => e.code === 'validation')
assert.throws(() => createGraph({ token: '' }), (e) => e.code === 'meta_not_configured')
// ── env + status ──
{
  const env = { META_APP_ID: '1', META_APP_SECRET: 's', META_PAGE_ID: 'PAGE', META_IG_BUSINESS_ID: 'IG', META_SYSTEM_USER_TOKEN: TOKEN, META_GRAPH_VERSION: 'v25.0' }
  assert.equal(metaEnv(env).configured, true); assert.equal(metaEnv(env).version, 'v25.0')
  assert.deepEqual(metaEnv({ ...env, META_APP_SECRET: '' }).missing, ['META_APP_SECRET'])
  assert.equal(metaEnv({ ...env, META_GRAPH_VERSION: 'latest' }).version, 'v24.0')
  const g = mockGraph([
    ['GET ^PAGE$', (p) => { assert.equal(p.fields, 'id,name,instagram_business_account'); return { id: 'PAGE', name: 'High Energy', instagram_business_account: { id: 'IG' } } }],
    ['GET ^IG$', () => ({ id: 'IG', username: 'highenergy' })],
  ])
  const s = await metaStatus(env, { fetch: g.fetch })
  assert.equal(s.configured, true); assert.equal(s.token.valid, true); assert.equal(s.page.name, 'High Energy'); assert.equal(s.instagram.username, 'highenergy'); assert.equal(s.instagram.linked_to_page, true)
  assert.equal(g.calls[0].version, 'v25.0')
  assert.ok(!JSON.stringify(s).includes(TOKEN), 'status never returns the token')
  const bad = mockGraph([['GET ^PAGE$', () => [400, { error: { code: 190, message: 'Session has expired' } }]]])
  const s2 = await metaStatus(env, { fetch: bad.fetch })
  assert.equal(s2.token.valid, false); assert.match(s2.error, /^meta_invalid/)
  const s3 = await metaStatus({}, { fetch: async () => { throw new Error('no calls without a token') } })
  assert.equal(s3.configured, false); assert.equal(s3.token.present, false); assert.equal(s3.missing.length, 5)
}
console.log('meta graph client: ok')

// ── Instagram Reel: REELS container with video_url + cover, poll, publish ──
{
  const seen = []
  let polls = 0
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
    ['POST IG/media$', (p) => { seen.push(p); return { id: 'reel1' } }],
    ['GET reel1$', () => ({ status_code: ++polls < 3 ? 'IN_PROGRESS' : 'FINISHED' })],
    ['POST IG/media_publish$', (p) => { assert.equal(p.creation_id, 'reel1'); return { id: 'rm1' } }],
    ['GET rm1$', () => ({ permalink: 'https://www.instagram.com/reel/abc/' })],
  ])
  const r = await createGraph(opts(g.fetch)).postInstagramReel({ igId: 'IG', videoUrl: 'https://pub-x.r2.dev/social/reels/e/v.mp4', coverUrl: urls(1)[0], caption: '✨ cap' })
  assert.deepEqual(r, { external_id: 'rm1', permalink: 'https://www.instagram.com/reel/abc/', kind: 'reel' })
  assert.equal(seen[0].media_type, 'REELS'); assert.equal(seen[0].video_url, 'https://pub-x.r2.dev/social/reels/e/v.mp4')
  assert.equal(seen[0].cover_url, urls(1)[0]); assert.equal(seen[0].caption, '✨ cap'); assert.equal(seen[0].share_to_feed, true)
  assert.equal(seen[0].image_url, undefined)
  assert.deepEqual(g.calls.map(c => `${c.method} ${c.path}`), ['GET IG/content_publishing_limit', 'POST IG/media', 'GET reel1', 'GET reel1', 'GET reel1', 'POST IG/media_publish', 'GET rm1'])
}
// ── Instagram Reel: processing ERROR fails, nothing is published ──
{
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
    ['POST IG/media$', () => ({ id: 'reel2' })],
    ['GET reel2$', () => ({ status_code: 'ERROR', status: 'ERROR: 2207026' })],
    ['POST IG/media_publish$', () => { throw new Error('must not publish') }],
  ])
  await assert.rejects(createGraph(opts(g.fetch)).postInstagramReel({ igId: 'IG', videoUrl: 'https://pub-x.r2.dev/v.mp4', caption: 'c' }), /could not process the video \(ERROR/)
  assert.equal(g.calls.filter(c => c.path === 'IG/media_publish').length, 0)
}
// ── Instagram Reel: still processing past the deadline -> pending (keeps container id), then resumes & publishes without duplicate container ──
{
  let t = 0
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
    ['POST IG/media$', () => ({ id: 'reel3' })],
    ['GET reel3$', () => ({ status_code: 'IN_PROGRESS' })],
  ])
  const p = await createGraph(opts(g.fetch, { now: () => (t += 5000) })).postInstagramReel({ igId: 'IG', videoUrl: 'https://pub-x.r2.dev/v.mp4', caption: 'c', maxWaitMs: 20000 })
  assert.deepEqual(p, { pending: true, container_id: 'reel3', kind: 'reel' })
  assert.equal(g.calls.filter(c => c.path === 'IG/media_publish').length, 0)
  await assert.rejects(createGraph(opts(g.fetch)).postInstagramReel({ igId: 'IG', videoUrl: 'http://insecure/v.mp4' }), /public https URL/)

  // Resume existing container once FINISHED -> publishes without calling POST IG/media
  const g2 = mockGraph([
    ['POST IG/media$', () => { throw new Error('must not create duplicate container') }],
    ['GET reel3$', () => ({ status_code: 'FINISHED' })],
    ['POST IG/media_publish$', (params) => { assert.equal(params.creation_id, 'reel3'); return { id: 'rm3' } }],
    ['GET rm3$', () => ({ permalink: 'https://www.instagram.com/reel/resumed/' })],
  ])
  const pub = await createGraph(opts(g2.fetch)).resumeInstagramReel({ igId: 'IG', containerId: 'reel3', maxWaitMs: 20000 })
  assert.deepEqual(pub, { external_id: 'rm3', permalink: 'https://www.instagram.com/reel/resumed/', kind: 'reel' })
  assert.equal(g2.calls.filter(c => c.path === 'IG/media').length, 0)

  // Resume when container is already PUBLISHED -> does not call media_publish again
  const g3 = mockGraph([
    ['GET reel3$', () => ({ status_code: 'PUBLISHED' })],
    ['POST IG/media_publish$', () => { throw new Error('must not publish twice') }],
  ])
  const already = await createGraph(opts(g3.fetch)).resumeInstagramReel({ igId: 'IG', containerId: 'reel3', maxWaitMs: 20000 })
  assert.deepEqual(already, { external_id: 'reel3', permalink: null, kind: 'reel', already_published: true })

  // Resume when Instagram reports ERROR / EXPIRED -> fails cleanly
  const g4 = mockGraph([
    ['GET reel3$', () => ({ status_code: 'EXPIRED', status: 'container expired' })],
  ])
  await assert.rejects(createGraph(opts(g4.fetch)).resumeInstagramReel({ igId: 'IG', containerId: 'reel3', maxWaitMs: 20000 }), /EXPIRED: container expired/)

  // Pending container encoding/decoding helpers
  const encoded = formatPendingReelError([{ accountId: '2001', containerId: 'reel_1' }, { accountId: '2002', containerId: 'reel_2' }])
  assert.equal(isPendingReelError(encoded), true)
  assert.equal(encoded.length <= 500, true)
  const parsed = parsePendingReelContainers(encoded)
  assert.equal(parsed.get('2001'), 'reel_1')
  assert.equal(parsed.get('2002'), 'reel_2')
  assert.ok(!stripPendingReelTag(encoded).includes('[ig_reel:'))
}

// ── single image with user_tags: sent as JSON; if Instagram refuses them the image is posted again without tags ──
{
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
    ['POST IG/media$', (p) => { if (p.user_tags) { assert.deepEqual(JSON.parse(p.user_tags), [{ username: 'vdj_wada', x: 0.5, y: 0.95 }]); return { id: 'kt' } } return { id: 'kn' } }],
    ['GET ^kt$', () => ({ status_code: 'FINISHED' })],
    ['POST IG/media_publish$', () => ({ id: 'm3' })],
    ['GET m3$', () => ({ permalink: 'https://www.instagram.com/p/y/' })],
  ])
  const r = await createGraph(opts(g.fetch)).postInstagram({ igId: 'IG', imageUrls: urls(1), caption: 'solo', userTags: [{ username: 'vdj_wada', x: 0.5, y: 0.95 }] })
  assert.equal(r.external_id, 'm3')
  assert.equal(g.calls.filter(c => c.method === 'POST' && c.path === 'IG/media').length, 1)
}
{
  let posts = 0
  const g = mockGraph([
    ['GET IG/content_publishing_limit$', () => ({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })],
    ['POST IG/media$', (p) => { posts++; if (p.user_tags) return [400, { error: { message: 'Invalid user id', code: 110 } }]; return { id: 'kr' } }],
    ['GET ^kr$', () => ({ status_code: 'FINISHED' })],
    ['POST IG/media_publish$', () => ({ id: 'm4' })],
    ['GET m4$', () => ({ permalink: 'https://www.instagram.com/p/z/' })],
  ])
  const r = await createGraph(opts(g.fetch)).postInstagram({ igId: 'IG', imageUrls: urls(1), caption: 'solo', userTags: [{ username: 'nobody_here', x: 0.5, y: 0.95 }] })
  assert.equal(r.external_id, 'm4')
  assert.equal(posts, 2)
}
console.log('meta user_tags tests passed')
