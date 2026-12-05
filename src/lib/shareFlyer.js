// The ONE save lib: save the flyer, or any viewer item (image / video / audio), as a FILE the user keeps.
//   Phones that can share files: the native share sheet with the file, so iOS offers "Save Image" / "Save Video"
//   (to Photos) and Android offers Save / Drive / Instagram.
//   Otherwise (desktop, or share refused): a normal file download.
// Images save the ORIGINAL via /api/flyer?download=1 (same origin, so legacy highenergy.app flyers are not blocked by
// CORS / CORP); videos and audio save the original file (resolved by media.js mediaUrl()).
import { dateKey } from './eventTime.js'
import { eventTitle } from './text.js'
import { flyerItem, mediaUrl } from './media.js'

const TITLE_SLUG = /[^a-z0-9]+/gi

export function eventDateStamp(eventDate) {
  const key = dateKey(eventDate)
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : ''
}

const MIME_EXT = [['jpeg', 'jpg'], ['jpg', 'jpg'], ['png', 'png'], ['webp', 'webp'], ['gif', 'gif'], ['heic', 'heic'], ['heif', 'heic'],
  ['avif', 'avif'], ['mp4', 'mp4'], ['quicktime', 'mov'], ['webm', 'webm'], ['x-m4v', 'm4v'], ['mpeg', 'mp3'], ['mp3', 'mp3'], ['x-m4a', 'm4a'], ['aac', 'aac'], ['wav', 'wav'], ['ogg', 'ogg']]
export function extFromMime(mime, fallback = 'jpg') {
  const t = String(mime || '').toLowerCase()
  for (const [k, ext] of MIME_EXT) if (t.includes(k)) return ext
  return fallback
}

export function slugTitle(ev) {
  return eventTitle(ev).replace(TITLE_SLUG, '-').replace(/^-|-$/g, '').toLowerCase() || 'event'
}

// e.g. afro-plus-dancehall-2026-12-04.jpg  (extra items get a suffix: ...-2026-12-04-live-2.mp4)
export function flyerFilename(ev, mime = 'image/jpeg', suffix = '') {
  const date = eventDateStamp(ev?.event_date)
  const ext = extFromMime(mime, /^video\//.test(mime) ? 'mp4' : /^audio\//.test(mime) ? 'mp3' : 'jpg')
  return [slugTitle(ev), date, suffix].filter(Boolean).join('-') + '.' + ext
}
const baseName = (ev, suffix) => flyerFilename(ev, 'x', suffix).replace(/\.jpg$/, '')

// Same-origin original-quality download url for the main flyer ('' when there is no flyer).
export function flyerSaveSrc(ev) {
  const item = ev ? flyerItem({ ...ev, flyer_media_type: 'image' }) : null
  return item ? mediaUrl(item, { file: true, name: baseName(ev) }) : ''
}

export function supportsFileShare(file) {
  try {
    return !!(typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] }))
  } catch {
    return false
  }
}
const isMobile = () => typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '')

// Optional (deps.toJpeg): re-encode a WebP as JPEG. Not used by default: Save keeps the ORIGINAL bytes.
export async function blobToJpeg(blob, quality = 0.92, deps = {}) {
  if (!blob || !/image\/webp/i.test(blob.type)) return blob
  const makeBitmap = deps.createImageBitmap || (typeof createImageBitmap === 'function' ? createImageBitmap : null)
  const doc = deps.document || (typeof document !== 'undefined' ? document : null)
  if (!makeBitmap || !doc?.createElement) return blob
  const bmp = await makeBitmap(blob)
  try {
    const canvas = doc.createElement('canvas')
    canvas.width = bmp.width
    canvas.height = bmp.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return blob
    ctx.drawImage(bmp, 0, 0)
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    return jpeg || blob
  } finally {
    bmp.close?.()
  }
}

export function triggerDownload(blob, filename, deps = {}) {
  const doc = deps.document || document
  const URLImpl = deps.URL || URL
  const href = URLImpl.createObjectURL(blob)
  const a = doc.createElement('a')
  a.href = href
  a.download = filename
  a.rel = 'noopener'
  a.style.display = 'none'
  doc.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URLImpl.revokeObjectURL(href), 4000)
}

// Last resort when the bytes cannot be fetched (or are too big to hold): open the file itself in a new tab, where
// iOS / Android offer their own Save / Share. Returns false when the browser blocked the new tab.
function openLink(href, filename, deps = {}) {
  const win = deps.window ?? (typeof window !== 'undefined' ? window : null)
  if (win?.open) {
    const w = win.open(href, '_blank')
    if (!w) return false
    try { w.opener = null } catch { /* cross-origin */ }
    return true
  }
  const doc = deps.document ?? (typeof document !== 'undefined' ? document : null)
  if (!doc?.createElement) return false
  const a = doc.createElement('a')
  a.href = href; a.download = filename; a.target = '_blank'; a.rel = 'noopener'
  doc.body.appendChild(a); a.click(); a.remove()
  return true
}

// Files bigger than this are not pulled into memory (a phone tab can die holding a 200 MB live video): the file is
// opened instead, where iOS / Android offer their own Save / Share.
export const MAX_SAVE_BYTES = 150 * 1024 * 1024

// Save one viewer item. `index` names extra items (…-promo-2.mp4).
// Resolves 'shared' | 'downloaded' | 'opened' | 'cancelled' | 'failed'.
export async function saveMedia(item, ev, deps = {}) {
  const suffix = deps.suffix ?? (item?.role && item.role !== 'flyer' ? item.role : item?.key && item.key !== 'flyer' ? 'flyer' : '')
  const name = baseName(ev, [suffix, deps.index > 0 ? String(deps.index + 1) : ''].filter(Boolean).join('-'))
  const href = deps.href ?? mediaUrl(item, { file: true, name })
  if (!href) return 'failed'
  const fetchImpl = deps.fetch ?? fetch
  const share = deps.share ?? (typeof navigator !== 'undefined' && navigator.share ? navigator.share.bind(navigator) : null)
  const canShareFiles = deps.canShareFiles ?? supportsFileShare
  const preferShare = deps.mobile ?? isMobile()
  const toJpeg = deps.toJpeg ?? null // the original file, untouched, unless a caller asks for JPEG
  const download = deps.download ?? triggerDownload
  const FileImpl = deps.File ?? (typeof File !== 'undefined' ? File : null)

  let blob
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
    const res = await fetchImpl(href, ctrl ? { signal: ctrl.signal } : undefined)
    if (!res.ok) return 'failed'
    const len = Number(res.headers?.get?.('content-length') || 0)
    if (len > (deps.maxBytes ?? MAX_SAVE_BYTES)) {
      ctrl?.abort()
      return openLink(res.url && !res.url.startsWith('blob:') ? res.url : href, name, deps) ? 'opened' : 'failed'
    }
    blob = await res.blob()
    if (!blob?.size) return 'failed'
  } catch (e) {
    if (e?.name === 'AbortError') return 'cancelled'
    if (item?.type !== 'image' && openLink(href, name, deps)) return 'opened'
    return 'failed'
  }
  if (toJpeg && item?.type === 'image') { try { blob = await toJpeg(blob) } catch { /* keep the fetched bytes */ } }
  const type = blob.type || (item?.type === 'video' ? 'video/mp4' : item?.type === 'audio' ? 'audio/mpeg' : 'image/jpeg')
  const filename = flyerFilename(ev, type, [suffix, deps.index > 0 ? String(deps.index + 1) : ''].filter(Boolean).join('-'))
  const file = FileImpl ? new FileImpl([blob], filename, { type }) : null
  if (file && share && preferShare && canShareFiles(file)) {
    try {
      await share({ files: [file], title: eventTitle(ev) })
      return 'shared'
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled'
      // fall through to a file download
    }
  }
  try { download(blob, filename) } catch { return 'failed' }
  return 'downloaded'
}

// The card's "Save flyer": the main flyer image, original quality.
export async function saveFlyer(ev, deps = {}) {
  const item = ev?.flyer_url ? flyerItem({ ...ev, flyer_media_type: 'image' }) : null
  if (!item) return 'failed'
  return saveMedia(item, ev, { suffix: '', ...deps })
}
