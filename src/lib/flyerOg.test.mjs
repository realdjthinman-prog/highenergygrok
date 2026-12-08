// Link-preview picture (api/flyer.js og=1, used by middleware.js as og:image). Run: node src/lib/flyerOg.test.mjs
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { parseRequest, encodeOgJpeg, OG_MAX_BYTES, OG_EDGE } from '../../api/flyer.js'
import { flyerOgImage, ogImageSize } from './flyer.js'
const { default: handler } = await import('../../api/flyer.js')

// request parsing: og only for plain image requests
assert.equal(parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg&og=1').og, true)
assert.equal(parseRequest('/api/flyer?s=me%2Fa.png&og=1').og, true)
assert.equal(parseRequest('/api/flyer?r=u%2F0b0b0b0b-0b0b-0b0b-0b0b-0b0b0b0b0b0b%2Fa.png&og=1').og, true)
assert.equal(parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg').og, false)
assert.equal(parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg&og=1&download=1').og, false)
assert.equal(parseRequest('/api/flyer?u=%2Fobjects%2Freels%2Fa.mp4&og=1&raw=1').og, false)
assert.equal(parseRequest('/api/flyer?u=%2Fetc%2Fpasswd&og=1'), null) // same allow-list as before

// the og URL: absolute, ours; unknown hosts keep their own address
const R2 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/'
assert.equal(flyerOgImage(R2 + 'legacy/objects/uploads/x.jpeg', 'https://highenergy.app'), 'https://highenergy.app/api/flyer?r=legacy%2Fobjects%2Fuploads%2Fx.jpeg&og=1')
assert.equal(flyerOgImage('/storage/flyers/a.jpeg', 'https://highenergy.app/'), 'https://highenergy.app/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg&og=1')
assert.equal(flyerOgImage('https://cdn.example/a.png', 'https://highenergy.app'), 'https://cdn.example/a.png')
assert.equal(flyerOgImage('', 'https://highenergy.app'), ''); assert.equal(flyerOgImage(null, 'https://x'), '')

// size from the stored flyer size: fit inside 800x800, no enlarging, never guessed
assert.deepEqual(ogImageSize(1200, 1500), { width: 640, height: 800 })
assert.deepEqual(ogImageSize(2000, 1000), { width: 800, height: 400 })
assert.deepEqual(ogImageSize(500, 600), { width: 500, height: 600 })
assert.equal(ogImageSize(null, 1500), null); assert.equal(ogImageSize(0, 0), null); assert.equal(ogImageSize('x', 'y'), null)

// encoding: a noisy, big flyer (worst case for JPEG) still lands under the budget, whole picture, baseline JPEG
const noisy = Buffer.alloc(1200 * 1500 * 3); let s = 7
for (let i = 0; i < noisy.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; noisy[i] = (s >> 16) & 255 }
const big = await sharp(noisy, { raw: { width: 1200, height: 1500, channels: 3 } }).jpeg({ quality: 95 }).toBuffer()
assert.ok(big.length > 300 * 1024, 'sample is a heavy flyer: ' + big.length)
const o = await encodeOgJpeg(sharp, big)
assert.ok(o.data.length <= OG_MAX_BYTES, `under budget: ${o.data.length}`)
assert.ok(Math.max(o.width, o.height) <= OG_EDGE)
assert.ok(Math.abs(o.width / o.height - 1200 / 1500) < 0.01, 'same shape, not cropped')
const meta = await sharp(o.data).metadata()
assert.equal(meta.format, 'jpeg'); assert.equal(meta.isProgressive, false); assert.equal(meta.width, o.width)

// a small transparent PNG is flattened on the dark background and not enlarged
const png = await sharp({ create: { width: 300, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
const p = await encodeOgJpeg(sharp, png)
assert.equal(p.width, 300); assert.equal(p.height, 200)
const px = await sharp(p.data).raw().toBuffer()
assert.ok(px[0] < 20 && px[1] < 20 && px[2] < 20, 'dark background, not white')

// the handler end to end with a stubbed upstream
const real = globalThis.fetch
globalThis.fetch = async () => new Response(big, { status: 200, headers: { 'content-type': 'image/jpeg' } })
const res = { headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b } }
await handler({ url: '/api/flyer?s=u%2Fx.jpg&og=1' }, res)
globalThis.fetch = real
assert.equal(res.statusCode, 200); assert.equal(res.headers['content-type'], 'image/jpeg')
assert.ok(res.body.length <= OG_MAX_BYTES); assert.match(res.headers['x-og-size'], /^\d+x\d+$/)
assert.match(res.headers['cache-control'], /immutable/); assert.equal(res.headers['cross-origin-resource-policy'], 'cross-origin')
console.log('flyer og tests OK')
