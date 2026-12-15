// Run with: node src/lib/partyUpload.test.mjs   (also part of npm test): the browser-side photo prep and upload, with fakes
import assert from 'node:assert/strict'
import { fitSize, preparePhoto, uploadPhoto, PHOTO_MAX } from './partyUpload.js'

assert.deepEqual(fitSize(4000, 3000, 600), { w: 600, h: 450 }); assert.deepEqual(fitSize(300, 200, 600), { w: 300, h: 200 }, 'never upscaled'); assert.deepEqual(fitSize(0, 0, 600), { w: 1, h: 1 })
const blob = (size, type) => ({ size, type, name: 'My Photo (1).JPG' })
// a JPG under the limit is kept as is, with a thumbnail made by the canvas
const canvasDeps = (log = []) => ({ createImageBitmap: async () => ({ width: 4000, height: 3000, close() { log.push('close') } }),
  document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob(cb) { cb({ size: 5000, type: 'image/jpeg' }) } }) } })
const log = []
const ok = await preparePhoto(blob(2e6, 'image/jpeg'), canvasDeps(log))
assert.equal(ok.mime, 'image/jpeg'); assert.equal(ok.orig.size, 2e6, 'the original is untouched'); assert.equal(ok.thumb.size, 5000); assert.equal(ok.name, 'My-Photo-1-.jpg'); assert.equal(ok.w, 4000); assert.ok(log.includes('close'))
// no canvas: still uploads the original
const bare = await preparePhoto(blob(2e6, 'image/png'), { createImageBitmap: null, document: null }); assert.equal(bare.thumb, null); assert.equal(bare.mime, 'image/png')
// HEIC (or another type the browser can draw) becomes a JPEG; where it can't, the guest is told
const heic = await preparePhoto(blob(3e6, 'image/heic'), canvasDeps()); assert.equal(heic.mime, 'image/jpeg'); assert.match(heic.name, /\.jpg$/)
await assert.rejects(preparePhoto(blob(3e6, 'image/heic'), { createImageBitmap: null, document: null }), /JPG, PNG or WebP/)
await assert.rejects(preparePhoto(blob(PHOTO_MAX + 1, 'image/jpeg'), { createImageBitmap: null, document: null }), /15 MB/)
await assert.rejects(preparePhoto(null), /photo/)

// upload: ask for presigned PUTs, PUT each blob with the signed headers, return the block party-book takes
const puts = []
const signed = { files: [{ kind: 'orig', key: 'party/u/1-orig.jpg', uploadUrl: 'https://r2/orig', headers: { 'content-type': 'image/jpeg', 'if-none-match': '*' } }, { kind: 'thumb', key: 'party/u/1-thumb.jpg', uploadUrl: 'https://r2/thumb', headers: { 'content-type': 'image/jpeg' } }] }
let asked
const out = await uploadPhoto(ok, { partyPhoto: async (f) => { asked = f; return signed }, put: async (url, b, h) => { puts.push([url, b.size, h['content-type']]); return { ok: true } } })
assert.deepEqual(asked, [{ kind: 'orig', contentType: 'image/jpeg', size: 2e6 }, { kind: 'thumb', contentType: 'image/jpeg', size: 5000 }])
assert.deepEqual(puts, [['https://r2/orig', 2e6, 'image/jpeg'], ['https://r2/thumb', 5000, 'image/jpeg']])
assert.deepEqual(out, { key: 'party/u/1-orig.jpg', thumb_key: 'party/u/1-thumb.jpg', name: 'My-Photo-1-.jpg', mime: 'image/jpeg', bytes: 2e6, w: 4000, h: 3000 })
await assert.rejects(uploadPhoto(ok, { partyPhoto: async () => signed, put: async () => ({ ok: false }) }), /Could not upload/)
await assert.rejects(uploadPhoto(ok, { partyPhoto: async () => ({ files: [] }), put: async () => ({ ok: true }) }), /Could not upload/)
console.log('party upload tests passed')
