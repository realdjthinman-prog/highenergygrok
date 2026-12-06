// Slides for the admin share download (ZIP) and the mock preview. The backend composes the real ones (contract §6:
// feed 1080x1350, story 1080x1920, whole flyer letterboxed on a blur of itself, scale <= 1, nothing drawn on top).
// When POST /api/social/preview gave us public R2 URLs we download those (never /api/social/slide, which needs a token).
// Otherwise we compose the same thing in a canvas here.
import { flyerSrc } from './flyer.js'
import { slugTitle, triggerDownload } from './shareFlyer.js'
import { zipStore } from './zip.js'
import { publicSlideUrl } from './adminShareErrors.js'

export const SLIDE = { feed: { w: 1080, h: 1350 }, story: { w: 1080, h: 1920 } }

// Whole flyer inside the slide, centred, never cropped, never enlarged past its own pixels.
export function slideLayout(srcW, srcH, size = 'feed') {
  const { w: W, h: H } = SLIDE[size]
  const s = Math.min(W / srcW, H / srcH, 1)
  const w = Math.round(srcW * s), h = Math.round(srcH * s)
  return { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h, scale: s }
}

async function bitmapFrom(url) {
  const res = await fetch(url, { mode: 'cors' })
  if (!res.ok) throw new Error(`flyer ${res.status}`)
  return createImageBitmap(await res.blob())
}

export async function composeSlide(flyerUrl, size = 'feed') {
  const bmp = await bitmapFrom(flyerSrc(flyerUrl, { w: 1280 }))
  try {
    const { w: W, h: H } = SLIDE[size]
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const ctx = c.getContext('2d')
    const tiny = document.createElement('canvas'); tiny.width = 24; tiny.height = Math.round(24 * H / W)
    const t = tiny.getContext('2d'); const cover = Math.max(tiny.width / bmp.width, tiny.height / bmp.height)
    t.drawImage(bmp, (tiny.width - bmp.width * cover) / 2, (tiny.height - bmp.height * cover) / 2, bmp.width * cover, bmp.height * cover)
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(tiny, 0, 0, W, H)
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(0, 0, W, H)
    const L = slideLayout(bmp.width, bmp.height, size)
    ctx.drawImage(bmp, L.x, L.y, L.w, L.h)
    return await new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('toBlob'))), 'image/jpeg', 0.92))
  } finally { bmp.close?.() }
}

// items: [{ event: card, slideUrl?: string }] in post order. Resolves the number of images written.
export async function downloadSetZip(items, caption, { name = 'high-energy-set', size = 'feed', onProgress } = {}) {
  const files = []
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    onProgress?.(i, items.length)
    let blob
    const url = publicSlideUrl(it.slideUrl)
    if (url) { const r = await fetch(url); if (!r.ok) throw new Error(`slide ${r.status}`); blob = await r.blob() }
    else blob = await composeSlide(it.event.flyer_url, size)
    files.push({ name: `${String(i + 1).padStart(2, '0')}-${slugTitle(it.event)}.jpg`, data: new Uint8Array(await blob.arrayBuffer()) })
  }
  files.push({ name: 'caption.txt', data: caption || '' })
  triggerDownload(new Blob([zipStore(files)], { type: 'application/zip' }), `${name}.zip`)
  return items.length
}
