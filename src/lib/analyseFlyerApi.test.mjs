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
console.log('analyseFlyerApi tests passed')
