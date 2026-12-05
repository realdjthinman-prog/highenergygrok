// Golden fixtures + behaviour of the shared fingerprint module. Run: node api/_lib/fingerprint.test.mjs
// Regenerate fixtures only when the algorithm or the pinned sharp version changes deliberately: GOLDEN_WRITE=1.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import sharp from 'sharp'
import { fingerprintImage, hamming, similarity, fpPayload, FingerprintError, MAX_INPUT_PIXELS } from './fingerprint.js'

const dir = new URL('./fixtures/', import.meta.url)
const sharpVersion = JSON.parse(readFileSync(new URL('../../node_modules/sharp/package.json', import.meta.url))).version
const pinned = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url))).dependencies.sharp
assert.match(pinned, /^\d+\.\d+\.\d+$/, 'sharp is pinned to an exact version')
assert.equal(sharpVersion, pinned, 'installed sharp = pinned version')

// a synthetic "flyer": diagonal gradient with a bright block and a dark bar (deterministic, no binary files needed)
function raster(w, h, { shift = 0, alpha = false } = {}) {
  const ch = alpha ? 4 : 3, px = Buffer.alloc(w * h * ch)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * ch
    let v = Math.round(255 * ((x + y + shift) % (w + h)) / (w + h))
    if (x > w * 0.55 && x < w * 0.8 && y > h * 0.2 && y < h * 0.45) v = 250
    if (y > h * 0.7 && y < h * 0.8) v = 15
    px[i] = v; px[i + 1] = (v * 3) % 256; px[i + 2] = 255 - v
    if (alpha) px[i + 3] = x < w / 2 ? 255 : 0
  }
  return sharp(px, { raw: { width: w, height: h, channels: ch } })
}
const other = () => sharp({ create: { width: 600, height: 800, channels: 3, background: '#203040' } })
  .composite([{ input: Buffer.from('<svg width="600" height="800"><circle cx="150" cy="600" r="140" fill="#fff"/><rect x="350" y="50" width="200" height="300" fill="#f00"/></svg>') }])

const base = await raster(600, 800).jpeg({ quality: 92 }).toBuffer()
const cases = {
  base,
  recompressed: await sharp(base).jpeg({ quality: 60 }).toBuffer(),
  larger: await raster(1200, 1600).jpeg({ quality: 92 }).toBuffer(),
  png: await raster(600, 800).png().toBuffer(),
  rotated_exif: await sharp(await raster(800, 600).rotate(-90).jpeg({ quality: 92 }).toBuffer()).withMetadata({ orientation: 6 }).toBuffer(),
  alpha: await raster(600, 800, { alpha: true }).png().toBuffer(),
  different: await other().jpeg().toBuffer(),
}
const fps = {}
for (const [k, buf] of Object.entries(cases)) fps[k] = await fingerprintImage(buf)

// shape
for (const fp of Object.values(fps)) { assert.match(fp.sha256, /^[0-9a-f]{64}$/); assert.match(fp.phash, /^[0-9a-f]{16}$/); assert.ok(fp.bytes > 0) }
assert.deepEqual([fps.base.width, fps.base.height, fps.base.mime], [600, 800, 'image/jpeg'])
assert.deepEqual([fps.larger.width, fps.larger.height], [1200, 1600])
assert.equal(fps.png.mime, 'image/png')
// exact duplicate = same bytes
assert.equal((await fingerprintImage(Buffer.from(base))).sha256, fps.base.sha256)
// near duplicates: recompressed / higher resolution / other format -> different sha, dHash within threshold 10
for (const k of ['recompressed', 'larger', 'png']) {
  assert.notEqual(fps[k].sha256, fps.base.sha256)
  assert.ok(hamming(fps[k].phash, fps.base.phash) <= 10, `${k} is near-identical (d=${hamming(fps[k].phash, fps.base.phash)})`)
}
assert.ok(fps.larger.width * fps.larger.height > fps.base.width * fps.base.height, 'higher-res copy is bigger')
// EXIF orientation: stored sideways + orientation 6 hashes like the upright image would; size reported upright
const upright = await fingerprintImage(await raster(800, 600).jpeg({ quality: 92 }).toBuffer())
assert.deepEqual([fps.rotated_exif.width, fps.rotated_exif.height], [800, 600])
assert.ok(hamming(fps.rotated_exif.phash, upright.phash) <= 4, `rotation honoured (d=${hamming(fps.rotated_exif.phash, upright.phash)})`)
// alpha flattened onto black: the transparent half reads as black
const blackHalf = await fingerprintImage(await raster(600, 800, { alpha: true }).flatten({ background: '#000' }).png().toBuffer())
assert.equal(fps.alpha.phash, blackHalf.phash)
// unrelated flyer
assert.ok(hamming(fps.different.phash, fps.base.phash) > 10, 'different flyer is far')
assert.equal(similarity('0000000000000000', '0000000000000000'), 100); assert.equal(similarity('0000000000000000', 'ffffffff00000000'), 0)
assert.equal(hamming('0000000000000000', '000000000000000f'), 4); assert.equal(hamming('x', '0000000000000000'), null)

// refusals
await assert.rejects(() => fingerprintImage(Buffer.from('not an image')), e => e instanceof FingerprintError && e.code === 'decode')
await assert.rejects(() => fingerprintImage(Buffer.alloc(0)), e => e.code === 'empty')
const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(40)])
await assert.rejects(() => fingerprintImage(heic), e => e.code === 'unsupported' && /HEIC/.test(e.message))
const huge = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#000' } }).jpeg({ quality: 10 }).toBuffer()
assert.ok(9000 * 9000 > MAX_INPUT_PIXELS)
await assert.rejects(() => fingerprintImage(huge), e => e.code === 'too_many_pixels')

// signature payload (must match he_fp_payload in SQL)
assert.equal(fpPayload({ v: 1, sha256: 'a', phash: 'b', width: 1, height: 2, bytes: 3 }, 'u'), '1|a|b|1|2|3|u')
assert.equal(createHmac('sha256', 'k').update('1|a|b|1|2|3|u').digest('hex').length, 64)

// golden values: the same inputs must keep giving the same hashes (guards against sharp / libvips drift)
const goldenFile = new URL('golden.json', dir)
const golden = Object.fromEntries(Object.entries(fps).map(([k, f]) => [k, { phash: f.phash, width: f.width, height: f.height }]))
if (process.env.GOLDEN_WRITE || !existsSync(goldenFile)) {
  writeFileSync(goldenFile, JSON.stringify({ sharp: sharpVersion, cases: golden }, null, 2) + '\n'); console.log('wrote golden.json')
} else {
  const g = JSON.parse(readFileSync(goldenFile, 'utf8'))
  for (const [k, want] of Object.entries(g.cases)) {
    const got = golden[k]
    assert.deepEqual([got.width, got.height], [want.width, want.height], `${k} size`)
    assert.ok(hamming(got.phash, want.phash) <= 1, `${k}: dHash drifted from golden (${got.phash} vs ${want.phash}); sharp ${sharpVersion} vs golden ${g.sharp}. Re-run the backfill if intended.`)
  }
}
console.log('fingerprint tests passed')
