// "Share to Instagram Story": a 1080x1920 image made in the browser (canvas) - a blurred copy of the flyer as the
// background, the WHOLE flyer centred on top (never cropped, never enlarged past its own size), then the event title,
// date, venue and the site address. Instagram has no web deep link for stickers, so on phones we hand the picture to the
// share sheet (pick Instagram -> Story) and copy the event link so it can be pasted into a link sticker. Elsewhere the
// picture downloads.
import { flyerSrc } from './flyer.js'
import { eventTitle, calmTitle } from './text.js'
import { cardDateLine } from './eventTime.js'
import { eventLink, eventLinkLabel } from './shareSource.js'
import { makeAttribution } from './shareAttribution.js'
import { triggerDownload, supportsFileShare, slugTitle } from './shareFlyer.js'

export const STORY_W = 1080
export const STORY_H = 1920
const BOX = { x: 80, y: 390, w: 920, h: 830 } // where the flyer goes (the safe area between the top and bottom UI of a Story)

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

// Instagram's own UI covers roughly the top 250 px and the bottom 250 px of a 1080x1920 Story, so the brand sits just
// below the top zone and the text + link end above the bottom zone.
const BRAND_Y = 312 // centre of the wordmark
const LINK_Y = 1656 // baseline of the short link
const TEXT_TOP = BOX.y + BOX.h + 92

// Draw the whole story onto `canvas` (injectable for tests). `bitmap` has width/height and is drawable, or null for an
// event with no usable flyer (a plain branded background then). `logo` is the High Energy wordmark (optional).
export function drawStory(canvas, bitmap, info, deps = {}) {
  const doc = deps.document || document
  canvas.width = STORY_W
  canvas.height = STORY_H
  const ctx = canvas.getContext('2d')
  const FONT = '"Outfit Variable", Outfit, "Inter Variable", system-ui, sans-serif'

  if (bitmap) {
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
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, STORY_H)
    g.addColorStop(0, '#2a2109'); g.addColorStop(0.5, '#0d0a05'); g.addColorStop(1, '#080808')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, STORY_W, STORY_H)
  }

  // The whole flyer, centred, rounded, with a soft shadow.
  const L = bitmap ? storyLayout(bitmap.width, bitmap.height) : null
  if (bitmap) {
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
  }

  // Text under the flyer: title, date (gold), venue.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const measure = (t) => ctx.measureText(t).width
  ctx.font = `700 68px ${FONT}`
  const lines = wrapLines(measure, String(info.title || '').toUpperCase(), 920, 2)
  // With no flyer the title block is centred in the flyer area instead.
  let y = bitmap ? TEXT_TOP : Math.round(BOX.y + BOX.h / 2)
  ctx.fillStyle = '#ffffff'
  for (const ln of lines) { ctx.fillText(ln, STORY_W / 2, y); y += 78 }
  y += 14
  ctx.font = `700 44px ${FONT}`
  ctx.fillStyle = '#ecae13'
  if (info.when) { ctx.fillText(wrapLines(measure, info.when.toUpperCase(), 920, 1)[0], STORY_W / 2, y); y += 58 }
  ctx.font = `500 38px ${FONT}`
  ctx.fillStyle = 'rgba(255,255,255,0.88)'
  if (info.venue) { ctx.fillText(wrapLines(measure, info.venue, 920, 1)[0], STORY_W / 2, y); y += 52 }

  // Brand (top): the wordmark, or the name in gold if the logo could not be loaded.
  const logo = deps.logo
  if (logo && logo.width && logo.height) {
    const lw = 380, lh = Math.round(lw * logo.height / logo.width)
    ctx.drawImage(logo, Math.round((STORY_W - lw) / 2), Math.round(BRAND_Y - lh / 2), lw, lh)
  } else {
    ctx.font = `800 52px ${FONT}`
    ctx.fillStyle = '#ecae13'
    ctx.fillText('HIGH ENERGY', STORY_W / 2, BRAND_Y + 18)
  }

  // The short link to the event.
  // Right under the details, but never lower than LINK_Y (above Instagram's bottom UI). Shrinks a little so a full
  // uuid link fits on one line; only a freakishly long id gets an ellipsis.
  if (info.link) {
    let size = 36
    ctx.font = `600 ${size}px ${FONT}`
    while (size > 24 && measure(info.link) > 960) { size -= 1; ctx.font = `600 ${size}px ${FONT}` }
    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    ctx.fillText(wrapLines(measure, info.link, 960, 1)[0], STORY_W / 2, Math.min(y + 36, LINK_Y))
  }
  return L
}

export function storyInfo(ev, now = new Date()) {
  const venue = ev.venue ? calmTitle(ev.venue) : ''
  return {
    title: eventTitle(ev),
    when: cardDateLine(ev, now),
    venue: [venue, ev.city].filter(Boolean).join(' · '),
    link: ev.id ? eventLinkLabel(ev.id) : 'highenergy.app',
  }
}

// Fetch an image same-origin-safely into a bitmap the canvas may read back (never tainted). Everything we host goes
// through our own /api/flyer proxy (flyerSrc), so it is same-origin. A flyer on some other host is tried with CORS; if that
// host does not allow it, this resolves null and the Story is drawn without the flyer instead of failing.
async function fetchBitmap(src, deps) {
  if (!src) return null
  const f = deps.fetch || fetch
  const make = deps.createImageBitmap || (typeof createImageBitmap === 'function' ? createImageBitmap : null)
  try {
    const res = await f(src, { mode: 'cors', credentials: 'omit' })
    if (!res.ok) return null
    const blob = await res.blob()
    if (!/^image\//i.test(blob.type || 'image/')) return null
    if (make) return await make(blob)
    // Older Safari: <img> from a blob: URL is same-origin.
    return await new Promise((resolve) => {
      const img = new Image()
      const url = URL.createObjectURL(blob)
      img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null) }
      img.src = url
    })
  } catch {
    return null
  }
}

export const BRAND_LOGO = '/logo-wordmark.png'

// -> { blob, hasFlyer }. Never throws for a missing / blocked flyer: the Story is then a branded text card.
export async function makeStoryBlob(ev, now = new Date(), deps = {}) {
  const doc = deps.document || document
  const flyer = ev?.flyer_url ? flyerSrc(ev.flyer_url, { w: 1280 }) : ''
  const [bitmap, logo] = await Promise.all([fetchBitmap(flyer, deps), deps.logo !== undefined ? deps.logo : fetchBitmap(BRAND_LOGO, deps)])
  try {
    try { await doc.fonts?.load('700 68px "Outfit Variable"') } catch { /* system font fallback */ }
    const canvas = doc.createElement('canvas')
    drawStory(canvas, bitmap, storyInfo(ev, now), { ...deps, document: doc, logo })
    const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', 0.92))
    return Object.assign(blob, { hasFlyer: !!bitmap })
  } finally { bitmap?.close?.() }
}

export function storyFile(blob, ev, deps = {}) {
  const FileImpl = deps.File || File
  return new FileImpl([blob], `${slugTitle(ev)}-story.jpg`, { type: 'image/jpeg' })
}

// The link for the Instagram link sticker: the event's short link, tagged utm_source=instagram&utm_medium=story (+ the sharer's ref).
export const storyStickerLink = (ev, ref = '') => eventLink(ev.id, makeAttribution('instagram', ev, ref))

// Can this browser hand an image file to the phone's share sheet (where Instagram appears)?
export function canShareStoryFile(deps = {}) {
  try { return supportsFileShare(storyFile(new Blob(['x'], { type: 'image/jpeg' }), { title: 'story' }, deps)) } catch { return false }
}

// Hand the finished Story picture to the share sheet. Call straight from a tap (the picture is made beforehand), because
// iOS only opens the share sheet while a tap is still "fresh".
// Resolves 'shared' | 'cancelled' | 'unsupported' | 'failed'.
export async function shareStoryFile(file, ev, deps = {}) {
  const nav = deps.navigator || navigator
  if (!supportsFileShare(file)) return 'unsupported'
  try {
    await nav.share({ files: [file], title: eventTitle(ev) })
    return 'shared'
  } catch (e) {
    return e?.name === 'AbortError' ? 'cancelled' : 'failed'
  }
}

export function downloadStory(blob, ev, deps = {}) {
  triggerDownload(blob, storyFile(blob, ev, deps).name, deps)
}
