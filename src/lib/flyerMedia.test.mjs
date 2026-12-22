// Tests for the pure flyer-media helpers + the video-aware share preview / proxy. Run: node src/lib/flyerMedia.test.mjs
import assert from 'node:assert/strict'
import * as M from './flyerMedia.js'

const MB = 1024 * 1024
const f = (name, type, size = 1000) => ({ name, type, size })

// ---- limits are the documented defaults ----
assert.equal(M.FLYER_MEDIA_MAX_BYTES, 50 * MB)
assert.equal(M.FLYER_VIDEO_MAX_SECONDS, 60)

// ---- classification ----
assert.equal(M.mediaKind(f('a.mp4', 'video/mp4')), 'video')
assert.equal(M.mediaKind(f('a.mov', 'video/quicktime')), 'video')
assert.equal(M.mediaKind(f('a.webm', 'video/webm')), 'video')
assert.equal(M.mediaKind(f('IMG_1.MOV', '')), 'video', 'some browsers give .mov an empty type')
assert.equal(M.mediaKind(f('a.webm', 'application/octet-stream')), 'video')
assert.equal(M.mediaKind(f('a.gif', 'image/gif')), 'gif')
assert.equal(M.mediaKind(f('a.webp', 'image/webp')), 'webp')
assert.equal(M.mediaKind(f('a.jpg', 'image/jpeg')), 'image')
assert.equal(M.mediaKind(f('a.heic', '')), 'image')
assert.equal(M.mediaKind(f('a.avi', 'video/x-msvideo')), null)
assert.equal(M.mediaKind(f('a.mkv', '')), null)
assert.equal(M.mediaKind(f('a.pdf', 'application/pdf')), null)
assert.equal(M.mediaKind(), null)

// animated detection
const webp = (flags) => { const b = new Uint8Array(30); b.set([82, 73, 70, 70], 0); b.set([87, 69, 66, 80], 8); b.set([86, 80, 56, 88], 12); b[20] = flags; return b }
assert.equal(M.isAnimatedWebp(webp(0x12)), true)
assert.equal(M.isAnimatedWebp(webp(0x10)), false)
assert.equal(M.isAnimatedWebp(new Uint8Array(5)), false)
const gce = [0x21, 0xf9, 0x04, 0, 0, 0, 0, 0]
assert.equal(M.isAnimatedGif(new Uint8Array([...Buffer.from('GIF89a'), 0, 0, 0, 0, 0, 0, 0, ...gce, ...gce])), true)
assert.equal(M.isAnimatedGif(new Uint8Array([...Buffer.from('GIF89a'), 0, 0, 0, 0, 0, 0, 0, ...gce])), false)
assert.equal(M.storedMediaType('video', false), 'video')
assert.equal(M.storedMediaType('gif', true), 'gif')
assert.equal(M.storedMediaType('webp', true), 'gif')
assert.equal(M.storedMediaType('gif', false), 'image')
assert.equal(M.storedMediaType('image', true), 'image')

// ---- validation: size ----
assert.deepEqual(M.validateFlyerFile(f('a.mp4', 'video/mp4', 10 * MB)), { ok: true, kind: 'video' })
assert.deepEqual(M.validateFlyerFile(f('a.mp4', 'video/mp4', 50 * MB)), { ok: true, kind: 'video' }, 'exactly 50 MB is fine')
const big = M.validateFlyerFile(f('a.mp4', 'video/mp4', 72.4 * MB))
assert.equal(big.ok, false); assert.equal(big.code, 'size')
assert.match(big.message, /72\.4 MB.*limit is 50\.0 MB/)
assert.equal(M.validateFlyerFile(f('a.avi', 'video/x-msvideo', 5)).code, 'type')
assert.equal(M.validateFlyerFile(f('a.mp4', 'video/mp4', 0)).code, 'empty')
assert.equal(M.validateFlyerFile(null).code, 'none')
assert.equal(M.validateFlyerFile(f('a.mp4', 'video/mp4', 6 * MB), { maxBytes: 5 * MB }).code, 'size')
// ---- validation: duration ----
assert.deepEqual(M.validateDuration(12.3), { ok: true })
assert.deepEqual(M.validateDuration(60), { ok: true })
assert.deepEqual(M.validateDuration(60.4), { ok: true }, 'rounding slack')
const long = M.validateDuration(85)
assert.equal(long.ok, false); assert.equal(long.code, 'duration'); assert.match(long.message, /1:25.*1:00/)
for (const bad of [0, -1, NaN, Infinity, undefined]) assert.equal(M.validateDuration(bad).code, 'unreadable', String(bad))
assert.equal(M.validateDuration(30, { maxSeconds: 20 }).code, 'duration')
assert.equal(M.formatDuration(61), '1:01'); assert.equal(M.formatBytes(1536), '2 KB'); assert.equal(M.formatBytes(50 * MB), '50.0 MB')

// ---- frame timestamps ----
const sorted = (a) => a.every((x, i) => i === 0 || x > a[i - 1])
let t = M.frameTimestamps(30)
assert.equal(t.length, 6, 'first + 4 spread + last')
assert.ok(sorted(t)); assert.ok(t[0] > 0 && t[0] <= 0.1, 'first is nudged off frame 0')
assert.ok(t.at(-1) < 30 && t.at(-1) > 29.7, 'last is inside the clip')
assert.deepEqual(t.slice(1, 5), [6, 12, 18, 24])
t = M.frameTimestamps(60); assert.equal(t.length, 6); assert.ok(t.at(-1) <= 60)
assert.equal(M.frameTimestamps(5).length, 4)
assert.equal(M.frameTimestamps(2).length, 3)
assert.equal(M.frameTimestamps(0.5).length, 2)
assert.ok(M.frameTimestamps(0.05).length >= 1)
assert.deepEqual(M.frameTimestamps(0), [0]); assert.deepEqual(M.frameTimestamps(NaN), [0])
for (const d of [0.2, 0.9, 1, 2.5, 7, 15, 59.9, 60]) { const x = M.frameTimestamps(d); assert.ok(sorted(x), String(d)); assert.ok(x.every(v => v >= 0 && v <= d), String(d)); assert.ok(x.length <= 6) }
assert.equal(M.posterTimestamp(30), 1); assert.equal(M.posterTimestamp(1.2), 0.6); assert.equal(M.posterTimestamp(0.4), 0.2); assert.equal(M.posterTimestamp(NaN), 0)
assert.deepEqual(M.pickEvenly(3, 8), [0, 1, 2]); assert.deepEqual(M.pickEvenly(100, 5), [0, 25, 50, 74, 99]); assert.deepEqual(M.pickEvenly(10, 1), [0]); assert.deepEqual(M.pickEvenly(0, 4), [])

// ---- sizes and budgets ----
assert.deepEqual(M.fitSize(1920, 1080), { w: 1280, h: 720 })
assert.deepEqual(M.fitSize(1080, 1920), { w: 720, h: 1280 })
assert.deepEqual(M.fitSize(640, 480), { w: 640, h: 480 }, 'never upscales')
assert.deepEqual(M.fitSize(0, 5), { w: 0, h: 0 })
assert.equal(M.perFrameBudget(6 * MB, 6), MB)
assert.deepEqual(M.trimToBudget([100, 100, 100], 1000), [0, 1, 2])
assert.deepEqual(M.trimToBudget([100, 500, 300, 100], 600), [0, 2, 3], 'drops the largest middle frame first')
assert.deepEqual(M.trimToBudget([400, 500, 400], 100), [0, 2], 'first and last always stay')
assert.deepEqual(M.trimToBudget([], 100), [])

// ---- frame-difference dedupe ----
const flat = (v) => new Uint8Array(4096).fill(v)
assert.equal(M.frameDifference(flat(10), flat(10)), 0); assert.equal(M.frameDifference(flat(10), flat(30)), 20)
assert.equal(M.frameDifference(flat(10), new Uint8Array(4)), 255)
assert.deepEqual(M.selectDistinctFrames([flat(100), flat(101), flat(160), flat(161), flat(40)]), [0, 2, 4], 'near-identical frames dropped')
// text appearing on a static background: whole-frame mean barely moves, one tile changes a lot -> kept
const withText = (v) => { const a = flat(v); for (let y = 8; y < 12; y++) for (let x = 8; x < 16; x++) a[y * 64 + x] = 255; return a }
assert.ok(M.frameDifference(flat(60), withText(60)) < 2)
assert.ok(M.localDifference(flat(60), withText(60)) > 50)
assert.deepEqual(M.selectDistinctFrames([flat(60), flat(60), withText(60), withText(60)]), [0, 2], 'overlay appears -> new frame kept, repeats dropped')
assert.equal(M.localDifference(flat(5), flat(5)), 0); assert.equal(M.localDifference(flat(5), new Uint8Array(3)), 255)
assert.deepEqual(M.selectDistinctFrames([flat(2), flat(100), flat(100), flat(1)]), [1], 'black frames dropped')
assert.deepEqual(M.selectDistinctFrames([flat(1), flat(5), flat(3)]), [1], 'all dark: keep the brightest')
assert.deepEqual(M.selectDistinctFrames([flat(90)]), [0]); assert.deepEqual(M.selectDistinctFrames([]), [])
// slow fade is compared with the last KEPT frame, so it is still sampled
assert.deepEqual(M.selectDistinctFrames([flat(100), flat(100), flat(101), flat(102), flat(103)]), [0, 3])

// ---- request shape for analyse-flyer ----
const fr = (n) => ({ base64: `B${n}`, mimeType: 'image/jpeg' })
assert.deepEqual(M.buildAnalyseRequest([{ base64: 'AAA', mimeType: 'image/png' }], { kind: 'image' }), { imageBase64: 'AAA', mimeType: 'image/png' }, 'single image: the old body, unchanged')
assert.deepEqual(M.buildAnalyseRequest([{ base64: 'AAA' }]), { imageBase64: 'AAA', mimeType: 'image/jpeg' })
let req = M.buildAnalyseRequest([fr(1), fr(2), fr(3), fr(4)], { kind: 'video', durationSeconds: 12.34 })
assert.deepEqual(req.images.map(i => i.imageBase64), ['B1', 'B2', 'B3', 'B4'])
assert.ok(req.images.every(i => i.mimeType === 'image/jpeg'))
assert.equal(req.mediaKind, 'video'); assert.equal(req.durationSeconds, 12.3)
assert.equal(req.imageBase64, 'B2', 'middle frame also sent as the old single-image field (undeployed function still works)')
req = M.buildAnalyseRequest(Array.from({ length: 20 }, (_, i) => fr(i)), { kind: 'gif' })
assert.equal(req.images.length, M.MAX_ANALYSE_FRAMES); assert.equal(req.mediaKind, 'gif'); assert.equal('durationSeconds' in req, false)
assert.throws(() => M.buildAnalyseRequest([]), /No frames/); assert.throws(() => M.buildAnalyseRequest([{}]))
// the request stays small: 6 frames within the budget is far below any body limit
assert.ok(M.ANALYSE_BUDGET_BYTES * 4 / 3 < 10 * MB)

// ---- storage names, content type ----
const p = M.storagePaths(f('My Promo.MOV', 'video/quicktime'), 'video', { now: 1700000000000, rand: () => 0.123456789 })
assert.match(p.original, /^1700000000000-[a-z0-9]+\.mov$/); assert.equal(p.poster, p.original.replace(/\.mov$/, '-poster.jpg'))
assert.match(M.storagePaths(f('x', ''), 'video').original, /\.mp4$/); assert.match(M.storagePaths(f('x', ''), 'image').original, /\.jpg$/)
assert.match(M.storagePaths(f('a.we<ird>', ''), 'image').original, /\.jpg$/)
assert.equal(M.contentTypeFor(f('a.mov', ''), 'video'), 'video/quicktime'); assert.equal(M.contentTypeFor(f('a.mp4', 'video/mp4'), 'video'), 'video/mp4')
assert.equal(M.contentTypeFor(f('a.webm', ''), 'video'), 'video/webm'); assert.equal(M.contentTypeFor(f('a', ''), 'image'), 'image/jpeg')

// ---- reading an event row ----
const SB = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'
assert.deepEqual(M.eventMedia({ flyer_url: 'u', flyer_media_type: 'image' }), { type: 'image', posterUrl: 'u', mediaUrl: '' })
assert.deepEqual(M.eventMedia({ flyer_url: 'u' }), { type: 'image', posterUrl: 'u', mediaUrl: '' }, 'old rows (no column)')
assert.deepEqual(M.eventMedia({ flyer_url: 'u', flyer_media_type: 'video', flyer_media_url: 'v.mp4' }), { type: 'video', posterUrl: 'u', mediaUrl: 'v.mp4' })
assert.equal(M.eventMedia({ flyer_url: 'u', flyer_media_type: 'video', flyer_media_url: null }).type, 'image', 'no file: fall back to the poster')
assert.equal(M.eventMedia({ flyer_url: 'u', flyer_media_type: 'weird', flyer_media_url: 'v' }).type, 'image')
assert.equal(M.eventMedia(null).type, 'image')

// ---- share preview: og:image is the poster; og:video only for MP4 ----
const { renderPreviewHtml } = await import('../../middleware.js')
const base = { id: 'abc', title: 'Promo Night', event_date: '2026-12-12', flyer_url: SB + '1-x-poster.jpg' }
const html = (ev) => renderPreviewHtml({ ev, id: 'abc', origin: 'https://app.example', now: new Date('2026-12-01T12:00:00Z') })
let h = html({ ...base, flyer_media_type: 'video', flyer_media_url: SB + '1-x.mp4' })
const OGP = 'https://app.example/api/flyer?s=1-x-poster.jpg&amp;og=1' // og:image = our compressed copy of the poster
assert.ok(h.includes(`<meta property="og:image" content="${OGP}">`))
assert.ok(h.includes(`<meta property="og:video" content="${SB}1-x.mp4">`)); assert.ok(h.includes('og:video:type" content="video/mp4"'))
assert.ok(h.includes(`twitter:image" content="${OGP}"`))
h = html({ ...base, flyer_media_type: 'video', flyer_media_url: SB + '1-x.mov' })
assert.ok(h.includes('og:image') && !h.includes('og:video'), '.mov: poster only')
h = html({ ...base, flyer_media_type: 'gif', flyer_media_url: SB + '1-x.gif' })
assert.ok(h.includes(`og:image" content="${OGP}"`) && !h.includes('og:video'), 'gif: poster only')
assert.ok(!html(base).includes('og:video'), 'image flyer unchanged')
assert.equal(M.ogVideoUrl({ flyer_media_type: 'video', flyer_media_url: 'http://insecure/x.mp4' }), '')

// ---- /api/flyer: asking for the video gives its poster ----
const { parseRequest } = await import('../../api/flyer.js')
assert.equal(parseRequest('/api/flyer?s=1-x.mp4&w=640').url, SB + '1-x-poster.jpg')
assert.equal(parseRequest('/api/flyer?s=1-x.MOV').key, '1-x-poster.jpg')
assert.equal(parseRequest('/api/flyer?s=1-x-poster.jpg').url, SB + '1-x-poster.jpg')
assert.equal(parseRequest('/api/flyer?s=1-x.gif').url, SB + '1-x.gif', 'gif: proxy resizes its first frame')
assert.equal(M.posterKeyForVideo('a/b.webm'), 'a/b-poster.jpg')
assert.equal(parseRequest('/api/flyer?s=' + encodeURIComponent('../x.mp4')), null)

console.log('flyerMedia tests passed')

// HEIC detection / renamed upload
{
  const { isHeicFile, heicJpegName } = M
  assert.ok(isHeicFile({ name: 'IMG_1.HEIC', type: '' }) && isHeicFile({ name: 'x', type: 'image/heif' }) && !isHeicFile({ name: 'a.jpg', type: 'image/jpeg' }))
  assert.equal(heicJpegName('IMG_1.HEIC'), 'IMG_1.jpg')
  console.log('heic helpers passed')
}

// ---- compact link-preview video: <stem>-og.mp4 ----
{
  const R2 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/me/'
  assert.equal(M.compactOgVideoUrl(R2 + '1797605731081-o6igiwdk.mp4'), R2 + '1797605731081-o6igiwdk-og.mp4')
  assert.equal(M.compactOgVideoUrl(SB + '1-x.mp4'), '', 'not R2: no compact copy')
  assert.equal(M.compactOgVideoUrl(R2 + 'a-og.mp4'), '', 'already compact')
  const vid = (url) => ({ flyer_url: R2 + 'p-poster.jpg', flyer_media_type: 'video', flyer_media_url: url })
  const fake = (table) => { const calls = []; const f = async (url, opts) => { calls.push([url, opts?.method]); const r = table[url]; if (!r) return { ok: false, status: 404, headers: new Headers() }; return { ok: true, status: 200, headers: new Headers(r) } }; f.calls = calls; return f }
  const OG = R2 + 'big-og.mp4'
  // compact copy exists -> used on event pages and chat pages
  M.clearOgVideoCache()
  let f = fake({ [OG]: { 'content-type': 'video/mp4', 'content-length': '811177' } })
  assert.equal(await M.resolveOgVideo(vid(R2 + 'big.mp4'), { chat: true, fetchImpl: f }), OG)
  assert.equal(await M.resolveOgVideo(vid(R2 + 'big.mp4'), { chat: false, fetchImpl: f }), OG)
  assert.ok(f.calls.every(c => c[1] === 'HEAD'))
  // no compact copy: event page keeps the original; chat page omits a big original
  M.clearOgVideoCache()
  f = fake({ [R2 + 'big.mp4']: { 'content-type': 'video/mp4', 'content-length': '7194393' } })
  assert.equal(await M.resolveOgVideo(vid(R2 + 'big.mp4'), { chat: false, fetchImpl: f }), R2 + 'big.mp4')
  assert.equal(await M.resolveOgVideo(vid(R2 + 'big.mp4'), { chat: true, fetchImpl: f }), '')
  // no compact copy, small original (<= 2 MB): chat page may embed it
  M.clearOgVideoCache()
  f = fake({ [R2 + 'small.mp4']: { 'content-type': 'video/mp4', 'content-length': '1500000' } })
  assert.equal(await M.resolveOgVideo(vid(R2 + 'small.mp4'), { chat: true, fetchImpl: f }), R2 + 'small.mp4')
  M.clearOgVideoCache()
  f = fake({ [R2 + 'edge.mp4']: { 'content-type': 'video/mp4', 'content-length': String(M.OG_CHAT_VIDEO_MAX_BYTES + 1) } })
  assert.equal(await M.resolveOgVideo(vid(R2 + 'edge.mp4'), { chat: true, fetchImpl: f }), '')
  // network failure: event page falls back to the original, chat page omits og:video
  M.clearOgVideoCache()
  const boom = async () => { throw new Error('offline') }
  assert.equal(await M.resolveOgVideo(vid(R2 + 'big.mp4'), { chat: false, fetchImpl: boom }), R2 + 'big.mp4')
  assert.equal(await M.resolveOgVideo(vid(R2 + 'big.mp4'), { chat: true, fetchImpl: boom }), '')
  // non-R2 (Supabase) video: no compact lookup; chat size guard still applies
  M.clearOgVideoCache()
  f = fake({ [SB + '1-x.mp4']: { 'content-type': 'video/mp4', 'content-length': '900000' } })
  assert.equal(await M.resolveOgVideo({ flyer_media_type: 'video', flyer_media_url: SB + '1-x.mp4' }, { chat: true, fetchImpl: f }), SB + '1-x.mp4')
  assert.deepEqual(f.calls.map(c => c[0]), [SB + '1-x.mp4'])
  // image flyer: nothing, no requests
  f = fake({})
  assert.equal(await M.resolveOgVideo({ flyer_url: R2 + 'a.jpg' }, { chat: true, fetchImpl: f }), '')
  assert.equal(f.calls.length, 0)
  // renderPreviewHtml uses the resolved videoUrl, and an empty one means no og:video
  const { renderPreviewHtml } = await import('../../middleware.js')
  const ev = { ...base, flyer_media_type: 'video', flyer_media_url: R2 + 'big.mp4' }
  let out = renderPreviewHtml({ ev, id: 'abc', origin: 'https://app.example', redirect: false, videoUrl: OG })
  assert.ok(out.includes(`<meta property="og:video" content="${OG}">`) && out.includes('og:video:type" content="video/mp4"'))
  assert.ok(!out.includes('location.replace'), 'chat preview: no script redirect')
  out = renderPreviewHtml({ ev, id: 'abc', origin: 'https://app.example', redirect: false, videoUrl: '' })
  assert.ok(!out.includes('og:video'))
  console.log('compact og video: ok')
}

// ---- phone compact video playback + preload mode ----
{
  const R2 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/me/'
  assert.deepEqual(M.videoPlaybackSources(R2 + '1797605731081-o6igiwdk.mp4', { compact: true }), [
    R2 + '1797605731081-o6igiwdk-og.mp4',
    R2 + '1797605731081-o6igiwdk.mp4',
  ], 'phone tries compact -og.mp4 first, falls back to original')
  assert.deepEqual(M.videoPlaybackSources(R2 + '1797605731081-o6igiwdk.mp4', { compact: false }), [
    R2 + '1797605731081-o6igiwdk.mp4',
  ], 'desktop plays original')
  assert.deepEqual(M.videoPlaybackSources(SB + '1-x.mp4', { compact: true }), [SB + '1-x.mp4'], 'non-R2 falls back directly to original')
  assert.deepEqual(M.videoPlaybackSources(R2 + 'a-og.mp4', { compact: true }), [R2 + 'a-og.mp4'], 'already compact')
  assert.deepEqual(M.videoPlaybackSources('', { compact: true }), [])
  assert.equal(M.videoPreloadMode({ want: true, desktop: false, usingCompact: true }), 'auto')
  assert.equal(M.videoPreloadMode({ want: true, desktop: false, usingCompact: false }), 'metadata', 'never preload=auto of full original on phones')
  assert.equal(M.videoPreloadMode({ want: false, desktop: false, usingCompact: true }), 'none', 'no preload on off-screen phone slides')
  assert.equal(M.videoPreloadMode({ want: true, desktop: true, usingCompact: false }), 'auto')
  assert.equal(M.videoPreloadMode({ want: false, desktop: true, usingCompact: false }), 'metadata')
  console.log('phone compact playback: ok')
}
