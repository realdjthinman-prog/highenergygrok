// api/fingerprint.js with a mocked Auth + Storage. Run: node api/fingerprint.test.mjs
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import sharp from 'sharp'
import handler, { ownObjectPath, parseBody, verifyUser, fingerprintRequest } from './fingerprint.js'
import { fpPayload } from './_lib/fingerprint.js'

const U = '00000000-0000-4000-a000-000000000001'
const PUB = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'
assert.equal(ownObjectPath(PUB + `u/${U}/a.jpg`, U), `u/${U}/a.jpg`)
assert.equal(ownObjectPath(PUB + `u/00000000-0000-4000-a000-000000000002/a.jpg`, U), null, 'someone else\'s folder')
assert.equal(ownObjectPath(PUB + 'top.jpg', U), null)
assert.equal(ownObjectPath(PUB + `u/${U}/../x.jpg`, U), null)
assert.equal(ownObjectPath('https://evil.test/flyers/u/' + U + '/a.jpg', U), null)
assert.equal(ownObjectPath('https://highenergy.app/storage/flyers/a.jpg', U), null, 'legacy files are never fetched here')
assert.ok(parseBody('{bad', U).error); assert.ok(parseBody({ url: PUB + `u/${U}/a.mp4`, poster_url: PUB + 'x.jpg' }, U).error)

// verifyUser: anon key or no header -> null; a valid user token -> id
assert.equal(await verifyUser(''), null)
let authCalls = 0
const authFetch = async (url, opts) => { authCalls++; return { ok: opts.headers.Authorization === 'Bearer good', json: async () => ({ id: U }) } }
assert.deepEqual(await verifyUser('Bearer good', authFetch), { id: U }); assert.equal(await verifyUser('Bearer bad', authFetch), null)

const jpg = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#a03050' } }).jpeg().toBuffer()
const store = { [`u/${U}/a.jpg`]: { buf: jpg, type: 'image/jpeg' }, [`u/${U}/v.mp4`]: { buf: Buffer.from('fake mp4 bytes'), type: 'video/mp4' }, [`u/${U}/v-poster.jpg`]: { buf: jpg, type: 'image/jpeg' } }
const storeFetch = async (url) => {
  const f = store[url.slice(PUB.length)]
  if (!f) return { ok: false, status: 404 }
  return { ok: true, status: 200, headers: new Map([['content-type', f.type], ['content-length', String(f.buf.length)]]), body: (async function* () { yield f.buf })() }
}

process.env.FINGERPRINT_HMAC_KEY = 'test-key'
let r = await fingerprintRequest({ url: PUB + `u/${U}/a.jpg` }, storeFetch)
assert.equal(r.width, 300); assert.equal(r.height, 400); assert.match(r.phash, /^[0-9a-f]{16}$/)
assert.equal(r.sig, createHmac('sha256', 'test-key').update(fpPayload(r, r.url)).digest('hex'), 'signed with the server key')
r = await fingerprintRequest({ url: PUB + `u/${U}/v.mp4`, posterUrl: PUB + `u/${U}/v-poster.jpg` }, storeFetch)
assert.equal(r.bytes, Buffer.from('fake mp4 bytes').length, 'video: bytes of the original'); assert.equal(r.mime, 'video/mp4'); assert.equal(r.width, 300, 'size from the poster')
delete process.env.FINGERPRINT_HMAC_KEY
assert.equal((await fingerprintRequest({ url: PUB + `u/${U}/a.jpg` }, storeFetch)).sig, null, 'no key -> unsigned')

// handler
function res() { return { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b } } }
let out = res(); await handler({ method: 'GET', headers: {} }, out); assert.equal(out.statusCode, 405)
out = res(); await handler({ method: 'POST', headers: {}, body: {} }, out, { verifyUser: async () => null }); assert.equal(out.statusCode, 401)
out = res(); await handler({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { url: PUB + 'top.jpg' } }, out, { verifyUser: async () => ({ id: U }) }); assert.equal(out.statusCode, 400)
out = res(); await handler({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { url: PUB + `u/${U}/a.jpg` } }, out, { verifyUser: async () => ({ id: U }), fetch: storeFetch })
assert.equal(out.statusCode, 200); assert.equal(JSON.parse(out.body).width, 300)
store[`u/${U}/bad.jpg`] = { buf: Buffer.from('nope'), type: 'image/jpeg' }
out = res(); await handler({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { url: PUB + `u/${U}/bad.jpg` } }, out, { verifyUser: async () => ({ id: U }), fetch: storeFetch })
assert.equal(out.statusCode, 422)
console.log('api/fingerprint tests passed')
