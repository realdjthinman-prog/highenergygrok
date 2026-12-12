// Custom media on concept flyers (round 10; user: "add in an ability to add in custom media, dj logos, pictures vs their name in text
// only"). Each entertainer (and the venue) can be shown as its text name, a logo or a photo; the admin can also use their own photo or
// texture as the background instead of Grok art. Everything runs locally with sharp (free, no services):
//   - inputs are data URIs (uploads) or https URLs of saved media on our own hosts; SVG is sanitised and rasterised, never embedded raw
//   - logos: transparency kept; an opaque logo on a flat background is knocked out (corner colour -> alpha), else it goes on a plate;
//     transparent margins trimmed; placed in template slots and composited AFTER the flyer is rasterised, so the treatment is chosen
//     from the actual pixels under the slot (as-is + soft shadow, white / black knockout for one-colour logos, or a subtle plate)
//   - photos: attention-based crop (sharp's saliency strategy keeps faces / the subject in frame), graded for the concept's medium
//     (duotone in the palette for riso / neon / painterly, split tone for cinematic, warm grain for film ...) + vignette + grain, and
//     framed by the template (polaroid + tape, rim + shadow, glow ring ...). No background removal: there is no free local cutout model
//     small enough for a Vercel function, so photos are framed instead of cut out.
//   - names: a logo or photo never replaces the printed name unless the admin says the logo shows the name; then the name is kept as
//     alt text on the layout item and proofCheck() accepts it (see lineupNamed in flyerConcept.js).
import sharp from 'sharp'
import { grain } from './flyerOverlay.js'

export const MEDIA_MODES = ['text', 'logo', 'photo']
export const MEDIA_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' }
export const MAX_MEDIA_BYTES = 3 * 1024 * 1024        // one decoded upload
export const MAX_MEDIA_TOTAL = 4 * 1024 * 1024        // all uploads in one request (Vercel's body limit is 4.5 MB)
export const LOGO_MIN_H = (H) => Math.max(56, Math.round(H * 0.042))   // smallest legible logo height on the canvas

export class MediaError extends Error { constructor(code, message) { super(message); this.code = code } }

/** 'data:image/png;base64,...' -> { mime, buf } (null when not an allowed image data URI). */
export function decodeDataUri(s) {
  const m = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(s || ''))
  if (!m) return null
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64')
  return buf.byteLength ? { mime: m[1], buf } : null
}

/** Removes everything in an SVG that could run code or load something external. -> sanitised text or null. */
export function sanitizeSvg(text) {
  let s = String(text || '')
  if (s.length > 400_000 || !/<svg[\s>]/i.test(s)) return null
  s = s.slice(s.search(/<svg[\s>]/i))   // nothing before the root (xml decl, DOCTYPE with an entity subset, stylesheets)
  s = s.replace(/<!DOCTYPE[^\[>]*(\[[\s\S]*?\])?\s*>/gi, '').replace(/<!ENTITY[\s\S]*?>/gi, '').replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, '')
  s = s.replace(/<(script|foreignObject|iframe|object|embed|audio|video|handler|listener)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<(script|foreignObject|iframe|object|embed|audio|video|handler|listener)\b[^>]*\/?>/gi, '')
  s = s.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  // href / xlink:href / src: only same-document fragments or inline raster images
  s = s.replace(/\s+(xlink:href|href|src)\s*=\s*("([^"]*)"|'([^']*)')/gi, (all, attr, q, a, b) => { const v = (a ?? b ?? '').trim(); return /^#[\w.-]+$/.test(v) || /^data:image\/(png|jpeg|webp|gif);base64,/i.test(v) ? all : '' })
  // CSS: no @import, no url() other than #fragments
  s = s.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!#)[^)]*\1\s*\)/gi, 'none')
  if (/javascript:|<script/i.test(s)) return null
  return s
}

/** Any accepted input -> PNG (alpha kept) no larger than maxSide. */
export async function toRaster({ mime, buf }, maxSide = 1400) {
  if (buf.byteLength > MAX_MEDIA_BYTES) throw new MediaError('media_too_large', 'That image is larger than 3 MB')
  let input = buf, opts = { failOn: 'none' }
  if (mime === 'image/svg+xml') {
    const clean = sanitizeSvg(buf.toString('utf8'))
    if (!clean) throw new MediaError('media_bad_svg', 'That SVG could not be used (it must be a plain vector logo)')
    input = Buffer.from(clean); opts = { density: 288 }
  }
  try {
    const out = await sharp(input, opts).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: mime !== 'image/svg+xml' }).png().toBuffer()
    const meta = await sharp(out).metadata()
    if (!meta.width || !meta.height || meta.width < 16 || meta.height < 16) throw new Error('tiny')
    return out
  } catch (e) { if (e instanceof MediaError) throw e; throw new MediaError('media_unreadable', 'That file is not a readable image') }
}

const lumOf = (r, g, b) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
export const contrastL = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

/** Logo prep: knock out a flat background, trim, and measure. -> { png, w, h, plate, knocked, lum, mono } */
export async function prepLogo(png) {
  const { data, info } = await sharp(png).ensureAlpha().resize({ width: 1000, height: 1000, fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h } = info, n = w * h
  let clear = 0; for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 24) clear++
  let knocked = false, plate = false
  if (clear / n < 0.02) {
    // opaque: sample the four corners; a flat, shared corner colour is the background -> make it transparent (soft edge)
    const s = Math.max(2, Math.round(Math.min(w, h) * 0.04)), corners = [[0, 0], [w - s, 0], [0, h - s], [w - s, h - s]]
    const avg = corners.map(([x0, y0]) => { const c = [0, 0, 0], v = []; for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) { const i = (y * w + x) * 4; c[0] += data[i]; c[1] += data[i + 1]; c[2] += data[i + 2]; v.push(data[i] + data[i + 1] + data[i + 2]) } const k = s * s; const m = v.reduce((a, b) => a + b, 0) / k; return { c: c.map(x => x / k), sd: Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / k) / 3 } })
    // at least 3 of the 4 corners must share a flat colour (one corner may carry a watermark / credit)
    const near = (p, q) => Math.hypot(p.c[0] - q.c[0], p.c[1] - q.c[1], p.c[2] - q.c[2]) < 30
    const agree = avg.map(p => avg.filter(q => near(p, q) && q.sd < 10))
    const best = agree.reduce((m, g) => (g.length > m.length ? g : m), [])
    const bg = best.length ? [0, 1, 2].map(j => best.reduce((t, q) => t + q.c[j], 0) / best.length) : [0, 0, 0]
    if (best.length >= 3) {
      let gone = 0
      for (let i = 0; i < n; i++) { const d = Math.hypot(data[i * 4] - bg[0], data[i * 4 + 1] - bg[1], data[i * 4 + 2] - bg[2]); const a = d < 40 ? 0 : d > 80 ? 255 : Math.round((d - 40) / 40 * 255); data[i * 4 + 3] = Math.min(data[i * 4 + 3], a); if (a === 0) gone++ }
      knocked = gone / n > 0.12 && gone / n < 0.97
      if (!knocked) { for (let i = 0; i < n; i++) data[i * 4 + 3] = 255; plate = true }
    } else plate = true
  }
  // trim to the visible pixels
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (x1 < 0) throw new MediaError('media_empty', 'That logo looks empty (fully transparent)')
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1
  // colour stats of the visible pixels
  let L = 0, k = 0, chroma = 0; const hist = new Array(16).fill(0)
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = (y * w + x) * 4; if (data[i + 3] < 128) continue; const l = lumOf(data[i], data[i + 1], data[i + 2]); L += l; hist[Math.min(15, Math.floor(l * 16))]++; chroma += (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2])) / 255; k++ }
  const out = await sharp(data, { raw: { width: w, height: h, channels: 4 } }).extract({ left: x0, top: y0, width: cw, height: ch }).png().toBuffer()
  return { png: out, w: cw, h: ch, plate, knocked, lum: k ? L / k : 0.5, hist: hist.map(v => (k ? v / k : 0)), mono: k ? chroma / k < 0.12 : true }
}

/** Mean relative luminance + spread of the rendered pixels inside box ({ data, info } = raw RGBA of the flyer). */
export function measureRegion({ data, info }, box) {
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y)), x1 = Math.min(info.width, Math.ceil(box.x + box.w)), y1 = Math.min(info.height, Math.ceil(box.y + box.h))
  let s = 0, s2 = 0, k = 0; const ch = info.channels
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const i = (y * info.width + x) * ch; const l = lumOf(data[i], data[i + 1], data[i + 2]); s += l; s2 += l * l; k++ }
  const m = k ? s / k : 0.5
  return { lum: m, sd: k ? Math.sqrt(Math.max(0, s2 / k - m * m)) : 0 }
}

/**
 * How a logo sits on the pixels under its slot. Multi-colour logos are judged by the SHARE of their pixels that stand out
 * (>= 3:1) against the measured background, not their average (a gold + black logo averages "mid grey" but reads fine on black).
 * -> { mode: 'as-is' | 'white' | 'black' | 'plate', plate?, ratio, legible }
 */
export const legibleShare = (logo, bgLum) => (logo.hist || []).reduce((t, v, b) => t + (contrastL((b + 0.5) / 16, bgLum) >= 3 ? v : 0), 0) || (contrastL(logo.lum, bgLum) >= 3 ? 1 : 0)
export function logoTreatment(logo, region) {
  const busy = region.sd > 0.2
  const ratio = contrastL(logo.lum, region.lum), share = legibleShare(logo, region.lum)
  const onLight = legibleShare(logo, 0.86), onDark = legibleShare(logo, 0.004)
  const plateFor = () => (onLight >= onDark ? { fill: '#F6F1E7', op: 0.92 } : { fill: '#0E0B10', op: 0.85 })
  if (logo.plate) return { mode: 'plate', plate: plateFor(), ratio, legible: share }
  if (!busy && share >= 0.6) return { mode: 'as-is', ratio, legible: share }
  if (logo.mono && !busy) return region.lum < 0.4 ? { mode: 'white', ratio: contrastL(1, region.lum), legible: 1 } : { mode: 'black', ratio: contrastL(0, region.lum), legible: 1 }
  return { mode: 'plate', plate: plateFor(), ratio, legible: share }
}

/** The logo fitted into w x h with its treatment (knockout recolour, soft shadow, plate). -> PNG exactly w x h */
export async function renderLogo(prep, treat, w, h) {
  w = Math.round(w); h = Math.round(h)
  const pad = treat.mode === 'plate' ? Math.round(Math.min(w, h) * 0.14) : Math.round(Math.min(w, h) * 0.06)
  let logo = await sharp(prep.png).resize({ width: w - pad * 2, height: h - pad * 2, fit: 'inside' }).png().toBuffer()
  const m = await sharp(logo).metadata()
  if (treat.mode === 'white' || treat.mode === 'black') {
    const alpha = await sharp(logo).ensureAlpha().extractChannel(3).toBuffer()
    const v = treat.mode === 'white' ? 255 : 14
    logo = await sharp({ create: { width: m.width, height: m.height, channels: 3, background: { r: v, g: v, b: v } } }).joinChannel(alpha).png().toBuffer()
  }
  const left = Math.round((w - m.width) / 2), top = Math.round((h - m.height) / 2), layers = []
  if (treat.mode === 'plate') {
    const px = Math.max(0, left - pad), py = Math.max(0, top - pad), pw = Math.min(w, m.width + pad * 2), ph = Math.min(h, m.height + pad * 2)
    layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="${Math.round(Math.min(pw, ph) * 0.16)}" fill="${treat.plate.fill}" fill-opacity="${treat.plate.op}"/></svg>`), left: 0, top: 0 })
  } else {
    // soft shadow from the logo's own alpha (lifts it off busy art without a box)
    const alpha = await sharp(logo).ensureAlpha().extractChannel(3).toBuffer()
    const sh = await sharp({ create: { width: m.width, height: m.height, channels: 3, background: treat.mode === 'black' ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 } } }).joinChannel(alpha).png().toBuffer()
    const blurred = await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: sh, left, top: Math.min(h - m.height, top + 3) }]).blur(Math.max(1.5, Math.min(w, h) * 0.035)).png().toBuffer()
    layers.push({ input: await sharp(blurred).ensureAlpha(treat.mode === 'black' ? 0.5 : 0.65).png().toBuffer(), left: 0, top: 0 })
  }
  layers.push({ input: logo, left, top })
  return sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer()
}

const hexRgb = (h) => { const n = parseInt(String(h).replace('#', ''), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255] }
/** Grayscale -> two colours (shadow ink -> highlight) as a 256-step lookup. */
async function duotone(buf, dark, light, w, h) {
  const { data } = await sharp(buf).resize(w, h).grayscale().raw().toBuffer({ resolveWithObject: true })
  const a = hexRgb(dark), b = hexRgb(light), out = Buffer.alloc(w * h * 3)
  for (let i = 0; i < w * h; i++) { const t = data[i] / 255; out[i * 3] = a[0] + (b[0] - a[0]) * t; out[i * 3 + 1] = a[1] + (b[1] - a[1]) * t; out[i * 3 + 2] = a[2] + (b[2] - a[2]) * t }
  return sharp(out, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()
}
const vignetteSvg = (w, h, op) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><radialGradient id="v" cx="0.5" cy="0.45" r="0.72"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${op}"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#v)"/></svg>`)
const tintSvg = (w, h, col, op) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${col}" fill-opacity="${op}"/></svg>`)

/**
 * Grades a picture for a medium (photos in slots and custom backgrounds). palette: { dark, light, accent } hexes.
 * -> PNG exactly w x h, cropped around the subject (attention strategy) unless crop: false.
 */
export async function gradeForMedium(buf, { w, h, medium = 'photo', palette = {}, seed = 7, vignette = 0.35 } = {}) {
  w = Math.round(w); h = Math.round(h)
  const cropped = await sharp(buf).rotate().resize(w, h, { fit: 'cover', position: sharp.strategy.attention }).png().toBuffer()
  const dark = palette.dark || '#160A12', light = palette.light || '#F6EAD0', accent = palette.accent || '#D7263D'
  let img, layers = []
  if (medium === 'riso') img = await duotone(cropped, dark, light, w, h)
  else if (medium === 'neon') img = await duotone(cropped, '#12061C', accent, w, h)
  else if (medium === 'painterly') { img = await sharp(await duotone(cropped, dark, light, w, h)).blur(0.8).modulate({ saturation: 1.1 }).png().toBuffer(); layers.push({ input: await sharp(cropped).modulate({ saturation: 1.2 }).ensureAlpha(0.45).png().toBuffer(), blend: 'soft-light' }) }
  else if (medium === 'cinematic') { img = await sharp(cropped).modulate({ saturation: 0.8 }).linear(1.12, -14).png().toBuffer(); layers.push({ input: tintSvg(w, h, '#0E5E66', 0.22), blend: 'soft-light' }, { input: tintSvg(w, h, '#FF9A4D', 0.12), blend: 'overlay' }) }
  else if (medium === 'film') { img = await sharp(cropped).modulate({ saturation: 0.92, brightness: 1.04 }).linear(1.06, -6).png().toBuffer(); layers.push({ input: tintSvg(w, h, '#FFB070', 0.18), blend: 'soft-light' }) }
  else if (medium === 'collage') img = await sharp(cropped).modulate({ saturation: 1.05 }).linear(1.1, -10).png().toBuffer()
  else img = await sharp(cropped).modulate({ saturation: 1.04 }).linear(1.05, -5).png().toBuffer()   // photo, tablescape, render3d
  if (vignette > 0) layers.push({ input: vignetteSvg(w, h, vignette), blend: 'multiply' })
  layers.push({ input: await grain(w, h, seed), blend: 'overlay' })
  return sharp(img).composite(layers).png().toBuffer()
}

/** A custom background (the admin's own photo / texture) graded for the medium; very bright pictures are toned down for the type. */
export async function customBackground(buf, { w = 1080, h = 1350, medium = 'photo', palette = {}, seed = 7 } = {}) {
  let img = await gradeForMedium(buf, { w, h, medium: medium === 'riso' ? 'photo' : medium, palette, seed, vignette: 0.45 })   // riso frames duotone the art themselves
  const st = await sharp(img).stats()
  const mean = (st.channels[0].mean * 0.2126 + st.channels[1].mean * 0.7152 + st.channels[2].mean * 0.0722) / 255
  if (mean > 0.5) img = await sharp(img).linear(0.5 / mean + 0.1, 0).png().toBuffer()
  return `data:image/jpeg;base64,${(await sharp(img).jpeg({ quality: 86 }).toBuffer()).toString('base64')}`
}

/** Saved media by URL: https on our own hosts only, manual redirects, size-capped. -> { mime, buf } */
export async function fetchMedia(url, { fetchImpl = fetch, allowHosts = [], timeoutMs = 8000 } = {}) {
  let u
  try { u = new URL(String(url || '').startsWith('/') ? `https://highenergy.app${url}` : String(url)) } catch { throw new MediaError('media_bad_url', 'That saved image address is not valid') }
  if (u.protocol !== 'https:' || !allowHosts.includes(u.hostname)) throw new MediaError('media_bad_url', 'Saved images must come from our own storage')
  const res = await fetchImpl(u.href, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new MediaError('media_fetch', `The saved image could not be loaded (HTTP ${res.status})`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.byteLength > MAX_MEDIA_BYTES) throw new MediaError('media_too_large', 'The saved image is larger than 3 MB')
  const type = String(res.headers?.get?.('content-type') || '').split(';')[0].trim()
  const mime = MEDIA_TYPES[type] ? type : /\.svg(\?|$)/i.test(u.pathname) ? 'image/svg+xml' : 'image/png'
  return { mime, buf }
}

/**
 * Request body -> validated media plan. lineup = the fact names (order matters). Accepts
 *   { lineup: [{ name, mode: 'text'|'logo'|'photo', data?: dataURI, url?: saved url, person_id?, save?: bool, named?: bool }],
 *     venue: { mode, data?, url?, save? }, background: { data?, url?, kind?: 'photo'|'texture' } }
 * -> { lineup: [...], venue, background, uploads (bytes) } or throws MediaError.
 */
export function parseMedia(raw, lineup = []) {
  if (raw == null) return null
  if (typeof raw !== 'object') throw new MediaError('validation', 'media must be an object')
  let total = 0
  const one = (m, allowModes) => {
    if (!m || typeof m !== 'object') return { mode: 'text' }
    const mode = allowModes.includes(m.mode) ? m.mode : 'text'
    if (mode === 'text') return { mode }
    let input = null
    if (m.data) { const d = decodeDataUri(m.data); if (!d) throw new MediaError('validation', 'Uploads must be PNG, JPEG, WebP or SVG images'); if (d.buf.byteLength > MAX_MEDIA_BYTES) throw new MediaError('media_too_large', 'One image is larger than 3 MB'); total += d.buf.byteLength; input = { kind: 'upload', ...d } }
    else if (typeof m.url === 'string' && m.url.length < 600) input = { kind: 'saved', url: m.url }
    if (!input) return { mode: 'text' }
    return { mode, input, save: m.save === true && input.kind === 'upload', named: m.named === true && mode === 'logo', person_id: /^[0-9a-f-]{36}$/i.test(m.person_id || '') ? String(m.person_id).toLowerCase() : null }
  }
  const byName = new Map((Array.isArray(raw.lineup) ? raw.lineup : []).filter(x => x && typeof x.name === 'string').map(x => [x.name.trim().toLowerCase(), x]))
  const out = {
    lineup: lineup.map(name => ({ name, ...one(byName.get(String(name).toLowerCase()), MEDIA_MODES) })),
    venue: one(raw.venue, MEDIA_MODES),
    background: raw.background && (raw.background.data || raw.background.url) ? { ...one({ ...raw.background, mode: 'photo' }, ['photo']), kind: raw.background.kind === 'texture' ? 'texture' : 'photo' } : null,
  }
  if (out.venue.mode !== 'text' && /^[0-9a-f-]{36}$/i.test(raw.venue?.venue_id || '')) out.venue.venue_id = String(raw.venue.venue_id).toLowerCase()
  if (total > MAX_MEDIA_TOTAL) throw new MediaError('media_too_large', 'All uploads together must stay under 4 MB (they are shrunk in the browser first)')
  out.uploads = total
  out.any = out.lineup.some(x => x.mode !== 'text') || out.venue.mode !== 'text'
  return out
}

/** Loads + prepares every picture in a plan (logos prepped, photos rasterised). Failures fall back to the text name (never fail the flyer). */
export async function loadMedia(plan, { fetchImpl, allowHosts } = {}) {
  const warnings = []
  const load = async (m, label) => {
    if (!m || m.mode === 'text') return m
    try {
      const src = m.input.kind === 'upload' ? m.input : await fetchMedia(m.input.url, { fetchImpl, allowHosts })
      const png = await toRaster(src)
      return { ...m, png, logo: m.mode === 'logo' ? await prepLogo(png) : null }
    } catch (e) { warnings.push(`${label}: ${e instanceof MediaError ? e.message : 'could not be used'} (shown as text)`); return { ...m, mode: 'text', failed: true } }
  }
  const lineup = await Promise.all(plan.lineup.map(m => load(m, m.name)))
  const venue = await load(plan.venue, 'venue')
  let background = null
  if (plan.background) {
    try { const src = plan.background.input.kind === 'upload' ? plan.background.input : await fetchMedia(plan.background.input.url, { fetchImpl, allowHosts }); background = { ...plan.background, png: await toRaster(src, 2000) } } catch (e) { warnings.push(`background: ${e?.message || 'could not be used'} (AI / built-in art used instead)`) }
  }
  return { ...plan, lineup, venue, background, any: lineup.some(x => x.mode !== 'text') || venue?.mode !== 'text', warnings }
}

/**
 * Composites the media into a rendered flyer. slots: [{ kind: 'logo'|'photo', ref: { who: 'lineup', i } | { who: 'venue' }, box, frame }]
 * from buildSvg. Logos get their treatment from the measured pixels under the slot. -> { buf (png), report: [{ who, mode, treatment, ratio }] }
 */
export async function compositeMedia(basePng, slots, media, { medium = 'photo', palette = {}, seed = 7, W, H }) {
  if (!slots?.length) return { buf: basePng, report: [] }
  const raw = await sharp(basePng).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const layers = [], report = []
  for (const s of slots) {
    const m = s.ref.who === 'venue' ? media.venue : media.lineup[s.ref.i]
    if (!m || m.mode === 'text' || !m.png) continue
    const b = { x: Math.round(s.box.x), y: Math.round(s.box.y), w: Math.round(s.box.w), h: Math.round(s.box.h) }
    if (b.w < 8 || b.h < 8) continue
    if (s.kind === 'logo') {
      const region = measureRegion(raw, b)
      const t = logoTreatment(m.logo, region)
      layers.push({ input: await renderLogo(m.logo, t, b.w, b.h), left: b.x, top: b.y })
      report.push({ who: s.ref.who === 'venue' ? 'venue' : m.name, kind: 'logo', treatment: t.mode, legible: Math.round(t.legible * 100) / 100, under: Math.round(region.lum * 100) / 100, knocked: m.logo.knocked })
    } else {
      let ph = await gradeForMedium(m.png, { w: b.w, h: b.h, medium, palette, seed: seed + layers.length })
      if (s.frame === 'circle') ph = await sharp(ph).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${b.w}" height="${b.h}"><ellipse cx="${b.w / 2}" cy="${b.h / 2}" rx="${b.w / 2}" ry="${b.h / 2}" fill="#fff"/></svg>`), blend: 'dest-in' }]).png().toBuffer()
      if (s.rot) {   // the polaroid frame is tilted: tilt the photo with it around the same centre
        const r = await sharp(ph).rotate(s.rot, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(); const rm = await sharp(r).metadata()
        layers.push({ input: r, left: Math.round(b.x + b.w / 2 - rm.width / 2), top: Math.round(b.y + b.h / 2 - rm.height / 2) })
      } else layers.push({ input: ph, left: b.x, top: b.y })
      report.push({ who: s.ref.who === 'venue' ? 'venue' : m.name, kind: 'photo', treatment: `${medium} grade${s.frame ? ' + ' + s.frame : ''}` })
    }
  }
  const over = slots.filter(s => s.over).map(s => s.over).join('')
  if (over) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${over}</svg>`), left: 0, top: 0 })
  return { buf: await sharp(basePng).composite(layers).png().toBuffer(), report }
}
