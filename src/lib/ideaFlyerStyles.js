// Flyer looks for the admin Event ideas "Generate flyer" step (/api/admin/ideas?action=flyer). Shared by the browser picker and
// the server prompt builder (api/_lib/ideaFlyer.js), so both always agree on the keys.
//
// Copied from the original app (High-Energy-Sound): the style words come from server/routes/flyers.ts (POST /api/generate-flyer,
// `styleDescriptions`: vibrant, elegant, urban, tropical, retro, neon, minimal) plus "illustrated" and "luxury" from
// server/routes/admin.ts (POST /api/admin/generate-flyer, `visualStyleDescriptions`). Upgrade over the original: the default look
// is one of the idea's own style-reference flyers (their stored flyer_styles palette / layout / typography), not a preset.
export const FLYER_PRESETS = [
  ['vibrant', 'Vibrant', 'vibrant, colorful, energetic, bold colors, dynamic composition'],
  ['neon', 'Neon club', 'neon lights, club atmosphere, dark background, glowing effects, nightlife'],
  ['tropical', 'Tropical', 'tropical, beach vibes, palm trees, sunset colors, caribbean feel'],
  ['elegant', 'Elegant', 'elegant, sophisticated, luxurious, gold accents, refined typography'],
  ['luxury', 'Luxury', 'luxurious premium feel, gold accents, elegant textures'],
  ['urban', 'Urban', 'urban, street art style, graffiti-inspired, edgy, hip-hop aesthetic'],
  ['retro', 'Retro', 'retro, vintage, 80s/90s aesthetic, nostalgic, neon accents'],
  ['illustrated', 'Illustrated', 'artistic illustration style, hand-drawn feel'],
  ['minimal', 'Minimal', 'minimal, clean, modern, simple typography, lots of space'],
]
export const PRESET_KEYS = FLYER_PRESETS.map(p => p[0])

// Shapes the image API accepts (4:5 is not offered; 3:4 is the closest portrait to the 4:5 feed slide).
export const FLYER_FORMATS = [['portrait', 'Portrait', '3:4'], ['story', 'Story', '9:16'], ['square', 'Square', '1:1']]
export const FORMAT_RATIO = Object.fromEntries(FLYER_FORMATS.map(([k, , r]) => [k, r]))

// Text modes: 'party' (default) = the model letters the TITLE as stylized party lettering and the server sets date / venue / lineup
// in real fonts (api/_lib/flyerDetails.js); 'overlay' = art only, every word in real fonts (api/_lib/flyerOverlay.js); 'full' = the
// model letters every word; 'artwork' = wordless background, nothing added.
export const FLYER_TEXT_MODES = [['party', 'Party title'], ['overlay', 'Real fonts'], ['full', 'AI lettering'], ['artwork', 'Artwork only']]
export const DEFAULT_TEXT_MODE = 'party'

// Picker options for one idea: "All references" first when there are two or more (the default: every reference flyer counts,
// as pictures and as merged style notes), then each reference on its own ("Like <title>"), then the presets.
export const ALL_REFS = 'refs:all'
export const MAX_REF_IMAGES = 5   // xAI image edits take at most 5 source images
export function styleOptions(idea) {
  const list = (idea?.style_refs || []).filter(r => r?.event_id)
  const refs = list.map(r => ({ value: `ref:${r.event_id}`, label: `Like “${String(r.title || 'reference').slice(0, 32)}”`, ref: r }))
  const all = list.length >= 2 ? [{ value: ALL_REFS, label: `All references (${Math.min(list.length, MAX_REF_IMAGES)})`, refs: list.slice(0, MAX_REF_IMAGES) }] : []
  return [...all, ...refs, ...FLYER_PRESETS.map(([k, l]) => ({ value: `preset:${k}`, label: l }))]
}
export const defaultStyle = (idea) => styleOptions(idea)[0]?.value || 'preset:vibrant'

// 'refs:all' | 'ref:<uuid>' | 'preset:<key>' -> { all: true } | { ref } | { preset } | null
export function parseStyle(value) {
  const s = String(value || '')
  if (s === ALL_REFS) return { all: true }
  let m = /^ref:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(s)
  if (m) return { ref: m[1].toLowerCase() }
  m = /^preset:([a-z]+)$/.exec(s)
  if (m && PRESET_KEYS.includes(m[1])) return { preset: m[1] }
  return null
}
