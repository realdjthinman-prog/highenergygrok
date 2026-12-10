// Flyer media: the browser parts (DOM, canvas, <video>, ImageDecoder, Supabase storage). The decisions (limits, which
// timestamps, which frames, request shape) are pure functions in flyerMedia.js.
//
// Reading a video: Grok takes images, not video, so we grab a handful of frames from the clip in the browser
// (first, last, ~4 spread between), downscale each to <=1280px JPEG, drop black / repeated frames, and send them to
// analyse-flyer as one request. Videos are decoded by the browser's own <video> element: MP4 (H.264) plays everywhere,
// .mov (H.264/HEVC) plays in Safari / iOS, and Chrome/Edge play H.264 .mov; HEVC .mov and anything the browser cannot
// decode fail with a clear message (the user can still enter the details by hand).
import {
  ANALYSE_BUDGET_BYTES, DEDUPE_MIN_DIFF, FLYER_VIDEO_MAX_SECONDS, FRAME_MAX_DIM, MAX_ANALYSE_FRAMES, POSTER_MAX_DIM, QUALITY_LADDER, THUMB_SIDE,
  contentTypeFor, fitSize, frameTimestamps, isAnimatedGif, isAnimatedWebp, mediaKind, perFrameBudget, pickEvenly, posterTimestamp,
  HEIC_UNREADABLE, heicJpegName, isHeicFile, selectDistinctFrames, storagePaths, storedMediaType, trimToBudget, validateDuration, validateFlyerFile,
} from './flyerMedia.js'

const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))])

function canvasToBlob(canvas, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode a frame'))), 'image/jpeg', quality))
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] || '')
    r.onerror = () => reject(r.error || new Error('Could not read the file'))
    r.readAsDataURL(blob)
  })
}

// Draw any CanvasImageSource scaled so its longest side is <= max. JPEG has no alpha, so paint white first (GIF/WebP).
function drawScaled(src, sw, sh, max) {
  const { w, h } = fitSize(sw, sh, max)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(src, 0, 0, w, h)
  return c
}

// THUMB_SIDE x THUMB_SIDE gray thumbnail for frame comparison
function grayThumb(canvas) {
  const t = document.createElement('canvas')
  t.width = THUMB_SIDE
  t.height = THUMB_SIDE
  const ctx = t.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(canvas, 0, 0, THUMB_SIDE, THUMB_SIDE)
  const d = ctx.getImageData(0, 0, THUMB_SIDE, THUMB_SIDE).data
  const out = new Uint8Array(THUMB_SIDE * THUMB_SIDE)
  for (let i = 0; i < out.length; i++) out[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000
  return out
}

// JPEG at the best quality in QUALITY_LADDER that fits `budget` bytes
async function encodeWithin(canvas, budget) {
  let blob = null
  for (const q of QUALITY_LADDER) {
    blob = await canvasToBlob(canvas, q)
    if (blob.size <= budget) return blob
  }
  return blob
}

// ---------- video ----------
export function openVideo(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    v.muted = true
    v.defaultMuted = true
    v.playsInline = true
    v.setAttribute('playsinline', '')
    v.setAttribute('webkit-playsinline', '')
    v.preload = 'auto'
    const dispose = () => { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url) }
    const fail = (msg) => { dispose(); reject(new Error(msg)) }
    const timer = setTimeout(() => fail('That video took too long to open. Try an MP4 (H.264) file.'), 20000)
    v.onerror = () => { clearTimeout(timer); fail('This browser cannot play that video. Try an MP4 (H.264) file, or enter the details by hand.') }
    v.onloadedmetadata = () => {
      clearTimeout(timer)
      if (!(v.videoWidth > 0 && v.videoHeight > 0)) return fail('This browser cannot decode that video (HEVC .mov files only work in Safari). Try an MP4 (H.264) file.')
      resolve({ video: v, duration: v.duration, width: v.videoWidth, height: v.videoHeight, dispose })
    }
    v.src = url
    v.load()
  })
}

async function seek(video, t) {
  const target = Math.max(0, Math.min(t, (video.duration || t) - 0.01))
  await withTimeout(new Promise((resolve) => {
    const done = () => { video.removeEventListener('seeked', done); resolve() }
    video.addEventListener('seeked', done)
    video.currentTime = target
  }), 6000, 'The video stopped responding while reading frames.')
  // iOS paints the new frame a tick after 'seeked'
  if (video.readyState < 2) await withTimeout(new Promise((r) => video.addEventListener('loadeddata', r, { once: true })), 4000, 'The video stopped responding.').catch(() => {})
  await new Promise((r) => requestAnimationFrame(() => r()))
}

async function readVideo(file, onStep) {
  const opened = await openVideo(file)
  try {
    const dur = validateDuration(opened.duration)
    if (!dur.ok) throw Object.assign(new Error(dur.message), { code: dur.code })
    const { video, duration, width, height } = opened

    // poster (frame at ~1s, larger JPEG for the feed / share previews)
    onStep?.('poster')
    await seek(video, posterTimestamp(duration))
    const posterBlob = await canvasToBlob(drawScaled(video, width, height, POSTER_MAX_DIM), 0.85)

    // frames for reading
    const times = frameTimestamps(duration)
    const canvases = []
    for (let i = 0; i < times.length; i++) {
      onStep?.('frames', i + 1, times.length)
      await seek(video, times[i])
      canvases.push(drawScaled(video, width, height, FRAME_MAX_DIM))
    }
    const thumbs = canvases.map(grayThumb)
    let keep = selectDistinctFrames(thumbs, { minDiff: DEDUPE_MIN_DIFF })
    if (keep.length === 0) throw new Error('Could not read any frames from that video.')
    const allBlack = thumbs.every((t) => t.every((v) => v < 12))
    if (allBlack) throw new Error('This browser decoded only black frames from that video. Try an MP4 (H.264) file.')
    keep = keep.slice(0, MAX_ANALYSE_FRAMES)
    const budget = perFrameBudget(ANALYSE_BUDGET_BYTES, keep.length)
    const blobs = []
    for (const i of keep) blobs.push(await encodeWithin(canvases[i], budget))
    const keepIdx = trimToBudget(blobs.map((b) => b.size), ANALYSE_BUDGET_BYTES)
    const frames = []
    for (const j of keepIdx) frames.push({ base64: await blobBase64(blobs[j]), mimeType: 'image/jpeg' })
    return { posterBlob, frames, duration, width, height }
  } finally {
    opened.dispose()
  }
}
const blobBase64 = blobToBase64

// ---------- GIF / animated WebP ----------
async function readAnimatedImage(file, type, onStep) {
  const bitmapOf = async () => {
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.decoding = 'async'
      await withTimeout(new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('Could not open that image.')); img.src = url }), 15000, 'That image took too long to open.')
      return { c: drawScaled(img, img.naturalWidth, img.naturalHeight, POSTER_MAX_DIM), w: img.naturalWidth, h: img.naturalHeight }
    } finally { URL.revokeObjectURL(url) }
  }
  // poster = first frame (what an <img> shows when it is not animated)
  onStep?.('poster')
  const first = await bitmapOf()
  const posterBlob = await canvasToBlob(first.c, 0.85)
  const single = async () => ({ posterBlob, frames: [{ base64: await blobToBase64(await encodeWithin(drawScaled(first.c, first.c.width, first.c.height, FRAME_MAX_DIM), ANALYSE_BUDGET_BYTES)), mimeType: 'image/jpeg' }], duration: null, width: first.w, height: first.h })

  if (typeof ImageDecoder === 'undefined') return single() // Safari < 17.4 / Firefox: poster only
  let decoder
  try {
    // the whole file as bytes (a stream reports its frame count only as data arrives)
    decoder = new ImageDecoder({ data: await file.arrayBuffer(), type })
    await decoder.tracks.ready
    const track = decoder.tracks.selectedTrack
    const count = track?.frameCount || 1
    if (count < 2) return single()
    const idx = pickEvenly(count, MAX_ANALYSE_FRAMES + 4) // decode a dozen frames spread over the whole animation
    const canvases = []
    for (let n = 0; n < idx.length; n++) {
      onStep?.('frames', n + 1, idx.length)
      const { image } = await decoder.decode({ frameIndex: idx[n], completeFramesOnly: true })
      canvases.push(drawScaled(image, image.displayWidth, image.displayHeight, FRAME_MAX_DIM))
      image.close()
    }
    const thumbs = canvases.map(grayThumb)
    let keep = selectDistinctFrames(thumbs, { minDiff: DEDUPE_MIN_DIFF })
    if (keep.length === 0) keep = [0]
    // spread what is left across the clip
    keep = pickEvenly(keep.length, Math.min(keep.length, MAX_ANALYSE_FRAMES)).map((k) => keep[k])
    const budget = perFrameBudget(ANALYSE_BUDGET_BYTES, keep.length)
    const blobs = []
    for (const i of keep) blobs.push(await encodeWithin(canvases[i], budget))
    const keepIdx = trimToBudget(blobs.map((b) => b.size), ANALYSE_BUDGET_BYTES)
    const frames = []
    for (const j of keepIdx) frames.push({ base64: await blobToBase64(blobs[j]), mimeType: 'image/jpeg' })
    return { posterBlob, frames, duration: null, width: first.w, height: first.h }
  } catch {
    return single()
  } finally {
    try { decoder?.close() } catch { /* ignore */ }
  }
}

// ---------- entry point ----------
// -> {
//   kind: 'image' | 'gif' | 'video',      what is stored in events.flyer_media_type
//   analyseKind: 'image'|'video'|'gif',   what to tell analyse-flyer
//   posterBlob: Blob | null,              JPEG poster (null for plain images)
//   frames: [{ base64, mimeType }],       what to send to analyse-flyer
//   duration, width, height
// }
// Throws Error with a user-readable message (too big, too long, unsupported, undecodable).
async function heicToJpeg(file) {
  try {
    if (typeof createImageBitmap !== 'function') return null
    const bmp = await createImageBitmap(file)
    const c = document.createElement('canvas')
    c.width = bmp.width; c.height = bmp.height
    c.getContext('2d').drawImage(bmp, 0, 0)
    bmp.close?.()
    const blob = await canvasToBlob(c, 0.92)
    return new File([blob], heicJpegName(file.name), { type: 'image/jpeg', lastModified: Date.now() })
  } catch { return null }
}

export async function prepareFlyerMedia(file, { onStep } = {}) {
  const v = validateFlyerFile(file)
  if (!v.ok) throw Object.assign(new Error(v.message), { code: v.code })
  if (v.kind === 'video') {
    const r = await readVideo(file, onStep)
    return { kind: 'video', analyseKind: 'video', ...r }
  }
  if (v.kind === 'gif' || v.kind === 'webp') {
    const head = new Uint8Array(await file.slice(0, v.kind === 'gif' ? Math.min(file.size, 4 * 1024 * 1024) : 32).arrayBuffer())
    const animated = v.kind === 'gif' ? isAnimatedGif(head) : isAnimatedWebp(head)
    if (animated) {
      const r = await readAnimatedImage(file, v.kind === 'gif' ? 'image/gif' : 'image/webp', onStep)
      return { kind: storedMediaType(v.kind, true), analyseKind: 'gif', ...r }
    }
  }
  // HEIC: decode in the browser (Safari can; most others can't) and upload a JPEG instead
  let uploadFile = null
  if (isHeicFile(file)) {
    uploadFile = await heicToJpeg(file)
    if (!uploadFile) throw Object.assign(new Error(HEIC_UNREADABLE), { code: 'heic' })
  }
  // plain image: sent as it always was
  const src = uploadFile || file
  const base64 = await blobToBase64(src)
  return { kind: 'image', analyseKind: 'image', posterBlob: null, frames: [{ base64, mimeType: src.type || 'image/jpeg' }], duration: null, width: 0, height: 0, uploadFile }
}

// ---------- storage ----------
const BUCKET = 'flyers'

function storageMessage(err, what) {
  const m = String(err?.message || err || '')
  if (/exceeded the maximum allowed size|too large|413/i.test(m)) return `Storage rejected the ${what}: it is over the flyers bucket's size limit. Run the flyer media SQL (supabase/deploy/flyer_media_paste.sql).`
  if (/mime type|not supported|invalid_mime/i.test(m)) return `Storage rejected the ${what}: the flyers bucket does not allow this file type. Run the flyer media SQL (supabase/deploy/flyer_media_paste.sql).`
  return `Could not upload the ${what}: ${m}`
}

// R2 first (presigned PUT from /api/media-upload); the Supabase `flyers` bucket when R2 is not switched on yet
// (503 r2_off) or not reachable. Same paths either way: u/<user id>/<stamp>-<rand>.<ext>.
let r2Off = false
const normType = t => ({ 'video/mov': 'video/quicktime', 'image/jpg': 'image/jpeg' })[t] || t
export async function r2Put(supabase, files, { fetchImpl = fetch } = {}) {
  if (r2Off) return null
  let token = ''
  try { token = (await supabase.auth.getSession())?.data?.session?.access_token || '' } catch { /* signed out */ }
  if (!token) return null
  let r
  try {
    r = await fetchImpl('/api/media-upload', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ files: files.map(f => ({ path: f.path, contentType: normType(f.contentType), size: f.body.size })) }) })
  } catch { return null }
  if (r.status === 503 || r.status === 404) { r2Off = true; return null }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) {
    // role gate: 403 he_cannot_create / 502 gate_unavailable (see docs/roles-badges/CONTRACT.md)
    if (j.code === 'he_cannot_create') throw Object.assign(new Error('Posting events is open to approved promoters and venues.'), { details: 'he_cannot_create' })
    if (j.code === 'gate_unavailable') throw Object.assign(new Error('We couldn’t check your access just now. Try again in a minute.'), { details: 'gate_unavailable' })
    throw new Error(`Could not upload the ${files[0].what}: ${j.error || j.code || r.status}`)
  }
  const out = {}
  for (const [i, f] of files.entries()) {
    const slot = j.files[i]
    // The browser PUT goes straight to the R2 S3 endpoint, so it depends on the bucket's CORS policy. A CORS refusal or
    // a dropped connection rejects with a bare TypeError ("Load failed" on iPhone), which the create flow would show as
    // "You look offline". Neither should stop a publish: return null and the caller uses the Supabase flyers bucket
    // (same u/<user id>/ paths). The fallback is remembered for the session so later uploads skip R2.
    let put
    try { put = await fetchImpl(slot.uploadUrl, { method: 'PUT', headers: slot.headers, body: f.body }) } catch (e) {
      console.warn(`[r2Put] PUT of the ${f.what} failed (CORS or network); using the Supabase bucket`, e?.message || e)
      r2Off = true
      return null
    }
    if (!put.ok) {
      console.warn(`[r2Put] PUT of the ${f.what} returned ${put.status}; using the Supabase bucket`)
      return null
    }
    out[f.path] = slot.publicUrl
  }
  return out
}

// tests only: forget the session's "R2 is off" memory
export function _resetR2ForTests() { r2Off = false }

// Uploads the original (and the poster for animated media).
// -> { flyer_url, flyer_media_type, flyer_media_url }  (flyer_url is always a static image)
export async function uploadFlyerMedia(supabase, file, prepared, { userId = '', fetchImpl } = {}) {
  const kind = prepared?.kind || 'image'
  const paths = storagePaths(file, kind === 'video' ? 'video' : 'image', { userId })
  const sbPub = (path) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
  const sbPut = async (path, body, contentType, what) => {
    const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType, cacheControl: '31536000', upsert: false })
    if (error) throw new Error(storageMessage(error, what))
  }
  const animated = !(kind === 'image' || !prepared?.posterBlob)
  const files = animated
    ? [{ path: paths.poster, body: prepared.posterBlob, contentType: 'image/jpeg', what: 'poster image' },
       { path: paths.original, body: file, contentType: contentTypeFor(file, kind), what: kind === 'video' ? 'video' : 'animated image' }]
    : [{ path: paths.original, body: file, contentType: contentTypeFor(file, 'image'), what: 'flyer' }]
  let urls = userId ? await r2Put(supabase, files, { fetchImpl: fetchImpl || fetch }) : null
  if (!urls) {
    urls = {}
    for (const f of files) { await sbPut(f.path, f.body, f.contentType, f.what); urls[f.path] = sbPub(f.path) }
  }
  if (!animated) return { flyer_url: urls[paths.original], flyer_media_type: 'image', flyer_media_url: null, storage_paths: [paths.original], poster_path: paths.original }
  return { flyer_url: urls[paths.poster], flyer_media_type: kind, flyer_media_url: urls[paths.original], storage_paths: [paths.poster, paths.original], poster_path: paths.poster, original_path: paths.original }
}

// After publish_event: attach the animated original to the new event (publish_event's allowlist is left untouched).
// Never throws: the event is already saved with its poster as the flyer. -> true when attached.
export async function attachFlyerMedia(supabase, eventId, media) {
  if (!eventId || !media || media.flyer_media_type === 'image' || !media.flyer_media_url) return true
  try {
    const { data, error } = await supabase.rpc('set_event_flyer_media', {
      p_event_id: String(eventId), p_media_type: media.flyer_media_type, p_media_url: media.flyer_media_url,
    })
    if (error) throw error
    return data !== false
  } catch (e) {
    console.warn('set_event_flyer_media failed (is the flyer media migration applied?)', e?.message || e)
    return false
  }
}

export { FLYER_VIDEO_MAX_SECONDS, mediaKind }
