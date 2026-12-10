// The shared analyse-flyer call (Create page + "Add a flyer"). Run: node src/lib/analyseFlyerApi.test.mjs
import assert from 'node:assert/strict'
import { callAnalyseFlyer, ANALYSE_URL, ANON_KEY } from './analyseFlyerApi.js'

const reply = (status, body) => async () => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })
let seen
const spy = (r) => async (url, init) => { seen = { url, init }; return r(url, init) }

// success: the user's JWT is the bearer, the body goes as JSON, event_id rides along
let data = await callAnalyseFlyer({ body: { frames: [1], event_id: 'e1' }, accessToken: 'jwt', fetchImpl: spy(reply(200, { title: 'Night' })) })
assert.deepEqual(data, { title: 'Night' })
assert.equal(seen.url, ANALYSE_URL); assert.equal(seen.init.headers.Authorization, 'Bearer jwt'); assert.equal(seen.init.headers.apikey, ANON_KEY)
assert.deepEqual(JSON.parse(seen.init.body), { frames: [1], event_id: 'e1' })
await callAnalyseFlyer({ body: {}, fetchImpl: spy(reply(200, {})) })
assert.equal(seen.init.headers.Authorization, `Bearer ${ANON_KEY}`, 'signed out: the anon key')

// gate answers keep their code (friendlyCreateError reads it); other statuses carry the status only
for (const [status, code] of [[401, 'sign_in'], [403, 'he_cannot_create'], [503, 'gate_unavailable']]) {
  await assert.rejects(callAnalyseFlyer({ body: {}, fetchImpl: reply(status, { code }) }), e => e.code === code && e.status === status)
}
await assert.rejects(callAnalyseFlyer({ body: {}, fetchImpl: reply(502, { error: 'x' }) }), e => e.code === undefined && e.status === 502)
await assert.rejects(callAnalyseFlyer({ body: {}, fetchImpl: reply(500, { code: 'something_else' }) }), e => e.code === undefined, 'unknown codes are not passed on')
await assert.rejects(callAnalyseFlyer({ body: {}, fetchImpl: reply(200, 'not json') }), /Unreadable answer/)
await assert.rejects(callAnalyseFlyer({ body: {}, fetchImpl: reply(200, { error: 'Grok failed' }) }), /Grok failed/)

// ---- session safeguard: the same file again in this tab = no call ----
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), size: () => m.size } }
const jwtFor = sub => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`
let calls = 0
const counting = (body) => async () => { calls++; return { ok: true, status: 200, text: async () => JSON.stringify(body) } }
const answer = { title: 'Night', moderation: { level: 'none', read_id: 'r1' } }
{
  const storage = mem(), tok = jwtFor('u-1')
  const body = { imageBase64: 'AAAA', mimeType: 'image/jpeg' }
  const a = await callAnalyseFlyer({ body, accessToken: tok, storage, fetchImpl: counting(answer) })
  assert.equal(calls, 1); assert.equal(a.cached, undefined)
  const b = await callAnalyseFlyer({ body: { ...body }, accessToken: tok, storage, fetchImpl: counting(answer) })
  assert.equal(calls, 1, 'second upload of the same bytes: no network call')
  assert.equal(b.cached, true); assert.equal(b.cached_from, 'session'); assert.equal(b.title, 'Night')
  // other bytes, other user, other event, or forceRefresh = a real call
  await callAnalyseFlyer({ body: { imageBase64: 'BBBB' }, accessToken: tok, storage, fetchImpl: counting(answer) }); assert.equal(calls, 2)
  await callAnalyseFlyer({ body, accessToken: jwtFor('u-2'), storage, fetchImpl: counting(answer) }); assert.equal(calls, 3)
  await callAnalyseFlyer({ body: { ...body, event_id: 'e1' }, accessToken: tok, storage, fetchImpl: counting(answer) }); assert.equal(calls, 4)
  const f = await callAnalyseFlyer({ body, accessToken: tok, storage, forceRefresh: true, fetchImpl: spy(counting(answer)) }); assert.equal(calls, 5)
  assert.equal(JSON.parse(seen.init.body).force_refresh, true); assert.equal(f.cached, undefined)
  // frames count: several frames key on all of them, in order
  const clip = (...f) => ({ imageBase64: f[0], images: f.map(x => ({ imageBase64: x })), mediaKind: 'video' })
  await callAnalyseFlyer({ body: clip('a', 'b'), accessToken: tok, storage, fetchImpl: counting(answer) }); assert.equal(calls, 6)
  await callAnalyseFlyer({ body: clip('a', 'b'), accessToken: tok, storage, fetchImpl: counting(answer) }); assert.equal(calls, 6)
  await callAnalyseFlyer({ body: clip('b', 'a'), accessToken: tok, storage, fetchImpl: counting(answer) }); assert.equal(calls, 7)
  assert.ok(storage.size() <= 4, 'only the last few answers are kept (3 + index)')
}
{ // never kept: blocked / high / failures; signed out; no storage
  const storage = mem(), tok = jwtFor('u-1')
  calls = 0
  for (const bad of [{ blocked: true, moderation: { level: 'high' } }, { title: 'x', moderation: { level: 'high' } }]) {
    await callAnalyseFlyer({ body: { imageBase64: 'CCCC' }, accessToken: tok, storage, fetchImpl: counting(bad) })
  }
  await callAnalyseFlyer({ body: { imageBase64: 'CCCC' }, accessToken: tok, storage, fetchImpl: counting(answer) }); assert.equal(calls, 3, 'a blocked read is read again')
  await assert.rejects(callAnalyseFlyer({ body: { imageBase64: 'DDDD' }, accessToken: tok, storage, fetchImpl: reply(502, { error: 'x' }) }))
  await callAnalyseFlyer({ body: { imageBase64: 'DDDD' }, storage, fetchImpl: counting(answer) })
  await callAnalyseFlyer({ body: { imageBase64: 'DDDD' }, storage, fetchImpl: counting(answer) }); assert.equal(calls, 5, 'signed out: not kept')
  const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('quota') }, removeItem() {} }
  const r = await callAnalyseFlyer({ body: { imageBase64: 'EEEE' }, accessToken: tok, storage: broken, fetchImpl: counting(answer) })
  assert.equal(r.title, 'Night', 'a broken sessionStorage never breaks the read')
}
{ // expiry
  const { sessionPut, sessionGet, SESSION_TTL_MS } = await import('./analyseCache.js')
  const storage = mem()
  assert.ok(sessionPut('k', answer, { storage, now: 1000 }))
  assert.ok(sessionGet('k', { storage, now: 1000 + SESSION_TTL_MS - 1 }))
  assert.equal(sessionGet('k', { storage, now: 1000 + SESSION_TTL_MS }), null)
}
console.log('analyseFlyerApi tests passed')
