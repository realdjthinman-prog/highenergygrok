// "Share to Instagram Story": a 1080x1920 image made in the browser (canvas) - a blurred copy of the flyer as the
// background, the WHOLE flyer centred on top (never cropped, never enlarged past its own size), then the event title,
// date, venue and the site address. Instagram has no web deep link for stickers, so on phones we hand the picture to the
// share sheet (pick Instagram -> Story) and copy the event link so it can be pasted into a link sticker. Elsewhere the
// picture downloads.
import { flyerSrc } from './flyer.js'
import { eventTitle, calmTitle } from './text.js'
import { cardDateLine } from './eventTime.js'
import { buildEventShare } from './eventShare.js'
import { triggerDownload, supportsFileShare, slugTitle } from './shareFlyer.js'

export const STORY_W = 1080
export const STORY_H = 1920
const BOX = { x: 80, y: 170, w: 920, h: 1180 } // where the flyer goes (the safe area between the top and bottom UI of a Story)

// Where the flyer is drawn: fit inside BOX, centred, scale capped at 1 so a small flyer is not blown up.
export function storyLayout(srcW, srcH) {
  const s = Math.min(BOX.w / srcW, BOX.h / srcH, 1)
  const w = Math.round(srcW * s), h = Math.round(srcH * s)
  return { x: Math.round(BOX.x + (BOX.w - w) / 2), y: Math.round(BOX.y + (BOX.h - h) / 2), w, h, scale: s }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// Wrap `text` into at most `max` lines that fit `width`; the last line gets an ellipsis if cut.
export function wrapLines(measure, text, width, max) {
  const words = String(text || '').split(/\s+/).filter(Boolean)
  const lines = []
  let line = ''
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i]
    if (measure(next) <= width || !line) { line = next; continue }
    lines.push(line)
    line = words[i]
    if (lines.length === max - 1) { line = words.slice(i).join(' '); break }
  }
  if (line) lines.push(line)
  if (lines.length > max) lines.length = max
  let last = lines[lines.length - 1]
  if (last && measure(last) > width) {
    while (last.length > 1 && measure(last + '…') > width) last = last.slice(0, -1)
    lines[lines.length - 1] = last.trimEnd() + '…'
  }
  return lines
}

// Draw the whole story onto `canvas` (injectable for tests). `bitmap` has width/height and is drawable.
export function drawStory(canvas, bitmap, info, deps = {}) {
  const doc = deps.document || document
  canvas.width = STORY_W
  canvas.height = STORY_H
  const ctx = canvas.getContext('2d')
  const FONT = '"Outfit Variable", Outfit, "Inter Variable", system-ui, sans-serif'

  // Background: shrink to a few pixels, then stretch over the whole canvas with smoothing = a strong blur on every
  // browser (ctx.filter is missing on older iOS Safari), darkened so the text stays readable.
  const tiny = doc.createElement('canvas')
  const tw = 24, th = Math.round(24 * STORY_H / STORY_W)
  tiny.width = tw; tiny.height = th
  const tctx = tiny.getContext('2d')
  const cover = Math.max(tw / bitmap.width, th / bitmap.height)
  tctx.drawImage(bitmap, (tw - bitmap.width * cover) / 2, (th - bitmap.height * cover) / 2, bitmap.width * cover, bitmap.height * cover)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(tiny, 0, 0, STORY_W, STORY_H)
  ctx.fillStyle = 'rgba(0,0,0,0.55)'
  ctx.fillRect(0, 0, STORY_W, STORY_H)

  // The whole flyer, centred, rounded, with a soft shadow.
  const L = storyLayout(bitmap.width, bitmap.height)
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.6)'
  ctx.shadowBlur = 60
  ctx.shadowOffsetY = 20
  ctx.fillStyle = '#000'
  roundRect(ctx, L.x, L.y, L.w, L.h, 36)
  ctx.fill()
  ctx.restore()
  ctx.save()
  roundRect(ctx, L.x, L.y, L.w, L.h, 36)
  ctx.clip()
  ctx.drawImage(bitmap, L.x, L.y, L.w, L.h)
  ctx.restore()

  // Text under the flyer.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  let y = BOX.y + BOX.h + 120
  ctx.fillStyle = '#ffffff'
  ctx.font = `700 68px ${FONT}`
  const lines = wrapLines((t) => ctx.measureText(t).width, String(info.title || '').toUpperCase(), 920, 2)
  for (const ln of lines) { ctx.fillText(ln, STORY_W / 2, y); y += 78 }
  y += 14
  ctx.font = `700 44px ${FONT}`
  ctx.fillStyle = '#ecae13'
  if (info.when) { ctx.fillText(info.when.toUpperCase(), STORY_W / 2, y); y += 58 }
  ctx.font = `500 38px ${FONT}`
  ctx.fillStyle = 'rgba(255,255,255,0.88)'
  if (info.venue) { ctx.fillText(wrapLines((t) => ctx.measureText(t).width, info.venue, 920, 1)[0], STORY_W / 2, y); y += 52 }
  ctx.font = `600 32px ${FONT}`
  ctx.fillStyle = 'rgba(255,255,255,0.62)'
  if (info.site) ctx.fillText(info.site, STORY_W / 2, STORY_H - 150)
  return L
}

export function storyInfo(ev, now = new Date(), host = typeof location !== 'undefined' ? location.host : '') {
  const venue = ev.venue ? calmTitle(ev.venue) : ''
  return { title: eventTitle(ev), when: cardDateLine(ev, now), venue: [venue, ev.city].filter(Boolean).join(' · '), site: host ? `Details & tickets · ${host}` : '' }
}

async function loadBitmap(ev, deps) {
  const src = flyerSrc(ev.flyer_url, { w: 1280 })
  if (!src) throw new Error('no flyer')
  const res = await (deps.fetch || fetch)(src, { mode: 'cors' })
  if (!res.ok) throw new Error(String(res.status))
  return (deps.createImageBitmap || createImageBitmap)(await res.blob())
}

// -> Blob (JPEG, 1080x1920)
export async function makeStoryBlob(ev, now = new Date(), deps = {}) {
  const bitmap = await loadBitmap(ev, deps)
  try {
    try { await (deps.document || document).fonts?.load('700 68px "Outfit Variable"') } catch { /* system font fallback */ }
    const canvas = (deps.document || document).createElement('canvas')
    drawStory(canvas, bitmap, storyInfo(ev, now), deps)
    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', 0.92))
  } finally { bitmap.close?.() }
}

// Resolves 'shared' | 'downloaded' | 'cancelled' | 'failed'. `copy(text)` is called with the event link on phones.
export async function shareStory(ev, { now = new Date(), copy, deps = {} } = {}) {
  try {
    const blob = await makeStoryBlob(ev, now, deps)
    const file = new File([blob], `${slugTitle(ev)}-story.jpg`, { type: 'image/jpeg' })
    if (supportsFileShare(file)) {
      try { await copy?.(buildEventShare(ev, now).url) } catch { /* optional */ }
      try { await navigator.share({ files: [file], title: eventTitle(ev) }); return 'shared' } catch (e) { if (e?.name === 'AbortError') return 'cancelled' }
    }
    triggerDownload(blob, file.name)
    return 'downloaded'
  } catch (e) {
    return e?.name === 'AbortError' ? 'cancelled' : 'failed'
  }
}
