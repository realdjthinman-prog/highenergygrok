// Concept flyers (round 7; user: "yes build it"). Parametric poster templates drawn as SVG and rasterised by sharp, with every letter
// set as a real font outline (opentype.js paths, so librsvg needs no system fonts and nothing can be misspelled). One validated spec
// ({ template, effect, fonts, palette: { a, b }, motif, variant, seed, cta, checklist }) renders the same flyer at portrait 1080x1350,
// story 1080x1920 and square 1080x1080, with or without a textless AI background (pure vector otherwise).
// Templates: ballot (checkbox card), clothesline (hanging tags), versus (diagonal split), riso (two-ink overprint), editorial (stacked caps).
// Title effects: extrude (3D block), brush (script with hard shadow), stamp (inline caps, distressed frame), glitter (gold gradient +
// sparkle + extrude), house (the user's favourite "flyer 1" mix: first part gold glitter, rest hollow 3D caps, connector in script).
// Every text run is also returned as a layout item { id, field, text, box, bbox, fill, bg, anim } so proofCheck() can verify fit,
// contrast and that each printed token comes from the facts the user typed (or the approved CTA / label words), and so a later
// animated version can replay the same layout (anim.order / anim.enter).
import sharp from 'sharp'
import { font, measure, textPath, grain, contrast } from './flyerOverlay.js'
import { MEDIUMS } from './flyerArt.js'
import { compositeMedia } from './flyerMedia.js'
import { PROPS, place, star4, glints, burstPts, tape, peg, crowd, band, stitches, knitPattern, themeDefs, kitTools, sideKit } from './flyerThemes.js'

export const SIZES = { portrait: [1080, 1350], story: [1080, 1920], square: [1080, 1080] }
export const TEMPLATES = {
  ballot: 'Pick-a-side ballot: tilted taped card, side rows painted in each side\'s world (satin / knit ...), ticks, disco ball, crowd, stamp sticker',
  clothesline: 'Showdown clothesline: the two sides hang as garments / props on pegs (string lights for Christmas), VS burst, hanging signs, slanted title banner, crowd',
  versus: 'Smash split: two worlds on a jagged diagonal, huge side words, VS collision (shards + burst), props in opposite corners, noun banner, crowd footer',
  riso: 'Riso dance-off: two-ink print, disco ball + spotlight beams, misregistered giant title, date burst, taped venue label, crowd + DJ booth',
  editorial: 'Sticker-bomb headline: giant stacked title on paper with theme bands, hero prop die-cut sticker, time burst, ruled details',
  ticket: 'Admit-one ticket: giant tilted ticket stub over the theme world, title on the ticket, date stub + barcode, disco ball, crowd',
  polaroid: 'Polaroid wall: taped polaroids of each side\'s world with hand-written captions from the facts, big title, details strip',
  record: 'Record sleeve: the title on a themed sleeve with the vinyl sliding out (time on the label), tracklist-style details, mic, crowd',
  magazine: 'Magazine cover: full-bleed theme world, masthead title, hero prop cover star, cover-line labels for the facts, barcode, CTA seal',
}
export const TITLE_EFFECTS = {
  extrude: '3D block extrude with a dark outline',
  brush: 'Brush script with a thick outline and a hard offset shadow',
  stamp: 'Inline caps in a distressed double-ruled stamp frame',
  glitter: 'Gold gradient with sparkle, 3D extrude and dark outline',
  house: 'House mix: gold glitter + hollow 3D caps + script connector',
  knit: 'Knit-stitch fill (sweater texture) with a 3D extrude',
  tinsel: 'Silver tinsel streaks with star glints and a 3D extrude',
  satin: 'Red satin gloss with a gold edge',
}
export const FONT_SETS = {
  poster: { head: 'anton', cond: 'barlowBold', script: 'kaushan', italic: 'dmserifItalic', mono: 'spaceMonoBold', fat: 'archivo' },
  carnival: { head: 'bowlby', cond: 'bebas', script: 'shrikhand', italic: 'yeseva', mono: 'spaceMonoBold', fat: 'titan' },
  retro: { head: 'alfaSlab', cond: 'staatliches', script: 'lobster', italic: 'dmserifItalic', mono: 'spaceMonoBold', fat: 'righteous' },
  street: { head: 'bungee', cond: 'anton', script: 'knewave', italic: 'abril', mono: 'spaceMonoBold', fat: 'rubikMono' },
  glam: { head: 'abril', cond: 'bebas', script: 'pacifico', italic: 'dmserifItalic', mono: 'spaceMonoBold', fat: 'yeseva' },
}
export const MOTIFS = ['rays', 'fan', 'rainbow', 'halftone', 'knit', 'stripes', 'confetti', 'paper']
// Template chrome words that may be printed without coming from the facts (row labels). Kept tiny on purpose.
export const LABELS = ['when', 'where', 'time', 'with', 'tickets', 'dress code', 'lineup', 'date']

// ---------- small helpers ----------
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export function rng(seed) { let a = (seed >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
export const hexRgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255] }
const toHex = (c) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()
export const mix = (a, b, t) => { const x = hexRgb(a), y = hexRgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)) }
export const cr = (a, b) => contrast(hexRgb(a), hexRgb(b))
const lum = (h) => { const [r, g, b] = hexRgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
/** The candidate with the best contrast on bg (first one that clears min wins, so order = preference). */
export function on(bg, cands, min = 4.5) {
  const ok = cands.filter(Boolean).find(c => cr(c, bg) >= min)
  return ok || [...cands.filter(Boolean), '#0E0B10', '#F6F1E7'].sort((x, y) => cr(y, bg) - cr(x, bg))[0]
}
const r1 = (n) => Math.round(n * 10) / 10

/**
 * Scheme roles from a 5+ colour list or an object. Each scheme: { bg (dominant ground), deep (darker ground), paper (light), ink (near-black),
 * accent (loudest), s1, s2 (supports) }. Light/dark neutrals are forced so text always has something readable to sit on.
 */
export function schemeRoles(input) {
  if (input && !Array.isArray(input) && input.bg) return { ...input }
  const cols = (Array.isArray(input) ? input : []).map(c => (hexRgb(c) ? toHex(hexRgb(c)) : null)).filter(Boolean)
  const byL = [...cols].sort((a, b) => lum(a) - lum(b))
  const ink = byL[0] && lum(byL[0]) < 0.03 ? byL[0] : '#0E0B10'
  const paper = byL.at(-1) && lum(byL.at(-1)) > 0.62 ? byL.at(-1) : '#F6F1E7'
  const rest = cols.filter(c => c !== ink && c !== paper)
  const sat = (h) => { const [r, g, b] = hexRgb(h); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx ? (mx - mn) / mx : 0 }
  const accent = [...rest].sort((a, b) => sat(b) * (0.4 + lum(b)) - sat(a) * (0.4 + lum(a)))[0] || '#F4B41A'
  const others = rest.filter(c => c !== accent)
  const bg = [...others].sort((a, b) => lum(a) - lum(b))[0] || mix(accent, ink, 0.6)
  const s = others.filter(c => c !== bg)
  return { bg, deep: mix(bg, ink, 0.45), paper, ink, accent, s1: s[0] || mix(accent, paper, 0.3), s2: s[1] || mix(bg, paper, 0.35) }
}

// ---------- text ----------
function lineBox(fk, text, size, tracking = 0) {
  const f = font(fk); const p = f.getPath(text, 0, 0, size); const bb = p.getBoundingBox()
  const w = measure(f, text, size, tracking)
  return { w: Math.max(w, bb.x2) - Math.min(0, bb.x1), x1: Math.min(0, bb.x1), top: bb.y1, bottom: bb.y2, h: bb.y2 - bb.y1 }
}
/** Largest size (<= max) at which text fits maxW (and maxH, measured on the real glyph box). */
export function fitSize(fk, text, maxW, maxH = Infinity, max = 200, tracking = 0) {
  const b = lineBox(fk, text, 100, tracking)
  return Math.max(6, Math.min(max, (maxW / b.w) * 100, b.h ? (maxH / b.h) * 100 : max))
}
/** Draws one text run and records it as a layout item. anchor: start | middle | end. y is the baseline. */
function text(ctx, { field, t, fk, x, y, size, tracking = 0, anchor = 'start', fill, bg, box, stroke, sw = 0, attrs = '', enter = 'fade', outline }) {
  const b = lineBox(fk, t, size, tracking)
  const x0 = anchor === 'middle' ? x - b.w / 2 : anchor === 'end' ? x - b.w : x
  const d = textPath(font(fk), t, x0 - b.x1, y, size, tracking)
  const bbox = { x: x0, y: y + b.top, w: b.w, h: b.h }
  ctx.items.push({ id: `${field}-${ctx.items.length}`, field, text: t, font: fk, size: r1(size), box: box || bbox, bbox, fill, bg, ...(outline || stroke ? { outline: outline || stroke } : {}), anim: { enter, order: ctx.items.length } })
  return `<path d="${d}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${r1(sw)}" stroke-linejoin="round" paint-order="stroke"` : ''} ${attrs}/>`
}

// ---------- title effects ----------
const CONN = /^(.+?)\s+(vs\.?|versus|x|&|and|n'|plus|meets)\s+(.+)$/i
/** faceoff = a real "A vs B" title (the ballot / tags / split use the two sides); "&", "and" just get the script connector. */
export const isFaceoff = (g) => g.length >= 3 && g[1].faceoff
/** Title groups: [{ t, role: 'main' }] or a "versus" title: [A, conn, B] plus a shared noun when B is longer ("Sexy vs Ugly | Sweater Partay"). */
export function splitTitle(title) {
  const t = String(title || '').trim().replace(/\s+/g, ' ')
  const m = CONN.exec(t)
  if (!m) return [{ t, role: 'main' }]
  const aw = m[1].split(' '), bw = m[3].split(' ')
  if (aw.length > 3 || (bw.length > 3 && aw.length > 2) || /:$/.test(m[1])) return [{ t, role: 'main' }]   // long titles with "&" / "and" are not face-offs
  const out = [{ t: m[1], role: 'main' }, { t: m[2], role: 'conn', faceoff: /^(vs\.?|versus|x)$/i.test(m[2]) }]
  if (aw.length <= 2 && bw.length > aw.length) { out.push({ t: bw.slice(0, aw.length).join(' '), role: 'main' }, { t: bw.slice(aw.length).join(' '), role: 'main', noun: true }) } else out.push({ t: m[3], role: 'main' })
  return out
}
function breaks(words, n) {
  if (n <= 1 || words.length < 2) return [words.join(' ')]
  let best = null
  const rec = (start, left, acc) => {
    if (left === 1) { const lines = [...acc, words.slice(start).join(' ')]; const sc = Math.max(...lines.map(l => l.length)); if (!best || sc < best.sc) best = { sc, lines }; return }
    for (let i = start + 1; i <= words.length - left + 1; i++) rec(i, left - 1, [...acc, words.slice(start, i).join(' ')])
  }
  rec(0, Math.min(n, words.length), [])
  return best.lines
}
const DEPTH = { hollow: 0.08, extrude: 0.085, glitter: 0.085, house: 0.08, brush: 0.05, stamp: 0.02, knit: 0.085, tinsel: 0.08, satin: 0.06 }

/**
 * Lays the title out in box with an effect. faces: { face, face2, deep, outline, conn, connStroke, bg }.
 * Tries stacked arrangements and, for versus titles, an inline "A vs B" row (+ the shared noun below), keeping the one with the biggest type.
 * justify = every line sized to the full width (editorial stacks). Returns { svg, used: { x, y, w, h } }.
 */
export function titleBlock(ctx, { title, box, effect, align = 'middle', justify = false, faces, maxLines = 3, rotate = 0, flat = null }) {
  const fs = ctx.fonts
  const brush = effect === 'brush'
  const mainF = brush ? fs.script : fs.head, connF = brush ? fs.italic : fs.script
  const groups = splitTitle(title)
  const cased = (t) => (brush ? t : t.toUpperCase())
  const seg = (t, role, gi) => role === 'conn' ? { t: t.toLowerCase().replace(/\.$/, ''), role, fk: connF, r: 0.8, gi } : { t: cased(t), role, fk: mainF, r: 1, gi }
  const mains = groups.filter(g => g.role === 'main')
  const conn = groups.find(g => g.role === 'conn')
  const words = (t) => t.split(' ')
  const arrangements = []
  const lineOpts = mains.map(g => [1, 2, 3].filter(n => n <= words(g.t).length && n <= maxLines).map(n => breaks(words(g.t), n)))
  for (const p of lineOpts.reduce((acc, o) => acc.flatMap(a => o.map(x => [...a, x])), [[]])) {
    const lines = []; let mi = 0
    for (const g of groups) { if (g.role === 'conn') { lines.push([seg(g.t, 'conn', -1)]); continue } for (const l of p[mi]) lines.push([seg(l, 'main', mi)]); mi++ }
    if (lines.length <= maxLines + (conn ? 2 : 0)) arrangements.push({ lines, inline: false })
  }
  if (conn && words(mains[0].t).length <= 2 && words(mains[1].t).length <= 2) {
    const nounOpts = mains[2] ? [1, 2].filter(n => n <= words(mains[2].t).length).map(n => breaks(words(mains[2].t), n)) : [[]]
    for (const no of nounOpts) arrangements.push({ inline: true, lines: [[seg(mains[0].t, 'main', 0), seg(conn.t, 'conn', -1), seg(mains[1].t, 'main', 1)], ...no.map(l => [seg(l, 'main', 2)])] })
  }
  const depthR = DEPTH[effect] || 0.06
  const measureLine = (segs) => {
    let off = 0, top = 0, bottom = 0
    const out = segs.map((sg, i) => { const b = lineBox(sg.fk, sg.t, 100 * sg.r); if (i) off += 14; const o = { ...sg, ...b, off }; off += b.w; top = Math.min(top, b.top); bottom = Math.max(bottom, b.bottom); return o })
    return { segs: out, w: off, top, bottom, h: bottom - top, connOnly: segs.length === 1 && segs[0].role === 'conn' }
  }
  const gapF = (m, i) => (i ? (m[i].connOnly || m[i - 1].connOnly ? -0.22 : 0.07) : 0)
  const opts = arrangements.map(({ lines, inline }) => {
    const m = lines.map(measureLine)
    let sizes
    if (justify) {
      sizes = m.map(l => ((box.w * (1 - depthR)) / l.w) * 100)
      const mains_ = sizes.filter((_, i) => !m[i].connOnly); const mn = Math.min(...mains_)
      sizes = sizes.map((s, i) => Math.min(s, (m[i].connOnly ? 0.8 : 1.7) * mn))
    } else { const s = Math.min(...m.map(l => ((box.w * (1 - depthR)) / l.w) * 100)); sizes = m.map(() => s) }
    const totalH = (k) => m.reduce((a, l, i) => a + (l.h * sizes[i] * k) / 100 + gapF(m, i) * sizes[i] * k, 0) + depthR * Math.max(...sizes) * k
    const k = Math.min(1, box.h / totalH(1))
    sizes = sizes.map(s => s * k)
    const H_ = totalH(1)
    const score = Math.min(...sizes.filter((_, i) => !m[i].connOnly)) * (0.55 + 0.45 * Math.min(1, H_ / box.h)) * (1 - 0.02 * lines.length) * (inline ? 1.12 : 1)
    return { m, sizes, score, H: H_ } // sizes are already scaled here
  })
  const best = opts.sort((a, b) => b.score - a.score)[0]
  if (!best) return { svg: '', used: box }
  const { m, sizes } = best
  let y = box.y + (box.h - best.H) / 2
  const mx = Math.max(...sizes)
  const out = [], top = []
  m.forEach((l, i) => {
    const s = sizes[i], k = s / 100
    y += gapF(m, i) * s
    const w = l.w * k, depth = depthR * s
    const x = align === 'start' ? box.x + depth * 0.7 : align === 'end' ? box.x + box.w - w : box.x + (box.w - w) / 2 + depth * 0.35
    const base = y - l.top * k
    const lineMid = base + ((l.top + l.bottom) / 2) * k
    for (const sg of l.segs) {
      const sx = x + sg.off * k
      const sbase = sg.role === 'conn' && !l.connOnly ? base + (lineMid - (base + ((sg.top + sg.bottom) / 2) * k)) : base
      const d = textPath(font(sg.fk), sg.t, sx - sg.x1 * k, sbase, 100 * sg.r * k)
      const sw = sg.w * k, sh = sg.h * k, stop = sbase + sg.top * k
      const item = { id: `title-${ctx.items.length}`, field: 'title', text: sg.t, font: sg.fk, size: r1(100 * sg.r * k), box, bbox: { x: sx - depth * 0.7, y: stop, w: sw + depth * 0.7, h: sh + depth }, bg: faces.bg, anim: { enter: sg.role === 'conn' ? 'pop' : 'slam', order: ctx.items.length } }
      if (flat) { out.push(`<path d="${d}" fill="${flat}"/>`); continue }
      if (sg.role === 'conn') {
        const ss = 100 * sg.r * k
        top.push(`<g transform="rotate(-8 ${r1(sx + sw / 2)} ${r1(stop + sh / 2)})"><path d="${d}" fill="${faces.outline}" transform="translate(${r1(ss * 0.04)},${r1(ss * 0.05)})"/><path d="${d}" fill="${faces.conn}" stroke="${faces.connStroke}" stroke-width="${r1(ss * 0.08)}" stroke-linejoin="round" paint-order="stroke"/></g>`)
        ctx.items.push({ ...item, fill: faces.conn, outline: faces.connStroke })
      } else {
        const style = effect === 'house' ? (sg.gi === 1 ? 'hollow' : 'glitter') : effect
        out.push(drawLine(ctx, style, d, s, depth, faces, sg.gi))
        if (style === 'glitter' || style === 'tinsel' || style === 'satin') out.push(glints(ctx.rand, { x: sx, y: stop, w: sw, h: sh }, style === 'satin' ? 3 : Math.max(4, Math.min(9, Math.round(sw / sh * 1.6)))))
        const fillHex = { glitter: '#E9B10A', tinsel: '#C9D1DD', satin: '#D7263D' }[style] || (style === 'hollow' ? faces.face2 || faces.face : (sg.gi % 2 && faces.face2) || faces.face)
        ctx.items.push({ ...item, fill: fillHex, outline: style === 'satin' ? '#F7C531' : faces.outline })
      }
    }
    y += l.h * k
  })
  let svg = out.join('') + top.join('')
  const used = { x: box.x, y: box.y + (box.h - best.H) / 2, w: box.w, h: best.H }
  if (effect === 'stamp') {
    const p = mx * 0.16
    const fx = box.x + p * 0.2, fy = used.y - p * 0.6, fw = box.w - p * 0.4, fh = best.H + p * 1.2
    svg = `<g filter="url(#distress)"><rect x="${r1(fx)}" y="${r1(fy)}" width="${r1(fw)}" height="${r1(fh)}" fill="none" stroke="${faces.face}" stroke-width="${r1(mx * 0.045)}"/><rect x="${r1(fx + mx * 0.09)}" y="${r1(fy + mx * 0.09)}" width="${r1(fw - mx * 0.18)}" height="${r1(fh - mx * 0.18)}" fill="none" stroke="${faces.face}" stroke-width="${r1(mx * 0.015)}"/>${svg}</g>`
  }
  if (brush) svg = `<g transform="rotate(-4 ${r1(box.x + box.w / 2)} ${r1(box.y + box.h / 2)})">${svg}</g>`
  if (rotate) svg = `<g transform="rotate(${rotate} ${r1(box.x + box.w / 2)} ${r1(box.y + box.h / 2)})">${svg}</g>`
  return { svg, used }
}
function extrudeLayers(d, depth, color) {
  const n = Math.max(6, Math.min(26, Math.round(depth / 2))); const st = depth / n; const out = []
  for (let k = n; k >= 1; k--) out.push(`<path d="${d}" fill="${color}" transform="translate(${r1(-st * k * 0.7)},${r1(st * k)})"/>`)
  return out.join('')
}
function drawLine(ctx, style, d, s, depth, f, idx) {
  const face = (idx % 2 && f.face2) || f.face
  const ol = (w, col = f.outline) => `<path d="${d}" fill="none" stroke="${col}" stroke-width="${r1(s * w)}" stroke-linejoin="round"/>`
  if (style === 'glitter') return `<g>${extrudeLayers(d, depth, f.deep)}${ol(0.035)}<path d="${d}" fill="url(#goldG)"/><path d="${d}" fill="url(#flake)" opacity="0.9"/><path d="${d}" fill="url(#gloss)"/></g>`
  if (style === 'tinsel') return `<g>${extrudeLayers(d, depth, f.deep)}${ol(0.035)}<path d="${d}" fill="url(#tinselG)"/><path d="${d}" fill="url(#streak)" opacity="0.7"/><path d="${d}" fill="url(#gloss)"/></g>`
  if (style === 'satin') return `<g>${extrudeLayers(d, depth, f.outline)}${ol(0.06, '#F7C531')}${ol(0.022, f.outline)}<path d="${d}" fill="url(#satinG)"/><path d="${d}" fill="url(#gloss)"/></g>`
  if (style === 'knit') {
    const id = ctx.knit(face)
    return `<g>${extrudeLayers(d, depth, f.deep)}${ol(0.04)}<path d="${d}" fill="url(#${id})"/><path d="${d}" fill="url(#gloss)" opacity="0.5"/></g>`
  }
  if (style === 'extrude') return `<g>${extrudeLayers(d, depth, f.deep)}${ol(0.03)}<path d="${d}" fill="${face}"/></g>`
  if (style === 'hollow') return `<g>${extrudeLayers(d, depth, f.deep)}${ol(0.045)}<path d="${d}" fill="${f.bg}" stroke="${f.face2 || f.face}" stroke-width="${r1(s * 0.032)}" stroke-linejoin="round"/></g>`
  if (style === 'brush') return `<g><path d="${d}" fill="${f.outline}" transform="translate(${r1(s * 0.05)},${r1(s * 0.06)})"/><path d="${d}" fill="${face}" stroke="${f.connStroke}" stroke-width="${r1(s * 0.07)}" stroke-linejoin="round" paint-order="stroke"/></g>`
  return `<g><path d="${d}" fill="${face}"/><path d="${d}" fill="none" stroke="${f.bg}" stroke-width="${r1(Math.max(2, s * 0.012))}" transform="translate(${r1(-s * 0.012)},${r1(-s * 0.012)})"/></g>`
}

// ---------- backgrounds ----------
function burst(cx, cy, r1_, r2, n, rot = 0) {
  const pts = []
  for (let i = 0; i < n * 2; i++) { const a = rot + (Math.PI * i) / n; const r = i % 2 ? r2 : r1_; pts.push(`${r1(cx + Math.cos(a) * r)},${r1(cy + Math.sin(a) * r)}`) }
  return pts.join(' ')
}
function motifSvg(ctx, motif, { x = 0, y = 0, w = ctx.W, h = ctx.H, base, c1, c2, cx, cy, cols: rcols } = {}) {
  if (ctx.bgImage && x === 0 && y === 0 && w === ctx.W && h === ctx.H) return `<rect width="${w}" height="${h}" fill="${base}"/><image href="${ctx.bgImage}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" opacity="0.92"/><rect width="${w}" height="${h}" fill="${base}" opacity="0.28"/>`
  const R = ctx.rand, out = [`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${base}"/>`]
  const ccx = cx ?? x + w / 2, ccy = cy ?? y + h * 0.42
  if (motif === 'rainbow') {
    const cols = [...new Set(rcols || [c1, c2, mix(c1, '#FFFFFF', 0.25), mix(base, '#FFFFFF', 0.35), mix(c2, '#000000', 0.2), mix(c1, c2, 0.5)])]
    const n = 22, rr = Math.hypot(w, h)
    for (let i = 0; i < n; i++) { const a0 = (Math.PI * 2 * i) / n, a1 = (Math.PI * 2 * (i + 1)) / n; out.push(`<path d="M${r1(ccx)},${r1(ccy)} L${r1(ccx + Math.cos(a0) * rr)},${r1(ccy + Math.sin(a0) * rr)} L${r1(ccx + Math.cos(a1) * rr)},${r1(ccy + Math.sin(a1) * rr)}Z" fill="${cols[i % cols.length]}" stroke="${ctx.ink}" stroke-width="3"/>`) }
  } else if (motif === 'rays' || motif === 'fan') {
    const n = motif === 'fan' ? 26 : 18, rr = Math.hypot(w, h)
    for (let i = 0; i < n; i++) {
      if (i % 2) continue
      const a0 = (Math.PI * 2 * i) / n, a1 = (Math.PI * 2 * (i + 1)) / n
      out.push(`<path d="M${r1(ccx)},${r1(ccy)} L${r1(ccx + Math.cos(a0) * rr)},${r1(ccy + Math.sin(a0) * rr)} L${r1(ccx + Math.cos(a1) * rr)},${r1(ccy + Math.sin(a1) * rr)}Z" fill="${motif === 'fan' && i % 4 ? c2 : c1}"/>`)
    }
    if (motif === 'fan') for (let k = 0; k < 3; k++) out.push(`<circle cx="${r1(ccx)}" cy="${r1(ccy)}" r="${r1(w * (0.18 + k * 0.05))}" fill="none" stroke="${c2}" stroke-width="${r1(w * 0.012)}" opacity="0.7"/>`)
  } else if (motif === 'halftone') {
    const step = w / 34; const ox = R() < 0.5 ? x : x + w, oy = R() < 0.5 ? y : y + h
    for (let yy = y; yy < y + h + step; yy += step) for (let xx = x + ((yy / step) % 2 ? step / 2 : 0); xx < x + w + step; xx += step) {
      const t = 1 - Math.hypot(xx - ox, yy - oy) / Math.hypot(w, h) / 0.75
      if (t > 0.05) out.push(`<circle cx="${r1(xx)}" cy="${r1(yy)}" r="${r1(step * 0.46 * t)}" fill="${c1}"/>`)
    }
  } else if (motif === 'knit') {
    const cw = w / 30, ch = cw * 0.9
    for (let r = 0, yy = y; yy < y + h; yy += ch, r++) {
      const band = Math.floor(r / 4) % 3
      if (band === 1) for (let xx = x; xx < x + w; xx += cw) out.push(`<path d="M${r1(xx)},${r1(yy)} l${r1(cw / 2)},${r1(ch * 0.9)} l${r1(cw / 2)},${r1(-ch * 0.9)}" fill="none" stroke="${(r + Math.round(xx / cw)) % 6 ? c1 : c2}" stroke-width="${r1(cw * 0.28)}" stroke-linecap="round" opacity="0.85"/>`)
    }
  } else if (motif === 'stripes') {
    const sw = w / 9
    for (let i = -10; i < 20; i += 2) out.push(`<path d="M${r1(x + i * sw)},${y} l${r1(sw)},0 l${r1(h * 0.5)},${h} l${r1(-sw)},0Z" fill="${c1}"/>`)
  } else if (motif === 'confetti') {
    for (let i = 0; i < 70; i++) {
      const xx = x + R() * w, yy = y + R() * h, s = w * (0.006 + R() * 0.012), col = R() < 0.5 ? c1 : c2
      out.push(R() < 0.5 ? `<circle cx="${r1(xx)}" cy="${r1(yy)}" r="${r1(s)}" fill="${col}"/>` : `<rect x="${r1(xx)}" y="${r1(yy)}" width="${r1(s * 2.6)}" height="${r1(s)}" fill="${col}" transform="rotate(${Math.round(R() * 180)} ${r1(xx)} ${r1(yy)})"/>`)
    }
  } else {
    out.push(`<circle cx="${r1(x + w * 0.78)}" cy="${r1(y + h * 0.2)}" r="${r1(w * 0.36)}" fill="${c1}" opacity="0.5"/>`)
  }
  return out.join('')
}
// ---------- facts (formatting) ----------
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY']
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER']
export function clock(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); if (!m) return ''
  const h = +m[1], mi = +m[2]; const h12 = h % 12 || 12
  return `${h12}${mi ? ':' + m[2] : ''}${h < 12 ? 'AM' : 'PM'}`
}
/** Display strings derived ONLY from the facts (these are also the allowed sources for the token check). */
export function factText(facts = {}) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(facts.date || '')
  let dateLong = '', dateShort = '', weekday = '', md = '', dayNum = '', month = '', wk3 = ''
  if (d) {
    const dt = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3]))
    weekday = DAYS[dt.getUTCDay()]; wk3 = weekday.slice(0, 3); month = MONTHS[+d[2] - 1]; dayNum = String(+d[3])
    md = `${month.slice(0, 3)} ${dayNum}`; dateShort = `${wk3} ${md}`; dateLong = `${weekday}, ${month} ${dayNum}`
  }
  const st = clock(facts.start_time), en = clock(facts.end_time)
  const time = st && en ? `${st} – ${en}` : st
  const v = facts.venue || {}
  const address = facts.venue_mode === 'full' ? [v.address, v.city].filter(Boolean).join(', ') : ''
  return {
    title: String(facts.title || '').trim(), dateLong, dateShort, weekday, wk3, md, month, dayNum, time, start: st, end: en,
    venue: String(v.name || '').trim(), city: String(v.city || '').trim(), address,
    lineup: (facts.lineup || []).map(s => String(s).trim()).filter(Boolean),
    tickets: String(facts.tickets || '').trim(), dress: String(facts.dress_code || '').trim(),
  }
}

const T = {}
// ---------- templates (round 8: theme kits + party + fun) ----------
// Each template draws into ctx (W, H, F = factText, A/B schemes, fonts, rand, spec, kit = kitTools(spec.kits)) and returns SVG markup.
// Composition rules: tilted / overlapping pieces with drop shadows, tape and die-cut stickers, one big hero prop + a few medium props
// from the event's kits (never many tiny ones), the party kit always present (crowd, booth, disco ball, mic, bursts), the CTA as a sticker.
const fmt = (ctx) => ({ story: ctx.H / ctx.W > 1.6, square: ctx.H / ctx.W < 1.1 })
function detailRows(F, { lineupLabel = 'WITH', compact = false } = {}) {
  const rows = []
  if (compact && F.dateShort && F.time) rows.push({ label: 'WHEN', value: `${F.dateShort} · ${F.time}`, field: 'when' })
  else {
    if (F.dateLong) rows.push({ label: 'WHEN', value: F.dateLong, field: 'date' })
    if (F.time) rows.push({ label: 'TIME', value: F.time, field: 'time' })
  }
  if (F.venue) rows.push({ label: 'WHERE', value: F.venue, field: 'venue', sub: F.address })
  if (F.lineup.length) rows.push({ label: lineupLabel, value: F.lineup.join(' · '), field: 'lineup' })
  if (compact && F.dress && F.tickets) rows.push({ label: 'DRESS CODE', value: `${F.dress} · TICKETS ${F.tickets}`, field: 'extra' })
  else {
    if (F.dress) rows.push({ label: 'DRESS CODE', value: F.dress, field: 'dress_code' })
    if (F.tickets) rows.push({ label: 'TICKETS', value: F.tickets, field: 'tickets' })
  }
  return rows
}
function rowsFor(F, h, minRow = 64) {
  const full = detailRows(F)
  return h / (full.length + full.filter(r => r.sub).length * 0.45) >= minRow ? full : detailRows(F, { compact: true })
}
function ruledRows(ctx, rows, { x, y, w, h, bg, ink, accent, valueF, labelF, rule = true, maxV = 92 }) {
  const out = []; const n = rows.length; if (!n) return ''
  const wt = rows.map(r => (r.sub ? 1.45 : 1)); const unit = h / wt.reduce((a, b) => a + b, 0); const lw = w * 0.24
  let ry = y
  rows.forEach((r, i) => {
    const rh = unit * wt[i]
    if (i) ry += unit * wt[i - 1]
    if (rule) out.push(`<rect x="${r1(x)}" y="${r1(ry)}" width="${r1(w)}" height="${r1(Math.max(2, rh * 0.025))}" fill="${ink}"/>`)
    const ls = Math.max(15, fitSize(labelF, r.label, lw - 16, Math.min(rh * 0.26, 26), 26))
    const lfill = on(bg, [accent, ink])
    const hasSub = !!r.sub
    const V = r.value.toUpperCase()
    const vs = fitSize(valueF, V, w - lw, rh * (hasSub ? 0.38 : 0.56), maxV)
    const vy = ry + rh * (hasSub ? 0.42 : 0.52) + vs * 0.36
    out.push(text(ctx, { field: 'label', t: r.label, fk: labelF, x, y: vy - vs * 0.36 + ls * 0.36, size: ls, fill: lfill, bg, tracking: 0.06 }))
    // long values (a big lineup, tickets + dress code) wrap onto two lines when that reads bigger
    const ws = V.split(' ')
    let two = null
    if (ws.length > 2 && vs < 30 && !hasSub) { for (let k = 1; k < ws.length; k++) { const a = ws.slice(0, k).join(' '), b = ws.slice(k).join(' '); const sz = Math.min(fitSize(valueF, a, w - lw, rh * 0.36, maxV), fitSize(valueF, b, w - lw, rh * 0.36, maxV)); if (!two || sz > two.sz) two = { sz, a, b } } }
    if (two && two.sz > vs * 1.15) {
      out.push(text(ctx, { field: r.field, t: two.a, fk: valueF, x: x + lw, y: ry + rh * 0.45, size: two.sz, fill: on(bg, [ink]), bg }), text(ctx, { field: r.field, t: two.b, fk: valueF, x: x + lw, y: ry + rh * 0.45 + two.sz * 1.1, size: two.sz, fill: on(bg, [ink]), bg }))
    } else out.push(text(ctx, { field: r.field, t: V, fk: valueF, x: x + lw, y: vy, size: vs, fill: on(bg, [ink]), bg }))
    if (hasSub) {
      const ss = Math.max(14, fitSize(labelF, r.sub, w - lw, Math.min(rh * 0.2, 24), 24))
      out.push(text(ctx, { field: 'address', t: r.sub, fk: labelF, x: x + lw, y: ry + rh * 0.84, size: ss, fill: on(bg, [ink]), bg }))
    }
  })
  return out.join('')
}
/** Fits one run into box (centred vertically). */
function fitText(ctx, { field, t, fk, box, anchor = 'middle', fill, bg, stroke, sw = 0, max = 220, tracking = 0, enter, outline, attrs = '' }) {
  if (!t) return ''
  const s = fitSize(fk, t, box.w - (stroke ? sw : 0), box.h, max, tracking); const b = lineBox(fk, t, s, tracking)
  const x = anchor === 'middle' ? box.x + box.w / 2 : anchor === 'end' ? box.x + box.w : box.x
  const y = box.y + (box.h - b.h) / 2 - b.top
  return text(ctx, { field, t, fk, x, y, size: s, anchor, fill, bg, box, stroke, sw: stroke ? (sw || s * 0.08) : 0, tracking, enter, outline, attrs })
}
/** Stacked lines inside a box, each line sized to the box width (capped by its share of height). */
function stackText(ctx, lines, box, { anchor = 'middle', gap = 0.12 } = {}) {
  const out = []; const n = lines.length; if (!n) return ''
  const wts = lines.map(l => l.wt || 1), tot = wts.reduce((a, b) => a + b, 0)
  let y = box.y
  lines.forEach((l, i) => { const h = (box.h * wts[i]) / tot; out.push(fitText(ctx, { ...l, anchor, box: { x: box.x, y: y + h * gap / 2, w: box.w, h: h * (1 - gap) } })); y += h })
  return out.join('')
}
/** Die-cut sticker (white border + shadow): shape burst | circle | rect | pill, with text lines inside. */
function sticker(ctx, { cx, cy, w, h = w, shape = 'burst', fill, color, rot = 0, lines = [], border = '#FFFFFF', pts = 16, dashed = false }) {
  const k = []
  if (shape === 'burst') { k.push(`<polygon points="${burstPts(cx, cy, w / 2 + 9, w / 2 * 0.8 + 9, pts)}" fill="${border}"/>`, `<polygon points="${burstPts(cx, cy, w / 2, w / 2 * 0.8, pts)}" fill="${fill}" stroke="${ctx.ink}" stroke-width="3" stroke-linejoin="round"/>`) }
  else if (shape === 'circle') k.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(w / 2 + 8)}" fill="${border}"/><circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(w / 2)}" fill="${fill}" stroke="${ctx.ink}" stroke-width="3"/>${dashed ? `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(w / 2 - 10)}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="9 6"/>` : ''}`)
  else { const rx = shape === 'pill' ? h / 2 : 10; k.push(`<rect x="${r1(cx - w / 2 - 8)}" y="${r1(cy - h / 2 - 8)}" width="${r1(w + 16)}" height="${r1(h + 16)}" rx="${r1(rx + 6)}" fill="${border}"/><rect x="${r1(cx - w / 2)}" y="${r1(cy - h / 2)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(rx)}" fill="${fill}" stroke="${ctx.ink}" stroke-width="3"/>${dashed ? `<rect x="${r1(cx - w / 2 + 9)}" y="${r1(cy - h / 2 + 9)}" width="${r1(w - 18)}" height="${r1(h - 18)}" rx="${r1(Math.max(2, rx - 6))}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="10 6"/>` : ''}`) }
  const inner = shape === 'burst' ? 0.56 : shape === 'circle' ? 0.66 : 0.82
  const ib = { x: cx - (w * inner) / 2, y: cy - (h * (shape === 'rect' || shape === 'pill' ? 0.72 : inner)) / 2, w: w * inner, h: h * (shape === 'rect' || shape === 'pill' ? 0.72 : inner) }
  const txt = stackText(ctx, lines.map(l => ({ fill: color, bg: fill, enter: 'pop', ...l })), ib, { gap: 0.1 })
  return `<g transform="rotate(${r1(rot)} ${r1(cx)} ${r1(cy)})"><g filter="url(#dropS)">${k.join('')}</g>${txt}</g>`
}
/** The CTA as a sticker (two lines when it has two sentences). */
function ctaSticker(ctx, { cx, cy, w, h, rot = -6, fill, color, shape = 'rect', fk }) {
  const cta = ctx.spec.cta.toUpperCase()
  const parts = cta.split(/(?<=[.!])\s+/).filter(Boolean)
  let ls = parts.length === 2 ? parts : [cta]
  if (ls.length === 1 && (shape === 'circle' || w / h < 4.2) && cta.includes(' ')) { const ws = cta.split(' '); let best = null; for (let i = 1; i < ws.length; i++) { const a = ws.slice(0, i).join(' '), b = ws.slice(i).join(' '); const sc = Math.max(a.length, b.length); if (!best || sc < best.sc) best = { sc, l: [a, b] } } ls = best.l }
  const lines = ls.map(t => ({ field: 'cta', t, fk: fk || ctx.fonts.cond }))
  return sticker(ctx, { cx, cy, w, h, shape, fill, color, rot, lines, dashed: shape !== 'burst', pts: 18 })
}
function checkRows(ctx) {
  const g = splitTitle(ctx.F.title)
  if (isFaceoff(g)) return { items: [g[0].t, g[2].t].map(t => ({ t, field: 'title' })), conn: g[1].t }
  return { items: (ctx.spec.checklist || []).slice(0, 3).map(t => ({ t, field: 'checklist' })), conn: null }
}
function shift(ctx, out, a, b, ia, ib, dy) {
  if (b <= a) return
  out.splice(a, b - a, `<g transform="translate(0,${r1(dy)})">${out.slice(a, b).join('')}</g>`)
  for (let i = ia; i < ib; i++) { const it = ctx.items[i]; it.bbox = { ...it.bbox, y: it.bbox.y + dy }; it.box = { ...it.box, y: it.box.y + dy } }
}
/** Graduated halftone (dots shrink away from cx, cy) drawn as real circles (fast in librsvg, unlike big pattern fills). */
const halftoneCorner = (ctx, cx, cy, r, white = false, op = 0.16) => {
  const step = 22, out = [], col = white ? '#FFFFFF' : '#0E0B10'
  for (let y = Math.max(0, cy - r); y <= Math.min(ctx.H, cy + r); y += step) for (let x = Math.max(0, cx - r) + ((y / step) % 2 ? step / 2 : 0); x <= Math.min(ctx.W, cx + r); x += step) {
    const t = 1 - Math.hypot(x - cx, y - cy) / r
    if (t > 0.04) out.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(step * 0.46 * Math.sqrt(t))}"/>`)
  }
  return `<g fill="${col}" opacity="${op}">${out.join('')}</g>`
}
const dotsRect = (x, y, w, h, col, op = 0.08, step = 16) => { const out = []; for (let yy = y + step / 2; yy < y + h; yy += step) for (let xx = x + step / 2 + ((Math.round((yy - y) / step)) % 2 ? step / 2 : 0); xx < x + w; xx += step) out.push(`<circle cx="${r1(xx)}" cy="${r1(yy)}" r="${r1(step * 0.2)}"/>`); return `<g fill="${col}" opacity="${op}">${out.join('')}</g>` }
const confetti = (ctx, box, n, cols) => { const R = ctx.rand, out = []; for (let i = 0; i < n; i++) { const x = box.x + R() * box.w, y = box.y + R() * box.h, s = ctx.W * (0.008 + R() * 0.012), c = cols[i % cols.length]; out.push(R() < 0.4 ? `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(s * 0.8)}" fill="${c}"/>` : `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(s * 2.8)}" height="${r1(s * 1.1)}" fill="${c}" transform="rotate(${Math.round(R() * 180)} ${r1(x)} ${r1(y)})"/>`) } return out.join('') }

// ----- worlds: a kit painted into a region (side panels, polaroid photos, sleeves, covers) -----
const WORLD_BG = { sexy: '#1A1014', sweater: '#9E0F27', christmas: '#0B5D33', caribbean: '#006B52', carnival: '#4B1E8C', afro: '#B5553D', party: '#2B145E' }
export const worldBg = (k) => WORLD_BG[k] || WORLD_BG.party
function world(ctx, kit, x, y, w, h, { props = true, seed = 1 } = {}) {
  const R = rng(seed * 977 + Math.round(x + y)), id = ctx.uid('w'), out = []
  const m = Math.min(w, h)
  if (kit === 'sexy') {
    // deep red / black / gold: black satin ground, a red satin drape, gold sparkles, lipstick kisses
    out.push(`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="url(#satinBlack)"/>`)
    out.push(`<path d="M${r1(x - 10)},${r1(y + h * 0.62)} C${r1(x + w * 0.3)},${r1(y + h * 0.38)} ${r1(x + w * 0.55)},${r1(y + h * 0.95)} ${r1(x + w + 10)},${r1(y + h * 0.5)} L${r1(x + w + 10)},${r1(y + h * 0.82)} C${r1(x + w * 0.6)},${r1(y + h * 1.15)} ${r1(x + w * 0.3)},${r1(y + h * 0.6)} ${r1(x - 10)},${r1(y + h * 0.9)} Z" fill="url(#satinG)"/>`)
    out.push(`<path d="M${r1(x - 10)},${r1(y + h * 0.66)} C${r1(x + w * 0.3)},${r1(y + h * 0.44)} ${r1(x + w * 0.55)},${r1(y + h * 1.0)} ${r1(x + w + 10)},${r1(y + h * 0.56)}" fill="none" stroke="#FFFFFF" stroke-width="${r1(m * 0.02)}" opacity="0.3"/>`)
    for (let i = 0; i < 3; i++) out.push(`<path d="M${r1(x - 20)},${r1(y + h * (0.12 + i * 0.16))} C${r1(x + w * 0.3)},${r1(y + h * (0.02 + i * 0.16))} ${r1(x + w * 0.6)},${r1(y + h * (0.3 + i * 0.12))} ${r1(x + w + 20)},${r1(y + h * (0.08 + i * 0.16))}" fill="none" stroke="#FFFFFF" stroke-width="${r1(m * 0.04)}" opacity="0.07"/>`)
    if (props) out.push(`<g opacity="0.55">${place(PROPS.kiss({ col: '#D7263D' }), x + w * 0.86, y + h * 0.2, m * 0.3, 14)}${place(PROPS.kiss({ col: '#B3122E' }), x + w * 0.1, y + h * 0.42, m * 0.22, -18)}</g>`)
    for (let i = 0; i < 6; i++) out.push(star4(x + R() * w, y + R() * h, m * (0.025 + R() * 0.035), '#F7C531'))
  } else if (kit === 'sweater') {
    const kp = knitPattern(ctx.uid('kw'), '#C8102E', '#FF6B7D', '#8E0B20', Math.max(14, m / 18)); ctx.defs.push(kp.def)
    out.push(`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="url(#${kp.id})"/>`)
    const bh = Math.max(34, m * 0.16)
    out.push(band('knit', R, x, y + h * 0.06, w, bh, { bg: '#0B6B3A', fg: '#F6EAD0', a2: '#F4B41A' }), band('knit', R, x, y + h - bh - h * 0.06, w, bh, { bg: '#0B6B3A', fg: '#F6EAD0', a2: '#F4B41A' }))
  } else if (kit === 'christmas') {
    out.push(`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="#0B5D33"/>`, dotsRect(x, y, w, h, '#FFFFFF', 0.07, 20))
    out.push(band('candy', R, x, y + h - m * 0.1, w, m * 0.1, {}))
  } else if (kit === 'caribbean') {
    out.push(`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="#007A5E"/>`)
    const cx = x + w / 2, cy = y + h, rr = Math.hypot(w, h)
    for (let i = 0; i < 12; i++) { const a0 = Math.PI + (Math.PI * i) / 12, a1 = a0 + Math.PI / 24; out.push(`<path d="M${r1(cx)},${r1(cy)} L${r1(cx + Math.cos(a0) * rr)},${r1(cy + Math.sin(a0) * rr)} L${r1(cx + Math.cos(a1) * rr)},${r1(cy + Math.sin(a1) * rr)}Z" fill="${i % 2 ? '#FCD116' : '#00A86B'}" opacity="0.55"/>`) }
  } else if (kit === 'carnival') {
    out.push(`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="#4B1E8C"/>`, band('sequin', R, x, y + h - m * 0.14, w, m * 0.14, {}))
  } else if (kit === 'afro') {
    out.push(`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="#B5553D"/>`, band('geo', R, x, y, w, m * 0.12, {}), band('geo', R, x, y + h - m * 0.12, w, m * 0.12, {}))
  } else {
    out.push(`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="#2B145E"/>`)
    for (let i = 0; i < 3; i++) { const bx = x + w * (0.2 + i * 0.3); out.push(`<path d="M${r1(bx)},${r1(y)} L${r1(bx - w * 0.22)},${r1(y + h)} L${r1(bx + w * 0.22)},${r1(y + h)} Z" fill="url(#spot)"/>`) }
    out.push(confetti(ctx, { x, y, w, h }, 14, ['#FFD400', '#FF3D7F', '#00BFB3']))
  }
  return `<defs><clipPath id="${id}"><rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}"/></clipPath></defs><g clip-path="url(#${id})">${out.join('')}</g>`
}
/** A side word ("Sexy", "Ugly") drawn in its world's type style. */
function sideWord(ctx, kit, t, box, { bg } = {}) {
  const st = {
    sexy: { fk: 'pacifico', fill: '#F7C531', stroke: '#140A0A', cased: (s) => s, bg: '#1A1014' },
    sweater: { fk: 'titan', fill: '#F6EAD0', stroke: '#140A0A', cased: (s) => s, bg: '#9E0F27', extrude: '#0B6B3A' },
    christmas: { fk: 'lobster', fill: '#FFFFFF', stroke: '#C8102E', cased: (s) => s, bg: '#0B5D33' },
    caribbean: { fk: 'bowlby', fill: '#FCD116', stroke: '#140A0A', cased: (s) => s.toUpperCase(), bg: '#006B52' },
    carnival: { fk: 'shrikhand', fill: '#FFD400', stroke: '#140A0A', cased: (s) => s, bg: '#4B1E8C' },
    afro: { fk: 'bungee', fill: '#F2CC8F', stroke: '#140A0A', cased: (s) => s.toUpperCase(), bg: '#B5553D' },
    sweaterSign: { fk: 'titan', fill: '#D7263D', stroke: '#140A0A', cased: (s) => s, bg: '#F4C21A', extrude: '#0B6B3A' },
    party: { fk: 'righteous', fill: '#FFD400', stroke: '#140A0A', cased: (s) => s.toUpperCase(), bg: '#2B145E' },
  }[kit] || { fk: ctx.fonts.head, fill: '#FFFFFF', stroke: '#140A0A', cased: (s) => s.toUpperCase(), bg: '#2B145E' }
  const tt = st.cased(t)
  const s = fitSize(st.fk, tt, box.w * 0.94, box.h, 400); const b = lineBox(st.fk, tt, s)
  const x = box.x + (box.w - b.w) / 2, y = box.y + (box.h - b.h) / 2 - b.top
  const d = textPath(font(st.fk), tt, x - b.x1, y, s)
  const depth = s * 0.07
  const ex = st.extrude ? extrudeLayers(d, depth, st.extrude) : `<path d="${d}" fill="#140A0A" transform="translate(${r1(depth * 0.6)},${r1(depth * 0.8)})"/>`
  const fill = kit === 'sexy' ? 'url(#goldG)' : st.fill
  ctx.items.push({ id: `title-${ctx.items.length}`, field: 'title', text: tt, font: st.fk, size: r1(s), box, bbox: { x, y: y + b.top, w: b.w, h: b.h }, fill: st.fill, bg: bg || st.bg, outline: st.stroke, anim: { enter: 'slam', order: ctx.items.length } })
  return `<g>${ex}<path d="${d}" fill="${fill}" stroke="${st.stroke}" stroke-width="${r1(s * 0.05)}" stroke-linejoin="round" paint-order="stroke"/>${kit === 'sexy' ? `<path d="${d}" fill="url(#flake)" opacity="0.7"/>${glints(ctx.rand, { x, y: y + b.top, w: b.w, h: b.h }, 4)}` : ''}</g>`
}
const sideProps = { sexy: ['kiss', 'heel'], sweater: ['pompom', 'snowflake'], christmas: ['ornament', 'candycane'], caribbean: ['palm', 'speakers'], carnival: ['feather', 'sparkle'], afro: ['shaker', 'logdrum'], party: ['disco', 'mic'] }
const heroOf = { sexy: 'satinTop', sweater: 'sweaterUgly', christmas: 'ornaments', caribbean: 'speakers', carnival: 'feathers', afro: 'keys', party: 'disco' }
/** Two kits for the two sides of a face-off (or theme vs party). */
function sides(ctx) {
  const g = splitTitle(ctx.F.title), th = ctx.kit.theme
  let a = sideKit(g[0]?.t) || th[0] || 'party', b = isFaceoff(g) ? sideKit(g[2]?.t) : null
  if (!b || b === a) b = th.find(k => k !== a) || 'party'
  return [a, b]
}
const propSvg = (name, c) => (PROPS[name] ? PROPS[name](c) : '')

T.ballot = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx
  const { story, square } = fmt(ctx)
  const [ka, kb] = sides(ctx)
  const out = [motifSvg(ctx, 'rainbow', { base: A.bg, c1: A.accent, c2: B.accent, cy: H * 0.55, cols: [A.accent, A.bg, B.accent, A.s2, B.s2, A.s1, '#FF3D7F', '#00BFB3'] }), halftoneCorner(ctx, W, 0, W * 0.8, true, 0.18), halftoneCorner(ctx, 0, H, W * 0.7, false, 0.14)]
  const cx = W * 0.085, cy = H * (story ? 0.07 : 0.05), cw = W - cx * 2, ch = H * (story ? 0.8 : square ? 0.84 : 0.79)
  const tilt = ctx.spec.variant?.tilt ?? -1.8
  const paper = A.paper
  const card = [`<g filter="url(#drop)"><rect x="${r1(cx)}" y="${r1(cy)}" width="${r1(cw)}" height="${r1(ch)}" fill="${paper}"/></g>`, `<rect x="${r1(cx + 14)}" y="${r1(cy + 14)}" width="${r1(cw - 28)}" height="${r1(ch - 28)}" fill="none" stroke="${ctx.ink}" stroke-width="3"/>`]
  const hh = ch * (square ? 0.3 : story ? 0.26 : 0.28)
  const head = ctx.ink
  card.push(`<rect x="${r1(cx + 14)}" y="${r1(cy + 14)}" width="${r1(cw - 28)}" height="${r1(hh)}" fill="${head}"/>`, dotsRect(cx + 14, cy + 14, cw - 28, hh, '#FFFFFF', 0.07))
  card.push(titleBlock(ctx, { title: F.title, box: { x: cx + 48, y: cy + 36, w: cw - 96 - W * 0.09, h: hh - 44 }, effect: ctx.spec.effect, faces: ctx.faces(head) }).svg)
  const rowsTop = cy + 14 + hh + ch * 0.028
  const cr_ = checkRows(ctx)
  const vs = !!cr_.conn
  const optH = ch * (square ? 0.125 : story ? 0.12 : 0.118)
  if (!vs) cr_.items.length = Math.min(cr_.items.length, square ? 2 : 2)
  const ox = cx + 46, ow = cw - 92
  cr_.items.forEach((o, i) => {
    const oy = rowsTop + i * optH * 1.12
    const kit = i === 0 ? ka : kb
    const bx = optH * 0.66, by = oy + (optH - bx) / 2
    card.push(`<g filter="url(#dropS)">${world(ctx, kit, ox, oy, ow, optH, { props: false, seed: i + 3 })}</g><rect x="${r1(ox)}" y="${r1(oy)}" width="${r1(ow)}" height="${r1(optH)}" fill="none" stroke="${ctx.ink}" stroke-width="4"/>`)
    card.push(`<rect x="${r1(ox + optH * 0.22)}" y="${r1(by)}" width="${r1(bx)}" height="${r1(bx)}" fill="#FFFFFF" stroke="${ctx.ink}" stroke-width="5"/>`)
    card.push(`<path d="M${r1(ox + optH * 0.22 + bx * 0.14)},${r1(by + bx * 0.52)} l${r1(bx * 0.3)},${r1(bx * 0.34)} l${r1(bx * 0.82)},${r1(-bx * 1.02)}" fill="none" stroke="#D7263D" stroke-width="${r1(bx * 0.2)}" stroke-linecap="round" stroke-linejoin="round"/>`)
    const tx = ox + optH * 0.22 + bx * 1.5, tw = ow - (tx - ox) - optH * 1.25
    if (o.field === 'title') card.push(sideWord(ctx, kit, o.t, { x: tx, y: oy + optH * 0.06, w: tw, h: optH * 0.88 }))
    else card.push(fitText(ctx, { field: 'checklist', t: o.t.toUpperCase(), fk: fonts.head, box: { x: tx, y: oy + optH * 0.18, w: tw, h: optH * 0.64 }, anchor: 'start', fill: '#FFFFFF', bg: worldBg(kit), stroke: ctx.ink, outline: ctx.ink, max: 120 }))
    const pn = (sideProps[kit] || sideProps.party)[i % 2 ? 1 : 0]
    card.push(place(propSvg(pn), ox + ow - optH * 0.62, oy + optH * 0.5, optH * 1.05, i ? 8 : -10, { shadow: true }))
  })
  const infoTop = rowsTop + cr_.items.length * optH * 1.12 + ch * 0.012
  const infoH = cy + ch - infoTop - ch * 0.11
  const rows = rowsFor(F, infoH)
  card.push(ruledRows(ctx, rows, { x: ox, y: infoTop, w: ow, h: infoH, bg: paper, ink: ctx.ink, accent: mix(B.accent, ctx.ink, 0.35), valueF: fonts.cond, labelF: fonts.mono }))
  // lipstick kiss on the card (sexy) / pompom (sweater) as a cheeky mark
  if (ctx.kit.has('sexy')) card.push(`<g opacity="0.85">${place(PROPS.kiss(), cx + cw * 0.86, cy + ch * 0.93, W * 0.14, -16)}</g>`)
  out.push(`<g transform="rotate(${tilt} ${W / 2} ${H / 2})">${card.join('')}${tape(cx + cw * 0.2, cy + 4, W * 0.17, W * 0.045, -8)}${tape(cx + cw * 0.84, cy + 2, W * 0.15, W * 0.045, 7)}</g>`)
  // party layer: crowd along the bottom, disco ball hanging over the header corner, CTA "ballot stamp" sticker
  out.push(crowd(ctx.rand, -20, H * (story ? 0.86 : 0.85), W + 40, H * (story ? 0.15 : 0.16), ctx.ink))
  out.push(`<line x1="${r1(W * 0.9)}" y1="0" x2="${r1(W * 0.9)}" y2="${r1(cy + hh * 0.2)}" stroke="${ctx.ink}" stroke-width="3"/>`, place(PROPS.disco(), W * 0.9, cy + hh * 0.3, W * (square ? 0.19 : 0.23), 0, { shadow: true }))
  out.push(ctaSticker(ctx, { cx: W * 0.64, cy: cy + ch - ch * 0.02, w: W * 0.5, h: H * (square ? 0.1 : 0.085), fill: B.accent, color: on(B.accent, [ctx.ink, '#FFFFFF']), rot: -5 }))
  return out.join('')
}

T.clothesline = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const { story, square } = fmt(ctx)
  const [ka, kb] = sides(ctx)
  const g = splitTitle(F.title), vs = isFaceoff(g)
  const out = [motifSvg(ctx, 'rays', { base: A.bg, c1: mix(A.bg, A.s1, 0.35), c2: mix(A.bg, A.accent, 0.3), cy: H * 0.3 }), halftoneCorner(ctx, 0, H, W, false, 0.22), halftoneCorner(ctx, W, H * 0.3, W * 0.6, true, 0.1)]
  const ly = H * (story ? 0.08 : 0.06)
  out.push(`<path d="M-10,${r1(ly)} Q${W / 2},${r1(ly + H * 0.03)} ${W + 10},${r1(ly)}" fill="none" stroke="#E9D8A6" stroke-width="5"/>`)
  if (ctx.kit.has('christmas')) out.push(band('lights', rand, -20, ly - 4, W + 40, H * 0.05, {}))
  const gw = W * (square ? 0.34 : story ? 0.46 : 0.44)
  const items = vs ? [heroOf[ka] || 'disco', heroOf[kb] || 'disco'] : [ctx.kit.heroes[0], 'disco', ctx.kit.heroes.find(h => h !== ctx.kit.heroes[0] && h !== 'disco') || 'booth'].slice(0, square ? 2 : 3)
  const n = items.length, xs = n === 2 ? [0.27, 0.73] : [0.18, 0.5, 0.82]
  const sz = n === 2 ? gw : gw * 0.72
  items.forEach((it, i) => {
    const x = W * xs[i], rot = (i % 2 ? 1 : -1) * (3 + rand() * 3)
    const isGarment = it === 'sweaterUgly' || it === 'satinTop'
    out.push(`<g transform="rotate(${r1(rot)} ${r1(x)} ${r1(ly)})">${isGarment ? place(PROPS.hanger(), x, ly + sz * 0.12, sz * 0.62) : `<line x1="${r1(x)}" y1="${r1(ly)}" x2="${r1(x)}" y2="${r1(ly + sz * 0.16)}" stroke="#E9D8A6" stroke-width="3"/>`}${place(propSvg(it), x, ly + sz * (isGarment ? 0.66 : 0.66), sz, 0, { shadow: true })}</g>`)
    out.push(peg(x + (isGarment ? -sz * 0.18 : 0), ly + 4, 1.1, rot), isGarment ? peg(x + sz * 0.18, ly + 6, 1.1, -rot) : '')
  })
  let y = ly + sz * 1.22
  if (vs) {
    // VS burst between the garments and hanging signs with the two side words
    out.push(sticker(ctx, { cx: W / 2, cy: ly + gw * 0.48, w: W * (square ? 0.17 : 0.2), shape: 'burst', fill: '#D7263D', color: '#F6EAD0', rot: -8, lines: [{ field: 'title', t: g[1].t.toUpperCase().replace(/\.$/, ''), fk: fonts.head }] }))
    const sh = H * (square ? 0.12 : story ? 0.09 : 0.11), sw = W * 0.38
    ;[[ka, g[0].t, 0.27, -4], [kb, g[2].t, 0.73, 4]].forEach(([kit, t, fx, rot], i) => {
      const sx = W * fx, sy = ly + gw * 1.2
      const signBg = kit === 'sexy' ? '#140A0A' : kit === 'sweater' ? '#F4C21A' : worldBg(kit)
      out.push(`<g transform="rotate(${rot} ${r1(sx)} ${r1(sy)})"><line x1="${r1(sx)}" y1="${r1(sy - sh * 0.75)}" x2="${r1(sx)}" y2="${r1(sy)}" stroke="#E9D8A6" stroke-width="3"/><g filter="url(#drop)"><rect x="${r1(sx - sw / 2)}" y="${r1(sy)}" width="${r1(sw)}" height="${r1(sh)}" fill="${signBg}" stroke="${ctx.ink}" stroke-width="4"/></g>${kit === 'sweater' ? stitches(sx - sw / 2 + 9, sy + 9, sw - 18, sh - 18, '#C8102E', 3) : `<rect x="${r1(sx - sw / 2 + 8)}" y="${r1(sy + 8)}" width="${r1(sw - 16)}" height="${r1(sh - 16)}" fill="none" stroke="#E9B10A" stroke-width="2"/>`}<circle cx="${r1(sx)}" cy="${r1(sy + 6)}" r="6" fill="#E9B10A" stroke="${ctx.ink}" stroke-width="2"/>${sideWord(ctx, kit === 'sweater' ? 'sweaterSign' : kit, t, { x: sx - sw / 2 + 16, y: sy + sh * 0.1, w: sw - 32, h: sh * 0.82 }, { bg: signBg })}</g>`)
    })
    y = ly + gw * 1.2 + sh + H * 0.035
  }
  // title banner (the shared noun for a face-off, else the whole title), slanted, bleeding off both edges
  const bannerT = vs ? (g[3]?.t || '') : F.title
  const bh = H * (square ? 0.15 : story ? 0.13 : 0.15) * (vs ? 1 : 1.5)
  if (bannerT) {
    const bcol = B.accent
    out.push(`<g transform="rotate(-3 ${W / 2} ${r1(y + bh / 2)})"><g filter="url(#drop)"><rect x="-30" y="${r1(y)}" width="${W + 60}" height="${r1(bh)}" fill="${bcol}"/></g><rect x="-30" y="${r1(y + 8)}" width="${W + 60}" height="4" fill="${ctx.ink}" opacity="0.5"/><rect x="-30" y="${r1(y + bh - 12)}" width="${W + 60}" height="4" fill="${ctx.ink}" opacity="0.5"/>${titleBlock(ctx, { title: bannerT, box: { x: W * 0.05, y: y + bh * 0.12, w: W * 0.9, h: bh * 0.76 }, effect: ctx.spec.effect, faces: ctx.faces(bcol), maxLines: vs ? 2 : 3 }).svg}</g>`)
    y += bh + H * 0.03
  }
  // date + time, venue bar, CTA sticker, crowd
  const left = H - y - H * 0.03
  const dt = [F.dateLong && { field: 'date', t: F.dateLong }, F.time && { field: 'time', t: F.time }].filter(Boolean)
  const dh = Math.min(left * 0.24, H * 0.06)
  out.push(fitText(ctx, { ...dt[0], fk: fonts.cond, box: { x: W * 0.06, y, w: W * (dt[1] ? 0.52 : 0.88), h: dh }, anchor: 'start', fill: on(A.bg, [A.accent, B.accent, A.paper]), bg: A.bg }))
  if (dt[1]) out.push(fitText(ctx, { ...dt[1], fk: fonts.cond, box: { x: W * 0.62, y, w: W * 0.32, h: dh }, anchor: 'end', fill: on(A.bg, [A.paper, '#FFFFFF']), bg: A.bg }))
  y += dh + left * 0.06
  const vh = Math.min(left * 0.42, H * (0.06 + (F.address ? 0.025 : 0) + (F.lineup.length ? 0.03 : 0))), vbg = A.accent
  out.push(`<g filter="url(#dropS)"><rect x="${r1(W * 0.06)}" y="${r1(y)}" width="${r1(W * 0.88)}" height="${r1(vh)}" fill="${vbg}" stroke="${ctx.ink}" stroke-width="3"/></g>`)
  out.push(stackText(ctx, [{ field: 'venue', t: F.venue.toUpperCase(), fk: fonts.cond, fill: on(vbg, [ctx.ink, '#FFFFFF']), bg: vbg, wt: 1.6 }, ...(F.address ? [{ field: 'address', t: F.address, fk: fonts.mono, fill: on(vbg, [ctx.ink, '#FFFFFF']), bg: vbg, wt: 0.8 }] : []), ...(F.lineup.length ? [{ field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, fill: on(vbg, [ctx.ink, '#FFFFFF']), bg: vbg, wt: 0.9 }] : [])], { x: W * 0.1, y: y + vh * 0.08, w: W * 0.8, h: vh * 0.84 }))
  y += vh + left * 0.05
  const restH = H - y
  out.push(crowd(rand, -20, H - restH * 0.95, W + 40, restH * 0.95, mix(A.bg, ctx.ink, 0.7)))
  out.push(ctaSticker(ctx, { cx: W / 2, cy: y + Math.min(restH * 0.45, H * 0.055), w: W * 0.62, h: Math.min(restH * 0.75, H * 0.095), fill: ctx.ink, color: '#F6EAD0', rot: -2, shape: 'rect' }))
  return out.join('')
}

T.versus = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const { story, square } = fmt(ctx)
  const [ka, kb] = sides(ctx)
  let g = splitTitle(F.title); const vs = isFaceoff(g)
  if (!vs) { const w = F.title.split(' '); const h = Math.ceil(w.length / 2); g = [{ t: w.slice(0, h).join(' ') }, { t: '' }, { t: w.slice(h).join(' ') }] }
  const footH = H * (square ? 0.2 : story ? 0.17 : 0.19), fieldH = H - footH
  const nounT = vs ? g[3]?.t || '' : ''
  const nounH = nounT ? fieldH * (square ? 0.2 : 0.17) : 0
  const sH = fieldH - nounH
  // jagged diagonal seam
  const yL = sH * 0.62, yR = sH * 0.38, seam = []
  for (let i = 0; i <= 10; i++) { const t = i / 10; seam.push([W * t, yL + (yR - yL) * t + (i % 2 ? -1 : 1) * sH * 0.025]) }
  const pathA = `M0,0 L${W},0 ${seam.slice().reverse().map(p => `L${r1(p[0])},${r1(p[1])}`).join(' ')} Z`
  const idA = ctx.uid('va'), idB = ctx.uid('vb')
  const out = [`<defs><clipPath id="${idA}"><path d="${pathA}"/></clipPath><clipPath id="${idB}"><path d="M0,${r1(yL)} ${seam.map(p => `L${r1(p[0])},${r1(p[1])}`).join(' ')} L${W},${r1(fieldH)} L0,${r1(fieldH)} Z"/></clipPath></defs>`]
  out.push(`<g clip-path="url(#${idB})">${world(ctx, kb, 0, 0, W, fieldH, { seed: 5 })}</g>`, `<g clip-path="url(#${idA})">${world(ctx, ka, 0, 0, W, fieldH, { seed: 9 })}</g>`)
  out.push(`<path d="M${seam.map(p => `${r1(p[0])},${r1(p[1])}`).join(' L')}" fill="none" stroke="#FFFFFF" stroke-width="16" stroke-linejoin="miter"/><path d="M${seam.map(p => `${r1(p[0])},${r1(p[1])}`).join(' L')}" fill="none" stroke="${ctx.ink}" stroke-width="6"/>`)
  // side words fill their halves; props in the opposite corners (balance)
  const wa = { x: W * 0.04, y: sH * 0.03, w: W * 0.62, h: sH * 0.27 }, wb = { x: W * 0.36, y: sH * 0.67, w: W * 0.6, h: sH * 0.3 }
  const [pa1, pa2] = sideProps[ka] || sideProps.party, [pb1, pb2] = sideProps[kb] || sideProps.party
  out.push(place(propSvg(heroOf[ka] === 'satinTop' ? 'heel' : pa1), W * 0.84, sH * 0.2, W * 0.26, -12, { shadow: true }), place(propSvg(pa2 === 'heel' ? 'kiss' : pa2), W * 0.13, sH * 0.43, W * 0.16, 10, { shadow: true }))
  out.push(place(propSvg(heroOf[kb] === 'sweaterUgly' ? 'sweaterUgly' : pb1), W * 0.18, sH * 0.76, W * (square ? 0.22 : 0.28), -8, { shadow: true }), place(propSvg(pb2 === 'snowflake' ? 'pompom' : pb2), W * 0.88, sH * 0.52, W * 0.13, 12, { shadow: true }))
  // the collision: shards + flash + burst + VS
  const vx = W * 0.44, vy = yL + (yR - yL) * 0.44, vr = W * (square ? 0.12 : 0.145)
  const shards = []; for (let i = 0; i < 9; i++) { const a = (Math.PI * 2 * i) / 9 + rand() * 0.3, L = vr * (1.5 + rand() * 0.9); shards.push(`<polygon points="${r1(vx + Math.cos(a - 0.08) * vr * 0.6)},${r1(vy + Math.sin(a - 0.08) * vr * 0.6)} ${r1(vx + Math.cos(a) * L)},${r1(vy + Math.sin(a) * L)} ${r1(vx + Math.cos(a + 0.1) * vr * 0.6)},${r1(vy + Math.sin(a + 0.1) * vr * 0.6)}" fill="${i % 2 ? '#FFFFFF' : '#FFD400'}" stroke="${ctx.ink}" stroke-width="3"/>`) }
  out.push(`<g filter="url(#drop)">${shards.join('')}</g>`, sideWord(ctx, ka, g[0].t, wa), sideWord(ctx, kb, g[2].t, wb), `<g filter="url(#drop)"><polygon points="${burstPts(vx, vy, vr * 1.12, vr * 0.78, 12, 0.2, rand)}" fill="#FFFFFF"/><polygon points="${burstPts(vx, vy, vr, vr * 0.7, 12, 0.2, rand)}" fill="#D7263D" stroke="${ctx.ink}" stroke-width="5" stroke-linejoin="round"/></g>`)
  if (vs) { const n0 = ctx.items.length; const vt = titleBlock(ctx, { title: g[1].t.replace(/\.$/, ''), box: { x: vx - vr * 0.62, y: vy - vr * 0.48, w: vr * 1.24, h: vr * 0.9 }, effect: 'extrude', faces: { face: '#F6EAD0', deep: ctx.ink, outline: ctx.ink, conn: '#F6EAD0', connStroke: ctx.ink, bg: '#D7263D' } }); out.push(`<g transform="rotate(-10 ${r1(vx)} ${r1(vy)})">${vt.svg}</g>`); void n0 }
  else out.push(place(PROPS.mic(), vx, vy, vr * 1.2, 0))
  // the shared noun on a tilted ink banner
  if (nounT) {
    const nb = B.accent === '#F7C531' || lum(B.accent) > 0.5 ? '#D7263D' : B.accent
    out.push(`<g transform="rotate(-2.5 ${W / 2} ${r1(sH + nounH / 2)})"><g filter="url(#drop)"><rect x="-30" y="${r1(sH - nounH * 0.02)}" width="${W + 60}" height="${r1(nounH * 0.98)}" fill="${nb}"/></g><rect x="-30" y="${r1(sH + nounH * 0.06)}" width="${W + 60}" height="3" fill="${ctx.ink}" opacity="0.5"/><rect x="-30" y="${r1(sH + nounH * 0.86)}" width="${W + 60}" height="3" fill="${ctx.ink}" opacity="0.5"/>${titleBlock(ctx, { title: nounT, box: { x: W * 0.05, y: sH + nounH * 0.12, w: W * 0.9, h: nounH * 0.72 }, effect: ctx.spec.effect, faces: ctx.faces(nb), maxLines: 1 }).svg}</g>`)
  }
  // footer: crowd silhouette rising into the field + details
  out.push(`<rect x="0" y="${r1(fieldH)}" width="${W}" height="${r1(footH)}" fill="${ctx.ink}"/>`, `<g opacity="0.16">${crowd(rand, -20, fieldH + footH * 0.3, W + 40, footH * 0.72, '#FFFFFF')}</g>`)
  const fy = fieldH + footH * 0.12, fh = footH * 0.8
  const line1 = [F.dateShort, F.time].filter(Boolean).join(' · ')
  const fl = [{ field: 'when', t: line1, fk: fonts.head, fill: '#FFFFFF', bg: ctx.ink, wt: 1.3 }, { field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: on(ctx.ink, [B.accent, A.accent, '#FFD400']), bg: ctx.ink, wt: 1.1 }]
  if (F.address) fl.push({ field: 'address', t: F.address, fk: fonts.mono, fill: '#F6EAD0', bg: ctx.ink, wt: 0.55 })
  if (F.lineup.length) fl.push({ field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, fill: '#F6EAD0', bg: ctx.ink, wt: 0.7 })
  out.push(stackText(ctx, fl, { x: W * 0.05, y: fy, w: W * 0.6, h: fh }, { anchor: 'start' }))
  out.push(ctaSticker(ctx, { cx: W * 0.82, cy: fieldH + footH * 0.5, w: W * 0.3, h: footH * 0.62, fill: '#FFD400', color: ctx.ink, rot: 6 }))
  return out.join('')
}

T.riso = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const { story, square } = fmt(ctx)
  const paper = A.paper, ink1 = on(paper, [A.bg, B.bg, A.accent], 3)
  const hue = (h) => { const [r, g, b] = hexRgb(h).map(v => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (x * 60 + 360) % 360 }
  const far = (c) => { const d = Math.abs(hue(c) - hue(ink1)); return Math.min(d, 360 - d) > 60 }
  const ink2 = [B.accent, A.accent, A.s2, B.s2, A.s1, B.s1].find(c => c && cr(c, paper) >= 2.5 && far(c)) || '#E5116B'
  const out = [`<rect width="${W}" height="${H}" fill="${paper}"/>`]
  // spotlight beams in ink2 halftone + disco ball
  const dbx = W * 0.5, dby = H * (story ? 0.12 : 0.1), dbr = W * (square ? 0.16 : 0.22)
  const beams = [[-0.35, 0.12], [0.35, 0.12], [-0.1, 0.06], [0.12, 0.07]]
  const bid = ctx.uid('bm')
  out.push(`<defs><clipPath id="${bid}">${beams.map(([dx, wd]) => `<path d="M${r1(dbx)},${r1(dby)} L${r1(dbx + W * (dx - wd))},${H} L${r1(dbx + W * (dx + wd))},${H} Z"/>`).join('')}</clipPath></defs><g clip-path="url(#${bid})"><rect width="${W}" height="${H}" fill="${ink2}" opacity="0.28"/>${halftoneCorner(ctx, dbx, dby, H * 0.9, false, 0.12)}</g>`)
  out.push(`<line x1="${r1(dbx)}" y1="0" x2="${r1(dbx)}" y2="${r1(dby - dbr * 0.35)}" stroke="${ctx.ink}" stroke-width="3"/>`, place(PROPS.disco(), dbx, dby + dbr * 0.08, dbr, 0, { shadow: true }))
  // theme stickers either side of the ball
  const tp = ctx.kit.theme.flatMap(k => sideProps[k] || []).filter(p => p !== 'disco')
  const tp2 = tp.length ? tp : ['mic', 'burst']
  out.push(place(propSvg(tp2[0]), W * 0.16, dby + dbr * 0.1, W * 0.2, -14, { shadow: true }), place(propSvg(tp2[1] || tp2[0]), W * 0.85, dby + dbr * 0.2, W * 0.19, 12, { shadow: true }))
  // huge title with misregistered ink2 ghost
  const facts = detailRows(F).length
  const tTop = dby + dbr * 0.75, tH = H * (story ? 0.36 : square ? 0.34 : 0.36) + (facts <= 3 ? H * 0.05 : 0)
  const box = { x: W * 0.05, y: tTop, w: W * 0.9, h: tH }
  const n0 = ctx.items.length
  const ghost = titleBlock(ctx, { title: F.title, box, effect: ctx.spec.effect, faces: ctx.faces(paper, false, true), flat: ink2 })
  ctx.items.length = n0
  out.push(`<g transform="translate(10,8)" opacity="0.75">${ghost.svg}</g>`)
  const tb = titleBlock(ctx, { title: F.title, box, effect: ctx.spec.effect, faces: { ...ctx.faces(paper, false, true), face: ink1, face2: ink1, conn: ink2 } })
  out.push(tb.svg)
  // details: date/time burst left, venue tape label right, lineup line
  let y = tb.used.y + tb.used.h + H * 0.025
  const dR = W * (square ? 0.22 : 0.27)
  const sFill = cr(ink2, '#FFFFFF') >= 4.5 || cr(ink2, ctx.ink) >= 4.5 ? ink2 : ink1
  out.push(sticker(ctx, { cx: W * 0.2, cy: y + dR * 0.5, w: dR, shape: 'burst', fill: sFill, color: on(sFill, ['#FFFFFF', ctx.ink]), rot: -10, lines: [F.wk3 && { field: 'date', t: F.wk3, fk: fonts.cond, wt: 0.7 }, F.md && { field: 'date', t: F.md, fk: fonts.head, wt: 1.2 }, F.time && { field: 'time', t: F.time, fk: fonts.cond, wt: 0.7 }].filter(Boolean) }))
  const vx = W * 0.4, vw = W * 0.55, vh = dR * 0.62
  out.push(`<g transform="rotate(3 ${r1(vx + vw / 2)} ${r1(y + vh / 2)})"><g filter="url(#dropS)"><rect x="${r1(vx)}" y="${r1(y + dR * 0.12)}" width="${r1(vw)}" height="${r1(vh)}" fill="${ink1}"/></g>${stackText(ctx, [{ field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: on(ink1, [paper, '#FFFFFF']), bg: ink1, wt: 1.4 }, ...(F.address ? [{ field: 'address', t: F.address, fk: fonts.mono, fill: on(ink1, [paper, '#FFFFFF']), bg: ink1, wt: 0.7 }] : [])], { x: vx + 18, y: y + dR * 0.12 + vh * 0.1, w: vw - 36, h: vh * 0.8 })}${tape(vx + 10, y + dR * 0.14, W * 0.12, W * 0.035, -30)}</g>`)
  y += dR * 1.05
  if (F.lineup.length) { out.push(fitText(ctx, { field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, box: { x: W * 0.06, y, w: W * 0.88, h: H * 0.045 }, fill: on(paper, [ink1, ctx.ink]), bg: paper })); y += H * 0.055 }
  // dance floor: crowd in ink1 with the DJ booth in front, CTA sticker on top
  const cH = Math.max(H * 0.14, H - y)
  out.push(crowd(rand, -20, H - cH * 0.85, W + 40, cH * 0.85, ink1))
  out.push(place(PROPS.booth({ accent: ink2 }), W * 0.5, H - cH * 0.42, Math.min(W * 0.48, cH * 1.05), 0, { shadow: true }))
  out.push(ctaSticker(ctx, { cx: W * 0.78, cy: H - cH * 0.78, w: W * 0.38, h: Math.min(cH * 0.48, H * 0.1), fill: '#FFFFFF', color: ctx.ink, rot: -6 }))
  return out.join('')
}

T.editorial = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const { story, square } = fmt(ctx)
  const paper = A.paper
  const bk = ctx.kit.bands[0] === 'crowd' ? 'sequin' : ctx.kit.bands[0]
  const bh = H * 0.035
  const out = [`<rect width="${W}" height="${H}" fill="${paper}"/>`, halftoneCorner(ctx, W * 0.9, H * 0.35, W * 0.55, false, 0.2)]
  out.push(band(bk === 'satin' ? 'satin' : bk, rand, 0, 0, W, bh, { bg: A.bg, fg: A.paper }), band(bk === 'satin' ? 'satin' : bk, rand, 0, H - bh, W, bh, { bg: A.bg, fg: A.paper }))
  const pad = W * 0.06
  const rows = detailRows(F)
  const few = rows.length <= 3
  const tTop = bh + H * 0.03, tH = H * (story ? 0.46 : square ? 0.44 : 0.48) + (few ? H * 0.04 : 0)
  const tb = titleBlock(ctx, { title: F.title, box: { x: pad, y: tTop, w: W - pad * 2, h: tH }, effect: ctx.spec.effect, faces: ctx.faces(paper, false, true), justify: ctx.spec.effect !== 'brush', align: 'start' })
  out.push(tb.svg)
  // sticker bomb zone: big hero prop die-cut sticker + time burst + theme sticker
  const zy = tb.used.y + tb.used.h + H * 0.02, zH = H - zy - bh - H * 0.03
  const hero = ctx.kit.heroes[0]
  const hs = Math.min(zH * 0.95, W * 0.4)
  out.push(`<g transform="rotate(8 ${r1(W - pad - hs / 2)} ${r1(zy + zH / 2)})"><circle cx="${r1(W - pad - hs / 2)}" cy="${r1(zy + zH * 0.5)}" r="${r1(hs * 0.52)}" fill="#FFFFFF" filter="url(#drop)"/><circle cx="${r1(W - pad - hs / 2)}" cy="${r1(zy + zH * 0.5)}" r="${r1(hs * 0.46)}" fill="${worldBg(ctx.kit.theme[0] || 'party')}"/>${place(propSvg(hero), W - pad - hs / 2, zy + zH * 0.5, hs * 0.72, 0)}</g>`)
  if (F.start) out.push(sticker(ctx, { cx: W - pad - hs * 0.9, cy: zy + zH * 0.1, w: W * 0.2, shape: 'burst', fill: B.accent, color: on(B.accent, [ctx.ink, '#FFFFFF']), rot: -12, lines: [{ field: 'time', t: F.start, fk: fonts.head }] }))
  const sp = (ctx.kit.theme.flatMap(k => sideProps[k] || [])[0]) || 'mic'
  out.push(place(propSvg(sp), pad + W * 0.04, tb.used.y + tb.used.h - W * 0.02, W * 0.13, -16, { shadow: true }))
  // rows on the left, CTA tape across the bottom
  const rw = W - pad * 2 - hs * 1.05 - (F.start ? W * 0.09 : 0)
  const rH = zH * 0.72
  out.push(ruledRows(ctx, rowsFor(F, rH), { x: pad, y: zy + zH * 0.02, w: rw, h: rH, bg: paper, ink: ctx.ink, accent: on(paper, [A.bg, B.deep]), valueF: fonts.cond, labelF: fonts.mono, maxV: 70 }))
  out.push(ctaSticker(ctx, { cx: pad + rw * 0.5, cy: zy + zH * 0.88, w: Math.min(rw, W * 0.56), h: zH * 0.18, fill: ctx.ink, color: on(ctx.ink, [B.accent, '#FFD400']), rot: -2, shape: 'pill' }))
  return out.join('')
}

T.ticket = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const { story, square } = fmt(ctx)
  const k0 = ctx.kit.theme[0] || 'party'
  const out = [world(ctx, k0, 0, 0, W, H, { seed: 2 }), `<rect width="${W}" height="${H}" fill="${ctx.ink}" opacity="0.18"/>`, confetti(ctx, { x: 0, y: 0, w: W, h: H }, 26, [A.accent, B.accent, '#FFFFFF', '#FFD400'])]
  // hero prop peeking behind the ticket top-right, party prop bottom-left
  out.push(place(propSvg(ctx.kit.heroes[0]), W * 0.76, H * (story ? 0.17 : 0.15), W * 0.42, 12, { shadow: true }))
  out.push(`<line x1="${r1(W * 0.2)}" y1="0" x2="${r1(W * 0.2)}" y2="${r1(H * 0.07)}" stroke="#FFFFFF" stroke-width="3"/>`, place(PROPS.disco(), W * 0.2, H * 0.1, W * 0.2, 0, { shadow: true }))
  // the ticket
  const tw = W * 0.9, th = H * (story ? 0.44 : square ? 0.56 : 0.5), tx = (W - tw) / 2, ty = H * (story ? 0.27 : square ? 0.2 : 0.25)
  const stubW = tw * 0.27, mainW = tw - stubW, tp = A.paper, notch = th * 0.07
  const id = ctx.uid('tk')
  const tpath = `M${r1(tx)},${r1(ty)} L${r1(tx + mainW - notch)},${r1(ty)} A${r1(notch)},${r1(notch)} 0 0 0 ${r1(tx + mainW + notch)},${r1(ty)} L${r1(tx + tw)},${r1(ty)} L${r1(tx + tw)},${r1(ty + th)} L${r1(tx + mainW + notch)},${r1(ty + th)} A${r1(notch)},${r1(notch)} 0 0 0 ${r1(tx + mainW - notch)},${r1(ty + th)} L${r1(tx)},${r1(ty + th)} Z`
  const t = [`<g filter="url(#drop)"><path d="${tpath}" fill="${tp}"/></g>`, `<defs><clipPath id="${id}"><path d="${tpath}"/></clipPath></defs>`]
  const hdr = B.deep
  t.push(`<g clip-path="url(#${id})"><rect x="${r1(tx)}" y="${r1(ty)}" width="${r1(mainW)}" height="${r1(th * 0.62)}" fill="${hdr}"/>${dotsRect(tx, ty, mainW, th * 0.62, '#FFFFFF', 0.07)}${band(ctx.kit.bands[0] === 'crowd' ? 'sequin' : ctx.kit.bands[0], rand, tx, ty + th * 0.62, mainW, th * 0.06, { bg: A.bg, fg: A.paper })}<rect x="${r1(tx + mainW)}" y="${r1(ty)}" width="${r1(stubW)}" height="${r1(th)}" fill="${A.accent}"/></g>`)
  t.push(`<line x1="${r1(tx + mainW)}" y1="${r1(ty + notch)}" x2="${r1(tx + mainW)}" y2="${r1(ty + th - notch)}" stroke="${ctx.ink}" stroke-width="4" stroke-dasharray="4 10" stroke-linecap="round"/>`)
  t.push(titleBlock(ctx, { title: F.title, box: { x: tx + tw * 0.05, y: ty + th * 0.05, w: mainW - tw * 0.09, h: th * 0.52 }, effect: ctx.spec.effect, faces: ctx.faces(hdr) }).svg)
  const vl = [{ field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: on(tp, [ctx.ink]), bg: tp, wt: 1.3 }]
  if (F.address) vl.push({ field: 'address', t: F.address, fk: fonts.mono, fill: on(tp, [ctx.ink]), bg: tp, wt: 0.6 })
  if (F.lineup.length) vl.push({ field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, fill: on(tp, [mix(B.accent, ctx.ink, 0.3), ctx.ink]), bg: tp, wt: 0.8 })
  t.push(stackText(ctx, vl, { x: tx + tw * 0.05, y: ty + th * 0.7, w: mainW - tw * 0.1, h: th * 0.26 }, { anchor: 'start' }))
  // stub: weekday, big date, time, barcode
  const sx = tx + mainW + stubW * 0.1, sw = stubW * 0.8, sc = on(A.accent, [ctx.ink, '#FFFFFF'])
  t.push(stackText(ctx, [F.wk3 && { field: 'date', t: F.wk3, fk: fonts.cond, fill: sc, bg: A.accent, wt: 0.6 }, F.md && { field: 'date', t: F.month.slice(0, 3), fk: fonts.head, fill: sc, bg: A.accent, wt: 0.7 }, F.dayNum && { field: 'date', t: F.dayNum, fk: fonts.head, fill: sc, bg: A.accent, wt: 1.5 }, F.start && { field: 'time', t: F.start, fk: fonts.cond, fill: sc, bg: A.accent, wt: 0.6 }, F.end && { field: 'time', t: F.end, fk: fonts.cond, fill: sc, bg: A.accent, wt: 0.5 }].filter(Boolean), { x: sx, y: ty + th * 0.06, w: sw, h: th * 0.66 }))
  for (let i = 0; i < 18; i++) { const bw = (i * 7) % 3 + 1.5; t.push(`<rect x="${r1(sx + (sw / 18) * i)}" y="${r1(ty + th * 0.78)}" width="${r1(bw * (sw / 80))}" height="${r1(th * 0.15)}" fill="${ctx.ink}"/>`) }
  const tilt = (ctx.spec.variant?.tilt ?? -2) * 2.2
  out.push(`<g transform="rotate(${r1(tilt)} ${W / 2} ${r1(ty + th / 2)})">${t.join('')}${tape(tx + tw * 0.1, ty + 6, W * 0.16, W * 0.045, -20)}</g>`)
  // crowd + CTA sticker below
  const cy0 = ty + th + H * 0.04
  out.push(crowd(rand, -20, H - (H - cy0) * 0.9, W + 40, (H - cy0) * 0.9, ctx.ink))
  out.push(ctaSticker(ctx, { cx: W * 0.68, cy: cy0 + H * 0.02, w: W * 0.52, h: H * (square ? 0.1 : 0.08), fill: '#FFD400', color: ctx.ink, rot: -5 }))
  return out.join('')
}

T.polaroid = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const { story, square } = fmt(ctx)
  const out = [motifSvg(ctx, 'confetti', { base: A.bg, c1: mix(A.bg, A.accent, 0.5), c2: mix(A.bg, B.accent, 0.5) }), halftoneCorner(ctx, 0, 0, W * 0.9, true, 0.12), halftoneCorner(ctx, W, H, W * 0.8, false, 0.2)]
  if (ctx.kit.has('sweater')) out.push(stitches(W * 0.03, H * 0.02, W * 0.94, H * 0.96, A.paper, 5, 18))
  // title big up top
  const tH = H * (story ? 0.24 : square ? 0.26 : 0.25)
  out.push(titleBlock(ctx, { title: F.title, box: { x: W * 0.06, y: H * 0.04, w: W * 0.88, h: tH }, effect: ctx.spec.effect, faces: ctx.faces(A.bg), rotate: -2 }).svg)
  // three polaroids, each a little world with a hero prop and a handwritten caption from the facts
  const [ka, kb] = sides(ctx)
  const g = splitTitle(F.title)
  const caps = isFaceoff(g) ? [{ field: 'title', t: g[0].t }, { field: 'title', t: g[2].t }, F.md && { field: 'date', t: F.md }] : [F.md && { field: 'date', t: F.md }, F.start && { field: 'time', t: F.start }, F.lineup[0] && { field: 'lineup', t: F.lineup[0] }]
  const shots = [[ka, heroOf[ka]], [kb, heroOf[kb]], ['party', ctx.kit.has('caribbean') ? 'speakers' : 'booth']]
  const pw = W * (square ? 0.3 : story ? 0.38 : 0.335), ph = pw * 1.18, py = H * 0.04 + tH + H * (story ? 0.05 : 0.015)
  const pos = square ? [[0.19, 0, -7], [0.5, 0.03, 4], [0.81, 0, -3]] : [[0.25, 0, -8], [0.75, 0.02, 6], [0.5, story ? 0.86 : 0.7, -3]]
  shots.forEach(([kit, hero], i) => {
    const [fx, fy, rot] = pos[i], cx = W * fx, top = py + ph * fy * (story ? 1.1 : 1)
    const px = cx - pw / 2, inner = pw * 0.07
    const cap = caps[i]
    const p = [`<g filter="url(#drop)"><rect x="${r1(px)}" y="${r1(top)}" width="${r1(pw)}" height="${r1(ph)}" fill="#FBF8F1"/></g>`, world(ctx, kit, px + inner, top + inner, pw - inner * 2, pw - inner * 2, { seed: i + 11 }), place(propSvg(hero), cx, top + inner + (pw - inner * 2) * 0.52, (pw - inner * 2) * 0.78, 0, { shadow: true })]
    if (cap) p.push(fitText(ctx, { ...cap, fk: kit === 'sexy' ? 'pacifico' : fonts.script, box: { x: px + inner, y: top + pw - inner + ph * 0.02, w: pw - inner * 2, h: ph - pw - ph * 0.02 }, fill: '#1A1A1F', bg: '#FBF8F1', max: 90 }))
    out.push(`<g transform="rotate(${rot} ${r1(cx)} ${r1(top + ph / 2)})">${p.join('')}${tape(cx, top + 4, pw * 0.42, pw * 0.11, rot * -0.8)}</g>`)
  })
  // details strip at the bottom + CTA sticker
  const sy = square ? py + ph * 1.12 : py + ph * (story ? 1.95 : 1.74)
  const sh = H - sy - H * 0.035
  const stripBg = ctx.ink
  out.push(`<g filter="url(#dropS)"><rect x="${r1(W * 0.05)}" y="${r1(sy)}" width="${r1(W * 0.9)}" height="${r1(sh)}" fill="${stripBg}"/></g>`)
  const dl = [{ field: 'when', t: [F.dateLong, F.time].filter(Boolean).join(' · '), fk: fonts.cond, fill: on(stripBg, [B.accent, A.accent, '#FFD400']), bg: stripBg, wt: 1 }, { field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: '#FFFFFF', bg: stripBg, wt: 1.2 }]
  if (F.address) dl.push({ field: 'address', t: F.address, fk: fonts.mono, fill: '#F6EAD0', bg: stripBg, wt: 0.5 })
  if (F.lineup.length > (isFaceoff(g) ? 0 : 1)) dl.push({ field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, fill: '#F6EAD0', bg: stripBg, wt: 0.7 })
  out.push(stackText(ctx, dl, { x: W * 0.09, y: sy + sh * 0.1, w: W * 0.58, h: sh * 0.8 }, { anchor: 'start' }))
  out.push(ctaSticker(ctx, { cx: W * 0.81, cy: sy + sh * 0.45, w: W * 0.28, h: Math.min(sh * 0.9, W * 0.28), fill: '#FFD400', color: ctx.ink, rot: 8, shape: 'circle' }))
  return out.join('')
}

T.record = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const { story, square } = fmt(ctx)
  const bg = B.deep
  const k0 = ctx.kit.theme[0] || 'party'
  const out = [`<rect width="${W}" height="${H}" fill="${bg}"/>`, halftoneCorner(ctx, W * 0.5, H * 0.45, W * 0.55, true, 0.06)]
  for (let i = 0; i < 2; i++) { const bx = W * (0.25 + i * 0.5); out.push(`<path d="M${r1(bx)},0 L${r1(bx - W * 0.3)},${H} L${r1(bx + W * 0.3)},${H} Z" fill="url(#spot)"/>`) }
  // sleeve (world + title) with the record sliding out to the right
  const sw = W * (square ? 0.5 : 0.74), sx = W * (square ? 0.1 : 0.06), sy = H * (story ? 0.08 : 0.05)
  const rr = sw * 0.47, rcx = sx + sw * 0.86, rcy = sy + sw / 2
  const lab = A.accent, lr = rr * 0.36
  const rec = [`<circle cx="${r1(rcx)}" cy="${r1(rcy)}" r="${r1(rr)}" fill="#111114"/>`, ...[0.92, 0.82, 0.72, 0.62, 0.52].map(k => `<circle cx="${r1(rcx)}" cy="${r1(rcy)}" r="${r1(rr * k)}" fill="none" stroke="#2A2A33" stroke-width="2"/>`), `<path d="M${r1(rcx - rr * 0.7)},${r1(rcy - rr * 0.5)} A${r1(rr * 0.86)},${r1(rr * 0.86)} 0 0 1 ${r1(rcx + rr * 0.2)},${r1(rcy - rr * 0.84)}" fill="none" stroke="#FFFFFF" stroke-width="${r1(rr * 0.06)}" opacity="0.18"/>`, `<circle cx="${r1(rcx)}" cy="${r1(rcy)}" r="${r1(lr)}" fill="${lab}"/>`, `<circle cx="${r1(rcx)}" cy="${r1(rcy)}" r="${r1(lr * 0.1)}" fill="${bg}"/>`]
  out.push(`<g filter="url(#drop)" transform="rotate(14 ${r1(rcx)} ${r1(rcy)})">${rec.join('')}</g>`)
  // label text: time on the visible right half of the label
  if (F.start) out.push(fitText(ctx, { field: 'time', t: F.start, fk: fonts.head, box: { x: rcx + lr * 0.14, y: rcy - lr * 0.3, w: lr * 0.78, h: lr * 0.6 }, fill: on(lab, [ctx.ink, '#FFFFFF']), bg: lab }))
  const sl = [`<g filter="url(#drop)">${world(ctx, k0, sx, sy, sw, sw, { seed: 4 })}</g>`, `<rect x="${r1(sx)}" y="${r1(sy)}" width="${r1(sw)}" height="${r1(sw)}" fill="none" stroke="${ctx.ink}" stroke-width="5"/>`]
  const tb0 = { x: sx + sw * 0.06, y: sy + sw * 0.08, w: sw * 0.88, h: sw * 0.5 }
  sl.push(`<rect x="${r1(sx + sw * 0.03)}" y="${r1(sy + sw * 0.05)}" width="${r1(sw * 0.94)}" height="${r1(sw * 0.56)}" fill="${ctx.ink}" opacity="0.88"/>`)
  sl.push(titleBlock(ctx, { title: F.title, box: tb0, effect: ctx.spec.effect, faces: ctx.faces(ctx.ink) }).svg)
  const hp = ctx.kit.heroes[0] === 'disco' ? 'booth' : ctx.kit.heroes[0]
  sl.push(place(propSvg(hp), sx + sw * 0.5, sy + sw * 0.8, sw * 0.38, -6, { shadow: true }))
  out.push(`<g transform="rotate(-3 ${r1(sx + sw / 2)} ${r1(sy + sw / 2)})">${sl.join('')}${tape(sx + sw * 0.5, sy + 4, W * 0.18, W * 0.045, 4)}</g>`)
  // "tracklist" details + props
  let y = sy + sw + H * (story ? 0.06 : 0.04)
  const rows = detailRows(F)
  const avail = H - y - H * 0.11
  const rh = Math.min(avail, rows.length * H * 0.085)
  out.push(`<g filter="url(#dropS)"><rect x="${r1(W * 0.05)}" y="${r1(y - H * 0.012)}" width="${r1(W * 0.9)}" height="${r1(rh + H * 0.024)}" fill="${A.paper}"/></g>`)
  out.push(ruledRows(ctx, rowsFor(F, rh), { x: W * 0.09, y, w: W * 0.82, h: rh, bg: A.paper, ink: ctx.ink, accent: on(A.paper, [mix(B.accent, ctx.ink, 0.3), ctx.ink]), valueF: fonts.cond, labelF: fonts.mono, maxV: 74 }))
  out.push(place(PROPS.mic(), W * 0.9, sy + sw + H * 0.005, W * 0.16, 20, { shadow: true }))
  const cy0 = y + rh + H * 0.03
  if (!square) out.push(crowd(rand, -20, H - (H - cy0) * 0.85, W + 40, (H - cy0) * 0.85, mix(bg, ctx.ink, 0.5)))
  out.push(ctaSticker(ctx, { cx: W * 0.5, cy: Math.min(H - H * 0.05, cy0 + H * 0.03), w: W * 0.62, h: H * (square ? 0.07 : 0.065), fill: '#FFD400', color: ctx.ink, rot: -2, shape: 'pill' }))
  return out.join('')
}

T.magazine = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const { story, square } = fmt(ctx)
  const [ka, kb] = sides(ctx)
  const out = [world(ctx, ka, 0, 0, W, H, { seed: 6 }), `<rect width="${W}" height="${H}" fill="url(#fadeDown)"/>`]
  // masthead title
  const mh = H * (story ? 0.2 : square ? 0.24 : 0.22)
  out.push(titleBlock(ctx, { title: F.title, box: { x: W * 0.05, y: H * 0.03, w: W * 0.9, h: mh }, effect: ctx.spec.effect, faces: ctx.faces(worldBg(ka)), maxLines: 3 }).svg)
  // hero prop (cover star) + second-side prop + party prop
  const hy = H * 0.03 + mh + H * (story ? 0.2 : square ? 0.24 : 0.22)
  const hs = W * (square ? 0.46 : 0.6)
  out.push(`<circle cx="${r1(W * 0.6)}" cy="${r1(hy)}" r="${r1(hs * 0.55)}" fill="#FFFFFF" opacity="0.12"/>`, place(propSvg(heroOf[ka] || ctx.kit.heroes[0]), W * 0.6, hy, hs, -4, { shadow: true }))
  out.push(place(PROPS.disco(), W * 0.86, hy - hs * 0.5, W * 0.17, 0, { shadow: true }))
  // cover lines on tilted label blocks (left column)
  const cl = []
  if (F.weekday) cl.push({ field: 'date', t: F.weekday, bg: '#FFD400', fk: fonts.head, w: 0.38 })
  if (F.md) cl.push({ field: 'date', t: F.md, bg: ctx.ink, fk: fonts.head, w: 0.34 })
  if (F.time) cl.push({ field: 'time', t: F.time, bg: B.accent, fk: fonts.cond, w: 0.42 })
  let y = H * 0.03 + mh + H * 0.03
  cl.forEach((c, i) => {
    const h = H * (square ? 0.07 : 0.06) * (i === 1 ? 1.25 : 1), w = W * c.w, x = W * 0.05, rot = i % 2 ? 2 : -3
    const col = on(c.bg, ['#FFFFFF', ctx.ink])
    out.push(`<g transform="rotate(${rot} ${r1(x + w / 2)} ${r1(y + h / 2)})"><g filter="url(#dropS)"><rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="${c.bg}"/></g>${fitText(ctx, { field: c.field, t: c.t, fk: c.fk, box: { x: x + 14, y: y + h * 0.14, w: w - 28, h: h * 0.72 }, fill: col, bg: c.bg })}</g>`)
    y += h + H * 0.018
  })
  // bottom block: venue / address / lineup on ink, CTA circle sticker, barcode
  const nl = 1 + (F.address ? 0.6 : 0) + (F.lineup.length ? 0.8 : 0)
  const bh = Math.min(H * 0.19, H * (0.065 * nl + 0.035)), by = H - bh - H * 0.04
  out.push(place(propSvg(heroOf[kb] || 'disco'), W * 0.2, by - W * 0.13, W * (square ? 0.22 : 0.28), -12, { shadow: true }))
  out.push(`<g filter="url(#dropS)"><rect x="${r1(W * 0.05)}" y="${r1(by)}" width="${r1(W * 0.62)}" height="${r1(bh)}" fill="${ctx.ink}"/></g>`)
  const vl = [{ field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: on(ctx.ink, ['#FFD400', '#FFFFFF']), bg: ctx.ink, wt: 1.3 }]
  if (F.address) vl.push({ field: 'address', t: F.address, fk: fonts.mono, fill: '#F6EAD0', bg: ctx.ink, wt: 0.55 })
  if (F.lineup.length) vl.push({ field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, fill: '#FFFFFF', bg: ctx.ink, wt: 0.8 })
  out.push(stackText(ctx, vl, { x: W * 0.08, y: by + bh * 0.12, w: W * 0.56, h: bh * 0.76 }, { anchor: 'start' }))
  const bcw = W * 0.2, bch = bh * 0.55
  out.push(`<rect x="${r1(W * 0.75)}" y="${r1(by + bh - bch)}" width="${r1(bcw)}" height="${r1(bch)}" fill="#FFFFFF" filter="url(#dropS)"/>`)
  for (let i = 0; i < 26; i++) out.push(`<rect x="${r1(W * 0.765 + i * bcw * 0.034)}" y="${r1(by + bh - bch + bch * 0.12)}" width="${r1(((i * 5) % 3 + 1) * bcw * 0.009)}" height="${r1(bch * 0.76)}" fill="${ctx.ink}"/>`)
  out.push(ctaSticker(ctx, { cx: W * 0.84, cy: by - H * 0.02, w: W * 0.26, h: W * 0.26, fill: '#D7263D', color: '#FFFFFF', rot: 10, shape: 'circle' }))
  return out.join('')
}

// ----- media strip (round 10): entertainers as text / logo / photo + the venue's logo or photo, in one strip per frame -----
// Text and captions sit on small ink pills (honest contrast); logo + photo cells are SLOTS that renderConcept() fills after rasterising,
// choosing each logo's treatment from the pixels under it. A logo the admin marked "shows the name" prints no caption: the name is kept
// as alt text on a media layout item (proofCheck accepts that), every other logo / photo keeps a small printed caption.
const PHOTO_FRAME = { film: 'polaroid', collage: 'polaroid', tablescape: 'polaroid', neon: 'circle', riso: 'ink', photo: 'rim', cinematic: 'rim', render3d: 'rim', painterly: 'rim' }
export const stripOn = (ctx) => !!(ctx.art && ctx.media?.any)
function mediaStrip(ctx, box) {
  if (!stripOn(ctx)) return ''
  const M = ctx.media, { fonts, ink } = ctx, minH = Math.max(56, Math.round(ctx.H * 0.042))
  const cells = ctx.Lfull.map((name, i) => ({ name, m: M.lineup[i] || { mode: 'text' }, ref: { who: 'lineup', i }, field: 'lineup' }))
  if (M.venue && M.venue.mode !== 'text') cells.push({ name: ctx.F.venue, m: M.venue, ref: { who: 'venue' }, field: 'venue' })
  if (!cells.length) return ''
  const vertical = box.h > box.w * 1.15, n = cells.length
  let cols = vertical ? 1 : Math.min(n, 4); let rows = Math.ceil(n / cols)
  if (!vertical && n > 2 && box.w / cols < minH * 2.2) { cols = Math.ceil(n / 2); rows = 2 }
  const gap = Math.min(box.w, box.h) * 0.05, cw = (box.w - gap * (cols - 1)) / cols, chh = (box.h - gap * (rows - 1)) / rows
  const frame = PHOTO_FRAME[ctx.spec.medium] || 'rim'
  const out = []
  cells.forEach((c, k) => {
    const cx = box.x + (k % cols) * (cw + gap), cy = box.y + Math.floor(k / cols) * (chh + gap)
    const label = c.name.toUpperCase()
    const pill = (x, y, w, h) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(h * 0.3)}" fill="${ink}" fill-opacity="0.88"/>`
    if (c.m.mode === 'text') {
      const h = Math.min(chh, Math.max(minH * 0.8, chh * 0.5)), y = cy + (chh - h) / 2
      out.push(pill(cx, y, cw, h), fitText(ctx, { field: c.field, t: label, fk: fonts.head, box: { x: cx + cw * 0.06, y: y + h * 0.16, w: cw * 0.88, h: h * 0.68 }, fill: on(ink, ['#FFD400', '#FFFFFF']), bg: ink, max: 90 }))
      return
    }
    const caption = !(c.m.mode === 'logo' && c.m.named)
    const capH = caption ? Math.max(24, Math.min(chh * 0.24, 46)) : 0
    let mb = { x: cx, y: cy, w: cw, h: chh - capH - (caption ? gap * 0.4 : 0) }
    if (c.m.mode === 'logo') {
      // keep the logo's own aspect inside the slot (never stretched), at least the legible minimum height
      const ar = c.m.logo ? c.m.logo.w / c.m.logo.h : 2
      let lw = mb.w, lh = lw / ar; if (lh > mb.h) { lh = mb.h; lw = lh * ar }
      lh = Math.max(Math.min(minH, mb.h), lh); lw = Math.min(mb.w, Math.max(lw, lh * Math.min(ar, 1)))
      mb = { x: cx + (cw - lw) / 2, y: mb.y + (mb.h - lh) / 2, w: lw, h: lh }
      ctx.slots.push({ kind: 'logo', ref: c.ref, box: mb })
      if (!caption) ctx.items.push({ id: `media-${ctx.items.length}`, field: c.field, text: '', alt: c.name, media: 'logo', named: true, size: r1(mb.h), box: mb, bbox: mb, anim: { enter: 'pop', order: ctx.items.length } })
    } else {
      const f = c.m.frameOverride || frame
      // photos never become slivers: at most 1.25:1 wide, centred in the cell (the subject-aware crop keeps the face)
      if (mb.w > mb.h * 1.25) { const nw = mb.h * 1.25; mb = { ...mb, x: cx + (cw - nw) / 2, w: nw } }
      if (f === 'polaroid') {
        const p = Math.min(mb.w, mb.h) * 0.06, bot = capH ? capH + p : p * 2.6
        const rot = (k % 2 ? 3 : -3)
        const pw = Math.min(mb.w, (chh - p) * 0.82), ph0 = chh
        const px = cx + (cw - pw) / 2, py = cy
        out.push(`<g transform="rotate(${rot} ${r1(px + pw / 2)} ${r1(py + ph0 / 2)})"><g filter="url(#dropS)"><rect x="${r1(px)}" y="${r1(py)}" width="${r1(pw)}" height="${r1(ph0)}" fill="#FBF8F1"/></g></g>`)
        const slot = { x: px + p, y: py + p, w: pw - p * 2, h: ph0 - p - bot }
        ctx.slots.push({ kind: 'photo', ref: c.ref, box: slot, over: tape(px + pw / 2, py + 2, pw * 0.42, Math.max(14, pw * 0.11), rot * 2), rot })
        if (caption) out.push(fitText(ctx, { field: c.field, t: label, fk: fonts.cond, box: { x: px + p, y: py + ph0 - bot + p * 0.3, w: pw - p * 2, h: bot - p * 0.8 }, fill: ink, bg: '#FBF8F1', max: 60 }))
        return
      }
      if (f === 'circle') {
        const d = Math.min(mb.w, mb.h); mb = { x: cx + (cw - d) / 2, y: mb.y + (mb.h - d) / 2, w: d, h: d }
        const glow = ctx.B.accent
        out.push(`<circle cx="${r1(mb.x + d / 2)}" cy="${r1(mb.y + d / 2)}" r="${r1(d / 2 + 6)}" fill="none" stroke="${glow}" stroke-width="10" opacity="0.55" filter="url(#dropS)"/><circle cx="${r1(mb.x + d / 2)}" cy="${r1(mb.y + d / 2)}" r="${r1(d / 2 + 3)}" fill="none" stroke="#FFFFFF" stroke-width="3"/>`)
        ctx.slots.push({ kind: 'photo', ref: c.ref, box: mb, frame: 'circle' })
      } else if (f === 'ink') {
        out.push(`<rect x="${r1(mb.x + 9)}" y="${r1(mb.y + 7)}" width="${r1(mb.w)}" height="${r1(mb.h)}" fill="${ctx.B.accent}" opacity="0.8"/>`)
        ctx.slots.push({ kind: 'photo', ref: c.ref, box: mb })
      } else {
        out.push(`<g filter="url(#dropS)"><rect x="${r1(mb.x - 4)}" y="${r1(mb.y - 4)}" width="${r1(mb.w + 8)}" height="${r1(mb.h + 8)}" rx="10" fill="#F6F1E7" fill-opacity="0.9"/></g>`)
        ctx.slots.push({ kind: 'photo', ref: c.ref, box: mb })
      }
    }
    if (caption) { const y = cy + chh - capH; out.push(pill(cx + cw * 0.04, y, cw * 0.92, capH), fitText(ctx, { field: c.field, t: label, fk: fonts.cond, box: { x: cx + cw * 0.08, y: y + capH * 0.14, w: cw * 0.84, h: capH * 0.72 }, fill: '#FFFFFF', bg: ink, max: 60 })) }
  })
  // drawn as the TOP layer (after the frame's props / tape / stickers) so nothing in the art covers a logo or face
  ctx.stripLayer.push(out.join('')); ctx.stripBoxes.push(box)
  return ''
}

// ---------- art frames (round 9): the template is a layout frame over real art (Grok Imagine, textless) ----------
// ctx.art = MEDIUMS[spec.medium] and ctx.bgImage = the art. Type always sits on a scrim or a solid panel (contrast is reported against
// that colour); vector props only when the medium allows an accent sticker. Same text sources and proof as the vector templates.
const ART = {}
function artImg(ctx, x = 0, y = 0, w = ctx.W, h = ctx.H, { duo = null } = {}) {
  const id = ctx.uid('ai'); let filt = ''
  if (duo) {
    const fid = ctx.uid('duo'), a = hexRgb(duo[0]), b = hexRgb(duo[1]); const tv = (i) => `${(a[i] / 255).toFixed(3)} ${(b[i] / 255).toFixed(3)}`
    ctx.defs.push(`<filter id="${fid}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0.3 0.59 0.11 0 0 0.3 0.59 0.11 0 0 0.3 0.59 0.11 0 0 0 0 0 1 0"/><feComponentTransfer><feFuncR type="table" tableValues="${tv(0)}"/><feFuncG type="table" tableValues="${tv(1)}"/><feFuncB type="table" tableValues="${tv(2)}"/></feComponentTransfer></filter>`)
    filt = ` filter="url(#${fid})"`
  }
  return `<defs><clipPath id="${id}"><rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}"/></clipPath></defs><g clip-path="url(#${id})"><image href="${ctx.bgImage}" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" preserveAspectRatio="xMidYMid slice"${filt}/></g>`
}
/** Gradient scrim from an edge: solid (op) up to `solid` of its depth, then fading out. */
function scrim(ctx, where, frac, color, solid = 0.5) {
  const { W, H } = ctx, id = ctx.uid('sc'), op = Math.max(0.55, ctx.art.scrim || 0.85)
  const dir = { top: 'x1="0" y1="0" x2="0" y2="1"', bottom: 'x1="0" y1="1" x2="0" y2="0"', left: 'x1="0" y1="0" x2="1" y2="0"' }[where]
  ctx.defs.push(`<linearGradient id="${id}" ${dir}><stop offset="0" stop-color="${color}" stop-opacity="${op}"/><stop offset="${solid}" stop-color="${color}" stop-opacity="${r2(op * 0.9)}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient>`)
  const [x, y, w, h] = where === 'top' ? [0, 0, W, H * frac] : where === 'bottom' ? [0, H * (1 - frac), W, H * frac] : [0, 0, W * frac, H]
  return `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="url(#${id})"/>`
}
const r2 = (v) => Math.round(v * 100) / 100
function vignette(ctx, op = 0.45) {
  const id = ctx.uid('vg'); ctx.defs.push(`<radialGradient id="${id}" cx="0.5" cy="0.45" r="0.75"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${op}"/></radialGradient>`)
  return `<rect width="${ctx.W}" height="${ctx.H}" fill="url(#${id})"/>`
}
/** One die-cut accent sticker from the kits, only for mediums that allow it (collage, film, riso). */
function accent(ctx, cx, cy, size, rot = 0) {
  if (ctx.art.props !== 'accent') return ''
  const name = (ctx.kit.theme.map(k => sideProps[k]?.[0]).find(Boolean)) || 'disco'
  const svg = place(propSvg(name), cx, cy, size, rot, { shadow: true })
  if (!stripOn(ctx)) return svg
  // with a media strip the prop is resolved at the end: dropped if it would sit under a logo / photo / caption
  ctx.accents.push({ svg, box: { x: cx - size / 2, y: cy - size / 2, w: size, h: size } })
  return `<!--acc:${ctx.accents.length - 1}-->`
}
const deepOf = (ctx) => mix(ctx.B.deep, '#000000', 0.35)
function infoPanel(ctx, { x, y, w, h, color, rot = 0, labels = true }) {
  const { F, fonts, B } = ctx
  const pad = Math.min(w, h) * 0.07
  const rows = rowsFor(F, h - pad * 2, 62)
  const body = labels ? ruledRows(ctx, rows, { x: x + pad, y: y + pad, w: w - pad * 2, h: h - pad * 2, bg: color, ink: on(color, ['#FFFFFF', ctx.ink]), accent: on(color, [B.accent, '#FFD400', '#FFFFFF'], 4.5), valueF: fonts.cond, labelF: fonts.mono, rule: false }) : ''
  return `<g transform="rotate(${rot} ${r1(x + w / 2)} ${r1(y + h / 2)})"><g filter="url(#dropS)"><rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="${color}"/></g>${body}</g>`
}
function artTitle(ctx, box, bg, opts = {}) { return titleBlock(ctx, { title: ctx.F.title, box, effect: ctx.spec.effect, faces: ctx.faces(bg), maxLines: 3, ...opts }) }

ART.magazine = (ctx) => {
  const { W, H, B, fonts, F } = ctx, { story, square } = fmt(ctx), dp = deepOf(ctx)
  const out = [artImg(ctx), vignette(ctx), scrim(ctx, 'top', story ? 0.32 : 0.38, dp, 0.6), scrim(ctx, 'bottom', 0.34, ctx.ink, 0.55)]
  const mh = H * (story ? 0.2 : square ? 0.25 : 0.24)
  out.push(artTitle(ctx, { x: W * 0.05, y: H * 0.03, w: W * 0.9, h: mh }, dp).svg)
  const cl = []
  if (F.weekday) cl.push({ field: 'date', t: F.weekday, bg: '#FFD400', fk: fonts.head, w: 0.36 })
  if (F.md) cl.push({ field: 'date', t: F.md, bg: ctx.ink, fk: fonts.head, w: 0.32 })
  if (F.time) cl.push({ field: 'time', t: F.time, bg: B.accent, fk: fonts.cond, w: 0.4 })
  let y = H * 0.03 + mh + H * 0.03
  cl.forEach((c, i) => {
    const h = H * (square ? 0.068 : 0.056) * (i === 1 ? 1.25 : 1), w = W * c.w, x = W * 0.05, rot = i % 2 ? 2 : -3
    out.push(`<g transform="rotate(${rot} ${r1(x + w / 2)} ${r1(y + h / 2)})"><g filter="url(#dropS)"><rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="${c.bg}"/></g>${fitText(ctx, { field: c.field, t: c.t, fk: c.fk, box: { x: x + 14, y: y + h * 0.14, w: w - 28, h: h * 0.72 }, fill: on(c.bg, ['#FFFFFF', ctx.ink]), bg: c.bg })}</g>`)
    y += h + H * 0.016
  })
  const nl = 1 + (F.address ? 0.6 : 0) + (F.lineup.length ? 0.8 : 0)
  const bh = Math.min(H * 0.19, H * (0.065 * nl + 0.035)), by = H - bh - H * 0.04
  out.push(mediaStrip(ctx, { x: W * 0.05, y: y + H * 0.01, w: W * (square ? 0.5 : 0.56), h: Math.min(H * (story ? 0.2 : 0.17), by - y - H * 0.04) }))
  out.push(`<rect x="${r1(W * 0.05)}" y="${r1(by)}" width="${r1(W * 0.62)}" height="${r1(bh)}" fill="${ctx.ink}" opacity="0.94"/><rect x="${r1(W * 0.05)}" y="${r1(by)}" width="${r1(W * 0.012)}" height="${r1(bh)}" fill="${B.accent}"/>`)
  const vl = [{ field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: on(ctx.ink, ['#FFD400', '#FFFFFF']), bg: ctx.ink, wt: 1.3 }]
  if (F.address) vl.push({ field: 'address', t: F.address, fk: fonts.mono, fill: '#F6EAD0', bg: ctx.ink, wt: 0.55 })
  if (F.lineup.length) vl.push({ field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, fill: '#FFFFFF', bg: ctx.ink, wt: 0.8 })
  out.push(stackText(ctx, vl, { x: W * 0.09, y: by + bh * 0.12, w: W * 0.54, h: bh * 0.76 }, { anchor: 'start' }))
  out.push(ctaSticker(ctx, { cx: W * 0.83, cy: by + bh * 0.4, w: W * 0.26, h: W * 0.26, fill: '#D7263D', color: '#FFFFFF', rot: 10, shape: 'circle' }))
  out.push(accent(ctx, W * 0.86, H * 0.5, W * 0.18, 12))
  return out.join('')
}

ART.versus = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx, { story, square } = fmt(ctx), dp = deepOf(ctx)
  const [ka, kb] = sides(ctx)
  let g = splitTitle(F.title); const vs = isFaceoff(g)
  if (!vs) { const w = F.title.split(' '); const h = Math.ceil(w.length / 2); g = [{ t: w.slice(0, h).join(' ') }, { t: '' }, { t: w.slice(h).join(' ') }] }
  const stripH = stripOn(ctx) ? H * (square ? 0.13 : 0.12) : 0
  const footH = H * (square ? 0.2 : story ? 0.16 : 0.18) + stripH, fieldH = H - footH
  const nounT = vs ? g[3]?.t || '' : ''
  const nounH = nounT ? fieldH * (square ? 0.18 : 0.15) : 0, sH = fieldH - nounH
  const out = [artImg(ctx, 0, 0, W, fieldH), vignette(ctx, 0.35), scrim(ctx, 'top', 0.3, dp, 0.5)]
  // the seam: a thin light diagonal across the middle of the art (the prompt asks for two contrasting halves)
  const x0 = W * 0.56, x1 = W * 0.44
  out.push(`<line x1="${r1(x0)}" y1="0" x2="${r1(x1)}" y2="${r1(sH)}" stroke="#FFFFFF" stroke-width="10" opacity="0.85"/><line x1="${r1(x0)}" y1="0" x2="${r1(x1)}" y2="${r1(sH)}" stroke="${ctx.ink}" stroke-width="3" opacity="0.8"/>`)
  // side words: one top-left, one bottom-right, each on a soft dark pool so they read on any photo
  const wa = { x: W * 0.04, y: sH * 0.04, w: W * 0.56, h: sH * 0.25 }, wb = { x: W * 0.4, y: sH * 0.7, w: W * 0.56, h: sH * 0.26 }
  const pool = (b) => { const id = ctx.uid('pl'); ctx.defs.push(`<radialGradient id="${id}"><stop offset="0.35" stop-color="${dp}" stop-opacity="0.8"/><stop offset="1" stop-color="${dp}" stop-opacity="0"/></radialGradient>`); return `<ellipse cx="${r1(b.x + b.w / 2)}" cy="${r1(b.y + b.h / 2)}" rx="${r1(b.w * 0.75)}" ry="${r1(b.h * 0.95)}" fill="url(#${id})"/>` }
  out.push(pool(wb), sideWord(ctx, ka, g[0].t, wa, { bg: dp }), sideWord(ctx, kb, g[2].t, wb, { bg: dp }))
  const vx = W * 0.5, vy = sH * 0.5, vr = W * (square ? 0.11 : 0.13)
  const shards = []; for (let i = 0; i < 9; i++) { const a = (Math.PI * 2 * i) / 9 + rand() * 0.3, L = vr * (1.4 + rand() * 0.8); shards.push(`<polygon points="${r1(vx + Math.cos(a - 0.08) * vr * 0.6)},${r1(vy + Math.sin(a - 0.08) * vr * 0.6)} ${r1(vx + Math.cos(a) * L)},${r1(vy + Math.sin(a) * L)} ${r1(vx + Math.cos(a + 0.1) * vr * 0.6)},${r1(vy + Math.sin(a + 0.1) * vr * 0.6)}" fill="${i % 2 ? '#FFFFFF' : '#FFD400'}" opacity="0.9"/>`) }
  out.push(`<g filter="url(#drop)">${shards.join('')}<polygon points="${burstPts(vx, vy, vr * 1.1, vr * 0.78, 12, 0.2, rand)}" fill="#FFFFFF"/><polygon points="${burstPts(vx, vy, vr, vr * 0.7, 12, 0.2, rand)}" fill="#D7263D" stroke="${ctx.ink}" stroke-width="5" stroke-linejoin="round"/></g>`)
  if (vs) { const vt = titleBlock(ctx, { title: g[1].t.replace(/\.$/, ''), box: { x: vx - vr * 0.62, y: vy - vr * 0.48, w: vr * 1.24, h: vr * 0.9 }, effect: 'extrude', faces: { face: '#F6EAD0', deep: ctx.ink, outline: ctx.ink, conn: '#F6EAD0', connStroke: ctx.ink, bg: '#D7263D' } }); out.push(`<g transform="rotate(-10 ${r1(vx)} ${r1(vy)})">${vt.svg}</g>`) }
  if (nounT) {
    const nb = B.accent === '#F7C531' || lum(B.accent) > 0.5 ? '#D7263D' : B.accent
    out.push(`<g transform="rotate(-2.5 ${W / 2} ${r1(sH + nounH / 2)})"><g filter="url(#drop)"><rect x="-30" y="${r1(sH)}" width="${W + 60}" height="${r1(nounH)}" fill="${nb}"/></g>${titleBlock(ctx, { title: nounT, box: { x: W * 0.05, y: sH + nounH * 0.12, w: W * 0.9, h: nounH * 0.76 }, effect: ctx.spec.effect, faces: ctx.faces(nb), maxLines: 1 }).svg}</g>`)
  }
  out.push(`<rect x="0" y="${r1(fieldH)}" width="${W}" height="${r1(footH)}" fill="${ctx.ink}"/>`)
  if (stripH) out.push(mediaStrip(ctx, { x: W * 0.05, y: fieldH + H * 0.015, w: W * 0.9, h: stripH - H * 0.02 }))
  const fl = [{ field: 'when', t: [F.dateShort, F.time].filter(Boolean).join(' · '), fk: fonts.head, fill: '#FFFFFF', bg: ctx.ink, wt: 1.3 }, { field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: on(ctx.ink, [B.accent, A.accent, '#FFD400']), bg: ctx.ink, wt: 1.1 }]
  if (F.address) fl.push({ field: 'address', t: F.address, fk: fonts.mono, fill: '#F6EAD0', bg: ctx.ink, wt: 0.55 })
  if (F.lineup.length) fl.push({ field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, fill: '#F6EAD0', bg: ctx.ink, wt: 0.7 })
  const fH = footH - stripH, fY = fieldH + stripH
  out.push(stackText(ctx, fl, { x: W * 0.05, y: fY + fH * 0.12, w: W * 0.6, h: fH * 0.8 }, { anchor: 'start' }))
  out.push(ctaSticker(ctx, { cx: W * 0.82, cy: fY + fH * 0.5, w: W * 0.3, h: fH * 0.62, fill: '#FFD400', color: ctx.ink, rot: 6 }))
  return out.join('')
}

ART.ballot = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx, { story, square } = fmt(ctx), dp = deepOf(ctx)
  const [ka, kb] = sides(ctx)
  const out = [artImg(ctx), vignette(ctx), scrim(ctx, 'top', 0.34, dp, 0.55)]
  const th = H * (story ? 0.2 : square ? 0.24 : 0.23)
  out.push(artTitle(ctx, { x: W * 0.05, y: H * 0.03, w: W * 0.9, h: th }, dp).svg)
  // the ballot card, taped over the lower half of the art
  const cx = W * 0.07, cw = W * (square ? 0.62 : 0.86), cy = H * (story ? 0.5 : square ? 0.36 : 0.45), ch = H * (story ? 0.44 : square ? 0.6 : 0.5)
  const paper = A.paper, card = [`<g filter="url(#drop)"><rect x="${r1(cx)}" y="${r1(cy)}" width="${r1(cw)}" height="${r1(ch)}" fill="${paper}"/></g>`, `<rect x="${r1(cx + 12)}" y="${r1(cy + 12)}" width="${r1(cw - 24)}" height="${r1(ch - 24)}" fill="none" stroke="${ctx.ink}" stroke-width="3"/>`]
  const crr = checkRows(ctx); crr.items.length = Math.min(crr.items.length, 2)
  const ox = cx + 34, ow = cw - 68, optH = ch * 0.17
  crr.items.forEach((o, i) => {
    const oy = cy + 30 + i * optH * 1.08, bx = optH * 0.62, by = oy + (optH - bx) / 2, kit = i ? kb : ka
    card.push(`<rect x="${r1(ox)}" y="${r1(by)}" width="${r1(bx)}" height="${r1(bx)}" fill="#FFFFFF" stroke="${ctx.ink}" stroke-width="5"/>`)
    if (i === 0) card.push(`<path d="M${r1(ox + bx * 0.14)},${r1(by + bx * 0.52)} l${r1(bx * 0.3)},${r1(bx * 0.34)} l${r1(bx * 0.82)},${r1(-bx * 1.02)}" fill="none" stroke="#D7263D" stroke-width="${r1(bx * 0.2)}" stroke-linecap="round" stroke-linejoin="round"/>`)
    const tb = { x: ox + bx * 1.45, y: oy + optH * 0.06, w: ow - bx * 1.45, h: optH * 0.88 }
    if (o.field === 'title') card.push(fitText(ctx, { field: 'title', t: o.t.toUpperCase(), fk: fonts.head, box: tb, anchor: 'start', fill: on(paper, [worldBg(kit), ctx.ink], 4.5), bg: paper, max: 140 }))
    else card.push(fitText(ctx, { field: 'checklist', t: o.t.toUpperCase(), fk: fonts.head, box: tb, anchor: 'start', fill: ctx.ink, bg: paper, max: 120 }))
  })
  const infoTop = cy + 30 + crr.items.length * optH * 1.08 + ch * 0.02, infoH = cy + ch - infoTop - ch * 0.06
  card.push(ruledRows(ctx, rowsFor(F, infoH), { x: ox, y: infoTop, w: ow, h: infoH, bg: paper, ink: ctx.ink, accent: mix(B.accent, ctx.ink, 0.35), valueF: fonts.cond, labelF: fonts.mono }))
  const tilt = ctx.spec.variant?.tilt ?? -1.8
  out.push(mediaStrip(ctx, square ? { x: W * 0.73, y: H * 0.3, w: W * 0.23, h: H * 0.2 } : { x: W * 0.07, y: H * 0.03 + th + H * 0.015, w: W * 0.86, h: cy - (H * 0.03 + th) - H * 0.04 }))
  out.push(`<g transform="rotate(${tilt} ${r1(cx + cw / 2)} ${r1(cy + ch / 2)})">${card.join('')}${tape(cx + cw * 0.2, cy + 4, W * 0.16, W * 0.045, -8)}${tape(cx + cw * 0.82, cy + 2, W * 0.14, W * 0.045, 7)}</g>`)
  out.push(ctaSticker(ctx, square ? { cx: W * 0.84, cy: H * 0.62, w: W * 0.26, h: W * 0.26, fill: B.accent, color: on(B.accent, [ctx.ink, '#FFFFFF']), rot: 8, shape: 'circle' } : { cx: W * 0.66, cy: cy + ch + H * 0.005, w: W * 0.5, h: H * (story ? 0.06 : 0.075), fill: B.accent, color: on(B.accent, [ctx.ink, '#FFFFFF']), rot: -5 }))
  out.push(accent(ctx, W * 0.86, cy - H * 0.02, W * 0.17, 14))
  return out.join('')
}

ART.clothesline = (ctx) => {
  const { W, H, B, fonts } = ctx, { story, square } = fmt(ctx), dp = deepOf(ctx)
  const ph = H * (story ? 0.27 : square ? 0.34 : 0.3)
  const out = [artImg(ctx), vignette(ctx), scrim(ctx, 'top', 0.36, dp, 0.55), scrim(ctx, 'bottom', (ph / H) + 0.1, dp, 0.6)]
  out.push(artTitle(ctx, { x: W * 0.05, y: H * 0.035, w: W * 0.9, h: H * (story ? 0.22 : square ? 0.26 : 0.25) }, dp).svg)
  const py = H - ph - H * 0.035
  out.push(mediaStrip(ctx, { x: W * 0.06, y: py - H * (story ? 0.22 : square ? 0.21 : 0.25), w: W * 0.88, h: H * (story ? 0.16 : square ? 0.14 : 0.19) }))
  out.push(infoPanel(ctx, { x: W * 0.05, y: py, w: W * 0.9, h: ph, color: ctx.ink, rot: 0 }))
  out.push(ctaSticker(ctx, { cx: W * 0.74, cy: py - H * 0.01, w: W * 0.42, h: H * (square ? 0.09 : 0.07), fill: '#FFD400', color: ctx.ink, rot: -5, fk: fonts.cond }))
  out.push(accent(ctx, W * 0.16, py - H * 0.02, W * 0.16, -10))
  return out.join('')
}

ART.polaroid = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx, { story, square } = fmt(ctx), dp = deepOf(ctx)
  const out = [`<rect width="${W}" height="${H}" fill="${dp}"/>`, dotsRect(0, 0, W, H, '#FFFFFF', 0.05, 18)]
  const th = H * (story ? 0.17 : square ? 0.2 : 0.19)
  out.push(artTitle(ctx, { x: W * 0.05, y: H * 0.025, w: W * 0.9, h: th }, dp).svg)
  const px = square ? W * 0.05 : W * 0.09, pw = square ? W * 0.52 : W * 0.82, pad = pw * 0.05
  const py = H * 0.025 + th + H * 0.02, aw = pw - pad * 2, ah = (square ? aw * 1.05 : Math.min(aw * 1.0, H * (story ? 0.5 : 0.47))) - (stripOn(ctx) && !square ? H * 0.13 : 0), capH = aw * 0.17
  const ph = pad + ah + capH + pad * 0.6
  const tilt = (ctx.spec.variant?.tilt ?? -2) * 1.2
  const cap = [F.dateShort, F.time].filter(Boolean).join(' · ')
  const pr = [`<g filter="url(#drop)"><rect x="${r1(px)}" y="${r1(py)}" width="${r1(pw)}" height="${r1(ph)}" fill="#FBF8F1"/></g>`, artImg(ctx, px + pad, py + pad, aw, ah),
    fitText(ctx, { field: 'when', t: cap, fk: fonts.script, box: { x: px + pad, y: py + pad + ah + capH * 0.12, w: aw, h: capH * 0.8 }, fill: ctx.ink, bg: '#FBF8F1', max: 90 })]
  out.push(`<g transform="rotate(${r1(tilt)} ${r1(px + pw / 2)} ${r1(py + ph / 2)})">${pr.join('')}${tape(px + pw / 2, py + 4, W * 0.18, W * 0.05, -4)}</g>`)
  // details under (or beside, square) the print
  let ib = square ? { x: px + pw + W * 0.05, y: py + H * 0.04, w: W - (px + pw + W * 0.05) - W * 0.04, h: H * 0.5 } : { x: W * 0.07, y: py + ph + H * 0.025, w: W * 0.86, h: H - (py + ph + H * 0.025) - H * 0.03 }
  if (stripOn(ctx)) {
    if (square) { out.push(mediaStrip(ctx, { x: ib.x, y: ib.y, w: ib.w, h: H * 0.26 })); ib = { ...ib, y: ib.y + H * 0.28, h: H * 0.26 } }
    else { out.push(mediaStrip(ctx, { x: W * 0.07, y: ib.y, w: W * 0.86, h: H * 0.12 })); ib = { ...ib, y: ib.y + H * 0.135, h: ib.h - H * 0.135 } }
  }
  const vl = [{ field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: on(dp, ['#FFD400', '#FFFFFF']), bg: dp, wt: 1.3 }]
  if (F.address) vl.push({ field: 'address', t: F.address, fk: fonts.mono, fill: '#F6EAD0', bg: dp, wt: 0.6 })
  if (F.lineup.length) { const L = F.lineup.map(x => x.toUpperCase()); const two = L.length > 2 && L.join(' · ').length > (square ? 30 : 56); (two ? [L.slice(0, Math.ceil(L.length / 2)), L.slice(Math.ceil(L.length / 2))] : [L]).forEach(l => vl.push({ field: 'lineup', t: l.join(' · '), fk: fonts.cond, fill: '#FFFFFF', bg: dp, wt: two ? 0.6 : 0.8 })) }
  if (F.dress) vl.push({ field: 'dress_code', t: F.dress.toUpperCase(), fk: fonts.cond, fill: on(dp, [B.accent, '#FFD400']), bg: dp, wt: 0.7 })
  out.push(stackText(ctx, vl, ib, { anchor: square ? 'start' : 'middle' }))
  out.push(ctaSticker(ctx, { cx: square ? W * 0.78 : px + pw - W * 0.05, cy: square ? H * 0.84 : py + pad + W * 0.09, w: W * (square ? 0.25 : 0.23), h: W * (square ? 0.25 : 0.23), fill: '#D7263D', color: '#FFFFFF', rot: 10, shape: 'circle' }))
  out.push(accent(ctx, px + W * 0.06, py + ph * 0.1, W * 0.15, -12))
  return out.join('')
}

ART.ticket = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx, { story, square } = fmt(ctx), dp = deepOf(ctx)
  const out = [artImg(ctx), vignette(ctx), scrim(ctx, 'top', 0.36, dp, 0.55), scrim(ctx, 'bottom', 0.42, dp, 0.4)]
  out.push(artTitle(ctx, { x: W * 0.05, y: H * 0.035, w: W * 0.9, h: H * (story ? 0.22 : square ? 0.25 : 0.25) }, dp).svg)
  const tx = W * 0.05, tw = W * 0.9, th = H * (story ? 0.24 : square ? 0.34 : 0.3), ty = H - th - H * (story ? 0.06 : 0.05)
  const paper = A.paper, sx = tx + tw * 0.68
  const t = [`<g filter="url(#drop)"><rect x="${r1(tx)}" y="${r1(ty)}" width="${r1(tw)}" height="${r1(th)}" rx="14" fill="${paper}"/></g>`,
    `<circle cx="${r1(sx)}" cy="${r1(ty)}" r="18" fill="${dp}"/><circle cx="${r1(sx)}" cy="${r1(ty + th)}" r="18" fill="${dp}"/>`,
    `<line x1="${r1(sx)}" y1="${r1(ty + 24)}" x2="${r1(sx)}" y2="${r1(ty + th - 24)}" stroke="${ctx.ink}" stroke-width="4" stroke-dasharray="10 9"/>`]
  const rows = rowsFor(F, th * 0.84, 54).filter(r => r.field !== 'date' && r.field !== 'time' && r.field !== 'when')
  const rH = Math.min(th * 0.84, rows.reduce((a, r) => a + (r.sub ? 1.45 : 1), 0) * th * 0.3)
  t.push(ruledRows(ctx, rows, { x: tx + tw * 0.04, y: ty + (th - rH) / 2, w: tw * 0.6, h: rH, bg: paper, ink: ctx.ink, accent: mix(B.accent, ctx.ink, 0.35), valueF: fonts.cond, labelF: fonts.mono, rule: false }))
  t.push(stackText(ctx, [F.wk3 && { field: 'date', t: F.wk3, fk: fonts.cond, fill: ctx.ink, bg: paper, wt: 0.7 }, F.md && { field: 'date', t: F.md, fk: fonts.head, fill: on(paper, [B.accent, '#D7263D', ctx.ink], 4.5), bg: paper, wt: 1.3 }, F.time && { field: 'time', t: F.time, fk: fonts.cond, fill: ctx.ink, bg: paper, wt: 0.6 }].filter(Boolean), { x: sx + tw * 0.03, y: ty + th * 0.1, w: tw * 0.27, h: th * 0.8 }))
  out.push(`<g transform="rotate(-2.5 ${r1(tx + tw / 2)} ${r1(ty + th / 2)})">${t.join('')}</g>`)
  out.push(mediaStrip(ctx, { x: W * 0.05, y: ty - H * (square ? 0.17 : 0.2), w: W * 0.5, h: H * (square ? 0.13 : 0.15) }))
  out.push(ctaSticker(ctx, { cx: W * 0.78, cy: ty - H * 0.03, w: W * 0.36, h: H * (square ? 0.09 : 0.068), fill: '#FFD400', color: ctx.ink, rot: 6 }))
  out.push(accent(ctx, W * 0.14, ty - H * 0.03, W * 0.15, -12))
  return out.join('')
}

ART.record = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx, { story, square } = fmt(ctx), dp = deepOf(ctx)
  const out = [`<rect width="${W}" height="${H}" fill="${dp}"/>`, dotsRect(0, 0, W, H, '#FFFFFF', 0.04, 18)]
  const S = Math.min(W * 0.72, H * (square ? 0.56 : story ? 0.42 : 0.5)) * (stripOn(ctx) ? (square ? 0.78 : 0.82) : 1), sx = W * 0.06, sy = H * 0.04
  const dcx = sx + S * 0.76, dcy = sy + S / 2, dr = S * 0.47
  const grooves = [0.92, 0.82, 0.72, 0.62, 0.52].map(f => `<circle cx="${r1(dcx)}" cy="${r1(dcy)}" r="${r1(dr * f)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="2"/>`).join('')
  const lab = A.accent, lr = dr * 0.34
  out.push(`<g filter="url(#drop)"><circle cx="${r1(dcx)}" cy="${r1(dcy)}" r="${r1(dr)}" fill="#111014"/></g>${grooves}<circle cx="${r1(dcx)}" cy="${r1(dcy)}" r="${r1(lr)}" fill="${lab}"/><circle cx="${r1(dcx)}" cy="${r1(dcy)}" r="6" fill="#111014"/>`)
  if (F.time) out.push(fitText(ctx, { field: 'time', t: F.time, fk: fonts.cond, box: { x: dcx + lr * 0.12, y: dcy - lr * 0.22, w: lr * 0.82, h: lr * 0.44 }, fill: on(lab, [ctx.ink, '#FFFFFF']), bg: lab, max: 40 }))
  out.push(`<g filter="url(#drop)"><rect x="${r1(sx)}" y="${r1(sy)}" width="${r1(S)}" height="${r1(S)}" fill="#111"/></g>`, artImg(ctx, sx, sy, S, S))
  const ty = sy + S + H * 0.025, tH = H * (story ? 0.2 : square ? 0.17 : 0.18)
  out.push(artTitle(ctx, { x: W * 0.05, y: ty, w: W * 0.9, h: tH }, dp).svg)
  let ry = ty + tH + H * 0.015
  if (stripOn(ctx)) { const sh = H * (square ? 0.13 : 0.11); out.push(mediaStrip(ctx, { x: W * 0.07, y: ry, w: W * 0.86, h: sh })); ry += sh + H * 0.015 }
  const rh = H - ry - H * 0.035
  const rows = rowsFor(F, rh, 50)
  out.push(ruledRows(ctx, rows, { x: W * 0.07, y: ry, w: W * 0.86, h: rh, bg: dp, ink: on(dp, ['#FFFFFF']), accent: on(dp, [B.accent, '#FFD400'], 4.5), valueF: fonts.cond, labelF: fonts.mono }))
  out.push(ctaSticker(ctx, { cx: sx + S * 0.14, cy: sy + S * 0.9, w: W * 0.24, h: W * 0.24, fill: '#FFD400', color: ctx.ink, rot: -10, shape: 'circle' }))
  out.push(accent(ctx, W * 0.9, sy + S * 0.95, W * 0.13, 12))
  return out.join('')
}

ART.riso = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx, { story, square } = fmt(ctx)
  const paper = A.paper, ink1 = on(paper, [A.bg, B.bg, A.accent], 3)
  const hue = (h) => { const [r, g, b] = hexRgb(h).map(v => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (x * 60 + 360) % 360 }
  const far = (c) => { const d = Math.abs(hue(c) - hue(ink1)); return Math.min(d, 360 - d) > 60 }
  const ink2 = [B.accent, A.accent, A.s2, B.s2, A.s1, B.s1].find(c => c && cr(c, paper) >= 2.5 && far(c)) || '#E5116B'
  const ix = W * 0.05, iy = H * 0.035, iw = W * 0.9, ih = H * (story ? 0.48 : square ? 0.46 : 0.5)
  const out = [`<rect width="${W}" height="${H}" fill="${paper}"/>`, artImg(ctx, ix, iy, iw, ih, { duo: [ink1, paper] })]
  const hid = ctx.uid('hc'); out.push(`<defs><clipPath id="${hid}"><rect x="${r1(ix)}" y="${r1(iy)}" width="${r1(iw)}" height="${r1(ih)}"/></clipPath></defs><g clip-path="url(#${hid})" style="mix-blend-mode:multiply"><g fill="${ink2}">${halftoneCorner(ctx, ix + iw, iy, iw * 0.45, false, 1).replace(/fill="#0E0B10" opacity="1"/, 'opacity="0.4"')}</g></g>`)
  out.push(mediaStrip(ctx, { x: ix + W * 0.04, y: iy + ih - H * (square ? 0.15 : 0.16), w: iw - W * 0.08, h: H * (square ? 0.13 : 0.14) }))
  const box = { x: W * 0.05, y: iy + ih + H * 0.02, w: W * 0.9, h: H * (story ? 0.22 : square ? 0.22 : 0.2) }
  const n0 = ctx.items.length
  const ghost = titleBlock(ctx, { title: F.title, box, effect: ctx.spec.effect, faces: ctx.faces(paper, false, true), flat: ink2 })
  ctx.items.length = n0
  out.push(`<g transform="translate(10,8)" opacity="0.75">${ghost.svg}</g>`)
  const tb = titleBlock(ctx, { title: F.title, box, effect: ctx.spec.effect, faces: { ...ctx.faces(paper, false, true), face: ink1, face2: ink1, conn: ink2 } })
  out.push(tb.svg)
  const y = tb.used.y + tb.used.h + H * 0.02, rest = H - y - H * 0.03
  const dR = Math.min(W * (square ? 0.22 : 0.26), rest * 0.95)
  const sFill = cr(ink2, '#FFFFFF') >= 4.5 || cr(ink2, ctx.ink) >= 4.5 ? ink2 : ink1
  out.push(sticker(ctx, { cx: W * 0.18, cy: y + dR * 0.5, w: dR, shape: 'burst', fill: sFill, color: on(sFill, ['#FFFFFF', ctx.ink]), rot: -10, lines: [F.wk3 && { field: 'date', t: F.wk3, fk: fonts.cond, wt: 0.7 }, F.md && { field: 'date', t: F.md, fk: fonts.head, wt: 1.2 }, F.time && { field: 'time', t: F.time, fk: fonts.cond, wt: 0.7 }].filter(Boolean) }))
  const vx = W * 0.36, vw = W * 0.59, vh = Math.min(rest * 0.62, dR * 0.8)
  const vl = [{ field: 'venue', t: F.venue.toUpperCase(), fk: fonts.head, fill: on(ink1, [paper, '#FFFFFF']), bg: ink1, wt: 1.4 }]
  if (F.address) vl.push({ field: 'address', t: F.address, fk: fonts.mono, fill: on(ink1, [paper, '#FFFFFF']), bg: ink1, wt: 0.7 })
  if (F.lineup.length) vl.push({ field: 'lineup', t: F.lineup.join(' · ').toUpperCase(), fk: fonts.cond, fill: on(ink1, [paper, '#FFFFFF']), bg: ink1, wt: 0.8 })
  out.push(`<g transform="rotate(2 ${r1(vx + vw / 2)} ${r1(y + vh / 2)})"><g filter="url(#dropS)"><rect x="${r1(vx)}" y="${r1(y)}" width="${r1(vw)}" height="${r1(vh)}" fill="${ink1}"/></g>${stackText(ctx, vl, { x: vx + 18, y: y + vh * 0.1, w: vw - 36, h: vh * 0.8 })}${tape(vx + 10, y + 2, W * 0.12, W * 0.035, -30)}</g>`)
  out.push(ctaSticker(ctx, { cx: vx + vw * 0.62, cy: y + vh + Math.min(rest - vh, H * 0.08) * 0.55, w: W * 0.4, h: Math.max(H * 0.05, Math.min(rest - vh - 16, H * 0.075)), fill: '#FFFFFF', color: ctx.ink, rot: -4 }))
  out.push(stripOn(ctx) ? accent(ctx, ix + W * 0.1, iy + W * 0.1, W * 0.14, -10) : accent(ctx, ix + iw - W * 0.1, iy + ih - W * 0.08, W * 0.16, 10))   // moved off the media strip
  return out.join('')
}

ART.editorial = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx, { story, square } = fmt(ctx), dp = deepOf(ctx)
  const ph = H * (story ? 0.2 : square ? 0.26 : 0.23)
  const out = [artImg(ctx), vignette(ctx, 0.35), scrim(ctx, 'left', 0.78, dp, 0.55), scrim(ctx, 'bottom', ph / H + 0.08, dp, 0.6)]
  out.push(artTitle(ctx, { x: W * 0.05, y: H * (story ? 0.3 : square ? 0.2 : 0.26), w: W * 0.6, h: H * (story ? 0.36 : square ? 0.44 : 0.42) }, dp, { maxLines: 4, align: 'start' }).svg)
  const dR = W * (square ? 0.22 : 0.26)
  out.push(sticker(ctx, { cx: W * 0.8, cy: H * 0.04 + dR * 0.55, w: dR, shape: 'burst', fill: '#FFD400', color: ctx.ink, rot: 10, lines: [F.wk3 && { field: 'date', t: F.wk3, fk: fonts.cond, wt: 0.7 }, F.md && { field: 'date', t: F.md, fk: fonts.head, wt: 1.2 }].filter(Boolean) }))
  const py = H - ph - H * 0.03
  out.push(mediaStrip(ctx, { x: W * 0.68, y: H * 0.04 + dR * 1.15, w: W * 0.27, h: py - (H * 0.04 + dR * 1.15) - H * 0.06 }))
  out.push(infoPanel(ctx, { x: W * 0.05, y: py, w: W * 0.9, h: ph, color: A.paper, rot: -1.2 }))
  out.push(ctaSticker(ctx, { cx: W * 0.74, cy: py - H * 0.012, w: W * 0.4, h: H * (square ? 0.085 : 0.065), fill: '#D7263D', color: '#FFFFFF', rot: 5 }))
  out.push(accent(ctx, W * 0.86, H * 0.5, W * 0.16, 10))
  return out.join('')
}

// ---------- render ----------
function defs(seed, extra = '') {
  return `<defs>${themeDefs(seed)}` +
    `<filter id="distress" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" seed="${(seed % 89) + 3}" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -14 8.6" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>${extra}</defs>`
}
/** Templates whose ground is a motif (so a textless AI background can replace it). */
export const AI_BG_TEMPLATES = ['ballot', 'clothesline', 'polaroid']
/** Every template has an art frame (round 9), so any concept with a medium can take Grok Imagine art. */
export const ART_FRAMES = Object.keys(ART)

/** Builds the context and the SVG for spec + facts at a format. opts.bgImage = data URI of a textless background (optional). */
export function buildSvg(spec, facts, format = 'portrait', { bgImage = null, media = null } = {}) {
  const [W, H] = SIZES[format] || SIZES.portrait
  const A = schemeRoles(spec.palette?.a), B = schemeRoles(spec.palette?.b)
  const fonts = FONT_SETS[spec.fonts] || FONT_SETS.poster
  const ink = '#0E0B10'
  const ctx = { W, H, A, B, fonts, ink, spec, F: factText(facts), rand: rng((spec.seed || 1) * 31 + W + H), items: [], bgImage, defs: [], kit: kitTools(spec.kits), art: bgImage && MEDIUMS[spec.medium] ? MEDIUMS[spec.medium] : null, media, slots: [], stripLayer: [], stripBoxes: [], accents: [] }
  // media strip: the lineup moves out of the fact rows into the strip (names still printed there, or kept as alt on named logos)
  ctx.Lfull = ctx.F.lineup
  if (stripOn(ctx)) ctx.F = { ...ctx.F, lineup: [] }
  let n = 0; ctx.uid = (p) => `${p}${++n}`
  const knits = {}
  ctx.knit = (face) => { if (!knits[face]) { const kp = knitPattern(ctx.uid('kt'), face, mix(face, '#FFFFFF', 0.45), mix(face, ink, 0.45), 15); knits[face] = kp.id; ctx.defs.push(kp.def) } return knits[face] }
  // Title colours for a given panel colour (second scheme leads the type; outline + extrude always ink/deep for print punch).
  ctx.faces = (bg, alt = false, editorial = false) => {
    const lightBg = lum(bg) > 0.4
    const face = editorial ? on(bg, [B.bg, A.bg, ink], 3) : alt ? on(bg, [A.paper, B.paper, A.accent], 3) : on(bg, [B.accent, A.accent, B.paper, A.paper], 3)
    const face2 = editorial ? on(bg, [B.accent, A.accent, A.bg], 2.5) : on(bg, [A.paper, B.paper, B.s1], 3)
    return { face, face2, deep: lightBg ? mix(face, ink, 0.55) : mix(bg, ink, 0.6), outline: ink, conn: on(bg, [A.accent, B.s1, B.accent, A.s1].filter(c => c !== face), 3), connStroke: lightBg ? ink : A.paper, bg }
  }
  const body = ctx.art ? (ART[spec.template] || ART.magazine)(ctx) : (T[spec.template] || T.ballot)(ctx)
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const body2 = body.replace(/<!--acc:(\d+)-->/g, (m, i) => { const a = ctx.accents[+i]; return a && !ctx.stripBoxes.some(b => hit(a.box, b)) ? a.svg : '' })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(spec.seed || 7, ctx.defs.join(''))}${body2}${ctx.stripLayer.join('')}</svg>`
  return { svg, items: ctx.items, W, H, F: ctx.F, slots: ctx.slots }
}

/** Soft palette placeholder standing in for the art on the small pitch previews (so the card shows the real frame layout; the
 * actual Grok Imagine art is only made for the concept the admin picks). Clearly not a picture: a blurred two-colour wash. */
export async function placeholderArt(spec) {
  const A = schemeRoles(spec.palette?.a), B = schemeRoles(spec.palette?.b)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="216" height="270"><defs><filter id="b"><feGaussianBlur stdDeviation="22"/></filter></defs><rect width="216" height="270" fill="${A.deep}"/><g filter="url(#b)"><circle cx="70" cy="150" r="70" fill="${A.accent}" opacity="0.7"/><circle cx="160" cy="130" r="60" fill="${B.accent}" opacity="0.6"/><rect x="0" y="190" width="216" height="80" fill="${A.bg}" opacity="0.6"/></g></svg>`
  return `data:image/jpeg;base64,${(await sharp(Buffer.from(svg)).jpeg({ quality: 70 }).toBuffer()).toString('base64')}`
}
/** -> { buf (jpeg), items, width, height, ms } */
export async function renderConcept(spec, facts, format = 'portrait', { bgImage = null, quality = 90, media = null } = {}) {
  const t0 = Date.now()
  const { svg, items, W, H, slots } = buildSvg(spec, facts, format, { bgImage, media })
  let base = await sharp(Buffer.from(svg)).png().toBuffer(), report = []
  if (slots.length) {
    const A = schemeRoles(spec.palette?.a), B = schemeRoles(spec.palette?.b)
    const c = await compositeMedia(base, slots, media, { medium: spec.medium, palette: { dark: A.deep, light: A.paper, accent: B.accent }, seed: spec.seed || 7, W, H })
    base = c.buf; report = c.report
  }
  const buf = await sharp(base).composite([{ input: await grain(W, H, spec.seed || 7), blend: 'overlay' }]).jpeg({ quality }).toBuffer()
  return { buf, items, width: W, height: H, ms: Date.now() - t0, media: report }
}
