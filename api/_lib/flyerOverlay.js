// Real-font text over AI art for admin idea flyers ("Real fonts" mode of /api/admin/ideas?action=flyer).
// The image model only paints the art (no letters); this lays out the idea's own words in bundled open-licensed fonts:
// title, date, venue, lineup. Nothing is invented: no prices, times, ticket tiers or slogans.
//
// Why paths and not SVG <text>: librsvg (sharp) only sees system fonts through fontconfig, which a serverless function does not
// have. opentype.js turns each glyph into an SVG path, so the exact bundled font is used everywhere and sharp just rasterises paths.
// Fonts (SIL Open Font License 1.1, license files next to them in ./fonts): Anton, Bebas Neue, Barlow Condensed, Archivo Black,
// Abril Fatface, DM Serif Display (+ Italic), Kaushan Script, and for concept flyers (flyerTemplates.js) Space Mono, Alfa Slab One,
// Bungee, Shrikhand, Pacifico, Bowlby One, Titan One, Lobster, Knewave, Staatliches, Rubik Mono One, Yeseva One, Righteous (Google Fonts).
import { readFileSync } from 'node:fs'
import opentype from 'opentype.js'
import sharp from 'sharp'

export const FONT_FILES = {
  anton: 'Anton-Regular.ttf', bebas: 'BebasNeue-Regular.ttf', barlowBold: 'BarlowCondensed-Bold.ttf', barlowSemi: 'BarlowCondensed-SemiBold.ttf',
  barlowMed: 'BarlowCondensed-Medium.ttf', archivo: 'ArchivoBlack-Regular.ttf', abril: 'AbrilFatface-Regular.ttf', dmserif: 'DMSerifDisplay-Regular.ttf',
  kaushan: 'KaushanScript-Regular.ttf',
  // concept flyers (round 7): display, script and mono faces, all SIL OFL 1.1 (licence files in ./fonts)
  spaceMono: 'SpaceMono-Regular.ttf', spaceMonoBold: 'SpaceMono-Bold.ttf', alfaSlab: 'AlfaSlabOne-Regular.ttf', bungee: 'Bungee-Regular.ttf',
  shrikhand: 'Shrikhand-Regular.ttf', pacifico: 'Pacifico-Regular.ttf', bowlby: 'BowlbyOne-Regular.ttf', titan: 'TitanOne-Regular.ttf',
  lobster: 'Lobster-Regular.ttf', knewave: 'Knewave-Regular.ttf', staatliches: 'Staatliches-Regular.ttf', rubikMono: 'RubikMonoOne-Regular.ttf',
  yeseva: 'YesevaOne-Regular.ttf', righteous: 'Righteous-Regular.ttf', dmserifItalic: 'DMSerifDisplay-Italic.ttf',
}
const fonts = new Map()
export function font(name) {
  if (!fonts.has(name)) {
    const file = FONT_FILES[name]
    if (!file) throw new Error(`unknown font ${name}`)
    const buf = readFileSync(new URL(`./fonts/${file}`, import.meta.url))
    const f = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
    // Some fonts (Space Mono) carry GSUB lookups opentype.js cannot apply; drop the substitutions (plain glyphs are what we want anyway).
    try { f.stringToGlyphs('Ab 1·–') } catch { f.stringToGlyphs = (t) => Array.from(String(t)).map(ch => f.charToGlyph(ch)) }
    fonts.set(name, f)
  }
  return fonts.get(name)
}

// Type systems, matched to the reference flyers' typography notes (flyer_styles.style.typography).
export const TYPE_SYSTEMS = {
  condensed: { headline: 'anton', sub: 'barlowBold', body: 'barlowSemi', label: 'barlowMed', accent: 'kaushan', upper: true, tracking: 0.01 },
  grotesk: { headline: 'archivo', sub: 'barlowBold', body: 'barlowSemi', label: 'barlowMed', accent: 'kaushan', upper: true, tracking: -0.01 },
  serif: { headline: 'abril', sub: 'dmserif', body: 'barlowSemi', label: 'barlowMed', accent: 'kaushan', upper: false, tracking: 0 },
  script: { headline: 'bebas', sub: 'barlowBold', body: 'barlowSemi', label: 'barlowMed', accent: 'kaushan', upper: true, tracking: 0.02, scriptLine: true },
}
export function typeCategory(typographyNotes) {
  const score = { condensed: 0, grotesk: 0, serif: 0, script: 0 }
  for (const raw of typographyNotes || []) {
    const t = String(raw || '').toLowerCase()
    if (/script|cursive|handwrit|brush|calligraph/.test(t)) score.script += 1
    if (/\bserif\b|didone|elegant|classic/.test(t) && !/sans[- ]?serif/.test(t)) score.serif += 1.2
    if (/condensed|narrow|tall|compressed|impact/.test(t)) score.condensed += 1.1
    if (/grotesk|geometric|rounded|wide|extended|heavy sans|sans/.test(t)) score.grotesk += 0.8
  }
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0]
  return best[1] > 0 ? best[0] : 'condensed'
}
// Where the words sit, from the references' layout type. The art prompt leaves that area calm (layoutSpaceText).
export function pickLayout(layouts) {
  const l = (layouts || [])[0]
  if (l === 'text_heavy') return 'center'
  if (l === 'centered_portrait') return 'bottom'
  if (l === 'split_panels') return 'left'
  return 'top'
}
export function layoutSpaceText(layout) {
  return {
    top: 'Keep the top 40% of the image calm and fairly plain (sky, wall, dark ceiling or flat colour) for a headline added later, and the bottom 25% darker and simple for event details; put the main subject in the middle band.',
    bottom: 'Keep the bottom 45% of the image darker and simple for a headline and details added later; put the main subject in the upper half.',
    center: 'Keep a wide calm band across the middle of the image for a large headline added later and the bottom 25% simple for details; use the edges for the scene.',
    left: 'Keep the left 55% of the image calm and plain for a column of text added later; put the main subject on the right side.',
  }[layout] || ''
}

const hexRgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255] }
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
export const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
const sat = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx ? (mx - mn) / mx : 0 }
const toHex = (c) => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
const INK_LIGHT = [246, 241, 231], INK_DARK = [20, 18, 16]

// Accent = the most saturated palette colour that still reads on the backdrop (contrast >= 3), else warm gold / off-white.
export function pickColors(palette, backdrop) {
  const ink = contrast(INK_LIGHT, backdrop) >= contrast(INK_DARK, backdrop) ? INK_LIGHT : INK_DARK
  const cands = (palette || []).map(hexRgb).filter(Boolean).filter(c => contrast(c, backdrop) >= 3 && sat(c) > 0.35)
  cands.sort((a, b) => sat(b) * contrast(b, backdrop) - sat(a) * contrast(a, backdrop))
  const gold = [255, 205, 60]
  const accent = cands[0] || (contrast(gold, backdrop) >= 3 ? gold : ink)
  return { ink: toHex(ink), accent: toHex(accent), inkRgb: ink, accentRgb: accent }
}

// ---- measuring and drawing text as paths
export function measure(f, text, size, tracking = 0) {
  const glyphs = f.stringToGlyphs(text); const scale = size / f.unitsPerEm
  let w = 0
  glyphs.forEach((g, i) => { w += (g.advanceWidth || 0) * scale; if (i < glyphs.length - 1) w += f.getKerningValue(g, glyphs[i + 1]) * scale + tracking * size })
  return w
}
export function textPath(f, text, x, y, size, tracking = 0) {
  const glyphs = f.stringToGlyphs(text); const scale = size / f.unitsPerEm
  let cx = x; const parts = []
  glyphs.forEach((g, i) => {
    parts.push(g.getPath(cx, y, size).toPathData(1))
    cx += (g.advanceWidth || 0) * scale
    if (i < glyphs.length - 1) cx += f.getKerningValue(g, glyphs[i + 1]) * scale + tracking * size
  })
  return parts.filter(Boolean).join('')
}
export const capHeight = (f) => (f.tables.os2?.sCapHeight || f.ascender * 0.7) / f.unitsPerEm

// Split words into n lines with the smallest widest line (n <= 4, few words: exhaustive is cheap).
export function balance(words, n, widthOf) {
  if (n <= 1 || words.length <= 1) return [words.join(' ')]
  let best = null
  const rec = (start, left, acc) => {
    if (left === 1) { const lines = [...acc, words.slice(start).join(' ')]; const m = Math.max(...lines.map(widthOf)); if (!best || m < best.m) best = { m, lines }; return }
    for (let i = start + 1; i <= words.length - left + 1 - 0; i++) { if (words.length - i < left - 1) break; rec(i, left - 1, [...acc, words.slice(start, i).join(' ')]) }
  }
  rec(0, Math.min(n, words.length), [])
  return best ? best.lines : [words.join(' ')]
}

// Title -> lines and one font size that fills the width without passing maxH. "A vs B" keeps "vs" as a small script line.
export function fitTitle(title, sys, { width, maxH, maxSize }) {
  const f = font(sys.headline)
  const t = sys.upper ? title.toUpperCase() : title
  const vs = /^(.+?)\s+(vs\.?|versus)\s+(.+)$/i.exec(t)
  const groups = vs ? [vs[1], vs[3]] : [t]
  const ch = capHeight(f)
  let best = null
  const tries = vs ? [[1, 1], [2, 1], [1, 2], [2, 2]] : [[1], [2], [3], [4]]
  for (const counts of tries) {
    const first = balance(groups[0].split(/\s+/), counts[0], (s) => measure(f, s, 100, sys.tracking))
    const second = vs ? balance(groups[1].split(/\s+/), counts[1], (s) => measure(f, s, 100, sys.tracking)) : []
    const lines = [...first, ...second]
    const widest = Math.max(...lines.map(l => measure(f, l, 100, sys.tracking)))
    let size = Math.min(maxSize, width / widest * 100)
    const lead = sys.upper ? 1.08 : 1.18
    const vsH = vs ? 0.62 : 0
    const h = (s) => s * ch * (lines.length * lead + vsH)
    if (h(size) > maxH) size = maxH / (ch * (lines.length * lead + vsH))
    if (!best || size > best.size * 1.04) best = { size, lines, splitAt: vs ? first.length : -1, lead, vs: !!vs }
  }
  return best
}

// Shrink one line until it fits the width.
export function fitLine(f, text, size, width, tracking = 0, min = 10) {
  let s = size
  while (s > min && measure(f, text, s, tracking) > width) s *= 0.95
  return s
}

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]))

// Mean colour, luminance spread of a box of the art (to choose ink, decide on a scrim).
export async function regionStats(img, box) {
  const { data, info } = await sharp(img).extract(box).resize(48, 48, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  let r = 0, g = 0, b = 0; const L = []
  for (let i = 0; i < info.width * info.height; i++) { r += data[i * 3]; g += data[i * 3 + 1]; b += data[i * 3 + 2]; L.push(0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2]) }
  const n = info.width * info.height; const mean = L.reduce((a, c) => a + c, 0) / n
  const sd = Math.sqrt(L.reduce((a, c) => a + (c - mean) ** 2, 0) / n)
  return { rgb: [r / n, g / n, b / n], sd }
}

// Fine print grain over the finished flyer (real flyers are photographed / printed / exported with noise, AI art is too clean).
export async function grain(w, h, seed = 7) {
  const px = Buffer.alloc(w * h * 4)
  let s = seed >>> 0
  for (let i = 0; i < w * h; i++) { s = (s * 1664525 + 1013904223) >>> 0; const v = 128 + ((s >>> 24) - 128) * 0.35; px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 46 }
  return sharp(px, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer()
}

/**
 * art: image buffer (no text). words: { title, date, venue, lineup: [names] } (only the idea's own fields).
 * style: { palette, typography: [notes], layouts: [layout types] } (merged reference styles) or {}.
 * -> { jpg, width, height, layout, type, colors, scrim: { title, info } }
 */
export async function renderOverlay(art, words, style = {}, { layout, type } = {}) {
  const meta = await sharp(art).metadata()
  const W = meta.width, H = meta.height
  layout = layout || pickLayout(style.layouts)
  type = type || typeCategory(style.typography)
  const sys = TYPE_SYSTEMS[type] || TYPE_SYSTEMS.condensed
  const m = Math.round(W * 0.07)
  const align = layout === 'left' ? 'left' : 'center'
  const colW = layout === 'left' ? Math.round(W * 0.58) : W - 2 * m
  const xAt = (w) => (align === 'left' ? m : (W - w) / 2)
  const up = (s) => (sys.upper ? String(s).toUpperCase() : String(s))

  // info block (bottom, every layout): date, venue, "music by", lineup
  const info = []
  const subF = font(sys.sub), bodyF = font(sys.body), labF = font(sys.label)
  if (words.date) info.push({ f: subF, text: String(words.date).toUpperCase(), size: fitLine(subF, String(words.date).toUpperCase(), W * 0.064, colW, 0.02), tr: 0.02, role: 'date' })
  if (words.venue) info.push({ f: bodyF, text: String(words.venue).toUpperCase(), size: fitLine(bodyF, String(words.venue).toUpperCase(), W * 0.05, colW, 0.03), tr: 0.03, role: 'venue' })
  const names = (words.lineup || []).filter(Boolean)
  if (names.length) {
    info.push({ f: labF, text: 'MUSIC BY', size: W * 0.026, tr: 0.22, role: 'label' })
    const one = names.join('  •  ').toUpperCase()
    const base = W * 0.044
    if (measure(bodyF, one, base * 0.8, 0.02) <= colW || names.length < 3) info.push({ f: bodyF, text: one, size: fitLine(bodyF, one, base, colW, 0.02), tr: 0.02, role: 'lineup' })
    else {
      const half = Math.ceil(names.length / 2)
      for (const part of [names.slice(0, half), names.slice(half)]) { const t = part.join('  •  ').toUpperCase(); info.push({ f: bodyF, text: t, size: fitLine(bodyF, t, base, colW, 0.02), tr: 0.02, role: 'lineup' }) }
    }
  }
  const lineH = (l) => l.size * capHeight(l.f) * (l.role === 'label' ? 2.1 : 1.65)
  const infoH = info.reduce((a, l) => a + lineH(l), 0)
  const infoTop = H - m - infoH

  // title block
  let titleTop, maxH
  if (layout === 'bottom') { maxH = H * 0.26; titleTop = null } else if (layout === 'center') { maxH = H * 0.36; titleTop = null } else { maxH = H * 0.33; titleTop = Math.round(m * 1.15) }
  const fit = fitTitle(words.title || '', sys, { width: colW, maxH, maxSize: H * 0.2 })
  const hf = font(sys.headline), ch = capHeight(hf)
  // Poster stack: in caps systems each line is sized to fill the column (capped at 1.6x), then the whole stack is scaled to fit maxH.
  let sizes = fit.lines.map(l => (sys.upper ? Math.min(fit.size * 1.6, colW / measure(hf, l, 1, sys.tracking)) : fit.size))
  let vsSize = Math.max(fit.size * 0.8, W * 0.05)
  const stackH = () => sizes.reduce((a, sz, i) => a + sz * ch * (i === 0 ? 1 : fit.lead), 0) + (fit.vs ? vsSize * 0.9 : 0)
  if (stackH() > maxH) { const k = maxH / stackH(); sizes = sizes.map(x => x * k); vsSize *= k }
  const blockH = stackH()
  if (titleTop == null) titleTop = layout === 'bottom' ? Math.round(infoTop - H * 0.05 - blockH) : Math.round(H * 0.44 - blockH / 2)

  // backdrops under the words -> ink, accent, scrim
  const clampBox = (y, h) => ({ left: 0, top: Math.max(0, Math.round(y)), width: W, height: Math.max(8, Math.min(H - Math.max(0, Math.round(y)), Math.round(h))) })
  const tBox = clampBox(titleTop - m * 0.4, blockH + m * 0.8), iBox = clampBox(infoTop - m * 0.5, infoH + m)
  const [tS, iS] = await Promise.all([regionStats(art, tBox), regionStats(art, iBox)])
  const scrimT = contrast(INK_LIGHT, tS.rgb) < 4.5 && contrast(INK_DARK, tS.rgb) < 4.5 || tS.sd > 48
  const scrimI = contrast(INK_LIGHT, iS.rgb) < 4.5 && contrast(INK_DARK, iS.rgb) < 4.5 || iS.sd > 42
  const darken = (rgb) => rgb.map(v => v * 0.35)
  const cT = pickColors(style.palette, scrimT ? darken(tS.rgb) : tS.rgb)
  const cI = pickColors(style.palette, scrimI ? darken(iS.rgb) : iS.rgb)

  // svg: scrims, then paths with a soft offset shadow (a print drop shadow, not a glow)
  const svg = []
  const sh = Math.max(1.5, W * 0.004)
  svg.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`)
  svg.push(`<defs><filter id="sh" x="-10%" y="-10%" width="120%" height="130%"><feGaussianBlur in="SourceAlpha" stdDeviation="${(sh * 1.2).toFixed(1)}"/><feOffset dx="0" dy="${sh.toFixed(1)}" result="o"/><feComponentTransfer><feFuncA type="linear" slope="0.5"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`)
  const grad = (id, dir) => `<linearGradient id="${id}" x1="0" y1="${dir === 'down' ? 0 : 1}" x2="0" y2="${dir === 'down' ? 1 : 0}"><stop offset="0" stop-color="#000" stop-opacity="0.72"/><stop offset="0.65" stop-color="#000" stop-opacity="0.45"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>`
  svg.push(grad('gT', titleTop < H / 3 ? 'down' : 'up'), grad('gI', 'up'), '</defs>')
  if (scrimT) { const y0 = titleTop < H / 3 ? 0 : Math.max(0, titleTop - m * 2); svg.push(`<rect x="0" y="${y0}" width="${W}" height="${Math.min(H - y0, titleTop - y0 + blockH + m * 2.2)}" fill="url(#gT)"/>`) }
  if (scrimI) { const y0 = Math.max(0, infoTop - m * 2.4); svg.push(`<rect x="0" y="${y0}" width="${W}" height="${H - y0}" fill="url(#gI)"/>`) }

  // title
  const tp = []
  let y = titleTop
  fit.lines.forEach((line, i) => {
    if (fit.vs && i === fit.splitAt) {
      const vf = font(sys.accent); const vw = measure(vf, 'vs', vsSize)
      y += vsSize * 0.78
      tp.push(`<path d="${textPath(vf, 'vs', xAt(vw), y, vsSize)}" fill="${cT.accent}"/>`)
      y += vsSize * 0.12
    }
    const scriptLast = sys.scriptLine && !fit.vs && fit.lines.length > 1 && i === fit.lines.length - 1
    const f = scriptLast ? font(sys.accent) : hf
    const size = scriptLast ? fitLine(f, line.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()), sizes[i] * 0.95, colW) : sizes[i]
    const text = scriptLast ? line.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : line
    const w = measure(f, text, size, scriptLast ? 0 : sys.tracking)
    y += size * ch * (i === 0 ? 1 : fit.lead) + (i > 0 && !(fit.vs && i === fit.splitAt) ? size * 0.02 : 0)
    tp.push(`<path d="${textPath(f, text, xAt(w), y, size, scriptLast ? 0 : sys.tracking)}" fill="${scriptLast ? cT.accent : cT.ink}"/>`)
  })
  svg.push(`<g filter="url(#sh)">${tp.join('')}</g>`)

  // a short accent rule, then the details
  const ip = []
  const ruleW = Math.round(W * 0.16), ruleH = Math.max(2, Math.round(W * 0.004))
  ip.push(`<rect x="${xAt(ruleW)}" y="${Math.round(infoTop - ruleH * 3)}" width="${ruleW}" height="${ruleH}" fill="${cI.accent}"/>`)
  let iy = infoTop
  for (const l of info) {
    iy += lineH(l) * (l.role === 'label' ? 0.62 : 0.78)
    const w = measure(l.f, l.text, l.size, l.tr)
    const fill = l.role === 'date' ? cI.accent : cI.ink
    ip.push(`<path d="${textPath(l.f, l.text, xAt(w), iy, l.size, l.tr)}" fill="${fill}"${l.role === 'label' ? ' fill-opacity="0.78"' : ''}/>`)
    iy += lineH(l) * (l.role === 'label' ? 0.38 : 0.22)
  }
  svg.push(`<g filter="url(#sh)">${ip.join('')}</g>`)
  svg.push('</svg>')

  const overlay = Buffer.from(svg.join(''))
  const jpg = await sharp(art).composite([{ input: overlay, top: 0, left: 0 }, { input: await grain(W, H), top: 0, left: 0, blend: 'overlay' }])
    .jpeg({ quality: 90, mozjpeg: true }).toBuffer()
  return { jpg, width: W, height: H, layout, type, colors: { title: cT.ink, accent: cT.accent, info: cI.ink }, scrim: { title: scrimT, info: scrimI }, fonts: { headline: sys.headline, details: sys.body } }
}

export { esc as escapeXml }
