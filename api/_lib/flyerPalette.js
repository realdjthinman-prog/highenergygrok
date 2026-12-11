// One planned colour scheme per generated idea flyer (round 4; user: "flyers should have a color scheme ... matching palettes, not
// just random colors thrown together. can get creative sometimes too").
// pickScheme() runs BEFORE prompting: 1 dominant background colour, 1-2 supporting colours, 1 accent, plus a light and a dark
// neutral, all as exact hex values. The image prompt says "use ONLY these colours", the details overlay (flyerDetails) paints its
// bars, bullets and text with the same values, and the response returns them so the admin UI can show swatches.
// Base hue comes from the reference flyers' merged palette; a harmony (analogous, complementary, split-complementary,
// monochrome + accent) is picked from the idea's theme and the run number; about 1 in 4 runs (or when an admin asks for
// "Creative palette") uses a bolder, still coherent scheme with the base hue shifted away from the references.

import sharp from 'sharp'

const hexRgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255] }
export const toHex = (c) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()
export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2
  let h = 0
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: (h * 60 + 360) % 360, s: d ? d / (1 - Math.abs(2 * l - 1)) : 0, l }
}
export function hslToRgb({ h, s, l }) {
  h = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}
export const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d }
const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h }

const HUES = [[15, 'red'], [40, 'orange'], [65, 'gold'], [90, 'lime'], [160, 'green'], [190, 'teal'], [215, 'sky blue'], [255, 'royal blue'], [285, 'purple'], [330, 'magenta'], [346, 'hot pink'], [361, 'red']]
export function colorName({ h, s, l }) {
  if (l < 0.16) return s < 0.2 ? 'near-black' : `deep ${colorName({ h, s, l: 0.4 })}`
  const base = HUES.find(([max]) => h < max)[1]
  if (l < 0.3 && (base === 'orange' || base === 'gold')) return 'deep brown'
  return l < 0.3 ? `dark ${base}` : l > 0.7 ? `light ${base}` : base
}

export const HARMONIES = ['analogous', 'complementary', 'split-complementary', 'monochrome + accent']
// Themes pull the base hue toward what a guest expects (sweater / Christmas = reds and greens, tropical = teals and magentas...).
const THEME_HUES = [[/christmas|holiday|xmas|sweater|santa|winter/i, [350, 140]], [/tropical|island|beach|summer|caribbean/i, [175, 330]], [/halloween/i, [28, 275]],
  [/valentine|love/i, [345, 320]], [/new year|nye|gold|glam/i, [48, 265]], [/neon|club|night/i, [285, 190]]]

/** Chromatic colours of the merged reference palette (most dominant first), as HSL. Greys, near-blacks and near-whites are skipped. */
export function refHues(palette) {
  return (palette || []).map(hexRgb).filter(Boolean).map(rgbToHsl).filter(c => c.s > 0.3 && c.l > 0.15 && c.l < 0.85)
}

/**
 * -> { name, harmony, creative, base_hue, bg, support: [c, c?], accent, light, dark, colors: [{ role, name, hex }] }
 * Each colour is { hex, rgb, name }. Deterministic for (idea.id, run).
 */
export function pickScheme(idea, style, { run = 0, creative = false } = {}) {
  const refs = style && !style.preset ? (style.refs || [style]) : []
  const pal = refs.flatMap(r => r.style?.palette || [])
  const counts = new Map()   // dominance: how often a hue family shows up across the references
  for (const c of refHues(pal)) { const k = Math.round(c.h / 20) * 20 % 360; counts.set(k, (counts.get(k) || 0) + 1) }
  const refBase = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h)
  const theme = [idea?.title, ...(idea?.themes || []), ...(idea?.vibe || [])].filter(Boolean).join(' ')
  const themeHues = THEME_HUES.find(([re]) => re.test(theme))?.[1] || []
  const seed = hash(`${idea?.id}:palette`)
  const wantBold = creative || (hash(`${idea?.id}:bold:${run}`) % 4 === 0)
  // candidate base hues: reference families (rotated per run) first, theme hues next
  const bases = [...refBase.slice(0, 3), ...themeHues]
  let base = bases.length ? bases[(seed + run) % bases.length] : [350, 270, 200, 40][(seed + run) % 4]
  if (wantBold) base = (base + [150, 180, 210, 120][(seed + run) % 4]) % 360   // bolder: step away from the references' usual hue
  // dark / mid yellow-greens read as olive mud: move them to amber or green
  const fixMud = (h) => { h = ((h % 360) + 360) % 360; return h >= 55 && h < 110 ? (h < 80 ? 40 : 135) : h }
  base = fixMud(base)
  const harmony = HARMONIES[(seed + run + (wantBold ? 1 : 0)) % HARMONIES.length]
  const sat = wantBold ? 0.9 : 0.72
  const accentHue = fixMud(harmony === 'complementary' ? base + 180 : harmony === 'split-complementary' ? base + 150 : harmony === 'analogous' ? base + 35 : (hueGap(base, 48) < 45 ? base + 180 : 48))
  const sup2Hue = fixMud(harmony === 'split-complementary' ? base + 210 : harmony === 'complementary' ? base + 25 : harmony === 'analogous' ? base - 35 : base)
  const mk = (h, s, l) => { const hsl = { h: ((h % 360) + 360) % 360, s, l }; const rgb = hslToRgb(hsl); return { hex: toHex(rgb), rgb, name: colorName(hsl) } }
  const bg = mk(base, sat * 0.85, 0.15)
  const support = [mk(base, sat, 0.38)]
  if (harmony !== 'monochrome + accent') support.push(mk(sup2Hue, sat * 0.9, 0.42))
  else support.push(mk(base, sat * 0.6, 0.55))
  const accent = mk(accentHue, 0.95, wantBold ? 0.55 : 0.58)
  const light = { hex: '#F6F1E7', rgb: [246, 241, 231], name: 'warm white' }, dark = { hex: '#0E0B10', rgb: [14, 11, 16], name: 'near-black' }
  const colors = [{ role: 'background', ...pick(bg) }, ...support.map((c, i) => ({ role: `support ${i + 1}`, ...pick(c) })), { role: 'accent', ...pick(accent) }, { role: 'light neutral', ...pick(light) }, { role: 'dark neutral', ...pick(dark) }]
  return { name: `${harmony}${wantBold ? ', bold' : ''}`, harmony, creative: wantBold, base_hue: Math.round(base), bg, support, accent, light, dark, colors }
}
const pick = (c) => ({ name: c.name, hex: c.hex })

/** Public shape for the response / UI swatches. */
export const publicScheme = (s) => ({ name: s.name, harmony: s.harmony, creative: s.creative, colors: s.colors })

/** Prompt block: exact hexes and the "only these colours" rule. */
export function paletteLines(s) {
  const c = (x) => `${x.hex} (${x.name})`
  return [`COLOUR SCHEME (${s.harmony}${s.creative ? ', bold' : ''}) — use ONLY these colours, nothing else:`,
    `- Dominant background: ${c(s.bg)}, about 60% of the image.`,
    `- Supporting: ${s.support.map(c).join(' and ')}, about 30%.`,
    `- Accent: ${c(s.accent)}, about 10%: the title face, one highlight, small touches.`,
    `- Neutrals: ${c(s.light)} and ${c(s.dark)} only for white and black areas.`,
    'Any other hue (random rainbow lights, extra neon, off-palette props) is a mistake: recolour it into this scheme. Light and shadow stay within these hues too.']
}

/** Cheap check on the finished art: share of vivid pixels whose hue is far from every scheme hue (+ neutrals). */
export async function paletteDrift(buf, scheme) {
  const W = 96, H = 128
  const { data } = await sharp(buf, { failOn: 'none' }).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const hues = [scheme.bg, ...scheme.support, scheme.accent].map(c => rgbToHsl(c.rgb)).filter(c => c.s > 0.25).map(c => c.h)
  hues.push(45)   // metallic gold titles are always allowed
  let vivid = 0, off = 0
  for (let i = 0; i < W * H; i++) {
    const { h, s, l } = rgbToHsl([data[i * 3], data[i * 3 + 1], data[i * 3 + 2]])
    if (s < 0.5 || l < 0.2 || l > 0.85) continue
    vivid++
    if (!hues.some(x => hueGap(h, x) <= 38)) off++
  }
  const share = vivid ? off / vivid : 0
  return { off: +share.toFixed(3), vivid: +(vivid / (W * H)).toFixed(3), drifted: vivid > W * H * 0.04 && share > DRIFT_LIMIT }
}
export const DRIFT_LIMIT = 0.3
