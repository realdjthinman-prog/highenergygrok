import { dateKey } from './eventTime.js'
import { flyerSrc, FLYER_FULLSCREEN_W } from './flyer.js'
import { eventTitle } from './text.js'

// Save a flyer's image: on phones that can share files, open the share sheet (Save Image, Instagram
// story, etc.); otherwise download the file. Always fetches through the same-origin /api/flyer proxy
// when one is available, so legacy highenergy.app flyers are not blocked by CORS / CORP.

const TITLE_SLUG = /[^a-z0-9]+/gi

export function eventDateStamp(eventDate) {
  const key = dateKey(eventDate)
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : ''
}

export function extFromMime(mime, fallback = 'jpg') {
  const t = String(mime || '').toLowerCase()
  if (t.includes('jpeg') || t.includes('jpg')) return 'jpg'
  if (t.includes('png')) return 'png'
  if (t.includes('webp')) return 'webp'
  if (t.includes('gif')) return 'gif'
  if (t.includes('heic') || t.includes('heif')) return 'heic'
  return fallback
}

export function slugTitle(ev) {
  return eventTitle(ev).replace(TITLE_SLUG, '-').replace(/^-|-$/g, '').toLowerCase() || 'event'
}

// e.g. afro-plus-dancehall-2026-12-04.jpg
export function flyerFilename(ev, mime = 'image/jpeg') {
  const date = eventDateStamp(ev?.event_date)
  const ext = extFromMime(mime)
  return date ? `${slugTitle(ev)}-${date}.${ext}` : `${slugTitle(ev)}.${ext}`
}

// Same-origin proxy at full-screen width when we can; otherwise the absolute URL.
export function flyerSaveSrc(ev) {
  return flyerSrc(ev?.flyer_url, { w: FLYER_FULLSCREEN_W })
}

export function supportsFileShare(file) {
  try {
    return !!(typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] }))
  } catch {
    return false
  }
}

// Instagram and iOS Photos accept JPEG more reliably than the proxy's WebP.
export async function blobToJpeg(blob, quality = 0.92, deps = {}) {
  if (!blob || /image\/jpe?g/i.test(blob.type)) return blob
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
  setTimeout(() => URLImpl.revokeObjectURL(href), 2000)
}

// Resolves to 'shared' | 'downloaded' | 'cancelled' | 'failed'.
export async function saveFlyer(ev, deps = {}) {
  const src = flyerSaveSrc(ev)
  if (!src) return 'failed'
  const fetchImpl = deps.fetch ?? fetch
  const share = deps.share ?? (typeof navigator !== 'undefined' && navigator.share ? navigator.share.bind(navigator) : null)
  const canShareFiles = deps.canShareFiles ?? supportsFileShare
  const toJpeg = deps.toJpeg ?? blobToJpeg
  const download = deps.download ?? triggerDownload
  const FileImpl = deps.File ?? (typeof File !== 'undefined' ? File : null)

  try {
    const res = await fetchImpl(src, { mode: 'cors' })
    if (!res.ok) return 'failed'
    let blob = await res.blob()
    if (!blob?.size) return 'failed'
    try { blob = await toJpeg(blob) } catch { /* keep the fetched bytes */ }
    const filename = flyerFilename(ev, blob.type)
    const type = blob.type || 'image/jpeg'
    const file = FileImpl ? new FileImpl([blob], filename, { type }) : null
    if (file && share && canShareFiles(file)) {
      try {
        await share({ files: [file], title: eventTitle(ev) })
        return 'shared'
      } catch (e) {
        if (e?.name === 'AbortError') return 'cancelled'
        // fall through to a file download
      }
    }
    download(blob, filename)
    return 'downloaded'
  } catch (e) {
    if (e?.name === 'AbortError') return 'cancelled'
    return 'failed'
  }
}
