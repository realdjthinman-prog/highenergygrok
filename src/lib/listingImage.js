// The flyer sized for one outside calendar (Listing kit). Made in the browser with a canvas, from the same-origin flyer proxy
// (/api/flyer, which resizes and is readable by a canvas). A fixed size (Facebook 1920×1005, Eventbrite 2160×1080, ...) never crops
// the flyer: the WHOLE flyer sits centred over a blurred, enlarged copy of itself (the same look as the Instagram Story card). A
// spec with no size keeps the flyer's own shape and only shrinks it (long edge <= NATIVE_MAX). JPEG, with the quality stepped down until
// the file fits the site's size cap.
import { flyerSrc } from './flyer.js'
import { slugTitle, eventDateStamp } from './shareFlyer.js'

export const NATIVE_MAX = 2000

// Where the flyer goes in a w×h canvas: fit inside (never cropped), centred, never enlarged past its own size unless
// the canvas is a different shape (then it is scaled to fill the canvas height / width as far as the fit allows).
export function fitLayout(srcW, srcH, w, h) {
  const s = Math.min(w / srcW, h / srcH)
  const dw = Math.round(srcW * s), dh = Math.round(srcH * s)
  return { x: Math.round((w - dw) / 2), y: Math.round((h - dh) / 2), w: dw, h: dh, scale: s }
}
// Size of the picture for a spec: the spec's own, or the flyer's shape shrunk to NATIVE_MAX.
export function targetSize(spec, srcW, srcH) {
  if (spec?.w && spec?.h) return { w: spec.w, h: spec.h }
  const k = Math.min(1, NATIVE_MAX / Math.max(srcW, srcH))
  return { w: Math.max(1, Math.round(srcW * k)), h: Math.max(1, Math.round(srcH * k)) }
}
// A fixed spec whose shape is within 4% of the flyer's own (e.g. 4:5 into 1080×1350) is a plain resize: no blurred bars.
export const isSameShape = (srcW, srcH, w, h) => Math.abs(srcW / srcH - w / h) / (w / h) < 0.04

export function imageFilename(ev, spec, ext = 'jpg') {
  return [slugTitle(ev), eventDateStamp(ev?.event_date), spec?.id].filter(Boolean).join('-') + '.' + ext
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('The flyer could not be loaded.'))
    img.src = src
  })
}
const toBlob = (canvas, type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q))

// -> { blob, width, height, bytes, filename, quality }  (throws with a short message when the flyer cannot be read)
export async function renderListingImage(ev, spec) {
  const src = flyerSrc(ev?.flyer_url, { w: 1920 }) // the proxy never enlarges past the original
  if (!src) throw new Error('This event has no flyer.')
  const img = await loadImage(src)
  const sw = img.naturalWidth, sh = img.naturalHeight
  const { w, h } = targetSize(spec, sw, sh)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#0b0b0f'; ctx.fillRect(0, 0, w, h)
  if (spec?.w && spec?.h && !isSameShape(sw, sh, w, h)) {
    // blurred, enlarged copy fills the canvas, then the whole flyer on top
    const cover = Math.max(w / sw, h / sh)
    const bw = sw * cover, bh = sh * cover
    ctx.save(); ctx.filter = 'blur(28px) brightness(0.55)'; ctx.drawImage(img, (w - bw) / 2, (h - bh) / 2, bw, bh); ctx.restore()
    const f = fitLayout(sw, sh, w, h)
    ctx.drawImage(img, f.x, f.y, f.w, f.h)
  } else {
    ctx.drawImage(img, 0, 0, w, h)
  }
  const cap = spec?.maxBytes || 0
  let q = 0.92, blob = await toBlob(canvas, 'image/jpeg', q)
  while (blob && cap && blob.size > cap && q > 0.5) { q = Math.round((q - 0.08) * 100) / 100; blob = await toBlob(canvas, 'image/jpeg', q) }
  if (!blob) throw new Error('The picture could not be made in this browser.')
  return { blob, width: w, height: h, bytes: blob.size, quality: q, filename: imageFilename(ev, spec) }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}
