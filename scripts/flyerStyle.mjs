// Event generation, stage 1: pure helpers for describing a flyer's look with Grok vision.
// Schema is documented in docs/event-generation/flyer-style-schema.md. No network and no secrets in this file.

export const STYLE_SCHEMA_VERSION = 1
export const DEFAULT_MODEL = 'grok-4.3'
export const DEFAULT_YEARS = 2

export const LAYOUTS = ['centered_portrait', 'collage_of_photos', 'text_heavy', 'split_panels', 'illustrated_scene', 'single_photo_hero', 'minimal_type', 'other']
export const TEXT_DENSITY = ['low', 'medium', 'high']
export const BACKGROUNDS = ['solid', 'gradient', 'photo', 'illustration', 'pattern_texture', 'video_still', 'other']

export const STYLE_PROMPT = `You are cataloguing the VISUAL STYLE of a nightlife / event flyer so a designer can later make new flyers in the same house style. Describe how it looks, not what the event is. Return only the JSON object.

Fields:
- palette: 3 to 6 dominant colours as "#rrggbb", most dominant first (background first, then the main accent / type colours).
- layout: the overall composition, one of ${LAYOUTS.join(', ')}.
- layout_notes: one short sentence on the arrangement (where the title, photos and lineup sit).
- typography: short phrase for the type style (e.g. "bold condensed white caps with gold script accents", "glossy 3D chrome headline").
- background: one of ${BACKGROUNDS.join(', ')}.
- imagery: short phrase for what is pictured besides text (e.g. "cut-out DJ portraits, city skyline, confetti", "none").
- dj_photos: true ONLY when photos or cut-out portraits of the named DJs / performers / hosts / entertainers appear on the flyer. Photos of a crowd, party guests, a stock or AI model, food, cars or places are NOT dj_photos (false).
- text_density: low = headline plus date and venue only; medium = those plus a lineup or a few details; high = packed with many text blocks (menus, long lineups, price tiers, small print). Use the full range; most flyers are medium.
- themes: 1 to 5 lowercase theme / vibe tags describing the kind of night (e.g. "old school r&b", "white party", "day party", "grown and sexy", "dancehall", "afrobeats", "latin", "brunch", "birthday bash", "holiday", "hip hop"). Base them on the flyer's wording AND look.
- mood: 2 to 4 words (e.g. "luxe, sultry", "playful, tropical").
- designer: the designer / graphic artist / "flyer by" credit exactly as printed on the flyer, or null if none is credited. Do not guess.
- summary: ONE plain sentence (max 30 words) summarising palette, layout and vibe.

Rules: describe only what is visible. If the image is a phone screenshot or social-media story with a blurred or plain frame around the flyer, describe the flyer itself and ignore the surrounding frame and any app UI (e.g. "1/6" counters, @handles of the poster). Memorial / celebration-of-life programs are not party flyers: tag them accordingly (e.g. "memorial") and do not add party-genre tags. Do not transcribe the lineup or event details. If the image is not a flyer (a plain photo, blank, a video still with no design), still fill every field as best you can and say so in summary.`

const nstr = { type: ['string', 'null'] }
export const STYLE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['palette', 'layout', 'layout_notes', 'typography', 'background', 'imagery', 'dj_photos', 'text_density', 'themes', 'mood', 'designer', 'summary'],
  properties: {
    palette: { type: 'array', items: { type: 'string' } },
    layout: { type: 'string', enum: LAYOUTS },
    layout_notes: { type: 'string' },
    typography: { type: 'string' },
    background: { type: 'string', enum: BACKGROUNDS },
    imagery: { type: 'string' },
    dj_photos: { type: 'boolean' },
    text_density: { type: 'string', enum: TEXT_DENSITY },
    themes: { type: 'array', items: { type: 'string' } },
    mood: { type: 'string' },
    designer: nstr,
    summary: { type: 'string' },
  },
}

export function buildStyleRequest({ imageUrl, model = DEFAULT_MODEL }) {
  return {
    model, temperature: 0, max_tokens: 900,
    response_format: { type: 'json_schema', json_schema: { name: 'flyer_style', strict: true, schema: STYLE_JSON_SCHEMA } },
    messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: imageUrl, detail: 'high' } },
      { type: 'text', text: STYLE_PROMPT },
    ] }],
  }
}

const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i
const clean = (s, n = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

// Designer credits that are spelling variants of the same studio -> one canonical name (the owner confirmed these are all MD GRAPHIC DESIGNS).
export const DESIGNER_ALIASES = [[/^\s*m\s*\.?\s*[do]\s*\.?\s*(graphics?\s*)?designs?\s*$/i, 'MD GRAPHIC DESIGNS']]
export function normaliseDesigner(name) {
  if (!name) return null
  for (const [re, canon] of DESIGNER_ALIASES) if (re.test(name)) return canon
  return name
}

// Chat completion JSON (or its content string) -> normalised style object, or null when unusable.
export function parseStyle(resp) {
  let content = typeof resp === 'string' ? resp : resp?.choices?.[0]?.message?.content
  if (Array.isArray(content)) content = content.map(p => p?.text || '').join('')
  if (typeof content !== 'string') return null
  const m = /\{[\s\S]*\}/.exec(content.replace(/```(json)?/gi, ''))
  if (!m) return null
  let o
  try { o = JSON.parse(m[0]) } catch { return null }
  if (!o || typeof o !== 'object') return null
  const palette = []
  for (const c of Array.isArray(o.palette) ? o.palette : []) {
    const mm = HEX.exec(String(c).trim())
    if (!mm) continue
    let h = mm[1].toLowerCase()
    if (h.length === 3) h = h.split('').map(x => x + x).join('')
    h = '#' + h
    if (!palette.includes(h)) palette.push(h)
  }
  if (!palette.length) return null
  const pick = (v, list, d) => (list.includes(v) ? v : d)
  const themes = [...new Set((Array.isArray(o.themes) ? o.themes : []).map(t => clean(t, 40).toLowerCase()).filter(Boolean))].slice(0, 5)
  const designer = clean(o.designer, 120)
  return {
    palette: palette.slice(0, 6),
    layout: pick(o.layout, LAYOUTS, 'other'),
    layout_notes: clean(o.layout_notes, 240),
    typography: clean(o.typography, 160),
    background: pick(o.background, BACKGROUNDS, 'other'),
    imagery: clean(o.imagery, 200),
    dj_photos: o.dj_photos === true,
    text_density: pick(o.text_density, TEXT_DENSITY, 'medium'),
    themes,
    mood: clean(o.mood, 60),
    designer: designer && !/^(none|null|n\/a|unknown)$/i.test(designer) ? normaliseDesigner(designer) : null,
    summary: clean(o.summary, 300),
  }
}

// ---- which events qualify ----
export const eventWhen = (e) => e?.starts_at || e?.event_date || null

// Rolling window: event date within the last `years` years (or any time in the future). Undated events are excluded.
export function inWindow(e, { years = DEFAULT_YEARS, now = new Date() } = {}) {
  const w = eventWhen(e)
  if (!w) return false
  const t = new Date(/^\d{4}-\d{2}-\d{2}$/.test(w) ? w + 'T12:00:00Z' : w).getTime()
  if (!Number.isFinite(t)) return false
  const from = new Date(now); from.setUTCFullYear(from.getUTCFullYear() - years)
  return t >= from.getTime()
}

// Memorial / celebration-of-life flyers: memorial_group_id, a memorial-like category, or a title phrase.
// "life of" alone is deliberately NOT matched ("LIFE OF A CAPRICORN BIRTHDAY CELEBRATION" is a party).
export const MEMORIAL_TITLE = /\b(celebrat\w*\s+((a|the)\s+)?life|celebration\s+of\s+life|in\s+loving\s+memory|in\s+memory\s+of|home\s?going|memorial|funeral|repast|sunset\s+service)\b|\b(r\.?i\.?p)\b|\brest\s+in\s+peace\b/i
export const MEMORIAL_CATEGORY = /memor|funeral|obituar/i
export function isMemorial(e) {
  if (e?.memorial_group_id) return 'memorial_group_id'
  if (e?.category && MEMORIAL_CATEGORY.test(e.category)) return 'category'
  if (e?.title && MEMORIAL_TITLE.test(e.title)) return 'title'
  return null
}

export const isDescribable = (e, { includeHidden = false } = {}) =>
  !!(e?.flyer_url && /^https?:\/\//i.test(e.flyer_url)) && e.flyer_media_type !== 'video' && !!e.id &&
  (includeHidden || (!e.is_hidden && !e.removed_at))

// Greedy diverse pick: each step takes the event adding the most not-yet-seen venue / category / series (ties: newest first).
export function pickDiverse(events, n) {
  const pool = [...events].sort((a, b) => String(eventWhen(b)).localeCompare(String(eventWhen(a))) || String(a.id).localeCompare(String(b.id)))
  const seen = { v: new Set(), c: new Set(), s: new Set() }
  const out = []
  while (out.length < n && pool.length) {
    let best = 0, bestScore = -1
    pool.forEach((e, i) => {
      const sc = (e.venue && !seen.v.has(e.venue) ? 2 : 0) + (e.category && !seen.c.has(e.category) ? 2 : 0) + (e.recurring_group_id && !seen.s.has(e.recurring_group_id) ? 1 : 0)
      if (sc > bestScore) { bestScore = sc; best = i }
    })
    const [e] = pool.splice(best, 1)
    if (e.venue) seen.v.add(e.venue); if (e.category) seen.c.add(e.category); if (e.recurring_group_id) seen.s.add(e.recurring_group_id)
    out.push(e)
  }
  return out
}

// ---- SQL (for the SQL editor / MCP; idempotent upsert) ----
export const sqlStr = (s) => s == null ? 'null' : `'${String(s).replace(/'/g, "''")}'`
export function styleSql(rows) {
  if (!rows.length) return '-- nothing to write\n'
  const vals = rows.map(r => `(${sqlStr(r.event_id)}::uuid, ${sqlStr(JSON.stringify(r.style))}::jsonb, ${STYLE_SCHEMA_VERSION}, ${sqlStr(r.model)}, ${sqlStr(r.flyer_url)}, ${sqlStr(r.described_at)}::timestamptz)`)
  return `insert into public.flyer_styles (event_id, style, schema_version, model, flyer_url, described_at) values\n${vals.join(',\n')}\non conflict (event_id) do update set style = excluded.style, schema_version = excluded.schema_version, model = excluded.model, flyer_url = excluded.flyer_url, described_at = excluded.described_at;\n`
}

// Run fn over items with at most `limit` in flight; results keep input order. Errors are returned, not thrown.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      try { out[i] = { ok: true, value: await fn(items[i], i) } } catch (e) { out[i] = { ok: false, error: e } }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return out
}
