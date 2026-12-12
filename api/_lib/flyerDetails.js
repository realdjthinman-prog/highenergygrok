// "Party title" mode of /api/admin/ideas?action=flyer: the image model letters the TITLE ONLY (stylized party lettering) and this
// sets the small details (date, venue + city, lineup) in real bundled fonts, styled like the promo flyers they sit next to:
// a slanted paint-stroke date bar in a colour taken from the art, a dark venue bar with a location pin, the lineup in bold
// condensed caps with coloured bullets. Hard offset shadows only (print look), no glow. Only the idea's own fields are used;
// a missing field is simply left out.
import sharp from 'sharp'
import { font, measure, textPath, capHeight, fitLine, regionStats, contrast, luminance, grain } from './flyerOverlay.js'

const hexRgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255] }
const toHex = (c) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
function hsv([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  let h = 0
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: (h * 60 + 360) % 360, s: mx ? d / mx : 0, v: mx / 255 }
}
function rgbOf({ h, s, v }) {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}
// Averaged art colours come out muddy; print the bar as the clean, bright version of that hue.
export const vivid = (rgb) => { const x = hsv(rgb); return rgbOf({ h: x.h, s: Math.min(1, Math.max(0.7, x.s * 1.15)), v: Math.max(0.95, x.v) }) }
const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d }

/** The art's own vivid colours, most present first: [{ rgb, share }] (12 hue buckets over a 32x40 copy). */
export async function artColors(img) {
  const { data, info } = await sharp(img).resize(32, 40, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const buckets = Array.from({ length: 12 }, () => ({ n: 0, r: 0, g: 0, b: 0 }))
  const n = info.width * info.height
  for (let i = 0; i < n; i++) {
    const c = [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]; const x = hsv(c)
    if (x.s < 0.45 || x.v < 0.45) continue
    const k = buckets[Math.floor(x.h / 30) % 12]; k.n++; k.r += c[0]; k.g += c[1]; k.b += c[2]
  }
  return buckets.filter(k => k.n >= n * 0.01).sort((a, b) => b.n - a.n).map(k => ({ rgb: [k.r / k.n, k.g / k.n, k.b / k.n], share: k.n / n }))
}

// Bar colour: vivid and bright enough to carry dark or light text; prefers the art's colours, then the references' palette, then gold.
export function pickDetailColors(art, palette = []) {
  const cands = [...art.map(a => a.rgb), ...(palette || []).map(hexRgb).filter(Boolean)].filter(c => { const x = hsv(c); return x.s > 0.5 && x.v > 0.55 })
  const main = vivid(cands[0] || [255, 196, 0])
  const s2 = cands.find(c => hueGap(hsv(c).h, hsv(main).h) > 70)
  const second = s2 ? vivid(s2) : null
  const onMain = contrast([18, 16, 14], main) >= contrast([250, 248, 240], main) ? [18, 16, 14] : [250, 248, 240]
  return { main, second, onMain }
}

// A slanted bar with ragged paint-stroke ends (seeded so a flyer re-renders the same).
function strokeBar(x, y, w, h, skew, seed) {
  let s = seed >>> 0; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const pts = []
  const k = h * skew
  pts.push([x + k, y], [x + w + k, y])
  for (let i = 1; i < 6; i++) pts.push([x + w + k - (k * 2 * i) / 6 + (rnd() - 0.3) * h * 0.18, y + (h * i) / 6])
  pts.push([x + w - k, y + h], [x - k, y + h])
  for (let i = 5; i > 0; i--) pts.push([x - k + (k * 2 * (6 - i)) / 6 - (rnd() - 0.3) * h * 0.18, y + (h * i) / 6])
  return 'M' + pts.map(p => p.map(v => v.toFixed(1)).join(',')).join('L') + 'Z'
}
// Location pin (for the venue bar).
const pin = (cx, top, h) => { const r = h * 0.32; const cy = top + r; return `M${cx},${top + h}C${cx - r * 0.2},${top + h * 0.78} ${cx - r},${cy + r * 0.55} ${cx - r},${cy}A${r},${r} 0 1 1 ${cx + r},${cy}C${cx + r},${cy + r * 0.55} ${cx + r * 0.2},${top + h * 0.78} ${cx},${top + h}ZM${cx},${cy - r * 0.42}A${r * 0.42},${r * 0.42} 0 1 0 ${cx},${cy + r * 0.42}A${r * 0.42},${r * 0.42} 0 1 0 ${cx},${cy - r * 0.42}Z` }

// Scheme -> detail colours: date bar in the title/details palette's accent (palette B), bullets in the art palette's accent, a neutral on top.
export function schemeDetailColors(sc) {
  const main = (sc.secondary || sc).accent.rgb
  const onMain = contrast(sc.dark.rgb, main) >= contrast(sc.light.rgb, main) ? sc.dark.rgb : sc.light.rgb
  return { main, second: sc.accent.rgb, onMain }   // supporting colours are often too dark to read on the art, so bullets use an accent
}

export const DETAIL_VARIANTS = ['bars', 'pill']

// ---- Detail treatments (round 6; user: "even the regular fonts sometimes get stylized, depending on the overall look of the flyer").
// plain = clean caps, no boxes; banner = the paint-stroke / pill labels of rounds 3-5; shadow = bold caps with a dark outline and a hard
// drop shadow in the accent; script = the weekday in a brush script accent, the rest plain; outline = hollow accent-stroked date.
// Always on the palette, hard shadows only, never any glow.
export const DETAIL_STYLES = {
  plain: 'Plain clean caps', banner: 'Boxed banner labels', shadow: 'Bold caps with outline and shadow', script: 'Script weekday accent', outline: 'Outlined date',
}
// Likelihood per art direction: calm directions lean plain, print-like ones (retro, riso, cut-paper) lean styled.
const DETAIL_WEIGHTS = {
  'minimal-editorial': { plain: 45, script: 20, outline: 15, shadow: 10, banner: 10 },
  'swiss-geometric': { plain: 25, outline: 25, banner: 25, shadow: 20, script: 5 },
  'riso-screenprint': { banner: 30, shadow: 25, script: 15, plain: 15, outline: 15 },
  'duotone-silhouette': { plain: 30, shadow: 25, outline: 20, script: 15, banner: 10 },
  'retro-70s-80s': { banner: 30, script: 30, shadow: 25, outline: 10, plain: 5 },
  'cut-paper-collage': { banner: 40, script: 20, shadow: 20, plain: 10, outline: 10 },
  'painterly-brush': { script: 35, plain: 25, banner: 15, shadow: 15, outline: 10 },
  'black-one-colour': { plain: 30, outline: 30, shadow: 20, banner: 10, script: 10 },
}
export const detailWeights = (directionKey) => DETAIL_WEIGHTS[directionKey] || { plain: 30, banner: 25, shadow: 20, script: 15, outline: 10 }
/** One details style per flyer, weighted by the art direction. rand: () => [0,1). */
export function pickDetailStyle(directionKey, rand = Math.random) {
  const w = Object.entries(detailWeights(directionKey)); const total = w.reduce((a, [, n]) => a + n, 0)
  let x = rand() * total
  for (const [k, n] of w) { if ((x -= n) < 0) return k }
  return w[w.length - 1][0]
}
const WEEKDAY = /^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/i

/**
 * art: image with the AI title already on it, lower ~30% kept clear. words: { date, venue, lineup: [names] }.
 * opts: { palette (reference hex colours), variant: 'bars' | 'pill' (banner style), detail: 'plain' | 'banner' | 'shadow' | 'script' | 'outline', seed, zoneTop (fraction, default 0.70) }
 * -> { jpg, width, height, variant, detail, colors: { main, second, text }, scrim }
 */
export async function renderDetails(art, words = {}, { palette = [], variant = 'bars', seed = 7, zoneTop = 0.7, scheme = null, detail = 'banner' } = {}) {
  if (!Object.hasOwn(DETAIL_STYLES, detail)) detail = 'banner'
  const meta = await sharp(art).metadata()
  const W = meta.width, H = meta.height
  const m = Math.round(W * 0.06), colW = W - 2 * m
  const [colsAll, zone] = await Promise.all([artColors(art), regionStats(art, { left: 0, top: Math.round(H * zoneTop), width: W, height: H - Math.round(H * zoneTop) })])
  // With a planned colour scheme (flyerPalette.pickScheme) the bars, bullets and text use its exact hex values, not colours sampled from the art.
  const c = scheme ? schemeDetailColors(scheme) : pickDetailColors(colsAll, palette)
  const inkLight = scheme ? scheme.light.rgb : [250, 248, 240], barDark = scheme ? scheme.bg.rgb.map(v => v * 0.6) : null
  const anton = font('anton'), barlow = font('barlowBold'), barlowSemi = font('barlowSemi')
  const date = String(words.date || '').toUpperCase()
  const venue = String(words.venue || '').toUpperCase()
  const names = (words.lineup || []).filter(Boolean).map(s => String(s).toUpperCase())

  // sizes, bottom-up stack inside the zone
  const rows = []
  const kaushan = font('kaushan')
  const dm = /^([A-Za-z]+),\s*(.+)$/.exec(String(words.date || ''))
  if (date && detail === 'script' && dm && WEEKDAY.test(dm[1]) && kaushan) {
    const rest = dm[2].toUpperCase()
    rows.push({ kind: 'day', f: kaushan, text: dm[1], size: fitLine(kaushan, dm[1], W * 0.105, colW * 0.6, 0), tr: 0 })
    rows.push({ kind: 'date', f: anton, text: rest, size: fitLine(anton, rest, W * 0.066, colW * 0.82, 0.04), tr: 0.04 })
  } else if (date) { const size = fitLine(anton, date, W * 0.072, colW * 0.82, detail === 'banner' ? 0.02 : 0.04); rows.push({ kind: 'date', f: anton, text: date, size, tr: detail === 'banner' ? 0.02 : 0.04 }) }
  if (venue) { const size = fitLine(barlow, venue, W * 0.05, colW * 0.8, 0.03); rows.push({ kind: 'venue', f: barlow, text: venue, size, tr: 0.03 }) }
  if (names.length) {
    const sep = '  •  '
    const one = names.join(sep)
    const base = W * 0.046
    const lines = measure(barlow, one, base * 0.78, 0.02) <= colW || names.length < 3 ? [names] : [names.slice(0, Math.ceil(names.length / 2)), names.slice(Math.ceil(names.length / 2))]
    for (const l of lines) { const t = l.join(sep); rows.push({ kind: 'lineup', f: barlowSemi === null ? barlow : barlow, text: t, parts: l, size: fitLine(barlow, t, base, colW, 0.02), tr: 0.02 }) }
  }
  const rowH = (r) => r.size * capHeight(r.f) * (r.kind === 'lineup' ? 1.75 : r.kind === 'day' ? 1.5 : detail === 'banner' ? 2.35 : 2.0)
  const total = rows.reduce((a, r) => a + rowH(r), 0)
  let y = H - m * 0.9 - total

  // legibility: a bottom fade when the zone is bright or busy (party art usually is dark there already)
  const scrim = luminance(zone.rgb) > 0.12 || zone.sd > 40
  const fadeC = scheme ? toHex(scheme.dark.rgb) : '#000000'
  const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${fadeC}" stop-opacity="0"/><stop offset="0.45" stop-color="${fadeC}" stop-opacity="0.5"/><stop offset="1" stop-color="${fadeC}" stop-opacity="0.82"/></linearGradient></defs>`]
  if (scrim) { const y0 = Math.max(0, y - m * 2.2); svg.push(`<rect x="0" y="${y0.toFixed(0)}" width="${W}" height="${(H - y0).toFixed(0)}" fill="url(#fade)"/>`) }
  const sh = Math.max(2, W * 0.006)   // hard offset shadow distance
  const shadowed = (d, fill, op = 0.6) => `<path d="${d}" fill="#000" fill-opacity="${op}" transform="translate(${sh.toFixed(1)},${sh.toFixed(1)})"/><path d="${d}" fill="${fill}"/>`
  const skew = variant === 'pill' ? 0 : 0.22
  const tilt = variant === 'bars' ? (seed % 2 ? -2 : 2) : 0
  const LIGHT = toHex(inkLight), ACC = toHex(c.main), ACC2 = toHex(c.second || c.main), DARK = scheme ? toHex(scheme.dark.rgb) : '#0E0B10'
  // outlined letters: a thick dark stroke underneath, the fill on top, and an optional hard offset shadow (never a glow)
  const lettered = (d, { fill, edge = DARK, ew = 0, shadow = null, shadowOp = 0.6, off = sh }) => [
    shadow ? `<path d="${d}" fill="${shadow}" fill-opacity="${shadowOp}" ${ew ? `stroke="${shadow}" stroke-opacity="${shadowOp}" stroke-width="${(ew * 2).toFixed(1)}" stroke-linejoin="round"` : ''} transform="translate(${off.toFixed(1)},${off.toFixed(1)})"/>` : '',
    ew ? `<path d="${d}" fill="${edge}" stroke="${edge}" stroke-width="${(ew * 2).toFixed(1)}" stroke-linejoin="round"/>` : '',
    `<path d="${d}" fill="${fill}"/>`].join('')
  for (const r of rows) {
    const ch = r.size * capHeight(r.f)
    const w = measure(r.f, r.text, r.size, r.tr)
    if (detail !== 'banner') {
      // ---- plain / shadow / script / outline: no boxes
      const base = y + rowH(r) / 2 + ch / 2, x0 = (W - w) / 2
      const d = textPath(r.f, r.text, x0, base, r.size, r.tr)
      const ew = r.size * 0.07
      if (r.kind === 'day') {
        svg.push(`<g transform="rotate(-4 ${W / 2} ${base})">${lettered(d, { fill: ACC, edge: DARK, ew: r.size * 0.05, shadow: '#000', shadowOp: 0.5 })}</g>`)
      } else if (r.kind === 'date') {
        if (detail === 'plain') svg.push(shadowed(d, LIGHT, 0.4), `<rect x="${(W / 2 - W * 0.07).toFixed(1)}" y="${(base + ch * 0.45).toFixed(1)}" width="${(W * 0.14).toFixed(1)}" height="${Math.max(3, W * 0.005).toFixed(1)}" fill="${ACC}"/>`)
        else if (detail === 'shadow') svg.push(lettered(d, { fill: LIGHT, edge: DARK, ew, shadow: ACC, shadowOp: 1, off: sh * 1.1 }))
        else if (detail === 'outline') svg.push(`<path d="${d}" fill="${DARK}" fill-opacity="0.55"/><path d="${d}" fill="none" stroke="${ACC}" stroke-width="${Math.max(2.5, r.size * 0.06).toFixed(1)}" stroke-linejoin="round"/>`)
        else svg.push(shadowed(d, LIGHT, 0.4))   // script: the rest of the date stays plain
      } else if (r.kind === 'venue') {
        const ph = ch * 1.15, gap = r.size * 0.35, tw = ph * 0.8 + gap + w, bx = (W - tw) / 2
        svg.push(`<path d="${pin(bx + ph * 0.4, y + (rowH(r) - ph) / 2, ph)}" fill="${ACC}"/>`)
        const dv = textPath(r.f, r.text, bx + ph * 0.8 + gap, base, r.size, r.tr)
        svg.push(detail === 'shadow' ? lettered(dv, { fill: LIGHT, edge: DARK, ew: r.size * 0.05, shadow: '#000', shadowOp: 0.5 }) : shadowed(dv, LIGHT, 0.4))
      } else {
        const parts = []; let x = x0
        r.parts.forEach((n, i) => {
          if (i) { const bw = measure(r.f, '  •  ', r.size, r.tr); parts.push(`<path d="${textPath(r.f, '  •  ', x, base, r.size, r.tr)}" fill="${ACC2}"/>`); x += bw }
          const dn = textPath(r.f, n, x, base, r.size, r.tr)
          parts.push(detail === 'shadow' ? lettered(dn, { fill: LIGHT, edge: DARK, ew: r.size * 0.05, shadow: '#000', shadowOp: 0.5 }) : shadowed(dn, LIGHT, 0.4)); x += measure(r.f, n, r.size, r.tr)
        })
        svg.push(parts.join(''))
      }
    } else if (r.kind === 'date') {
      const padX = r.size * 0.45, bh = ch * 1.75, bw = w + padX * 2
      const bx = (W - bw) / 2, by = y + (rowH(r) - bh) / 2
      const g = []
      const shape = variant === 'pill' ? `M${bx + bh / 2},${by}H${bx + bw - bh / 2}A${bh / 2},${bh / 2} 0 0 1 ${bx + bw - bh / 2},${by + bh}H${bx + bh / 2}A${bh / 2},${bh / 2} 0 0 1 ${bx + bh / 2},${by}Z` : strokeBar(bx, by, bw, bh, skew, seed)
      g.push(shadowed(shape, toHex(c.main), 0.55))
      g.push(`<path d="${textPath(r.f, r.text, (W - w) / 2, by + bh / 2 + ch / 2, r.size, r.tr)}" fill="${toHex(c.onMain)}"/>`)
      svg.push(`<g transform="rotate(${tilt} ${W / 2} ${by + bh / 2})">${g.join('')}</g>`)
    } else if (r.kind === 'venue') {
      const ph = ch * 1.25, gap = r.size * 0.3, padX = r.size * 0.55, bh = ch * 1.9
      const bw = ph * 0.8 + gap + w + padX * 2
      const bx = (W - bw) / 2, by = y + (rowH(r) - bh) / 2
      const barFill = barDark ? toHex(barDark) : (c.second && variant === 'bars' ? toHex(c.second.map(v => v * 0.28)) : '#111014')
      svg.push(`<path d="${variant === 'pill' ? `M${bx},${by}H${bx + bw}V${by + bh}H${bx}Z` : strokeBar(bx, by, bw, bh, skew * 0.6, seed + 3)}" fill="${barFill}" fill-opacity="0.88"/>`)
      const px = bx + padX + ph * 0.4
      svg.push(`<path d="${pin(px, by + (bh - ph) / 2, ph)}" fill="${toHex(c.main)}"/>`)
      svg.push(shadowed(textPath(r.f, r.text, px + ph * 0.4 + gap, by + bh / 2 + ch / 2, r.size, r.tr), toHex(inkLight), 0.5))
    } else {
      // lineup: names in off-white, bullets in the bar colour
      const parts = []; let x = (W - w) / 2; const base = y + rowH(r) / 2 + ch / 2
      r.parts.forEach((n, i) => {
        if (i) { const bw = measure(r.f, '  •  ', r.size, r.tr); parts.push(`<path d="${textPath(r.f, '  •  ', x, base, r.size, r.tr)}" fill="${toHex(c.second || c.main)}"/>`); x += bw }
        parts.push(shadowed(textPath(r.f, n, x, base, r.size, r.tr), toHex(inkLight), 0.55)); x += measure(r.f, n, r.size, r.tr)
      })
      svg.push(parts.join(''))
    }
    y += rowH(r)
  }
  svg.push('</svg>')
  const jpg = await sharp(art).composite([{ input: Buffer.from(svg.join('')), top: 0, left: 0 }, { input: await grain(W, H, seed), top: 0, left: 0, blend: 'overlay' }])
    .jpeg({ quality: 90, mozjpeg: true }).toBuffer()
  return { jpg, width: W, height: H, variant, detail, colors: { main: toHex(c.main), second: c.second ? toHex(c.second) : null, text: toHex(c.onMain) }, scrim }
}
