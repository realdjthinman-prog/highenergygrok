import assert from 'node:assert/strict'
import sharp from 'sharp'
import { slideKey, composeSlide, ensureSlide, flyerSources, SIZES } from './socialImage.js'

const id = 'eeeeeeee-0000-4000-8000-000000000001'
assert.equal(slideKey({ id, flyer_hash: 'AB12-cd', flyer_url: '/storage/flyers/x.jpg' }, 'feed'), `social/slides/${id}/ab12cd-feed.jpg`)
assert.match(slideKey({ id, flyer_url: '/storage/flyers/x.jpg' }, 'story'), new RegExp(`^social/slides/${id}/[0-9a-f]{16}-story\\.jpg$`))
assert.notEqual(slideKey({ id, flyer_url: '/storage/flyers/x.jpg' }), slideKey({ id, flyer_url: '/storage/flyers/y.jpg' }), 'new flyer, new key')
assert.throws(() => slideKey({ id, flyer_url: '' }), /^Error: no_flyer|no_flyer/)
assert.throws(() => slideKey({ id: '../x', flyer_hash: 'a' }), /validation/)
assert.throws(() => slideKey({ id, flyer_hash: 'a' }, 'square'), /validation/)

// sources: only our hosts
assert.deepEqual(flyerSources('/storage/flyers/x.jpg', {}), ['https://highenergy.app/storage/flyers/x.jpg'])
assert.deepEqual(flyerSources('/storage/flyers/x.jpg', { R2_PUBLIC_BASE: 'https://pub-a.r2.dev' }), ['https://pub-a.r2.dev/legacy/storage/flyers/x.jpg', 'https://highenergy.app/storage/flyers/x.jpg'])
assert.deepEqual(flyerSources('https://evil.example/x.jpg', {}), [], 'other hosts refused')
assert.deepEqual(flyerSources('http://169.254.169.254/latest', {}), [])

// composition: portrait flyer letterboxed whole, not enlarged
const flyer = await sharp({ create: { width: 600, height: 900, channels: 3, background: '#ff0000' } }).png().toBuffer()
for (const size of ['feed', 'story']) {
  const out = await composeSlide(flyer, size)
  const m = await sharp(out).metadata()
  assert.equal(m.format, 'jpeg'); assert.equal(m.width, SIZES[size].width); assert.equal(m.height, SIZES[size].height)
  // centre pixel is the flyer (red); a corner of the 1080-wide canvas is the darker blurred background
  const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true })
  const px = (x, y) => { const i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2]] }
  const c = px(540, Math.round(info.height / 2)); assert.ok(c[0] > 200 && c[1] < 60, `centre is the flyer ${c}`)
  const k = px(10, 10); assert.ok(k[0] < c[0] * 0.75, `corner is darkened background ${k}`)
  // 600 wide flyer is not enlarged: x=230 (left of 240) is background
  const edge = px(230, Math.round(info.height / 2)); assert.ok(edge[0] < c[0] * 0.75, `flyer not enlarged ${edge}`)
}

// ensureSlide: cache hit skips fetch; miss fetches from an allowed source, composes, puts image/jpeg
{
  const puts = []
  const r2 = { head: async () => ({ bytes: 1 }), put: async () => { throw new Error('no put on hit') }, publicUrl: (k) => `https://pub-a.r2.dev/${k}` }
  const r = await ensureSlide({ id, flyer_hash: 'h1', flyer_url: '/storage/flyers/x.jpg' }, 'feed', { r2, fetch: async () => { throw new Error('no fetch on hit') } })
  assert.deepEqual(r, { url: `https://pub-a.r2.dev/social/slides/${id}/h1-feed.jpg`, key: `social/slides/${id}/h1-feed.jpg`, width: 1080, height: 1350, cached: true })
  const fetched = []
  const r2m = { head: async () => null, put: async (k, b, o) => puts.push({ k, o, n: b.byteLength }), publicUrl: (k) => `https://pub-a.r2.dev/${k}` }
  const fetch = async (u) => { fetched.push(u); return u.includes('pub-a') ? new Response('nope', { status: 404 }) : new Response(flyer, { headers: { 'content-type': 'image/png' } }) }
  const r2r = await ensureSlide({ id, flyer_hash: 'h1', flyer_url: '/storage/flyers/x.jpg' }, 'story', { r2: r2m, fetch, env: { R2_PUBLIC_BASE: 'https://pub-a.r2.dev' } })
  assert.equal(r2r.cached, false); assert.deepEqual(fetched, ['https://pub-a.r2.dev/legacy/storage/flyers/x.jpg', 'https://highenergy.app/storage/flyers/x.jpg'])
  assert.equal(puts.length, 1); assert.equal(puts[0].k, `social/slides/${id}/h1-story.jpg`); assert.equal(puts[0].o.contentType, 'image/jpeg'); assert.ok(puts[0].n > 1000)
  await assert.rejects(ensureSlide({ id, flyer_hash: 'h', flyer_url: 'https://evil.example/x.jpg' }, 'feed', { r2: r2m, fetch }), /no_flyer/)
  await assert.rejects(ensureSlide({ id, flyer_hash: 'h', flyer_url: '/storage/flyers/x.jpg' }, 'feed', { r2: null }), /not_configured/)
}
console.log('socialImage: ok')
