// Proposed flyer for an admin event idea: prompt builder, xAI image call, R2 store. Used by /api/admin/ideas?action=flyer.
//
// Prompt approach, mirrored from the original app and upgraded:
//   - server/routes/admin.ts POST /api/admin/generate-flyer: style + colour words, orientation, the event fields, title as bold text.
//   - scripts/test-flyer-gen.ts: "STYLE INSPIRATION" from analysed reference flyers + a REQUIREMENTS list with the exact text.
//   Upgrades: the reference look comes from the stored flyer_styles rows (palette hex, layout, typography, imagery, mood) instead of a
//   fresh vision call per run; the exact text is quoted and nothing else may be lettered (no prices, ticket labels, sponsors, logos,
//   QR codes, phone numbers); no likeness of real people (lineup names are real DJs; a generated face would be a fake of them);
//   an "artwork only" mode leaves clear space for our own text (docs/event-generation/README.md stage 3).
// The key (XAI_API_KEY or GROK_API_KEY) comes from env and is never logged or returned.
import sharp from 'sharp'
import { FLYER_PRESETS, FORMAT_RATIO, MAX_REF_IMAGES } from '../../src/lib/ideaFlyerStyles.js'
import { uploadKey } from '../../src/lib/mediaKeys.js'
import { layoutSpaceText as layoutSpace } from './flyerOverlay.js'
import { OPEN_HOSTS } from './openImages.js'
import { pickScheme, paletteLines, rgbToHsl } from './flyerPalette.js'
import { restGet, loadLineups } from '../../src/lib/seoData.js'

export const IMAGE_URL = 'https://api.x.ai/v1/images/generations'
export const IMAGE_EDIT_URL = 'https://api.x.ai/v1/images/edits'   // reference images: 1 as `image`, 2-5 as `images` (docs.x.ai multi-image editing)
export const imageModel = (env = process.env) => String(env.XAI_IMAGE_MODEL || 'grok-imagine-image-2.0').trim()
const PRESET = Object.fromEntries(FLYER_PRESETS.map(([k, l, d]) => [k, { label: l, words: d }]))
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

// Short, key-free excerpt of an upstream body for error messages.
const snip = (t, n = 200) => String(t ?? '').replace(/Bearer\s+\S+/g, 'Bearer ***').replace(/\bxai-[A-Za-z0-9]{8,}/g, 'xai-***').replace(/\s+/g, ' ').trim().slice(0, n)

export class FlyerError extends Error { constructor(code, message, extra) { super(message); this.code = code; this.extra = extra } }

const clean = (s, n = 140) => String(s ?? '').replace(/[\u0000-\u001f"“”]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)

// "Saturday, February 14" from idea_date; '' without one (a weekday-only idea gets no date line rather than an invented one).
export function flyerDate(idea) {
  const d = idea?.idea_date
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
  return ''
}

// The same real idea data for the server-side lettering (flyerOverlay.renderOverlay): nothing invented, '' when missing.
export function flyerWords(idea) {
  const t = Object.fromEntries(flyerText(idea))
  return { title: t.title || '', date: t.date || '', venue: t.venue || '', lineup: (idea?.lineup || []).map(p => clean(p?.name, 50)).filter(Boolean).slice(0, 8) }
}

// The words that may appear on the flyer, in order. Only real idea data: no prices, times or labels are invented.
export function flyerText(idea) {
  const lines = []
  const title = clean(idea?.title)
  if (title) lines.push(['title', title])
  const date = flyerDate(idea)
  if (date) lines.push(['date', date])
  const venue = clean(idea?.venue, 80)
  if (venue) lines.push(['venue', [venue, clean(idea?.venue_city, 40)].filter(Boolean).join(', ')])
  const names = (idea?.lineup || []).map(p => clean(p?.name, 50)).filter(Boolean).slice(0, 8)
  if (names.length) lines.push(['lineup', names.join(' • ')])
  return lines
}

const BG_WORDS = {
  photo: 'a real photographic background (an actual venue, street or crowd scene as a camera would capture it: natural light, real texture and grain, no recognisable faces)',
  illustration: 'flat, hand-made 2D illustration with visible line work and a limited palette, like the references, never a 3D render',
  solid: 'a plain solid-colour background with nothing busy behind the text',
  gradient: 'a simple smooth colour gradient with nothing busy behind the text',
  pattern_texture: 'a simple printed pattern or paper/fabric texture',
}
const top = (arr, n) => {
  const c = new Map(); for (const v of arr.filter(Boolean)) c.set(v, (c.get(v) || 0) + 1)
  return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0])
}

// Merge the stored flyer_styles of several reference flyers into one description (most common values win).
export function mergeStyles(styles) {
  const list = (styles || []).filter(Boolean)
  const hex = (s) => (s.palette || []).filter(h => /^#[0-9a-f]{6}$/i.test(h))
  const one = (k) => top(list.map(s => s[k]).filter(v => v && v !== 'other'), 1)[0]
  return {
    palette: top(list.flatMap(hex), 6),
    layouts: top(list.map(s => s.layout).filter(v => v && v !== 'other'), 2),
    layout_notes: top(list.map(s => s.layout_notes).filter(Boolean), 2),
    typography: top(list.map(s => s.typography).filter(Boolean), 3),
    backgrounds: top(list.map(s => s.background).filter(v => v && v !== 'other'), 2),
    imagery: top(list.map(s => s.imagery).filter(v => v && !/^none$/i.test(v)), 3),
    moods: top(list.map(s => s.mood).filter(Boolean), 3),
    summaries: list.map(s => s.summary).filter(Boolean).slice(0, 3),
    background: one('background'),
  }
}

// style: { preset } | { ref, title, style } | { refs: [{ ref, title, style }, ...] }.  -> prompt lines
function styleLines(style) {
  if (!style) return []
  if (style.preset) {
    const p = PRESET[style.preset] || PRESET.vibrant
    return [`Look: ${p.words}.`]
  }
  const refs = style.refs || [style]
  const m = mergeStyles(refs.map(r => r.style))
  const titles = refs.map(r => clean(r.title, 60)).filter(Boolean)
  const out = []
  if (titles.length) out.push(refs.length > 1 ? `Match the combined visual style of these ${refs.length} past High Energy flyers (do not copy their words): ${titles.map(t => `"${t}"`).join(', ')}.` : `Match the visual style of the past High Energy flyer "${titles[0]}" (do not copy its words):`)
  if (m.palette.length) out.push(`- Colour palette: ${m.palette.join(', ')} (most dominant first).`)
  if (m.layouts.length) out.push(`- Layout: ${m.layouts.map(l => String(l).replace(/_/g, ' ')).join(' or ')}${m.layout_notes[0] ? `; ${clean(m.layout_notes[0], 200)}` : ''}.`)
  if (m.typography.length) out.push(`- Typography: ${m.typography.map(t => clean(t, 120)).join('; ')}.`)
  if (m.backgrounds.length) out.push(`- Background: ${m.backgrounds.map(b => String(b).replace(/_/g, ' ')).join(' / ')}.`)
  if (m.imagery.length) out.push(`- Imagery: ${m.imagery.map(t => clean(t, 120)).join('; ')}.`)
  if (m.moods.length) out.push(`- Mood: ${m.moods.map(t => clean(t, 60)).join('; ')}.`)
  if (m.summaries.length) out.push(`- Overall: ${m.summaries.map(t => clean(t, 200)).join(' ')}`)
  return out
}

// Hard rules against the generic AI-flyer look (after the user's test: "background and font selection still screams AI").
// They apply to every mode; an ADMIN NOTE can only ask for something these do not forbid.
export const STRICT_RULES = [
  'STRICT: the image FAILS if it has any of these: 3D, extruded, beveled, chrome, metallic, gold-foil or glitter effects; neon outer glow or halo around anything; glowing particles, sparkles, light orbs, bokeh circles, lens flares, light leaks, god rays or laser beams; fire, explosions, smoke bursts or lightning bolts; floating cut-out props or clip-art (Santa, snowmen, speakers, champagne, money, flames) pasted around the edges; plastic or airbrushed skin; HDR over-sharpening; over-saturated rainbow colour; a busy collage filling every corner.',
  'Make it look like a real designer made it: either one real photograph (as if shot on a camera, natural or venue lighting, real grain, slight imperfection) with simple flat colour shapes, or a flat 2–3 colour screen-print / risograph style graphic. Use a limited palette of 3–4 colours taken from STYLE. Leave real empty space; restraint over decoration.',
]

// Background wording per reference background type (flyer_styles.style.background); photos given as inputs win.
export function backgroundLine(style, { photos = 0 } = {}) {
  const refs = style && !style.preset ? (style.refs || [style]) : []
  const bg = photos > 0 ? 'photo' : mergeStyles(refs.map(r => r.style)).background
  if (BG_WORDS[bg]) return `- Background: ${BG_WORDS[bg]}. Keep it as plain and as low in detail as the references; add no extra scene elements, floating objects or decorative clutter.`
  return '- Background: keep it simple (one real photo, flat colour or light texture). Add no busy rendered scene, floating objects or decorative clutter.'
}

// Kept for callers/tests of the earlier version: the background line plus the old texture rule, now behind the STRICT rules.
export function antiAiLines(style, opts = {}) {
  return [...STRICT_RULES.map(r => `- ${r}`), backgroundLine(style, opts), '- Use real-looking textures (paper, print grain, fabric, concrete) rather than perfectly smooth digital surfaces.']
}

const imageCounts = (images) => (typeof images === 'number' ? { photos: 0, refs: images, posters: 0, photoTopics: [] } : { photos: 0, refs: 0, posters: 0, photoTopics: [], ...(images || {}) })

/**
 * idea: an admin_list_event_ideas row; style: see styleLines; opts:
 *   text: 'overlay' (art only, real fonts are added by the server) | 'full' (the model letters the words) | 'artwork' (no words at all)
 *   format: 'portrait' | 'story' | 'square'; layout: where the words go in overlay mode (flyerOverlay.pickLayout)
 *   images: number of reference flyers attached, or { photos, refs, posters, photoTopics } in request order (photos, refs, posters)
 *   note: optional short admin tweak
 * -> { prompt, aspect_ratio, text_lines }
 */
export function buildFlyerPrompt(idea, style, { text = 'full', format = 'portrait', images = 0, note = '', layout = 'top' } = {}) {
  if (!idea || !clean(idea.title)) throw new FlyerError('validation', 'The idea needs a title')
  const aspect = FORMAT_RATIO[format] || FORMAT_RATIO.portrait
  const shape = { '3:4': 'portrait (3:4)', '9:16': 'tall 9:16 Instagram story', '1:1': 'square (1:1) social media' }[aspect]
  const lines = flyerText(idea)
  const mood = [...new Set([...(idea.themes || []), ...(idea.vibe || [])].map(t => clean(t, 30)).filter(Boolean))].slice(0, 8)
  const n = imageCounts(images)
  const p = []
  p.push(text === 'full'
    ? `Design a ${shape} event flyer for a Detroit African and Caribbean nightlife event (dancehall, afrobeats, soca, reggae, amapiano).`
    : `Create the background artwork for a ${shape} event flyer for a Detroit African and Caribbean nightlife event (dancehall, afrobeats, soca, reggae, amapiano). The event text is set later by a designer in real fonts.`)
  if (mood.length) p.push(`Vibe and themes: ${mood.join(', ')}.`)
  const total = n.photos + n.refs + n.posters
  if (total > 0) {
    p.push('', 'INPUT IMAGES (in this order)')
    let i = 1
    const span = (k) => (k === 1 ? `Image ${i}` : `Images ${i}–${i + k - 1}`)
    if (n.photos) { p.push(`- ${span(n.photos)}: real, openly licensed photo${n.photos > 1 ? 's' : ''}${n.photoTopics.length ? ` (${n.photoTopics.map(t => clean(t, 40)).join('; ')})` : ''}. Use this kind of real photograph as the scene/background: you may crop, re-light, recolour and combine, but keep it photographic. No recognisable faces.`); i += n.photos }
    if (n.refs) { p.push(`- ${span(n.refs)}: past High Energy flyers. STYLE TIPS ONLY: take their colour palette, contrast and energy level. Do NOT reproduce any of their objects, characters, props, icons, layout, logos, badges, stickers, price tags, dates, names or text. The result must not look like an edited copy of any of them.`); i += n.refs }
    if (n.posters) p.push(`- ${span(n.posters)}: other openly licensed gig poster${n.posters > 1 ? 's' : ''}. Style tips only (composition restraint, print feel); never copy their text, names, logos or images.`)
  }
  p.push('', 'STYLE', ...styleLines(style))
  p.push('', 'TEXT')
  if (text === 'overlay') {
    p.push('NO TEXT AT ALL: no words, letters, numbers, logos, signage, watermarks, badges, price tags or stickers anywhere, including on clothing, banners, screens and walls.')
    const space = layoutSpace(layout); if (space) p.push(space)
  } else if (text === 'artwork') {
    p.push('Artwork only: NO words, letters, numbers, logos or watermarks anywhere. Leave a calm, uncluttered band across the top third for a title and across the bottom fifth for details; keep the focal artwork in the middle.')
  } else {
    p.push('Letter ONLY these words, spelled exactly as written (keep capitalisation choices stylistic but never change spelling):')
    for (const [k, v] of lines) p.push(`- ${k === 'title' ? 'Title, largest and most prominent' : k === 'date' ? 'Date' : k === 'venue' ? 'Venue' : 'Lineup, smaller, one clean row or column'}: "${v}"`)
    p.push('Do not add any other text: no prices, ticket or tier labels, times, phone numbers, websites, hashtags, sponsor names, logos, QR codes or "presents" lines. Text must be crisp, legible and high-contrast.')
    p.push('Lettering: flat, solid-colour type like a real typeface (condensed sans, grotesk or serif), at most one simple drop shadow. No 3D, bevel, glitter, chrome or glow on letters.')
  }
  p.push('', 'RULES')
  p.push('- No photographs or likenesses of real people and no recognisable faces; if people appear, use silhouettes, dancers seen from behind, or stylised illustration.')
  p.push('- Full-bleed design to the edges, no mock-up frame, no hands holding a poster, no border text.')
  p.push(...antiAiLines(style, { photos: n.photos }))
  const nt = clean(note, 140)
  if (nt) p.push('', `ADMIN NOTE (apply it only where it does not break the rules above): ${nt}`)
  return { prompt: p.join('\n').slice(0, 6000), aspect_ratio: aspect, text_lines: text === 'full' ? lines : [] }
}

// ---- reference flyer pictures -> xAI /v1/images/edits
// Only our own storage hosts are fetched (no open proxy / SSRF): the R2 public host, the Supabase flyers host, and the old site.
const LEGACY_HOSTS = ['amcigukirevotwxzjlxq.supabase.co', 'highenergy.app', 'www.highenergy.app']
export function refHosts(env = process.env) {
  const hosts = [...LEGACY_HOSTS]
  try { const h = new URL(String(env.R2_PUBLIC_BASE || '').trim()).hostname; if (h) hosts.push(h) } catch { /* no R2 base */ }
  return hosts
}
const MAX_REF_BYTES = 15 * 1024 * 1024

/** refs: [{ event_id, title, flyer_url }] -> { images: [{ event_id, title, dataUri, bytes }], failed: [{ event_id, why }] }
 * Each picture is fetched server-side, shrunk to <= maxSide px on its long edge and re-encoded as JPEG (small request, any source format). */
export async function loadRefImages(refs, { fetchImpl = fetch, allowHosts = refHosts(), max = MAX_REF_IMAGES, maxSide = 1024, timeoutMs = 6000 } = {}) {
  const list = (refs || []).filter(r => r?.flyer_url).slice(0, max)
  const done = await Promise.all(list.map(async (r) => {
    try {
      let raw = String(r.flyer_url).trim()
      if (raw.startsWith('/') && !raw.startsWith('//')) raw = `https://highenergy.app${raw}`
      const u = new URL(raw)
      if (u.protocol !== 'https:' || !allowHosts.includes(u.hostname)) return { event_id: r.event_id, why: 'host not allowed' }
      const res = await fetchImpl(u.href, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'HighEnergyIdeaFlyer/1.0' } })
      if (!res.ok) return { event_id: r.event_id, why: `HTTP ${res.status}` }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.byteLength < 100 || buf.byteLength > MAX_REF_BYTES) return { event_id: r.event_id, why: 'bad size' }
      const jpg = await sharp(buf, { failOn: 'none' }).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#000' }).jpeg({ quality: 82 }).toBuffer()
      return { event_id: r.event_id, title: r.title, dataUri: `data:image/jpeg;base64,${jpg.toString('base64')}`, bytes: jpg.byteLength }
    } catch (e) { return { event_id: r.event_id, why: snip(e?.name || e?.message || 'failed', 60) } }
  }))
  return { images: done.filter(d => d.dataUri), failed: done.filter(d => !d.dataUri).map(d => ({ event_id: d.event_id, why: d.why })) }
}

/**
 * Round 6: what the reference flyers' own text says, so the model can tell a reference's TITLE from its lineup / venue / date.
 * refs: [{ event_id, title, date }] (the idea's style_refs). Read-only public REST (RLS applies), time-boxed, fails soft: a reference with
 * no data just keeps its title. -> Map(event_id -> { title, date, venue, lineup: [names] })
 */
export async function loadRefDetails(refs, { fetchImpl = fetch, timeoutMs = 3500 } = {}) {
  const out = new Map()
  const list = (refs || []).filter(r => /^[0-9a-f-]{36}$/i.test(String(r?.event_id || '')))
  for (const r of list) out.set(r.event_id, { title: clean(r.title, 80), date: /^\d{4}-\d{2}-\d{2}/.test(String(r.date || '')) ? String(r.date).slice(0, 10) : '', venue: '', lineup: [] })
  if (!list.length) return out
  let timer
  try {
    const ids = list.map(r => r.event_id).join(',')
    const [venues, lu] = await Promise.race([
      Promise.all([restGet(`events?select=id,event_date,venue_info:venues(name,city)&id=in.(${ids})`, { fetchImpl, timeout: timeoutMs }), loadLineups(list.map(r => r.event_id), { fetchImpl })]),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), timeoutMs + 500) }),
    ])
    for (const v of Array.isArray(venues) ? venues : []) { const o = out.get(v.id); const n = v.venue_info; if (o && !o.date && /^\d{4}-\d{2}-\d{2}/.test(String(v.event_date || ''))) o.date = String(v.event_date).slice(0, 10); if (o && n?.name) o.venue = [clean(n.name, 60), clean(n.city, 30)].filter(Boolean).join(', ') }
    for (const [id, l] of lu?.map || []) { const o = out.get(id); if (o) o.lineup = (l.performers || []).map(x => clean(x.name, 40)).filter(Boolean).slice(0, 4) }
  } catch { /* soft: titles and dates only */ } finally { clearTimeout(timer) }
  return out
}

// xAI image generation. -> async ({ prompt, aspect_ratio, model, images?: [data URI], timeoutMs }) => { buf, model, revised_prompt }
// With `images` it calls /v1/images/edits (the pictures are style references); without, /v1/images/generations.
export function makeImageGen({ key, fetchImpl = fetch } = {}) {
  return async function generateImage({ prompt, aspect_ratio = '3:4', model, images = [], timeoutMs }) {
    const edit = images.length > 0
    timeoutMs = timeoutMs || (edit ? 42000 : 45000)
    if (!key) throw new FlyerError('not_configured', 'XAI_API_KEY is not set on the server')
    let res
    try {
      const payload = edit
        ? { model, prompt, n: 1, aspect_ratio, ...(images.length === 1 ? { image: { url: images[0], type: 'image_url' } } : { images: images.map(url => ({ url, type: 'image_url' })) }) }
        : { model, prompt, n: 1, aspect_ratio, response_format: 'b64_json' }
      res = await fetchImpl(edit ? IMAGE_EDIT_URL : IMAGE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(Math.max(1000, timeoutMs)) })
    } catch (e) {
      if (/abort|timeout/i.test(String(e?.name || e?.message))) throw new FlyerError('image_timeout', 'The image generator took too long. Try again.')
      throw new FlyerError('image_unavailable', `The image generator could not be reached (${snip(e?.cause?.code || e?.code || e?.name || 'network error', 60)}). Try again.`)
    }
    const text = await res.text()
    if (!res.ok) {
      const snippet = snip(text, 220)
      if (res.status === 429) {
        const ra = Number.parseInt(res.headers?.get?.('retry-after') || '', 10)
        throw new FlyerError('rate_limited', 'Too many flyer requests right now. Wait a minute and try again.', Number.isFinite(ra) ? { retry_after: ra } : undefined)
      }
      if (res.status === 401 || res.status === 403 || /incorrect api key|invalid api key/i.test(text)) throw new FlyerError('image_auth', 'The xAI key was refused by the image API (check XAI_API_KEY and its image permission).')
      if ((res.status === 400 || res.status === 422) && /moderat|safety|policy|content|reject/i.test(text)) throw new FlyerError('image_rejected', 'The image generator refused this prompt. Edit the idea or try another style.')
      throw new FlyerError('image_error', `Image API ${res.status}: ${snippet}`)
    }
    let json
    try { json = JSON.parse(text) } catch { throw new FlyerError('image_error', `The image generator returned something unreadable (HTTP ${res.status}): ${snip(text)}`) }
    const item = json?.data?.[0] || {}
    // xAI can answer 200 with the image filtered out (respect_moderation false) or an error object instead of data.
    if (item.respect_moderation === false || json?.respect_moderation === false) throw new FlyerError('image_rejected', 'The image generator filtered this image (content moderation). Edit the idea or try another style.')
    let buf = null, fetched = ''
    if (item.b64_json) buf = Buffer.from(String(item.b64_json), 'base64')
    else if (/^https:\/\//.test(item.url || '')) {
      const r = await fetchImpl(item.url, { signal: AbortSignal.timeout(15000) }).catch(() => null)
      fetched = r ? `download HTTP ${r.status}` : 'download failed'
      if (r?.ok) buf = Buffer.from(await r.arrayBuffer())
    }
    if (!buf || buf.byteLength < 100) {
      // Names of the fields only (never values), so the cause is visible without leaking anything.
      const shape = json && typeof json === 'object' ? Object.keys(json).slice(0, 8).join(',') : typeof json
      const itemShape = Object.keys(item).slice(0, 8).join(',') || 'no data item'
      const err = json?.error ? ` Error from xAI: ${snip(typeof json.error === 'string' ? json.error : json.error.message || JSON.stringify(json.error))}` : ''
      throw new FlyerError('image_error', `The image generator returned no image (HTTP ${res.status}; fields: ${shape}; item: ${itemShape}${fetched ? `; ${fetched}` : ''}).${err}`)
    }
    if (buf.byteLength > MAX_IMAGE_BYTES) throw new FlyerError('image_error', 'The generated image is too large')
    return { buf, model, revised_prompt: typeof item.revised_prompt === 'string' ? item.revised_prompt.slice(0, 2000) : '' }
  }
}

// Re-encode to a clean JPEG (strips metadata, proves it is an image). -> { jpg, width, height }
export async function toJpeg(buf) {
  let img
  try { img = sharp(buf, { failOn: 'none' }).rotate() } catch { throw new FlyerError('image_error', 'The generated file is not an image') }
  const meta = await img.metadata().catch(() => null)
  if (!meta?.width || !meta?.height) throw new FlyerError('image_error', 'The generated file is not an image')
  let jpg
  try { jpg = await img.flatten({ background: '#000' }).jpeg({ quality: 90, mozjpeg: true }).toBuffer() } catch (e) { throw new FlyerError('image_error', `The generated image could not be converted to JPEG: ${snip(e?.message, 120)}`) }
  return { jpg, width: meta.width, height: meta.height }
}

// Stored like any other upload by that admin (u/<admin id>/<stamp>-<rand>-idea-flyer-<slug>.jpg): /api/flyer serves and resizes it,
// and a later "publish" can use it as a normal flyer_url. The storage sweep only deletes files an event stopped using.
export function flyerKey({ userId, title, now = Date.now(), rand }) {
  const slug = String(title || 'idea').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'idea'
  return uploadKey({ userId, name: `idea-flyer-${slug}.jpg`, contentType: 'image/jpeg', now, rand })
}

export async function storeFlyer(r2, key, jpg) {
  if (!r2) throw new FlyerError('storage_not_configured', 'R2 storage is not configured on the server (R2_* env)')
  try {
    await r2.put(key, jpg, { contentType: 'image/jpeg', length: jpg.byteLength, cacheControl: 'public, max-age=31536000, immutable' })
  } catch (e) {
    throw new FlyerError('storage_error', `The flyer could not be saved to storage: ${String(e?.message || e).slice(0, 160)}`)
  }
  return r2.publicUrl(key)
}

// ---- openly licensed pictures (Openverse, api/_lib/openImages.js) -> extra /v1/images/edits inputs
// Same safety as reference flyers: https only, fixed host list, manual redirects, size limits, re-encoded by sharp.
export async function loadOpenImages(items, { fetchImpl = fetch, allowHosts = OPEN_HOSTS, maxSide = 1024, timeoutMs = 5000 } = {}) {
  const done = await Promise.all((items || []).map(async (x) => {
    for (const raw of [x.url, x.thumb].filter(Boolean)) {
      try {
        const u = new URL(raw)
        if (u.protocol !== 'https:' || !allowHosts.includes(u.hostname)) continue
        const res = await fetchImpl(u.href, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'HighEnergyIdeaFlyer/1.0 (+https://highenergy.app)' } })
        if (!res?.ok) continue
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.byteLength < 100 || buf.byteLength > MAX_REF_BYTES) continue
        const jpg = await sharp(buf, { failOn: 'none' }).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#000' }).jpeg({ quality: 82 }).toBuffer()
        return { ...x, dataUri: `data:image/jpeg;base64,${jpg.toString('base64')}`, bytes: jpg.byteLength }
      } catch { /* try the thumbnail */ }
    }
    return null
  }))
  return done.filter(Boolean)
}

// Smaller copy of a data-URI image (reference flyers go in at ~512px so they steer colour and energy, not the composition).
export async function shrinkDataUri(dataUri, maxSide = 512) {
  try {
    const buf = Buffer.from(String(dataUri).split(',')[1] || '', 'base64')
    const jpg = await sharp(buf, { failOn: 'none' }).resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()
    return `data:image/jpeg;base64,${jpg.toString('base64')}`
  } catch { return dataUri }
}

// Request order for /v1/images/edits (max 5): related photos first (the first image is what the endpoint edits, so a real photo,
// never a past flyer, sets the scene), then reference flyers, then public posters. -> { images: [dataUri], counts }
export function orderImages({ photos = [], refs = [], posters = [] }, max = MAX_REF_IMAGES) {
  const p = photos.slice(0, Math.min(2, max))
  const r = refs.slice(0, Math.max(0, max - p.length))
  const s = posters.slice(0, Math.max(0, max - p.length - r.length))
  return { images: [...p, ...r, ...s], counts: { photos: p.length, refs: r.length, posters: s.length } }
}

// Cheap "AI glow" check on the generated art (no vision call): share of saturated near-white-bright pixels (neon) and of
// tiny bright points brighter than their neighbours (particles, sparkles, bokeh). Calibrated on the Dec 11 generated flyers
// (neon .097/.102, peaks .057/.070) against the plain reference flyers (neon .013-.021, peaks .010-.025).
export const GLOW_LIMITS = { neon: 0.09, peaks: 0.05 }
export async function glowScore(buf) {
  const W = 96, H = 128
  const { data } = await sharp(buf, { failOn: 'none' }).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const L = new Float32Array(W * H); let neon = 0
  for (let i = 0; i < W * H; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2]
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
    L[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if (mx > 215 && (mx - mn) / mx > 0.55) neon++
  }
  let peaks = 0
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x; let s = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) s += L[i + dy * W + dx]
    if (L[i] - s / 8 > 45 && L[i] > 150) peaks++
  }
  const n = W * H
  const out = { neon: +(neon / n).toFixed(3), peaks: +(peaks / n).toFixed(3) }
  return { ...out, glowy: out.neon >= GLOW_LIMITS.neon || out.peaks >= GLOW_LIMITS.peaks }
}
export const GLOW_RETRY_LINE = 'RETRY: the previous attempt had neon glow, sparkles or bokeh. This time use flat, matte colour and plain natural or venue lighting only: zero glow, zero particles, zero light effects.'

// ---- "Party title" mode (default since round 3): the model letters the TITLE ONLY as stylized party lettering; the server adds
// date / venue / lineup in real fonts (flyerDetails.renderDetails). User, Dec 11: "title should be stylized. like the first flyer's
// title was good ... tough job because you have to be like the existing flyers but still very unique".

// Title treatments. `re` finds the look in the references' typography / imagery notes; 'mixed' and 'glitter3d' are always in the
// pool (the first Dec 11 flyer's title, the one the user liked, was 3D gold glitter + white outlined caps + brush script).
export const TITLE_TREATMENTS = {
  mixed: { words: 'the HOUSE TITLE STYLE of High Energy (the look of our best flyer): each part of the title in a different treatment, like a real promo flyer: the first word in chunky 3D extruded letters with a gold-glitter face and dark bevelled sides, the middle words in bold white textured caps with a thick dark outline, the connector word ("vs", "and", "&") or last word in a bright fat brush script' },
  glitter3d: { re: /glitter|sparkl|3d|extrud|bevel/i, words: 'chunky 3D extruded letters with a glitter face in a palette colour, dark bevelled sides and one hard drop shadow' },
  chrome: { re: /chrome|metal|silver|foil|gold/i, words: 'polished metallic 3D letters (gold or chrome) with crisp reflections and a dark outline' },
  brush: { re: /script|brush|hand|graffiti|marker/i, words: 'fat brush-script lettering with a thick contrasting outline and an offset shadow, energetic and slanted' },
  outline: { re: /outline|stroke|block|condensed|heavy|bold/i, words: 'heavy condensed block caps with a thick double outline in two palette colours and a solid offset shadow' },
  neon: { re: /neon/i, words: 'bold letters with a neon-tube outline in a palette colour (glow only on the letters, tight, not spilling over the art)' },
}
export function treatmentPool(style) {
  const refs = style && !style.preset ? (style.refs || [style]) : []
  const notes = refs.map(r => [r.style?.typography, r.style?.imagery, r.style?.summary].filter(Boolean).join(' ')).join(' ')
  const pool = ['mixed', 'glitter3d']
  for (const [k, t] of Object.entries(TITLE_TREATMENTS)) if (t.re && !pool.includes(k) && t.re.test(notes)) pool.push(k)
  return pool
}

/** Title treatment odds: the house style ('mixed', the user's favourite) is about half of all runs; the rest share the other half. */
export const HOUSE_TITLE_SHARE = 0.5
export function treatmentWeights(pool) {
  const others = pool.filter(k => k !== 'mixed')
  if (!pool.includes('mixed')) return Object.fromEntries(pool.map(k => [k, 1 / pool.length]))
  return { mixed: others.length ? HOUSE_TITLE_SHARE : 1, ...Object.fromEntries(others.map(k => [k, (1 - HOUSE_TITLE_SHARE) / others.length])) }
}
export function pickTreatment(pool, rand = Math.random) {
  let x = rand()
  for (const [k, w] of Object.entries(treatmentWeights(pool))) { if ((x -= w) < 0) return k }
  return pool[0]
}
const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h }

// Imagery from the idea's own theme (title, themes, vibe) instead of outside photos.
const THEME_PROPS = [
  [/sweater/i, 'one or two dancers seen from behind in loud knitted sweaters, simple shapes'],
  [/christmas|holiday|xmas|santa|winter/i, 'a single decorated tree as a simple silhouette (no hanging lights or ornaments around it)'],
  [/tropical|island|caribbean|beach|summer/i, 'one or two large palm leaves as flat graphic shapes'],
  [/halloween/i, 'one carved pumpkin or a single costume silhouette'],
  [/valentine|love|lovers/i, 'a few red roses as simple shapes'],
  [/new year|nye|countdown/i, 'one oversized clock face or a single champagne toast silhouette'],
  [/brunch|day party|daytime|rooftop/i, 'a sunny rooftop skyline as flat shapes'],
  [/carnival|soca|mas\b/i, 'one large carnival feather fan in flat colour'],
]
export function themeImagery(idea) {
  const text = [idea?.title, ...(idea?.themes || []), ...(idea?.vibe || [])].filter(Boolean).join(' ')
  return THEME_PROPS.filter(([re]) => re.test(text)).map(([, w]) => w).slice(0, 2)
}

// ---- Art directions (round 5; user: "we dont want the same flyer everytime for the same input. so probably try several different styles.
// and be creative"). One full art style is picked per run, at random, never one of the last two used for the idea (the client sends
// them as `avoid`). Every direction stays simple and clean: it changes the MEDIUM and the composition, never adds clutter.
export const DIRECTIONS = [
  { key: 'minimal-editorial', label: 'Minimal editorial poster',
    words: 'a minimal editorial poster: a smooth soft gradient, one precisely placed subject, fine details, generous negative space, the calm confidence of a magazine cover',
    bg: 'A smooth gradient or plain soft texture in the dominant background colour, with ONE soft light source at most.' },
  { key: 'swiss-geometric', label: 'Bold Swiss geometric shapes',
    words: 'a bold Swiss / geometric poster: a few big flat shapes (a circle, an arch, a stripe block, a quarter-circle) with hard clean edges, the subject built from those simple shapes, strong grid-like alignment, zero gradients and zero texture',
    bg: 'Flat, solid colour fields only (no gradient, no texture, no light effects): the dominant background colour with two or three big flat shapes in the other palette colours.' },
  { key: 'riso-screenprint', label: 'Risograph screenprint',
    words: 'a risograph screenprint: two or three flat ink layers in the palette colours, visible halftone grain, slight mis-registration between layers, an uncoated paper texture, handmade and imperfect',
    bg: 'Flat ink colour on textured paper with fine grain; the dominant background colour as a flat fill, nothing glowing.' },
  { key: 'duotone-silhouette', label: 'Duotone photo silhouette',
    words: 'a duotone photographic silhouette: a photo-style subject rendered in just two palette colours (a dark tone and a bright tone) with fine film grain, high contrast, a single clean shape',
    bg: 'A soft photographic gradient in the two duotone colours with fine film grain, ONE soft light at most.' },
  { key: 'retro-70s-80s', label: 'Retro 70s / 80s',
    words: 'a retro 70s / 80s poster: a big flat sun or moon circle, a few wide smooth colour bands or arches, chunky confident shapes, warm print-like grain (no light rays, no beams, no grid floor)',
    bg: 'A warm retro print look: flat colour bands and one big flat circle on the dominant background colour, fine print grain, no glow.' },
  { key: 'cut-paper-collage', label: 'Cut-paper collage',
    words: 'a cut-paper collage: a handful of big layered paper shapes with torn or cut edges and soft paper shadows, visible paper fibre texture, the subject assembled from a few paper pieces',
    bg: 'A plain textured paper background in the dominant colour with three to five large cut-paper pieces, soft paper shadows, nothing glowing.' },
  { key: 'painterly-brush', label: 'Painterly brush',
    words: 'a painterly poster: loose gouache brush strokes with visible bristle texture and a hand-painted feel, expressive but disciplined, large calm areas left open',
    bg: 'Broad hand-painted brush texture in the dominant background colour with big quiet areas, no glow or light effects.' },
  { key: 'black-one-colour', label: 'High-contrast black + one colour',
    words: 'a high-contrast graphic poster: near-black background, the subject in ONE bright palette colour plus warm white, nothing else, stark and striking',
    bg: 'A near-black background (deep, plain, slightly textured) with only one bright palette colour and warm white; no other hues.' },
]
export const directionKeys = () => DIRECTIONS.map(d => d.key)
/** Random art direction that is not one of the last two used (avoid: keys, most recent first). rand: () => [0,1). */
export function pickDirection(avoid = [], rand = Math.random) {
  const recent = (avoid || []).filter(k => typeof k === 'string').slice(0, 2)
  let pool = DIRECTIONS.filter(d => !recent.includes(d.key))
  if (!pool.length) pool = DIRECTIONS
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]
}

/** Per-generation variation (run = how many flyers the idea already has): every dimension moves on each Regenerate, and two colour schemes are chosen first. */
export function pickVariation(idea, style, run = 0, { creative = false, avoid = [], rand = Math.random } = {}) {
  const props = themeImagery(idea)
  const focal = ['a single DJ silhouette behind the decks, softly back-lit', 'one dancer mid-move as a clean silhouette',
    ...props, 'one bold abstract shape (a big circle, arch or stripe block) with a single small dancer silhouette', 'a pair of dancers seen from behind, simple shapes']
  const camera = ['low angle from the dance floor looking up', 'straight-on, symmetrical, centred', 'wide and quiet, subject small in a large calm space', 'flat graphic poster composition with no perspective']
  const zone = ['upper half', 'centre (above the lower 30%)']
  const scheme = pickScheme(idea, style, { run, creative })
  const pool = treatmentPool(style)
  const direction = pickDirection(avoid, rand)
  const at = (list, dim) => list[(hash(`${idea?.id}:${dim}`) + run) % list.length]
  return { run, direction, treatment: pickTreatment(pool, rand), focal: at(focal, 'focal'), camera: at(camera, 'camera'), zone: at(zone, 'zone'), scheme, lead: scheme.bg.hex, props: props.slice(0, 2) }
}

// What the references themselves do may stay (loosening the strict list only where they use that look).
export function refLooks(style) {
  const refs = style && !style.preset ? (style.refs || [style]) : []
  const notes = refs.map(r => Object.values(r.style || {}).filter(v => typeof v === 'string').join(' ')).join(' ').toLowerCase()
  return { neon: /neon/.test(notes), glitter: /glitter|sparkl/.test(notes), lights: /light|laser|spot|stage|glow/.test(notes), fire: /fire|flame|pyro/.test(notes) }
}

/** Blank first image for /v1/images/edits: the endpoint edits image 1, so a plain dark canvas there means a NEW composition. */
export async function canvasImage(format = 'portrait', lead = null) {
  const [w, h] = { portrait: [864, 1152], story: [720, 1280], square: [1024, 1024] }[format] || [864, 1152]
  const c = /^#[0-9a-f]{6}$/i.test(lead || '') ? lead : '#2a0a12'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><radialGradient id="g" cx="0.5" cy="0.4" r="0.85"><stop offset="0" stop-color="${c}" stop-opacity="0.55"/><stop offset="1" stop-color="#050307"/></radialGradient></defs><rect width="${w}" height="${h}" fill="#050307"/><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`
  const jpg = await sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer()
  return `data:image/jpeg;base64,${jpg.toString('base64')}`
}

// One short line per reference image: which lettering is its TITLE and which text is DETAILS (info: { title, date, venue, lineup, typography }, any may be missing).
export function refLabel(n, info) {
  if (info?.photo) return `- Image ${n}: a related photo, a subject and mood reference only (no text to copy).`
  const t = clean(info?.title, 60)
  if (!t) return `- Image ${n}: a past flyer. Its biggest stylized lettering is the TITLE: study how it is drawn. Smaller text (names, venue, date) is DETAILS: ignore its wording.`
  const details = [info.lineup?.length ? `lineup ${info.lineup.slice(0, 4).map(x => clean(x, 30)).join(', ')}` : '', info.venue ? `venue ${clean(info.venue, 50)}` : '', info.date ? `date ${clean(info.date, 12)}` : ''].filter(Boolean)
  const typo = clean(info.typography, 60)
  return `- Image ${n}: past flyer "${t}". Its TITLE is the big lettering reading "${t}"${typo ? ` (${typo})` : ''}: study how that title is drawn. ${details.length ? `The smaller text (${details.join('; ')}) is DETAILS: ignore its wording.` : 'Anything smaller is DETAILS: ignore its wording.'}`.slice(0, 340)
}

/** Party-title prompt. opts: { format, variation (pickVariation, has .scheme), refs: number of reference images after the canvas, canvas: bool, note, refInfo: [{ title, date, venue, lineup, typography }] in image order } */
export function buildPartyPrompt(idea, style, { format = 'portrait', variation, refs = 0, canvas = false, note = '', refInfo = [] } = {}) {
  if (!idea || !clean(idea.title)) throw new FlyerError('validation', 'The idea needs a title')
  const aspect = FORMAT_RATIO[format] || FORMAT_RATIO.portrait
  const shape = { '3:4': 'portrait (3:4)', '9:16': 'tall 9:16 Instagram story', '1:1': 'square (1:1) social media' }[aspect]
  const v = variation || pickVariation(idea, style, 0)
  const sc = v.scheme
  const title = clean(idea.title)
  const mood = [...new Set([...(idea.themes || []), ...(idea.vibe || [])].map(t => clean(t, 30)).filter(Boolean))].slice(0, 8)
  const looks = refLooks(style)
  const warm = sc ? [sc.accent, ...sc.support].some(c => { const h = rgbToHsl(c.rgb).h; return h >= 20 && h <= 60 }) : true
  const p = []
  p.push(`Design a brand-new ${shape} PARTY FLYER for a Detroit African and Caribbean nightlife event (dancehall, afrobeats, soca, reggae, amapiano). Overall: minimal, editorial, poster-like in spirit (the ART DIRECTION below sets the medium). Less is more: one strong idea, one strong subject, lots of calm negative space. The party energy comes from the title, the colour and the single subject, NOT from clutter.`)
  p.push(`Event: "${title}"${mood.length ? `; vibe and themes: ${mood.join(', ')}` : ''}.`)
  if (v.props.length) p.push(`Theme (use at most ${v.props.length === 1 ? 'one' : 'two or three'} deliberate hints, placed with intent and never scattered): ${v.props.join('; ')}.`)
  if (canvas || refs) {
    p.push('', 'INPUT IMAGES')
    if (canvas) p.push('- Image 1: an EMPTY dark canvas. It has no content to keep: paint the whole new flyer over it, edge to edge.')
    if (refs) {
      const first = canvas ? 2 : 1
      p.push('- The other images are past High Energy flyers, a MOOD BOARD only. Each is labelled so you can tell its TITLE (big stylized lettering) from its DETAILS (smaller lineup, venue, date).')
      for (let i = 0; i < refs; i++) p.push(refLabel(first + i, refInfo[i]))
      p.push('Take their party energy and how their titles are lettered, but NOT their busyness or colours (the two palettes below replace theirs). Never copy their words, names, venue, date, layout, objects, props, logos or badges. Make a NEW, calmer flyer that belongs next to them without looking like a copy.')
    }
  }
  p.push('', 'STYLE (from the reference flyers; the colour scheme below overrides any colours mentioned here)', ...styleLines(style).filter(l => !/Colour palette|^Match the |^- Overall|^- Layout/.test(l)))
  if (sc) p.push('', ...paletteLines(sc))
  p.push('', `ART DIRECTION: ${v.direction.label}`, `Render the whole flyer as ${v.direction.words}. Keep it simple and clean in that style: one subject, few elements, nothing fussy.`)
  p.push('', 'THIS VERSION (make it different from earlier versions)')
  p.push(`- The ONE focal subject: ${v.focal}.`, `- Camera: ${v.camera}.`, `- Title placement: ${v.zone}.`)
  p.push('', 'BACKGROUND (calm, simple)')
  p.push(`- ${v.direction.bg}`)
  p.push('- Big areas of empty space around the subject and the title. At most one subject and two or three props in total, each placed deliberately.')
  p.push('- BANNED: string lights, fairy lights, bulbs, bells, baubles or ornaments scattered or hanging, rows of lights, stage beams or light rays crossing the frame, laser lines, disco-ball sparkle, snow or confetti, crowds of tiny people, stacked decorations, any pattern that fills the background.')
  p.push('', 'TITLE (the only text)')
  p.push(`Letter exactly this title, spelled letter for letter: "${title}". Do not change, shorten, translate or add any letter.`)
  p.push(`Title treatment: ${TITLE_TREATMENTS[v.treatment]?.words || TITLE_TREATMENTS.mixed.words}. Make it big and the hero of the flyer, crisp and legible, sitting in the ${v.zone}.`)
  if (sc) p.push(`Title colours come from palette B: ${warm ? `the face may be gold or the accent ${sc.secondary.accent.hex}` : `the face in the accent ${sc.secondary.accent.hex}`}, extrusions and outlines in ${sc.bg.hex} or ${sc.dark.hex}, white words in ${sc.light.hex}, script in one of palette B's lighter supporting colours.`)
  p.push('NO OTHER TEXT anywhere: no date, venue, names, lineup, prices, times, "presents" lines, logos, hashtags, websites, badges, stickers or price tags, and no writing on clothing, signs or screens.')
  p.push('Keep the LOWER 30% of the image free of the title and of important detail: darker and simpler there (plain dark gradient or shadow), because the date, venue and lineup are added there afterwards.')
  p.push('', 'ENERGY WITHOUT CLUTTER')
  p.push(`- One strong, confident focal subject, high contrast against the calm background; saturated colour only from the two palettes${looks.lights ? '; at most one soft light behind the subject' : ''}.`)
  p.push('', 'AVOID THE GENERIC AI LOOK')
  p.push('- No clip-art props floating around the edges (Santa heads, snowmen, speakers, champagne, money, lightning bolts): a theme object belongs in the scene, lit like it. No lens-flare stars, bokeh orbs, particle clouds, neon outlines, fire or explosions.')
  p.push(`- ${looks.glitter ? 'Glitter and 3D effects only on the title (as in the references), not on the background.' : '3D, metallic or glitter effects only on the title, never on the background.'} No plastic skin or recognisable faces (silhouettes, dancers from behind). Full-bleed, no mock-up frame or border text.`)
  const nt = clean(note, 140)
  if (nt) p.push('', `ADMIN NOTE (apply it only where it does not break the rules above): ${nt}`)
  return { prompt: p.join('\n').slice(0, 7000), aspect_ratio: aspect, text_lines: [['title', title]] }
}

// ---- title spelling guard: grok (chat completions with an image, the same call the social import uses) reads the title back.
const lettersOf = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '')
export function editDistance(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) { let prev = dp[0]; dp[0] = i; for (let j = 1; j <= b.length; j++) { const t = dp[j]; dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t } }
  return dp[b.length]
}
/** Loose match: letters and digits only, case-free; at most 1 slip per 12 letters. */
export function titleMatches(expected, read) {
  const a = lettersOf(expected), b = lettersOf(read)
  if (!a || !b) return false
  return editDistance(a, b) <= Math.floor(a.length / 12)
}
/** -> { read, ok } or null when the check could not run (no key, timeout, unreadable reply). Never throws. */
export async function readTitle(callGrok, { jpg, model, expected, timeoutMs = 9000 }) {
  if (!callGrok || timeoutMs < 2000) return null
  try {
    const small = await sharp(jpg).resize({ width: 512, height: 512, fit: 'inside' }).jpeg({ quality: 80 }).toBuffer()
    const resp = await callGrok({ model, temperature: 0, max_tokens: 80, messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${small.toString('base64')}`, detail: 'low' } },
      { type: 'text', text: 'Read the big title lettering on this flyer exactly as it is spelled, letter for letter. Do not correct spelling. Reply with JSON only: {"title":"..."}' }] }] }, { timeoutMs })
    const txt = String(resp?.choices?.[0]?.message?.content || '')
    const m = /"title"\s*:\s*"([^"]*)"/.exec(txt)
    const read = (m ? m[1] : txt).replace(/\s+/g, ' ').trim().slice(0, 160)
    if (!read) return null
    return { read, ok: titleMatches(expected, read) }
  } catch { return null }
}
export const titleRetryLine = (title, read) => `RETRY: the previous attempt misspelled the title as "${clean(read, 80)}". Letter it exactly: "${clean(title)}" (${lettersOf(title).toUpperCase().split('').join('-')}).`
export const PARTY_GLOW_RETRY_LINE = 'RETRY: the previous attempt had too much glow and sparkle. Keep the party lighting and the title treatment, but make the scene cleaner: no sparkles, bokeh orbs, lens flares, particle clouds or glow halos around objects.'
