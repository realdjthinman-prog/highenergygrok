// Colour schemes for generated idea flyers (round 4 planned one scheme, round 5 plans two and relaxes the rule; user: "flyers should have a color scheme ... matching palettes, not
// just random colors thrown together. can get creative sometimes too").
// pickScheme() runs BEFORE prompting and returns TWO schemes: a primary one for the background and art and a secondary one for the
// title and the details bar; each has a dark background tone, 4 supporting colours and one accent (plus shared warm white / near-black),
// all as exact hex values. The image prompt says to build the flyer from these two palettes (small natural tonal variations are fine),
// the details overlay (flyerDetails) paints bars, bullets and text with the same values, and the response returns them so the admin
// UI can show swatches. Base hue comes from the reference flyers' merged palette; harmonies (analogous, complementary,
// split-complementary, monochrome + accent) come from the idea's theme and the run number; about 1 in 4 runs (or "Creative palette")
// is bolder, with the base hue shifted away from the references.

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
 * TWO coherent schemes per generation (round 5; user: "you are too strict on colour choices ... pick 2 color schemes and more supporting
 * colors and one accent for each"). The primary scheme is for the background and artwork, the secondary one for the title and the
 * details bar. Each has a dominant dark background tone, 4 supporting colours and one accent; both share the warm white / near-black
 * neutrals.
 * -> { name, harmony, creative, base_hue, bg, support[4], accent, light, dark, colors,      (the primary scheme, same shape as round 4)
 *      secondary: { name, harmony, base_hue, bg, support[4], accent, colors }, pair, schemes: [primary, secondary] }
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
  const mk = (h, s, l) => { const hsl = { h: ((h % 360) + 360) % 360, s, l }; const rgb = hslToRgb(hsl); return { hex: toHex(rgb), rgb, name: colorName(hsl) } }
  // One scheme from a base hue and a harmony: dark background, 4 supporting colours (two hues, each with a lighter tint), 1 accent.
  const build = (b, harm, sa, accentL) => {
    const accentHue = fixMud(harm === 'complementary' ? b + 180 : harm === 'split-complementary' ? b + 150 : harm === 'analogous' ? b + 35 : (hueGap(b, 48) < 45 ? b + 180 : 48))
    const sup2Hue = fixMud(harm === 'split-complementary' ? b + 210 : harm === 'complementary' ? b + 25 : harm === 'analogous' ? b - 35 : b + 12)
    const bg = mk(b, sa * 0.85, 0.15)
    const support = [mk(b, sa, 0.38), mk(sup2Hue, sa * 0.9, 0.42), mk(b, sa * 0.5, 0.6), mk(sup2Hue, sa * 0.5, 0.64)]
    return { harmony: harm, base_hue: Math.round(b), bg, support, accent: mk(accentHue, 0.95, accentL), accentHue }
  }
  const prim = build(base, harmony, sat, wantBold ? 0.55 : 0.58)
  // The secondary scheme (title + details): built around the primary's accent hue with a different, gentler harmony, so the two interlock.
  const harm2 = harmony === 'monochrome + accent' || harmony === 'analogous' ? 'complementary' : 'analogous'
  const sec = build(fixMud(prim.accentHue), harm2, Math.min(sat, 0.85), 0.6)
  // Its accent sits right next to the primary's (a warm step away), so the date bar / title face never clash with the art's accent.
  sec.accent = mk(fixMud(prim.accentHue + 25), 0.95, 0.6)
  const light = { hex: '#F6F1E7', rgb: [246, 241, 231], name: 'warm white' }, dark = { hex: '#0E0B10', rgb: [14, 11, 16], name: 'near-black' }
  const group = (x) => [{ role: 'background', ...pick(x.bg) }, ...x.support.map((c, i) => ({ role: `support ${i + 1}`, ...pick(c) })), { role: 'accent', ...pick(x.accent) }]
  const neutrals = [{ role: 'light neutral', ...pick(light) }, { role: 'dark neutral', ...pick(dark) }]
  const colors = [...group(prim), ...neutrals]
  const secondary = { name: harm2, harmony: harm2, base_hue: sec.base_hue, bg: sec.bg, support: sec.support, accent: sec.accent, colors: [...group(sec), ...neutrals] }
  const out = { name: `${harmony}${wantBold ? ', bold' : ''}`, harmony, creative: wantBold, base_hue: Math.round(base), bg: prim.bg, support: prim.support, accent: prim.accent, light, dark, colors, secondary }
  out.pair = `${out.name} + ${harm2}`
  out.schemes = [out, secondary]
  return out
}
const pick = (c) => ({ name: c.name, hex: c.hex })

/** Public shape for the response / UI swatches: two labelled schemes (+ `colors` = the primary one, as in round 4). */
export const publicScheme = (s) => ({ name: s.pair || s.name, harmony: s.harmony, creative: s.creative, colors: s.colors,
  schemes: [{ label: 'Art', name: s.name, colors: s.colors }, { label: 'Title and details', name: s.secondary.name, colors: s.secondary.colors }] })

/** Prompt block: two palettes to build the scheme from; small natural variations in tone are fine. */
export function paletteLines(s) {
  const c = (x) => `${x.hex} (${x.name})`
  const one = (x, title, use) => [`${title} (${x.harmony}${x === s && s.creative ? ', bold' : ''}) — ${use}:`,
    `- Dominant dark: ${c(x.bg)}`, `- Supporting: ${x.support.map(c).join(', ')}`, `- Accent: ${c(x.accent)}`]
  const sec = s.secondary
  return ['COLOUR SCHEME — build the whole flyer from these TWO matching palettes (an overall scheme, not random colours); small natural variations in tone, shading and highlights are fine:',
    ...one(s, 'PALETTE A', 'background and artwork, about 70%'),
    ...one(sec, 'PALETTE B', 'title lettering and small touches, about 30%'),
    `Neutrals: ${c(s.light)} and ${c(s.dark)} for white and black areas. Keep the picture to these colour families: no extra rainbow hues, no random neon.`]
}

/** Cheap check on the finished art: share of vivid pixels whose hue is far from every scheme hue (+ neutrals). */
export async function paletteDrift(buf, scheme) {
  const W = 96, H = 128
  const { data } = await sharp(buf, { failOn: 'none' }).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const all = (x) => [x.bg, ...x.support, x.accent]
  const hues = [...all(scheme), ...(scheme.secondary ? all(scheme.secondary) : [])].map(c => rgbToHsl(c.rgb)).filter(c => c.s > 0.25).map(c => c.h)
  hues.push(45)   // metallic gold titles are always allowed
  let vivid = 0, off = 0
  for (let i = 0; i < W * H; i++) {
    const { h, s, l } = rgbToHsl([data[i * 3], data[i * 3 + 1], data[i * 3 + 2]])
    if (s < 0.5 || l < 0.2 || l > 0.85) continue
    vivid++
    if (!hues.some(x => hueGap(h, x) <= 45)) off++
  }
  const share = vivid ? off / vivid : 0
  return { off: +share.toFixed(3), vivid: +(vivid / (W * H)).toFixed(3), drifted: vivid > W * H * 0.04 && share > DRIFT_LIMIT }
}
// Warning only since round 5 (the rule is looser now and no retry is made for it).
export const DRIFT_LIMIT = 0.45
