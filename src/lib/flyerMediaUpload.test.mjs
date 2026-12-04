// uploadFlyerMedia / attachFlyerMedia against a mock Supabase client. Run: node src/lib/flyerMediaUpload.test.mjs
import assert from 'node:assert/strict'
import { uploadFlyerMedia, attachFlyerMedia } from './flyerMediaBrowser.js'

const PUB = 'https://x.supabase.co/storage/v1/object/public/flyers/'
function mock({ failOn } = {}) {
  const calls = { uploads: [], rpcs: [] }
  return {
    calls,
    storage: { from: (bucket) => ({
      upload: async (path, body, opts) => { calls.uploads.push({ bucket, path, type: opts.contentType, cache: opts.cacheControl, upsert: opts.upsert, body }); return failOn && path.includes(failOn) ? { error: { message: 'The object exceeded the maximum allowed size' } } : { error: null } },
      getPublicUrl: (path) => ({ data: { publicUrl: PUB + path } }),
    }) },
    rpc: async (name, args) => { calls.rpcs.push({ name, args }); return failOn === 'rpc' ? { data: null, error: { message: 'function not found' } } : { data: true, error: null } },
  }
}
const video = { name: 'promo.mov', type: 'video/quicktime', size: 5 }
const poster = { size: 1, fake: 'poster-blob' }

// video: poster + original uploaded, flyer_url is the poster
let sb = mock()
let r = await uploadFlyerMedia(sb, video, { kind: 'video', posterBlob: poster })
assert.equal(sb.calls.uploads.length, 2)
const [up1, up2] = sb.calls.uploads
assert.ok(up1.path.endsWith('-poster.jpg') && up1.type === 'image/jpeg' && up1.body === poster)
assert.ok(up2.path.endsWith('.mov') && up2.type === 'video/quicktime' && up2.body === video && up2.upsert === false)
assert.equal(up1.bucket, 'flyers')
assert.equal(r.flyer_media_type, 'video'); assert.equal(r.flyer_url, PUB + up1.path); assert.equal(r.flyer_media_url, PUB + up2.path)
assert.equal(up1.path.replace('-poster.jpg', ''), up2.path.replace('.mov', ''), 'same stem')

// gif
sb = mock(); r = await uploadFlyerMedia(sb, { name: 'a.gif', type: 'image/gif', size: 5 }, { kind: 'gif', posterBlob: poster })
assert.equal(r.flyer_media_type, 'gif'); assert.ok(r.flyer_media_url.endsWith('.gif')); assert.ok(r.flyer_url.endsWith('-poster.jpg'))

// plain image: one upload, like before
sb = mock(); const img = { name: 'f.png', type: 'image/png', size: 5 }
r = await uploadFlyerMedia(sb, img, { kind: 'image', posterBlob: null })
assert.equal(sb.calls.uploads.length, 1); assert.equal(r.flyer_media_type, 'image'); assert.equal(r.flyer_media_url, null); assert.deepEqual(r.storage_paths, [sb.calls.uploads[0].path])
assert.ok(r.flyer_url.endsWith('.png'))

// bucket refuses the video: the message says what to do
sb = mock({ failOn: '.mov' })
await assert.rejects(() => uploadFlyerMedia(sb, video, { kind: 'video', posterBlob: poster }), /size limit.*flyer_media_paste\.sql/)

// attach: calls the RPC for animated media only; never throws
sb = mock(); assert.equal(await attachFlyerMedia(sb, 'ev-1', { flyer_media_type: 'video', flyer_media_url: PUB + 'a.mp4' }), true)
assert.deepEqual(sb.calls.rpcs, [{ name: 'set_event_flyer_media', args: { p_event_id: 'ev-1', p_media_type: 'video', p_media_url: PUB + 'a.mp4' } }])
sb = mock(); assert.equal(await attachFlyerMedia(sb, 'ev-1', { flyer_media_type: 'image', flyer_media_url: null }), true); assert.equal(sb.calls.rpcs.length, 0)
sb = mock({ failOn: 'rpc' }); const warn = console.warn; console.warn = () => {}
assert.equal(await attachFlyerMedia(sb, 'ev-1', { flyer_media_type: 'gif', flyer_media_url: PUB + 'a.gif' }), false); console.warn = warn
console.log('flyerMedia upload tests passed')

// signed-in user: objects go under u/<uid>/ (storage policy), and the paths are returned for replace / cleanup
sb = mock(); r = await uploadFlyerMedia(sb, video, { kind: 'video', posterBlob: poster }, { userId: '00000000-0000-4000-a000-000000000001' })
assert.ok(sb.calls.uploads.every(u => u.path.startsWith('u/00000000-0000-4000-a000-000000000001/')), 'user folder')
assert.equal(r.storage_paths.length, 2); assert.equal(r.poster_path, sb.calls.uploads[0].path)
console.log('flyerMediaUpload tests passed')
