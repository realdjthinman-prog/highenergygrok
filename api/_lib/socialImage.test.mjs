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

// ── animated flyer videos for Instagram Reels ──
{
  const { normalizeReelMp4, reelPlan, loadFlyerMedia, ensureReelVideo } = await import('./socialImage.js')
  const { readFileSync } = await import('node:fs')
  const nye = readFileSync('/workspace/pass-fix/ig-reel-check/nye.mp4')
  const n = normalizeReelMp4(nye)
  assert.equal(n.changed, true, 'NYE Ball video carries an edit list')
  assert.equal(n.moovBeforeMdat, true)
  assert.equal(n.durationSec, 6)
  assert.equal(n.buf.length, nye.length, 'same size: edts renamed to free')
  assert.equal(n.buf.includes(Buffer.from('edts')), false)
  assert.equal(normalizeReelMp4(n.buf).changed, false, 'idempotent')
  assert.throws(() => normalizeReelMp4(Buffer.from('not a video at all')), /MP4/)

  const vid = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/v.mp4'
  assert.deepEqual(reelPlan([{ id: 'a', flyer_media_type: 'video', flyer_media_url: vid }]), { reel: true, url: vid })
  assert.deepEqual(reelPlan([{ id: 'a', flyer_media_type: 'image', flyer_media_url: null }]), { reel: false })
  assert.deepEqual(reelPlan([{ id: 'a', flyer_media_type: 'gif', flyer_media_url: 'https://x/a.gif' }]), { reel: false }, 'GIF flyers keep the picture')
  assert.deepEqual(reelPlan([{ id: 'a', flyer_media_type: 'video' }, { id: 'b' }]), { reel: false }, 'multi-event posts stay carousels')
  assert.match(reelPlan([{ id: 'a', flyer_media_type: 'video', flyer_media_url: 'https://x/a.webm' }]).problem, /not an MP4 or MOV/)

  const id = 'eeeeeeee-0000-4000-8000-000000000001'
  const cards = await loadFlyerMedia([{ id }], { supabaseUrl: 'https://db.test', serviceKey: 'svc', fetch: async (u, init) => {
    assert.match(u, /\/rest\/v1\/events\?id=in\.\(/); assert.equal(init.headers.Authorization, 'Bearer svc')
    return Response.json([{ id, flyer_media_type: 'video', flyer_media_url: vid }])
  } })
  assert.equal(cards[0].flyer_media_type, 'video')
  await assert.rejects(loadFlyerMedia([{ id }], { supabaseUrl: 'https://db.test', serviceKey: 'svc', fetch: async () => new Response('x', { status: 500 }) }), /could not check whether the flyer is animated/)

  const puts = []
  const r2 = { head: async () => null, put: async (k, b, o) => { puts.push({ k, n: b.length, o, edts: Buffer.from(b).includes(Buffer.from('edts')) }) }, publicUrl: (k) => `https://pub-a.r2.dev/${k}` }
  const out = await ensureReelVideo({ id }, vid, { r2, fetch: async (u) => { assert.equal(u, vid); return new Response(nye, { status: 200 }) } })
  assert.equal(out.prepared, true)
  assert.match(out.url, new RegExp(`^https://pub-a\\.r2\\.dev/social/reels/${id}/[0-9a-f]{16}\\.mp4$`))
  assert.equal(puts.length, 1); assert.equal(puts[0].edts, false); assert.equal(puts[0].o.contentType, 'video/mp4')
  const clean = await ensureReelVideo({ id }, vid, { r2, fetch: async () => new Response(n.buf, { status: 200 }) })
  assert.deepEqual(clean, { url: vid, prepared: false }, 'a compliant video is sent as-is')
  await assert.rejects(ensureReelVideo({ id }, 'https://evil.example/v.mp4', { r2, fetch: async () => { throw new Error('must not fetch') } }), /not on a supported host/)
  console.log('socialImage reels: ok')
}
