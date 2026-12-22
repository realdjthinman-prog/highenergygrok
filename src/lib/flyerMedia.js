// Flyer media: pure helpers (no DOM), unit-tested in flyerMedia.test.mjs. The browser parts (decoding, canvas,
// <video>) live in flyerMediaBrowser.js and only call these.
//
// Data model (events table, migration 20261208000000_flyer_media.sql):
//   flyer_url         always a STATIC image: the flyer itself, or the poster JPEG of a video / animated flyer. Everything
//                     that already reads flyer_url (feed, cards, share previews, colour accent, /api/flyer) keeps working.
//   flyer_media_type  'image' (default) | 'gif' (animated GIF / animated WebP) | 'video'
//   flyer_media_url   the original animated file (video, GIF or animated WebP) in the `flyers` bucket; null for images.

import { R2_PUBLIC_HOST } from './mediaKeys.js'

// ---- limits (change here) ----
export const FLYER_MEDIA_MAX_BYTES = 50 * 1024 * 1024 // 50 MB, also Supabase's default per-file cap
export const FLYER_VIDEO_MAX_SECONDS = 60
export const FRAME_MAX_DIM = 1280 // longest side of a frame sent for reading
export const POSTER_MAX_DIM = 1600
export const POSTER_SECONDS = 1 // poster = frame at ~1s (earlier for very short clips)
export const FRAME_INTERIOR_COUNT = 4 // evenly spread frames, plus the first and the last
export const MAX_ANALYSE_FRAMES = 8 // matches MAX_FRAMES in the edge function
export const ANALYSE_BUDGET_BYTES = 6 * 1024 * 1024 // all frames together, binary (about 8 MB as base64 text)
export const QUALITY_LADDER = [0.85, 0.75, 0.65, 0.55]
export const DEDUPE_MIN_DIFF = 2 // mean absolute difference (0-255) of the 64x64 gray thumbnails below which a frame may be a repeat
export const DEDUPE_LOCAL_DIFF = 10 // ...but a frame is still kept if any 8x8-pixel block of the thumbnail changed this much (new text over a static background)
export const THUMB_SIDE = 64
export const BLACK_LUMA = 12 // mean luma below which a frame counts as black (fade in / out)

export const FLYER_MEDIA_TYPES = ['image', 'gif', 'video']

// what the file pickers offer (HEIC/HEIF are converted by the browser on most phones; kept from the old picker)
export const FLYER_ACCEPT = 'image/*,.heic,.heif,.gif,.webp,video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.webm'
export const FLYER_ACCEPT_LABEL = 'JPG, PNG, WEBP, GIF, HEIC, or a short video (MP4, MOV, WEBM)'

// ---- formatting ----
export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '?'
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

export function formatDuration(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '?'
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// ---- classification ----
const EXT = (name) => (String(name || '').match(/\.([A-Za-z0-9]+)$/)?.[1] || '').toLowerCase()
const VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', 'video/mov'])
const VIDEO_EXTS = new Set(['mp4', 'm4v', 'mov', 'webm'])
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif'])

// -> 'video' | 'gif' | 'webp' | 'image' | null (unsupported). 'webp' may or may not be animated: check the bytes with isAnimatedWebp.
export function mediaKind({ type, name } = {}) {
  const t = String(type || '').toLowerCase()
  const e = EXT(name)
  if (VIDEO_TYPES.has(t)) return 'video'
  if (t === 'image/gif') return 'gif'
  if (t === 'image/webp') return 'webp'
  if (t.startsWith('image/')) return 'image'
  if (!t || t === 'application/octet-stream') {
    if (VIDEO_EXTS.has(e)) return 'video'
    if (e === 'gif') return 'gif'
    if (e === 'webp') return 'webp'
    if (IMAGE_EXTS.has(e)) return 'image'
  }
  return null
}

// Animated WebP: RIFF....WEBP, extended header "VP8X" whose flags byte has the animation bit (0x02).
export function isAnimatedWebp(bytes) {
  if (!bytes || bytes.length < 21) return false
  const tag = (o, s) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]) === s
  return tag(0, 'RIFF') && tag(8, 'WEBP') && tag(12, 'VP8X') && (bytes[20] & 0x02) !== 0
}

// Animated GIF: more than one image descriptor (0x2C) would need a full parse; the Graphic Control Extension
// (21 F9 04) appears once per frame, so two or more of them means animated.
export function isAnimatedGif(bytes) {
  if (!bytes || bytes.length < 13) return false
  let count = 0
  for (let i = 0; i < bytes.length - 3; i++) {
    if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04 && ++count > 1) return true
  }
  return false
}

// 'image' | 'gif' | 'video' stored in events.flyer_media_type. `animated` = the bytes were checked for gif / webp.
export function storedMediaType(kind, animated) {
  if (kind === 'video') return 'video'
  if ((kind === 'gif' || kind === 'webp') && animated) return 'gif'
  return 'image'
}

// ---- validation (messages are shown to the user as they are) ----
// HEIC / HEIF (iPhone): converted to JPEG in the browser before upload (the server can't read HEIC).
export const isHeicFile = (file) => /^image\/hei[cf]/i.test(file?.type || '') || /\.(heic|heif)$/i.test(file?.name || '')
export const heicJpegName = (name) => String(name || 'flyer').replace(/\.(heic|heif)$/i, '') + '.jpg'
export const HEIC_UNREADABLE = 'This HEIC photo can’t be read in this browser. On iPhone, choose “Most Compatible” in Settings › Camera › Formats, or save it as JPG, then upload that.'

export function validateFlyerFile(file, { maxBytes = FLYER_MEDIA_MAX_BYTES } = {}) {
  if (!file) return { ok: false, code: 'none', message: 'Choose a flyer first.' }
  const kind = mediaKind(file)
  if (!kind) {
    return { ok: false, code: 'type', message: `That file type is not supported. Use ${FLYER_ACCEPT_LABEL}.` }
  }
  if (!(file.size > 0)) return { ok: false, code: 'empty', message: 'That file is empty.' }
  if (file.size > maxBytes) {
    return { ok: false, code: 'size', message: `That file is ${formatBytes(file.size)}. The limit is ${formatBytes(maxBytes)}. Trim or compress it and try again.` }
  }
  return { ok: true, kind }
}

export function validateDuration(seconds, { maxSeconds = FLYER_VIDEO_MAX_SECONDS } = {}) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return { ok: false, code: 'unreadable', message: 'Could not read that video\u2019s length. Try an MP4 (H.264) file.' }
  }
  if (seconds > maxSeconds + 0.5) {
    return { ok: false, code: 'duration', message: `That video is ${formatDuration(seconds)} long. The limit is ${formatDuration(maxSeconds)}. Trim it and try again.` }
  }
  return { ok: true }
}

// ---- frame planning ----
const r2 = (n) => Math.round(n * 100) / 100

// Seconds at which to grab the poster (~1s in, earlier for tiny clips; never past the end).
export function posterTimestamp(duration) {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  return r2(Math.min(POSTER_SECONDS, duration / 2))
}

// Times (seconds, ascending, unique) of the frames to read: the first, the last, and `interior` evenly spread ones.
// Short clips get fewer. The first/last are nudged inside the clip because the very first and last frame are often
// black or a half-decoded keyframe.
export function frameTimestamps(duration, { interior = FRAME_INTERIOR_COUNT } = {}) {
  if (!Number.isFinite(duration) || duration <= 0) return [0]
  const n = duration < 1 ? 0 : duration < 3 ? Math.min(interior, 1) : duration < 10 ? Math.min(interior, 2) : interior
  const first = r2(Math.min(0.1, duration * 0.05))
  const last = r2(Math.max(first, duration - Math.min(0.2, duration * 0.05)))
  const out = [first]
  for (let i = 1; i <= n; i++) out.push(r2((duration * i) / (n + 1)))
  out.push(last)
  return [...new Set(out)].sort((a, b) => a - b)
}

// Evenly spaced indexes (always including first and last) when a decoder returned more frames than we want.
export function pickEvenly(total, want) {
  if (total <= 0) return []
  if (want <= 1) return [0]
  if (total <= want) return Array.from({ length: total }, (_, i) => i)
  const out = new Set()
  for (let i = 0; i < want; i++) out.add(Math.round((i * (total - 1)) / (want - 1)))
  return [...out]
}

// Scale (w, h) so the longest side is at most `max` (never upscales).
export function fitSize(w, h, max = FRAME_MAX_DIM) {
  if (!(w > 0) || !(h > 0)) return { w: 0, h: 0 }
  const k = Math.min(1, max / Math.max(w, h))
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

// Per-frame byte budget when `frames` frames share `totalBytes`. The browser tries QUALITY_LADDER in order and keeps the
// first JPEG that fits (else the smallest).
export function perFrameBudget(totalBytes, frames) {
  return Math.floor(totalBytes / Math.max(1, frames))
}

// If the frames still add up to more than the budget, drop middle frames (first and last stay) until they fit.
// sizes[i] = bytes of frame i. -> indexes to keep.
export function trimToBudget(sizes, budget) {
  let keep = sizes.map((_, i) => i)
  const total = (idx) => idx.reduce((n, i) => n + sizes[i], 0)
  while (keep.length > 2 && total(keep) > budget) {
    // drop the largest middle frame
    let drop = 1
    for (let j = 1; j < keep.length - 1; j++) if (sizes[keep[j]] > sizes[keep[drop]]) drop = j
    keep = keep.filter((_, j) => j !== drop)
  }
  return keep
}

// ---- frame-difference dedupe ----
// Thumbnails are small square gray arrays (THUMB_SIDE x THUMB_SIDE luma) of equal length.
export function frameDifference(a, b) {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 255
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

// Largest mean difference inside any block x block tile of the thumbnails. A line of text appearing on a static background
// moves the whole-frame mean very little but changes a few tiles a lot; this catches it.
export function localDifference(a, b, block = 8) {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 255
  const side = Math.round(Math.sqrt(a.length))
  if (side * side !== a.length) return frameDifference(a, b)
  let worst = 0
  for (let by = 0; by < side; by += block) {
    for (let bx = 0; bx < side; bx += block) {
      let sum = 0
      let n = 0
      for (let y = by; y < Math.min(by + block, side); y++) {
        for (let x = bx; x < Math.min(bx + block, side); x++) { sum += Math.abs(a[y * side + x] - b[y * side + x]); n++ }
      }
      if (n && sum / n > worst) worst = sum / n
    }
  }
  return worst
}
export function meanLuma(a) {
  if (!a || a.length === 0) return 0
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i]
  return s / a.length
}

// Which frames to keep: skip black frames and frames nearly identical to the last KEPT one (so a slow fade is still
// sampled). Always keeps at least one (the brightest if everything is dark). -> ascending indexes.
export function selectDistinctFrames(thumbs, { minDiff = DEDUPE_MIN_DIFF, localDiff = DEDUPE_LOCAL_DIFF, blackLuma = BLACK_LUMA } = {}) {
  if (!thumbs || thumbs.length === 0) return []
  const lumas = thumbs.map(meanLuma)
  const usable = thumbs.map((_, i) => i).filter((i) => lumas[i] >= blackLuma)
  if (usable.length === 0) return [lumas.indexOf(Math.max(...lumas))]
  const kept = [usable[0]]
  for (const i of usable.slice(1)) {
    const last = thumbs[kept[kept.length - 1]]
    if (frameDifference(last, thumbs[i]) >= minDiff || localDifference(last, thumbs[i]) >= localDiff) kept.push(i)
  }
  return kept
}

// ---- request shape for analyse-flyer ----
// One image -> the old body { imageBase64, mimeType }. Several -> { images: [...], mediaKind, durationSeconds? } plus the
// middle frame as the old top-level imageBase64 so an edge function that has not been redeployed yet still reads one frame.
// frames: [{ base64, mimeType }] (base64 without the "data:" prefix). kind: 'video' | 'gif' | 'animated' | 'image'.
export function buildAnalyseRequest(frames, { kind = 'video', durationSeconds } = {}) {
  const list = (frames || []).filter((f) => f && f.base64).slice(0, MAX_ANALYSE_FRAMES)
  if (list.length === 0) throw new Error('No frames to analyse')
  if (list.length === 1) return { imageBase64: list[0].base64, mimeType: list[0].mimeType || 'image/jpeg' }
  const mid = list[Math.floor((list.length - 1) / 2)]
  const body = {
    imageBase64: mid.base64,
    mimeType: mid.mimeType || 'image/jpeg',
    images: list.map((f) => ({ imageBase64: f.base64, mimeType: f.mimeType || 'image/jpeg' })),
    mediaKind: kind,
  }
  if (Number.isFinite(durationSeconds)) body.durationSeconds = Math.round(durationSeconds * 10) / 10
  return body
}

// ---- storage paths ----
const safeExt = (name, fallback) => {
  const e = EXT(name)
  return /^[a-z0-9]{1,5}$/.test(e) ? e : fallback
}
export function extFor(file, kind) {
  return safeExt(file?.name, kind === 'video' ? 'mp4' : 'jpg')
}
// -> { original, poster }  object names in the `flyers` bucket (same stem so they sort together).
// With a signed-in user the objects go under u/<user id>/ (the only folder the storage policy lets them write to).
export function storagePaths(file, kind, { now = Date.now(), rand = Math.random, userId = '' } = {}) {
  const stem = `${now}-${rand().toString(36).slice(2, 10)}`
  const dir = userId ? `u/${String(userId).replace(/[^A-Za-z0-9-]/g, '')}/` : ''
  return { original: `${dir}${stem}.${extFor(file, kind)}`, poster: `${dir}${stem}-poster.jpg` }
}

// Content-Type for the stored original. Browsers sometimes leave type empty for .mov / .webm.
export function contentTypeFor(file, kind) {
  if (file?.type) return file.type
  const e = EXT(file?.name)
  return ({ mov: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', gif: 'image/gif', webp: 'image/webp', png: 'image/png' })[e] || (kind === 'video' ? 'video/mp4' : 'image/jpeg')
}

// ---- reading an event row ----
// -> { type: 'image'|'gif'|'video', posterUrl, mediaUrl } ; falls back to a plain image if the animated URL is missing.
export function eventMedia(ev) {
  const posterUrl = ev?.flyer_url || ''
  const type = FLYER_MEDIA_TYPES.includes(ev?.flyer_media_type) ? ev.flyer_media_type : 'image'
  const mediaUrl = String(ev?.flyer_media_url || '').trim()
  if (type === 'image' || !mediaUrl) return { type: 'image', posterUrl, mediaUrl: '' }
  return { type, posterUrl, mediaUrl }
}

// og:video value for link previews: only an https MP4 (what Facebook / X / Slack can embed); .mov / .webm / GIF previews
// use the poster image alone.
export function ogVideoUrl(ev) {
  const m = eventMedia(ev)
  if (m.type !== 'video') return ''
  return /^https:\/\/[^?#]+\.(mp4|m4v)(\?|#|$)/i.test(m.mediaUrl) ? m.mediaUrl : ''
}

// api/flyer asks for a video file by name -> give it the poster that was stored beside it ("<stem>-poster.jpg").
export function posterKeyForVideo(key) {
  const m = String(key || '').match(/^(.*)\.(mp4|m4v|mov|webm)$/i)
  return m ? `${m[1]}-poster.jpg` : key
}

// ---- compact link-preview video (<stem>-og.mp4) ----
// A video flyer can have a small fast-start copy stored beside it: "<stem>.mp4" -> "<stem>-og.mp4" (same R2 folder).
// Chat apps (Messages) download og:video while building the preview, so a ~7 MB original can leave the preview spinning.

export const OG_CHAT_VIDEO_MAX_BYTES = 2_000_000 // chat previews (/i/, /p/, /claim/) only embed an original MP4 this small or smaller
export const OG_VIDEO_HEAD_TIMEOUT_MS = 800

// The compact preview copy's address for an R2 MP4, or '' when the file is not one of our R2 MP4s.
export function compactOgVideoUrl(mp4Url) {
  const u = String(mp4Url || '').trim()
  if (!R2_PUBLIC_HOST.test(u)) return ''
  const m = u.match(/^(https:\/\/[^?#]+?)\.(mp4|m4v)([?#].*)?$/i)
  if (!m || /-og$/i.test(m[1])) return ''
  return `${m[1]}-og.mp4`
}

const ogHeadCache = new Map() // url -> { at, ok, bytes }
const OG_HEAD_TTL_MS = 5 * 60 * 1000

async function headVideo(url, fetchImpl, timeoutMs) {
  const hit = ogHeadCache.get(url)
  if (hit && Date.now() - hit.at < OG_HEAD_TTL_MS) return hit
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  let out
  try {
    const res = await fetchImpl(url, { method: 'HEAD', signal: ctl.signal })
    const len = Number(res.headers?.get?.('content-length'))
    const type = String(res.headers?.get?.('content-type') || '')
    out = { at: Date.now(), ok: res.ok && (!type || /^video\//i.test(type)), bytes: Number.isFinite(len) && len > 0 ? len : null }
  } catch { return { ok: false, bytes: null } } finally { clearTimeout(timer) }
  ogHeadCache.set(url, out)
  return out
}
export const clearOgVideoCache = () => ogHeadCache.clear()

// og:video for a link preview.
//   chat = false (/e/<id> and other event pages): the compact <stem>-og.mp4 when it exists, else the original MP4 (as before).
//   chat = true  (/i/, /p/, /claim/ and other chat ticket links): the compact copy when it exists; otherwise the original only
//                when a HEAD shows it is <= OG_CHAT_VIDEO_MAX_BYTES, so a huge video never stalls the preview.
// Fails safe: any network error means "no compact copy" (event pages fall back to the original; chat pages omit og:video).
export async function resolveOgVideo(ev, { chat = false, fetchImpl = fetch, timeoutMs = OG_VIDEO_HEAD_TIMEOUT_MS } = {}) {
  const original = ogVideoUrl(ev)
  if (!original) return ''
  const compact = compactOgVideoUrl(original)
  if (compact && (await headVideo(compact, fetchImpl, timeoutMs)).ok) return compact
  if (!chat) return original
  const h = await headVideo(original, fetchImpl, timeoutMs)
  return h.ok && h.bytes != null && h.bytes <= OG_CHAT_VIDEO_MAX_BYTES ? original : ''
}

// Playback candidates for an animated video flyer.
// On phones (compact: true), try the compact <stem>-og.mp4 copy first (~811 KB, immutable-cached) and fall back
// to the original URL if no compact copy exists. On desktop, play the original directly.
export function videoPlaybackSources(mediaUrl, { compact = false } = {}) {
  const original = String(mediaUrl || '').trim()
  if (!original) return []
  if (!compact) return [original]
  const small = compactOgVideoUrl(original)
  return small ? [small, original] : [original]
}

// Preload hint for <video> in FlyerMotion: never preload="auto" the full-size original on phones.
export function videoPreloadMode({ want = false, desktop = false, usingCompact = false } = {}) {
  if (desktop) return want ? 'auto' : 'metadata'
  if (!want) return 'none'
  return usingCompact ? 'auto' : 'metadata'
}
