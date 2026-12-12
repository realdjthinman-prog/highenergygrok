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

export const SIZES = { portrait: [1080, 1350], story: [1080, 1920], square: [1080, 1080] }
export const TEMPLATES = {
  ballot: 'Ballot card: tilted paper card, checkbox rows, ruled details',
  clothesline: 'Clothesline: hanging tags on a string, slanted title banner, venue bar',
  versus: 'Versus split: diagonal two-colour split, starburst in the middle',
  riso: 'Riso print: two-ink overprint on paper, halftone moon, misregistered title',
  editorial: 'Editorial: huge stacked caps, script overlay, star badge, ruled rows',
}
export const TITLE_EFFECTS = {
  extrude: '3D block extrude with a dark outline',
  brush: 'Brush script with a thick outline and a hard offset shadow',
  stamp: 'Inline caps in a distressed double-ruled stamp frame',
  glitter: 'Gold gradient with sparkle, 3D extrude and dark outline',
  house: 'House mix: gold glitter + hollow 3D caps + script connector',
}
export const FONT_SETS = {
  poster: { head: 'anton', cond: 'barlowBold', script: 'kaushan', italic: 'dmserifItalic', mono: 'spaceMonoBold', fat: 'archivo' },
  carnival: { head: 'bowlby', cond: 'bebas', script: 'shrikhand', italic: 'yeseva', mono: 'spaceMonoBold', fat: 'titan' },
  retro: { head: 'alfaSlab', cond: 'staatliches', script: 'lobster', italic: 'dmserifItalic', mono: 'spaceMonoBold', fat: 'righteous' },
  street: { head: 'bungee', cond: 'anton', script: 'knewave', italic: 'abril', mono: 'spaceMonoBold', fat: 'rubikMono' },
  glam: { head: 'abril', cond: 'bebas', script: 'pacifico', italic: 'dmserifItalic', mono: 'spaceMonoBold', fat: 'yeseva' },
}
export const MOTIFS = ['rays', 'fan', 'halftone', 'knit', 'stripes', 'confetti', 'paper']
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
function text(ctx, { field, t, fk, x, y, size, tracking = 0, anchor = 'start', fill, bg, box, stroke, sw = 0, attrs = '', enter = 'fade' }) {
  const b = lineBox(fk, t, size, tracking)
  const x0 = anchor === 'middle' ? x - b.w / 2 : anchor === 'end' ? x - b.w : x
  const d = textPath(font(fk), t, x0 - b.x1, y, size, tracking)
  const bbox = { x: x0, y: y + b.top, w: b.w, h: b.h }
  ctx.items.push({ id: `${field}-${ctx.items.length}`, field, text: t, font: fk, size: r1(size), box: box || bbox, bbox, fill, bg, anim: { enter, order: ctx.items.length } })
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
const DEPTH = { hollow: 0.08, extrude: 0.085, glitter: 0.085, house: 0.08, brush: 0.05, stamp: 0.02 }

/**
 * Lays the title out in box with an effect. faces: { face, face2, deep, outline, conn, connStroke, bg }.
 * Tries stacked arrangements and, for versus titles, an inline "A vs B" row (+ the shared noun below), keeping the one with the biggest type.
 * justify = every line sized to the full width (editorial stacks). Returns { svg, used: { x, y, w, h } }.
 */
export function titleBlock(ctx, { title, box, effect, align = 'middle', justify = false, faces, maxLines = 3, rotate = 0 }) {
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
  const out = []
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
      if (sg.role === 'conn') {
        const ss = 100 * sg.r * k
        out.push(`<g transform="rotate(-8 ${r1(sx + sw / 2)} ${r1(stop + sh / 2)})"><path d="${d}" fill="${faces.outline}" transform="translate(${r1(ss * 0.04)},${r1(ss * 0.05)})"/><path d="${d}" fill="${faces.conn}" stroke="${faces.connStroke}" stroke-width="${r1(ss * 0.08)}" stroke-linejoin="round" paint-order="stroke"/></g>`)
        ctx.items.push({ ...item, fill: faces.conn, outline: faces.connStroke })
      } else {
        const style = effect === 'house' ? (sg.gi === 1 ? 'hollow' : 'glitter') : effect
        out.push(drawLine(ctx, style, d, s, depth, faces, sg.gi))
        ctx.items.push({ ...item, fill: style === 'glitter' ? '#E9B10A' : style === 'hollow' ? faces.face2 || faces.face : (sg.gi % 2 && faces.face2) || faces.face, outline: faces.outline })
      }
    }
    y += l.h * k
  })
  let svg = out.join('')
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
  const ol = (w) => `<path d="${d}" fill="none" stroke="${f.outline}" stroke-width="${r1(s * w)}" stroke-linejoin="round"/>`
  if (style === 'glitter') return `<g>${extrudeLayers(d, depth, f.deep)}${ol(0.035)}<path d="${d}" fill="url(#gold)" filter="url(#glit)"/></g>`
  if (style === 'extrude') return `<g>${extrudeLayers(d, depth, f.deep)}${ol(0.03)}<path d="${d}" fill="${face}"/></g>`
  if (style === 'hollow') return `<g>${extrudeLayers(d, depth, f.deep)}${ol(0.045)}<path d="${d}" fill="${f.bg}" stroke="${f.face2 || f.face}" stroke-width="${r1(s * 0.032)}" stroke-linejoin="round"/></g>`
  if (style === 'brush') return `<g><path d="${d}" fill="${f.outline}" transform="translate(${r1(s * 0.05)},${r1(s * 0.06)})"/><path d="${d}" fill="${face}" stroke="${f.connStroke}" stroke-width="${r1(s * 0.07)}" stroke-linejoin="round" paint-order="stroke"/></g>`
  // stamp: inline caps (a thin cut in the bg colour just inside the edge)
  return `<g><path d="${d}" fill="${face}"/><path d="${d}" fill="none" stroke="${f.bg}" stroke-width="${r1(Math.max(2, s * 0.012))}" transform="translate(${r1(-s * 0.012)},${r1(-s * 0.012)})"/></g>`
}

// ---------- backgrounds ----------
function burst(cx, cy, r1_, r2, n, rot = 0) {
  const pts = []
  for (let i = 0; i < n * 2; i++) { const a = rot + (Math.PI * i) / n; const r = i % 2 ? r2 : r1_; pts.push(`${r1(cx + Math.cos(a) * r)},${r1(cy + Math.sin(a) * r)}`) }
  return pts.join(' ')
}
function motifSvg(ctx, motif, { x = 0, y = 0, w = ctx.W, h = ctx.H, base, c1, c2, cx, cy } = {}) {
  const R = ctx.rand, out = [`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${base}"/>`]
  const ccx = cx ?? x + w / 2, ccy = cy ?? y + h * 0.42
  if (motif === 'rays' || motif === 'fan') {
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
function ground(ctx, opts) {
  if (ctx.bgImage) {
    const { x = 0, y = 0, w = ctx.W, h = ctx.H, base } = opts
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${base}"/><image href="${ctx.bgImage}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" opacity="0.92"/><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${base}" opacity="0.28"/>`
  }
  return motifSvg(ctx, ctx.spec.motif, opts)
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

// ---------- templates ----------
// Each template draws into ctx (W, H, F = factText, A/B schemes, fonts, rand, spec) and returns SVG markup.
// Shared detail rows: [{ label, value, field }] from the facts that exist.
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
/** Full rows when each gets >= minRow px, else the compact set (date + time and dress code + tickets share a row). */
function rowsFor(F, h, minRow = 64) {
  const full = detailRows(F)
  return h / (full.length + full.filter(r => r.sub).length * 0.45) >= minRow ? full : detailRows(F, { compact: true })
}
function ruledRows(ctx, rows, { x, y, w, h, bg, ink, accent, valueF, labelF, rule = true }) {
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
    const vs = fitSize(valueF, r.value.toUpperCase(), w - lw, rh * (hasSub ? 0.38 : 0.56), 92)
    const vy = ry + rh * (hasSub ? 0.42 : 0.52) + vs * 0.36
    out.push(text(ctx, { field: 'label', t: r.label, fk: labelF, x, y: vy - vs * 0.36 + ls * 0.36, size: ls, fill: lfill, bg, tracking: 0.06 }))
    out.push(text(ctx, { field: r.field, t: r.value.toUpperCase(), fk: valueF, x: x + lw, y: vy, size: vs, fill: on(bg, [ink]), bg }))
    if (hasSub) {
      const ss = Math.max(14, fitSize(labelF, r.sub, w - lw, Math.min(rh * 0.2, 24), 24))
      out.push(text(ctx, { field: 'address', t: r.sub, fk: labelF, x: x + lw, y: ry + rh * 0.84, size: ss, fill: on(bg, [ink]), bg }))
    }
  })
  return out.join('')
}
function ctaStamp(ctx, { cx, cy, w, h, fill, color, rot = -5, fk }) {
  const s = fitSize(fk, ctx.spec.cta.toUpperCase(), w * 0.86, h * 0.42, 40)
  return `<g transform="rotate(${rot} ${r1(cx)} ${r1(cy)})"><rect x="${r1(cx - w / 2 + 6)}" y="${r1(cy - h / 2 + 7)}" width="${r1(w)}" height="${r1(h)}" fill="${ctx.ink}" opacity="0.35"/><rect x="${r1(cx - w / 2)}" y="${r1(cy - h / 2)}" width="${r1(w)}" height="${r1(h)}" fill="${fill}"/><rect x="${r1(cx - w / 2 + 7)}" y="${r1(cy - h / 2 + 7)}" width="${r1(w - 14)}" height="${r1(h - 14)}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="10 6"/>${text(ctx, { field: 'cta', t: ctx.spec.cta.toUpperCase(), fk, x: cx, y: cy + s * 0.36, size: s, anchor: 'middle', fill: color, bg: fill, enter: 'stamp' })}</g>`
}
function checkRows(ctx) {
  const g = splitTitle(ctx.F.title)
  if (isFaceoff(g)) return { items: [g[0].t, g[2].t].map(t => ({ t, field: 'title' })), conn: g[1].t }
  return { items: (ctx.spec.checklist || []).slice(0, 3).map(t => ({ t, field: 'checklist' })), conn: null }
}

/** Moves already drawn markup out[a..b) and its layout items down by dy (used to share leftover height on tall formats). */
function shift(ctx, out, a, b, ia, ib, dy) {
  if (b <= a) return
  out.splice(a, b - a, `<g transform="translate(0,${r1(dy)})">${out.slice(a, b).join('')}</g>`)
  for (let i = ia; i < ib; i++) { const it = ctx.items[i]; it.bbox = { ...it.bbox, y: it.bbox.y + dy }; it.box = { ...it.box, y: it.box.y + dy } }
}
const T = {}
T.ballot = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx
  const story = H / W > 1.6, square = H / W < 1.1
  const out = [ground(ctx, { base: A.bg, c1: mix(A.bg, A.s1, 0.55), c2: mix(A.bg, A.accent, 0.45), cy: H * 0.5 })]
  const cx = W * 0.07, cy = H * (story ? 0.09 : 0.05), cw = W - cx * 2, ch = H - cy - H * (story ? 0.09 : 0.06)
  const tilt = ctx.spec.variant?.tilt ?? -1.8
  const paper = A.paper
  const card = [`<rect x="${cx + 14}" y="${cy + 18}" width="${cw}" height="${ch}" fill="${ctx.ink}" opacity="0.4"/>`, `<rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" fill="${paper}"/>`, `<rect x="${cx + 14}" y="${cy + 14}" width="${cw - 28}" height="${ch - 28}" fill="none" stroke="${ctx.ink}" stroke-width="3"/>`]
  const hh = ch * (square ? 0.36 : story ? 0.3 : 0.34)
  const head = B.deep
  card.push(`<rect x="${cx + 14}" y="${cy + 14}" width="${cw - 28}" height="${hh}" fill="${head}"/>`)
  card.push(titleBlock(ctx, { title: F.title, box: { x: cx + 50, y: cy + 40, w: cw - 100, h: hh - 52 }, effect: ctx.spec.effect, faces: ctx.faces(head) }).svg)
  const rowsTop = cy + 14 + hh + ch * 0.03
  const cr_ = checkRows(ctx)
  const optH = ch * (square ? 0.1 : 0.095)
  if (cr_.items.length > 2 && (square || detailRows(F).length > 4)) cr_.items.length = 2
  const ox = cx + 60, ow = cw - 120
  cr_.items.forEach((o, i) => {
    const oy = rowsTop + i * optH * 1.08
    const bx = optH * 0.62
    const pill = [B.accent, B.s1, B.s2][i % 3]
    card.push(`<rect x="${r1(ox)}" y="${r1(oy + optH * 0.17)}" width="${r1(bx)}" height="${r1(bx)}" fill="${paper}" stroke="${ctx.ink}" stroke-width="5"/>`)
    if (i === 0) card.push(`<path d="M${r1(ox + bx * 0.15)},${r1(oy + optH * 0.17 + bx * 0.5)} l${r1(bx * 0.3)},${r1(bx * 0.35)} l${r1(bx * 0.75)},${r1(-bx * 0.95)}" fill="none" stroke="${B.accent === pill ? A.accent : B.accent}" stroke-width="${r1(bx * 0.2)}" stroke-linecap="round" stroke-linejoin="round"/>`)
    const px = ox + bx * 1.5, pw = ow - bx * 1.5
    const label = o.field === 'title' ? o.t : o.t.toUpperCase()
    const fk = o.field === 'title' ? fonts.script : fonts.cond
    const s = fitSize(fk, label, pw * 0.8, optH * 0.62, 120)
    const tfill = on(pill, [paper, ctx.ink], 3)
    card.push(`<rect x="${r1(px)}" y="${r1(oy + optH * 0.08)}" width="${r1(Math.min(pw, lineBox(fk, label, s).w + optH * 0.7))}" height="${r1(optH * 0.84)}" rx="${r1(optH * 0.12)}" fill="${pill}"/>`)
    card.push(text(ctx, { field: o.field, t: label, fk, x: px + optH * 0.35, y: oy + optH * 0.5 + s * 0.32, size: s, fill: tfill, bg: pill, enter: 'tick' }))
  })
  const infoTop = rowsTop + cr_.items.length * optH * 1.08 + ch * 0.02
  const ctaH = ch * (square ? 0.1 : 0.085)
  const infoH = cy + ch - infoTop - ctaH - ch * 0.05
  const rows = rowsFor(F, infoH)
  card.push(ruledRows(ctx, rows, { x: ox, y: infoTop, w: ow, h: infoH, bg: paper, ink: ctx.ink, accent: B.accent === paper ? A.accent : mix(B.accent, ctx.ink, 0.25), valueF: fonts.cond, labelF: fonts.mono }))
  out.push(`<g transform="rotate(${tilt} ${W / 2} ${H / 2})">${card.join('')}</g>`)
  out.push(ctaStamp(ctx, { cx: W * 0.6, cy: cy + ch - ctaH * 0.55, w: W * 0.66, h: ctaH, fill: B.accent, color: on(B.accent, [ctx.ink, paper]), fk: fonts.mono, rot: -4 }))
  return out.join('')
}

T.clothesline = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const story = H / W > 1.6, square = H / W < 1.1
  const out = [ground(ctx, { base: A.bg, c1: mix(A.bg, A.s1, 0.4), c2: mix(A.bg, A.accent, 0.3), cy: H * 0.32 })]
  const g = splitTitle(F.title)
  const vs = isFaceoff(g)
  const tags = vs ? [{ t: g[0].t, field: 'title' }, { t: g[2].t, field: 'title' }] : F.lineup.length ? F.lineup.slice(0, 4).map(t => ({ t, field: 'lineup' })) : [F.wk3, F.md, F.start].filter(Boolean).map(t => ({ t, field: t === F.start ? 'time' : 'date' }))
  const ly = H * (story ? 0.11 : 0.08)
  out.push(`<path d="M-10,${r1(ly)} Q${W / 2},${r1(ly + H * 0.05)} ${W + 10},${r1(ly)}" fill="none" stroke="${A.paper}" stroke-width="5"/>`)
  const n = tags.length || 1, slotW = (W * 0.86) / n
  const tagH = H * (square ? 0.15 : story ? 0.13 : 0.14)
  tags.forEach((tg, i) => {
    const tx = W * 0.07 + slotW * i + slotW / 2
    const sag = ly + H * 0.05 * (1 - ((tx / W - 0.5) * 2) ** 2) * 0.5
    const rot = (i % 2 ? 1 : -1) * (3 + rand() * 4)
    const tw = slotW * 0.84
    const fill = [B.paper, B.accent, B.s1, B.s2][i % 4]
    const label = tg.field === 'title' ? tg.t : tg.t.toUpperCase()
    const fk = tg.field === 'title' ? fonts.script : fonts.cond
    const s = fitSize(fk, label, tw * 0.84, tagH * 0.46, 160)
    const top = sag + tagH * 0.32
    out.push(`<line x1="${r1(tx)}" y1="${r1(sag)}" x2="${r1(tx)}" y2="${r1(top)}" stroke="${A.paper}" stroke-width="3"/>`)
    out.push(`<rect x="${r1(tx - 9)}" y="${r1(sag - 16)}" width="18" height="34" rx="4" fill="${A.s2}" stroke="${ctx.ink}" stroke-width="2"/>`)
    out.push(`<g transform="rotate(${r1(rot)} ${r1(tx)} ${r1(top)})"><rect x="${r1(tx - tw / 2 + 8)}" y="${r1(top + 10)}" width="${r1(tw)}" height="${r1(tagH)}" fill="${ctx.ink}" opacity="0.35"/><path d="M${r1(tx - tw / 2)},${r1(top + tagH * 0.18)} L${r1(tx - tw * 0.3)},${r1(top)} L${r1(tx + tw * 0.3)},${r1(top)} L${r1(tx + tw / 2)},${r1(top + tagH * 0.18)} L${r1(tx + tw / 2)},${r1(top + tagH)} L${r1(tx - tw / 2)},${r1(top + tagH)}Z" fill="${fill}"/><circle cx="${r1(tx)}" cy="${r1(top + tagH * 0.13)}" r="7" fill="${A.bg}"/>${text(ctx, { field: tg.field, t: label, fk, x: tx, y: top + tagH * 0.62 + s * 0.3, size: s, anchor: 'middle', fill: on(fill, [ctx.ink, B.deep, '#FFFFFF']), bg: fill, enter: 'swing' })}</g>`)
  })
  if (vs) {
    const bx = W / 2, by = ly + H * 0.05 + tagH * 0.62
    out.push(`<polygon points="${burst(bx, by, W * 0.1, W * 0.062, 14)}" fill="${B.accent}" stroke="${ctx.ink}" stroke-width="4"/>`)
    const conn = g[1].t.toUpperCase().replace(/\.$/, '')
    const s = fitSize(fonts.head, conn, W * 0.1, W * 0.07, 90)
    out.push(text(ctx, { field: 'title', t: conn, fk: fonts.head, x: bx, y: by + s * 0.36, size: s, anchor: 'middle', fill: on(B.accent, [ctx.ink, B.paper]), bg: B.accent, enter: 'pop' }))
  }
  // slanted banner with the title (banner and details are pushed down later to share any leftover height)
  const mark1 = out.length, items1 = ctx.items.length
  const bTop = ly + H * 0.05 + tagH * 1.45, bH = H * (square ? 0.26 : story ? 0.22 : 0.25)
  const band = B.deep
  out.push(`<g transform="rotate(-4 ${W / 2} ${r1(bTop + bH / 2)})"><rect x="-40" y="${r1(bTop + 12)}" width="${W + 80}" height="${r1(bH)}" fill="${ctx.ink}" opacity="0.35"/><rect x="-40" y="${r1(bTop)}" width="${W + 80}" height="${r1(bH)}" fill="${band}"/><rect x="-40" y="${r1(bTop + 10)}" width="${W + 80}" height="4" fill="${B.accent}"/><rect x="-40" y="${r1(bTop + bH - 14)}" width="${W + 80}" height="4" fill="${B.accent}"/>${titleBlock(ctx, { title: F.title, box: { x: W * 0.07, y: bTop + 26, w: W * 0.86, h: bH - 52 }, effect: ctx.spec.effect, faces: ctx.faces(band), maxLines: 2 }).svg}</g>`)
  // details: date big + time in accent, venue bar, address, CTA box
  const mark2 = out.length, items2 = ctx.items.length
  let y = bTop + bH + H * 0.04
  const left = W * 0.08, w = W * 0.84
  const dTxt = F.dateShort || ''
  const rest = H - y - H * (story ? 0.1 : 0.05)
  const dH = rest * 0.2
  if (dTxt) {
    const s = fitSize(fonts.head, dTxt, w * (F.time ? 0.56 : 1), dH, 140)
    out.push(text(ctx, { field: 'date', t: dTxt, fk: fonts.head, x: left, y: y + s * 0.78, size: s, fill: on(A.bg, [A.paper]), bg: A.bg, stroke: ctx.ink, sw: s * 0.06 }))
    if (F.time) { const ts = fitSize(fonts.head, F.time, w * 0.4, dH * 0.8, 120); out.push(text(ctx, { field: 'time', t: F.time, fk: fonts.head, x: left + w, y: y + s * 0.78, size: ts, anchor: 'end', fill: on(A.bg, [B.accent, A.accent, A.paper], 3), bg: A.bg, stroke: ctx.ink, sw: ts * 0.06 })) }
    y += dH * 1.25
  }
  const extra = [F.lineup.length && !tags.some(t => t.field === 'lineup') ? { field: 'lineup', t: F.lineup.join(' · ') } : null, F.dress ? { field: 'dress_code', t: 'DRESS CODE: ' + F.dress } : null, F.tickets ? { field: 'tickets', t: 'TICKETS: ' + F.tickets } : null].filter(Boolean)
  if (F.venue) {
    const vh = rest * 0.17, bar = B.accent
    out.push(`<rect x="${r1(left - 20)}" y="${r1(y)}" width="${r1(w + 40)}" height="${r1(vh)}" fill="${bar}" transform="skewX(-8)"/>`)
    const s = fitSize(fonts.cond, F.venue.toUpperCase(), w * 0.9, vh * 0.62, 110)
    out.push(text(ctx, { field: 'venue', t: F.venue.toUpperCase(), fk: fonts.cond, x: W / 2, y: y + vh / 2 + s * 0.36, size: s, anchor: 'middle', fill: on(bar, [ctx.ink, B.paper]), bg: bar }))
    y += vh + rest * 0.03
    if (F.address) { const as = fitSize(fonts.mono, F.address, w, rest * 0.07, 30); out.push(text(ctx, { field: 'address', t: F.address, fk: fonts.mono, x: W / 2, y: y + as, size: as, anchor: 'middle', fill: on(A.bg, [A.paper]), bg: A.bg })); y += as * 1.6 }
  }
  for (const e of extra) { const es = fitSize(fonts.cond, e.t.toUpperCase(), w, rest * 0.08, 46); out.push(text(ctx, { field: e.field === 'lineup' ? 'lineup' : e.field, t: e.t.toUpperCase(), fk: fonts.cond, x: W / 2, y: y + es, size: es, anchor: 'middle', fill: on(A.bg, [A.paper]), bg: A.bg, stroke: ctx.ink, sw: es * 0.08 })); y += es * 1.35 }
  const cH = Math.min(rest * 0.16, H - y - H * 0.04)
  if (cH > 40) { out.push(ctaStamp(ctx, { cx: W / 2, cy: y + cH * 0.6, w: w * 0.86, h: cH, fill: A.deep, color: on(A.deep, [B.accent, A.paper]), fk: fonts.mono, rot: 0 })); y += cH * 1.1 }
  const left_ = H * (story ? 0.92 : 0.95) - y
  if (left_ > 20) {
    shift(ctx, out, mark2, out.length, items2, ctx.items.length, left_ * 0.8)   // tail first, so mark1..mark2 stay valid
    shift(ctx, out, mark1, mark2, items1, items2, left_ * 0.4)
  }
  return out.join('')
}

T.versus = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx
  const story = H / W > 1.6, square = H / W < 1.1
  const flip = ctx.spec.variant?.flip
  const out = [`<rect width="${W}" height="${H}" fill="${A.bg}"/>`]
  const top = H * 0.07, infoH = H * (square ? 0.25 : story ? 0.24 : 0.25)
  const splitH = H - infoH
  out.push(ground(ctx, { base: A.bg, w: W, h: splitH, c1: mix(A.bg, A.s1, 0.3), c2: mix(A.bg, A.accent, 0.25) }))
  const p2 = flip ? `0,${r1(splitH * 0.62)} ${W},${r1(splitH * 0.38)} ${W},${splitH} 0,${splitH}` : `0,${r1(splitH * 0.38)} ${W},${r1(splitH * 0.62)} ${W},${splitH} 0,${splitH}`
  out.push(`<polygon points="${p2}" fill="${B.bg}"/>`)
  out.push(`<polygon points="${p2}" fill="none" stroke="${B.accent}" stroke-width="10"/>`)
  const g = splitTitle(F.title)
  let a, b, mid
  if (isFaceoff(g)) { a = g[0].t; b = g[3] ? `${g[2].t} ${g[3].t}` : g[2].t; mid = { t: g[1].t.toUpperCase().replace(/\.$/, ''), field: 'title' } } else {
    const w = F.title.split(' '); const k = Math.ceil(w.length / 2); a = w.slice(0, k).join(' '); b = w.slice(k).join(' ')
    mid = F.wk3 ? { t: F.wk3, field: 'date' } : null
  }
  const pad = W * 0.07
  const halfH = splitH * 0.36
  const effect = ctx.spec.effect
  if (!b) {
    out.push(titleBlock(ctx, { title: a, box: { x: pad, y: splitH * 0.2, w: W - pad * 2, h: splitH * 0.6 }, effect, faces: ctx.faces(A.bg), maxLines: 3 }).svg)
    if (mid) { const R = W * 0.09, bx = W - pad - R, by = top + R; out.push(`<polygon points="${burst(bx, by, R, R * 0.68, 16)}" fill="${B.accent}" stroke="${ctx.ink}" stroke-width="5"/>`); const s = fitSize(fonts.head, mid.t, R * 1.05, R * 0.75, 140); out.push(text(ctx, { field: mid.field, t: mid.t, fk: fonts.head, x: bx, y: by + s * 0.36, size: s, anchor: 'middle', fill: on(B.accent, [ctx.ink, A.paper]), bg: B.accent, enter: 'pop' })); mid = null }
  } else out.push(titleBlock(ctx, { title: a, box: { x: pad, y: top, w: W - pad * 2, h: halfH - top * 0.4 }, effect: effect === 'house' ? 'glitter' : effect, faces: ctx.faces(A.bg), align: 'start', maxLines: 3 }).svg)
  if (b) out.push(titleBlock(ctx, { title: b, box: { x: pad, y: splitH - halfH + top * 0.1, w: W - pad * 2, h: halfH - top * 0.5 }, effect: effect === 'house' ? 'hollow' : effect, faces: ctx.faces(B.bg, true), align: 'end', maxLines: 3 }).svg)
  if (mid) {
    const bx = W / 2, by = splitH / 2, R = W * (square ? 0.11 : 0.13)
    out.push(`<polygon points="${burst(bx + 8, by + 10, R, R * 0.68, 16)}" fill="${ctx.ink}" opacity="0.4"/><polygon points="${burst(bx, by, R, R * 0.68, 16)}" fill="${B.accent}" stroke="${ctx.ink}" stroke-width="5"/>`)
    const s = fitSize(fonts.head, mid.t, R * 1.05, R * 0.75, 140)
    out.push(text(ctx, { field: mid.field, t: mid.t, fk: fonts.head, x: bx, y: by + s * 0.36, size: s, anchor: 'middle', fill: on(B.accent, [ctx.ink, A.paper]), bg: B.accent, enter: 'pop' }))
  }
  // info band
  const band = ctx.ink, iy = splitH
  out.push(`<rect x="0" y="${r1(iy)}" width="${W}" height="${r1(infoH)}" fill="${band}"/><rect x="0" y="${r1(iy)}" width="${W}" height="8" fill="${A.accent}"/>`)
  const line1 = [F.dateShort, F.time].filter(Boolean).join('  ·  ')
  let y = iy + infoH * 0.08
  const rowsAvail = infoH * 0.86
  const parts = [line1 && { t: line1, field: line1 === F.time ? 'time' : 'date', fk: fonts.head, h: 0.32, fill: on(band, [A.accent, A.paper]) }, F.venue && { t: F.venue.toUpperCase(), field: 'venue', fk: fonts.cond, h: 0.22, fill: on(band, [B.accent, A.paper]) }, F.address && { t: F.address, field: 'address', fk: fonts.mono, h: 0.1, fill: on(band, [A.paper]) }, F.lineup.length && { t: F.lineup.join(' · ').toUpperCase(), field: 'lineup', fk: fonts.cond, h: 0.14, fill: on(band, [A.paper]) }, (F.dress || F.tickets) && { t: [F.dress && 'DRESS CODE: ' + F.dress, F.tickets && 'TICKETS: ' + F.tickets].filter(Boolean).join('  ·  ').toUpperCase(), field: 'extra', fk: fonts.mono, h: 0.09, fill: on(band, [A.paper]) }, { t: ctx.spec.cta.toUpperCase(), field: 'cta', fk: fonts.mono, h: 0.09, fill: on(band, [B.accent, A.accent, A.paper]) }].filter(Boolean)
  const tot = parts.reduce((s, p) => s + p.h, 0)
  for (const p of parts) {
    const hh = (p.h / tot) * rowsAvail
    const s = fitSize(p.fk, p.t, W - pad * 2, hh * 0.72, 130)
    if (p.field === 'date' && F.time) {
      // two-tone date / time
      const ds = fitSize(p.fk, p.t, W - pad * 2, hh * 0.72, 130)
      const dw = lineBox(p.fk, F.dateShort + '  ·  ', ds).w, tw = lineBox(p.fk, F.time, ds).w, x0 = (W - dw - tw) / 2
      out.push(text(ctx, { field: 'date', t: F.dateShort + '  ·', fk: p.fk, x: x0, y: y + hh * 0.5 + ds * 0.36, size: ds, fill: on(band, [A.paper]), bg: band }))
      out.push(text(ctx, { field: 'time', t: F.time, fk: p.fk, x: x0 + dw, y: y + hh * 0.5 + ds * 0.36, size: ds, fill: p.fill, bg: band }))
    } else out.push(text(ctx, { field: p.field, t: p.t, fk: p.fk, x: W / 2, y: y + hh * 0.5 + s * 0.36, size: s, anchor: 'middle', fill: p.fill, bg: band }))
    y += hh
  }
  return out.join('')
}

T.riso = (ctx) => {
  const { W, H, A, B, fonts, F, rand } = ctx
  const story = H / W > 1.6, square = H / W < 1.1
  const paper = A.paper
  const out = [`<rect width="${W}" height="${H}" fill="${paper}"/>`]
  const pad0 = W * 0.07
  const tTop = H * (story ? 0.2 : square ? 0.1 : 0.14), tH = H * (story ? 0.32 : square ? 0.4 : 0.38)
  const gy = tTop + tH + H * 0.04
  // halftone moon (ink 1) + offset disc (ink 2), overprint look; clipped above the info grid so details always sit on clean paper
  const R = Math.min(W * 0.36, (gy - pad0) * 0.5), mx = W - pad0 - R * (0.75 + rand() * 0.2), my = Math.max(pad0 + R * 0.8, tTop + tH * 0.45)
  out.push(`<clipPath id="moonclip"><rect x="0" y="0" width="${W}" height="${r1(gy - 10)}"/></clipPath><g clip-path="url(#moonclip)">`)
  out.push(`<circle cx="${r1(mx + W * 0.05)}" cy="${r1(my + W * 0.04)}" r="${r1(R)}" fill="${B.accent}" opacity="0.55"/>`)
  const step = W / 46
  for (let yy = my - R; yy < my + R; yy += step) for (let xx = mx - R; xx < mx + R; xx += step) {
    const dd = Math.hypot(xx - mx, yy - my); if (dd > R) continue
    const t = 0.25 + 0.75 * ((xx - (mx - R)) / (2 * R))
    out.push(`<circle cx="${r1(xx)}" cy="${r1(yy)}" r="${r1(step * 0.48 * t)}" fill="${A.bg}"/>`)
  }
  if (ctx.bgImage) out.push(`<image href="${ctx.bgImage}" x="0" y="0" width="${W}" height="${r1(gy)}" preserveAspectRatio="xMidYMid slice" opacity="0.35"/>`)
  out.push('</g>')
  const pad = W * 0.07
  // frame
  out.push(`<rect x="${r1(pad * 0.45)}" y="${r1(pad * 0.45)}" width="${r1(W - pad * 0.9)}" height="${r1(H - pad * 0.9)}" fill="none" stroke="${A.bg}" stroke-width="4"/>`)
  // (no misregistered ghost copy of the title: offset duplicates made letters read wrong, e.g. F as E)
  out.push(titleBlock(ctx, { title: F.title, box: { x: pad, y: tTop, w: W - pad * 2, h: tH }, effect: ctx.spec.effect, faces: ctx.faces(paper), align: 'start' }).svg)
  // CTA tape top-left
  const cs = fitSize(fonts.mono, ctx.spec.cta.toUpperCase(), W * 0.62, H * 0.03, 30)
  const cw = lineBox(fonts.mono, ctx.spec.cta.toUpperCase(), cs).w + 40
  out.push(`<g transform="rotate(-3 ${r1(pad + cw / 2)} ${r1(pad + 20)})"><rect x="${r1(pad)}" y="${r1(pad * 0.9)}" width="${r1(cw)}" height="${r1(cs * 2)}" fill="${B.accent}"/>${text(ctx, { field: 'cta', t: ctx.spec.cta.toUpperCase(), fk: fonts.mono, x: pad + 20, y: pad * 0.9 + cs * 1.35, size: cs, fill: on(B.accent, [ctx.ink, paper]), bg: B.accent })}</g>`)
  // info grid
  const gh = H - gy - pad * 1.1
  const rows = rowsFor(F, gh)
  out.push(ruledRows(ctx, rows, { x: pad, y: gy, w: W - pad * 2, h: gh, bg: paper, ink: A.bg === paper ? ctx.ink : on(paper, [A.bg, ctx.ink]), accent: on(paper, [B.deep, A.bg, ctx.ink]), valueF: fonts.cond, labelF: fonts.mono }))
  return out.join('')
}

T.editorial = (ctx) => {
  const { W, H, A, B, fonts, F } = ctx
  const story = H / W > 1.6, square = H / W < 1.1
  const paper = A.paper
  const out = [`<rect width="${W}" height="${H}" fill="${paper}"/>`]
  // border strips (woven blocks in scheme A supports)
  const sh = H * 0.022, cols = [A.bg, A.accent, A.s1, ctx.ink, A.s2]
  for (const yy of [0, H - sh]) for (let i = 0, x = 0; x < W; i++, x += W / 24) out.push(`<rect x="${r1(x)}" y="${r1(yy)}" width="${r1(W / 24 + 1)}" height="${r1(sh)}" fill="${cols[(i * 3 + (yy ? 1 : 0)) % cols.length]}"/>`)
  out.push(motifSvg({ ...ctx }, 'halftone', { x: W * 0.45, y: sh, w: W * 0.55, h: H * 0.32, base: paper, c1: mix(paper, A.accent, 0.5) }))
  if (ctx.bgImage) out.push(`<image href="${ctx.bgImage}" x="${r1(W * 0.45)}" y="${r1(sh)}" width="${r1(W * 0.55)}" height="${r1(H * 0.32)}" preserveAspectRatio="xMidYMid slice" opacity="0.5"/>`)
  const pad = W * 0.065
  // meta row
  const my = sh + H * 0.045
  const ms = fitSize(fonts.mono, (F.dateShort || F.title).toUpperCase(), W * 0.4, H * 0.022, 30)
  if (F.dateShort) out.push(text(ctx, { field: 'date', t: F.dateShort, fk: fonts.mono, x: pad, y: my, size: ms, fill: on(paper, [ctx.ink]), bg: paper }))
  if (F.venue) { const vs = fitSize(fonts.mono, F.venue.toUpperCase(), W * 0.45, H * 0.022, ms); out.push(text(ctx, { field: 'venue', t: F.venue.toUpperCase(), fk: fonts.mono, x: W - pad, y: my, size: vs, anchor: 'end', fill: on(paper, [ctx.ink]), bg: paper })) }
  out.push(`<rect x="${r1(pad)}" y="${r1(my + ms * 0.6)}" width="${r1(W - pad * 2)}" height="3" fill="${ctx.ink}"/>`)
  const tTop = my + H * 0.035, tH = H * (story ? 0.44 : square ? 0.42 : 0.46)
  const tb = titleBlock(ctx, { title: F.title, box: { x: pad, y: tTop, w: W - pad * 2, h: tH }, effect: ctx.spec.effect, faces: ctx.faces(paper, false, true), justify: ctx.spec.effect !== 'brush', align: 'start' })
  out.push(tb.svg)
  // star badge with time (or tickets)
  const badge = F.time ? { t: F.start, field: 'time' } : F.tickets ? { t: F.tickets.toUpperCase(), field: 'tickets' } : null
  const by = tb.used.y + tb.used.h + H * 0.025
  const R = W * (square ? 0.09 : 0.11)
  if (badge) {
    const bx = W - pad - R
    out.push(`<polygon points="${burst(bx, by + R * 0.5, R, R * 0.8, 18)}" fill="${B.accent}"/>`)
    const s = fitSize(fonts.head, badge.t, R * 1.3, R * 0.6, 120)
    out.push(text(ctx, { field: badge.field, t: badge.t, fk: fonts.head, x: bx, y: by + R * 0.5 + s * 0.36, size: s, anchor: 'middle', fill: on(B.accent, [ctx.ink, paper]), bg: B.accent, enter: 'pop' }))
  }
  // ruled rows below
  const ry0 = by + R * 2.3, avail = H - ry0 - sh - H * 0.035
  const rows = rowsFor(F, avail)
  const rh = Math.min(avail, rows.length * H * 0.075)
  out.push(ruledRows(ctx, rows, { x: pad, y: H - sh - H * 0.035 - rh, w: W - pad * 2, h: rh, bg: paper, ink: ctx.ink, accent: on(paper, [A.bg, B.deep]), valueF: fonts.cond, labelF: fonts.mono }))
  // CTA tag
  const cs = fitSize(fonts.mono, ctx.spec.cta.toUpperCase(), W * 0.6, H * 0.026, 30)
  const cw = lineBox(fonts.mono, ctx.spec.cta.toUpperCase(), cs).w + 40
  out.push(`<rect x="${r1(pad)}" y="${r1(by + R * 0.5 - cs)}" width="${r1(cw)}" height="${r1(cs * 2)}" fill="${ctx.ink}"/>`)
  out.push(text(ctx, { field: 'cta', t: ctx.spec.cta.toUpperCase(), fk: fonts.mono, x: pad + 20, y: by + R * 0.5 + cs * 0.35, size: cs, fill: on(ctx.ink, [B.accent, paper]), bg: ctx.ink }))
  return out.join('')
}

// ---------- render ----------
function defs(seed, accent) {
  return `<defs><linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF3B0"/><stop offset=".42" stop-color="#F2B705"/><stop offset=".55" stop-color="#B07A00"/><stop offset="1" stop-color="#FFD84A"/></linearGradient>` +
    `<filter id="glit" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${seed % 97}" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 9 -5.2" result="sp"/><feComposite in="sp" in2="SourceGraphic" operator="in" result="spk"/><feSpecularLighting in="n" surfaceScale="3" specularConstant="1.1" specularExponent="22" lighting-color="#fff" result="spec"><feDistantLight azimuth="225" elevation="50"/></feSpecularLighting><feComposite in="spec" in2="SourceGraphic" operator="in" result="spec2"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="spec2"/><feMergeNode in="spk"/></feMerge></filter>` +
    `<filter id="distress" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" seed="${(seed % 89) + 3}" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -14 8.6" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter></defs>`
}

/** Builds the context and the SVG for spec + facts at a format. opts.bgImage = data URI of a textless background (optional). */
export function buildSvg(spec, facts, format = 'portrait', { bgImage = null } = {}) {
  const [W, H] = SIZES[format] || SIZES.portrait
  const A = schemeRoles(spec.palette?.a), B = schemeRoles(spec.palette?.b)
  const fonts = FONT_SETS[spec.fonts] || FONT_SETS.poster
  const ink = '#0E0B10'
  const ctx = { W, H, A, B, fonts, ink, spec, F: factText(facts), rand: rng((spec.seed || 1) * 31 + W + H), items: [], bgImage }
  // Title colours for a given panel colour (second scheme leads the type; outline + extrude always ink/deep for print punch).
  ctx.faces = (bg, alt = false, editorial = false) => {
    const lightBg = lum(bg) > 0.4
    const face = editorial ? on(bg, [B.bg, A.bg, ink], 3) : alt ? on(bg, [A.paper, B.paper, A.accent], 3) : on(bg, [B.accent, A.accent, B.paper, A.paper], 3)
    const face2 = editorial ? on(bg, [B.accent, A.accent, A.bg], 2.5) : on(bg, [A.paper, B.paper, B.s1], 3)
    return { face, face2, deep: lightBg ? mix(face, ink, 0.55) : mix(bg, ink, 0.6), outline: ink, conn: on(bg, [A.accent, B.s1, B.accent, A.s1].filter(c => c !== face), 3), connStroke: lightBg ? ink : A.paper, bg }
  }
  const body = (T[spec.template] || T.ballot)(ctx)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(spec.seed || 7, B.accent)}${body}</svg>`
  return { svg, items: ctx.items, W, H, F: ctx.F }
}

/** -> { buf (jpeg), items, width, height, ms } */
export async function renderConcept(spec, facts, format = 'portrait', { bgImage = null, quality = 90 } = {}) {
  const t0 = Date.now()
  const { svg, items, W, H } = buildSvg(spec, facts, format, { bgImage })
  const base = await sharp(Buffer.from(svg)).png().toBuffer()
  const buf = await sharp(base).composite([{ input: await grain(W, H, spec.seed || 7), blend: 'overlay' }]).jpeg({ quality }).toBuffer()
  return { buf, items, width: W, height: H, ms: Date.now() - t0 }
}
