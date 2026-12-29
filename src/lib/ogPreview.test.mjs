// Compact -og.mp4 preview request: key rules (browser + server) and POST /api/social/og-preview.
import assert from 'node:assert/strict'
import { ogPreviewSourceKey, requestOgPreview } from './ogPreviewRequest.js'
import { ogPreviewKeyFor, startOgPreview } from '../../api/_lib/ogPreview.js'
import handler from '../../api/social/[action].js'

const U = '1b9fe066-15b8-4239-b19c-ec5830b97ba6'
const PUB = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev'
const URL_MP4 = `${PUB}/u/${U}/1797605731081-o6igiwdk.mp4`

// browser key rules
assert.equal(ogPreviewSourceKey(URL_MP4), `u/${U}/1797605731081-o6igiwdk.mp4`)
assert.equal(ogPreviewSourceKey(`${PUB}/u/${U}/a-og.mp4`), '', 'already compact')
assert.equal(ogPreviewSourceKey(`${PUB}/u/${U}/clip.mov`), '', 'only mp4')
assert.equal(ogPreviewSourceKey('https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/u/x/a.mp4'), '', 'Supabase fallback is not R2')
assert.equal(ogPreviewSourceKey(`${PUB}/events/552742ab-024b-4184-9423-0a79ceb35ddf/recap/video/${U}-1-a.mp4`), '', 'recap')
assert.equal(ogPreviewSourceKey(''), '')

// server key rules
assert.equal(ogPreviewKeyFor(URL_MP4), `u/${U}/1797605731081-o6igiwdk.mp4`)
assert.equal(ogPreviewKeyFor(`u/${U}/x.mp4`), `u/${U}/x.mp4`)
assert.equal(ogPreviewKeyFor('flyers/552742ab-024b-4184-9423-0a79ceb35ddf/abc.mp4'), 'flyers/552742ab-024b-4184-9423-0a79ceb35ddf/abc.mp4', 'animation output key')
for (const bad of [`${PUB}/u/${U}/x-og.mp4`, `u/${U}/x.mov`, 'u/../x.mp4', `events/552742ab-024b-4184-9423-0a79ceb35ddf/recap/video/${U}-1.mp4`, 'https://example.com/a.mp4', '']) {
  assert.equal(ogPreviewKeyFor(bad), '', bad)
}

// browser request: fire-and-forget, posts to the existing social function with the session token
{
  const calls = []
  const sb = { auth: { getSession: async () => ({ data: { session: { access_token: 'jwt' } } }) } }
  const ok = await requestOgPreview(sb, URL_MP4, { fetchImpl: async (u, init) => { calls.push({ u, init }); return { ok: true } } })
  assert.equal(ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].u, '/api/social/og-preview')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer jwt')
  assert.deepEqual(JSON.parse(calls[0].init.body), { url: URL_MP4 })
  const none = await requestOgPreview(sb, `${PUB}/events/e/recap/video/a.mp4`, { fetchImpl: async () => { throw new Error('should not call') } })
  assert.equal(none, false)
  const failed = await requestOgPreview(sb, URL_MP4, { fetchImpl: async () => { throw new Error('network') } })
  assert.equal(failed, false, 'network failure is swallowed')
}

// worker call
{
  let seen
  const out = await startOgPreview('u/x/a.mp4', { workerUrl: 'https://modal.example/', webhookSecret: 'sec', fetchImpl: async (u, init) => { seen = { u, init }; return new Response(JSON.stringify({ ok: true, status: 'pending', job_id: 'fc-1', preview_key: 'u/x/a-og.mp4' }), { status: 200 }) } })
  assert.equal(seen.u, 'https://modal.example/og-preview')
  assert.equal(seen.init.headers.Authorization, 'Bearer sec')
  assert.deepEqual(JSON.parse(seen.init.body), { key: 'u/x/a.mp4', async_job: true })
  assert.equal(out.status, 'pending')
}

// route
const USER = { id: U }
function makeReq(body, { auth = true } = {}) {
  return { method: 'POST', query: { action: 'og-preview' }, url: '/api/social/og-preview', headers: auth ? { authorization: 'Bearer user-jwt' } : {}, body }
}
function makeRes() {
  let json = null
  return { statusCode: 200, setHeader() { return this }, end(str) { json = str ? JSON.parse(str) : null }, get out() { return { status: this.statusCode, json } } }
}
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  if (String(url).includes('/auth/v1/user')) return new Response(JSON.stringify(USER), { status: 200 })
  throw new Error('unexpected fetch ' + url)
}
try {
  // signed out
  {
    const res = makeRes()
    await handler(makeReq({ url: URL_MP4 }, { auth: false }), res, { env: {}, log: () => {} })
    assert.equal(res.out.status, 401)
  }
  // someone else's folder
  {
    const res = makeRes()
    await handler(makeReq({ url: `${PUB}/u/00000000-0000-4000-a000-000000000001/a.mp4` }), res, { env: {}, log: () => {} })
    assert.equal(res.out.status, 403)
  }
  // recap refused
  {
    const res = makeRes()
    await handler(makeReq({ key: `events/552742ab-024b-4184-9423-0a79ceb35ddf/recap/video/${U}-1.mp4` }), res, { env: {}, log: () => {} })
    assert.equal(res.out.status, 400)
  }
  // happy path forwards to Modal
  {
    const calls = []
    const res = makeRes()
    await handler(makeReq({ url: URL_MP4 }), res, {
      env: { ANIMATOR_WORKER_URL: 'https://modal.example', ANIMATOR_WEBHOOK_SECRET: 'sec' }, log: () => {},
      fetch: async (url, init) => {
        if (String(url).includes('/auth/v1/user')) return new Response(JSON.stringify(USER), { status: 200 })
        calls.push({ url: String(url), init })
        return new Response(JSON.stringify({ ok: true, status: 'pending', job_id: 'fc-9' }), { status: 200 })
      },
    })
    assert.equal(res.out.status, 200)
    assert.equal(res.out.json.status, 'pending')
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://modal.example/og-preview')
    assert.equal(calls[0].init.headers.Authorization, 'Bearer sec')
  }
  // worker down: still 200, upload unaffected
  {
    const res = makeRes()
    await handler(makeReq({ url: URL_MP4 }), res, {
      env: { ANIMATOR_WORKER_URL: 'https://modal.example', ANIMATOR_WEBHOOK_SECRET: 'sec' }, log: () => {},
      fetch: async (url) => {
        if (String(url).includes('/auth/v1/user')) return new Response(JSON.stringify(USER), { status: 200 })
        throw new Error('down')
      },
    })
    assert.equal(res.out.status, 200)
    assert.equal(res.out.json.ok, false)
  }
  // not configured: 200 skipped
  {
    const res = makeRes()
    await handler(makeReq({ url: URL_MP4 }), res, { env: {}, log: () => {} })
    assert.equal(res.out.status, 200)
    assert.equal(res.out.json.status, 'not_configured')
  }
} finally {
  globalThis.fetch = realFetch
}
console.log('ogPreview tests passed')
