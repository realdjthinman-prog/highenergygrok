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
import { FLYER_PRESETS, FORMAT_RATIO } from '../../src/lib/ideaFlyerStyles.js'
import { uploadKey } from '../../src/lib/mediaKeys.js'

export const IMAGE_URL = 'https://api.x.ai/v1/images/generations'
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

function styleLines(style) {
  if (!style) return []
  if (style.preset) {
    const p = PRESET[style.preset] || PRESET.vibrant
    return [`Look: ${p.words}.`]
  }
  const s = style.style || {}
  const out = []
  if (style.title) out.push(`Match the visual style of the past High Energy flyer "${clean(style.title, 80)}" (do not copy its words):`)
  const palette = (s.palette || []).filter(h => /^#[0-9a-f]{6}$/i.test(h)).slice(0, 6)
  if (palette.length) out.push(`- Colour palette: ${palette.join(', ')} (most dominant first).`)
  if (s.layout && s.layout !== 'other') out.push(`- Layout: ${String(s.layout).replace(/_/g, ' ')}${s.layout_notes ? `; ${clean(s.layout_notes, 200)}` : ''}.`)
  if (s.typography) out.push(`- Typography: ${clean(s.typography, 160)}.`)
  if (s.background && s.background !== 'other') out.push(`- Background: ${String(s.background).replace(/_/g, ' ')}.`)
  if (s.imagery && !/^none$/i.test(s.imagery)) out.push(`- Imagery: ${clean(s.imagery, 160)}.`)
  if (s.mood) out.push(`- Mood: ${clean(s.mood, 60)}.`)
  if (s.summary) out.push(`- Overall: ${clean(s.summary, 240)}`)
  return out
}

/**
 * idea: an admin_list_event_ideas row; style: { preset } or { ref, title, style } (style = flyer_styles.style or the subset from
 * admin_event_idea_source); opts: { text: 'full' | 'artwork', format: 'portrait' | 'story' | 'square' }.
 * -> { prompt, aspect_ratio, text_lines }
 */
export function buildFlyerPrompt(idea, style, { text = 'full', format = 'portrait' } = {}) {
  if (!idea || !clean(idea.title)) throw new FlyerError('validation', 'The idea needs a title')
  const aspect = FORMAT_RATIO[format] || FORMAT_RATIO.portrait
  const shape = { '3:4': 'portrait (3:4) event flyer', '9:16': 'tall 9:16 Instagram story flyer', '1:1': 'square (1:1) social media flyer' }[aspect]
  const lines = flyerText(idea)
  const mood = [...new Set([...(idea.themes || []), ...(idea.vibe || [])].map(t => clean(t, 30)).filter(Boolean))].slice(0, 8)
  const p = []
  p.push(`Design a bold, eye-catching ${shape} for a Detroit African and Caribbean nightlife event (dancehall, afrobeats, soca, reggae, amapiano).`)
  if (mood.length) p.push(`Vibe and themes: ${mood.join(', ')}.`)
  p.push('', 'STYLE', ...styleLines(style))
  p.push('', 'TEXT')
  if (text === 'artwork') {
    p.push('Artwork only: NO words, letters, numbers, logos or watermarks anywhere. Leave a calm, uncluttered band across the top third for a title and across the bottom fifth for details; keep the focal artwork in the middle.')
  } else {
    p.push('Letter ONLY these words, spelled exactly as written (keep capitalisation choices stylistic but never change spelling):')
    for (const [k, v] of lines) p.push(`- ${k === 'title' ? 'Title, largest and most prominent' : k === 'date' ? 'Date' : k === 'venue' ? 'Venue' : 'Lineup, smaller, one clean row or column'}: "${v}"`)
    p.push('Do not add any other text: no prices, ticket or tier labels, times, phone numbers, websites, hashtags, sponsor names, logos, QR codes or "presents" lines. Text must be crisp, legible and high-contrast.')
  }
  p.push('', 'RULES')
  p.push('- No photographs or likenesses of real people and no recognisable faces; if people appear, use silhouettes, dancers seen from behind, or stylised illustration.')
  p.push('- Full-bleed design to the edges, no mock-up frame, no hands holding a poster, no border text.')
  p.push('- High quality, print-ready event flyer design suitable for Instagram and Facebook.')
  return { prompt: p.join('\n').slice(0, 6000), aspect_ratio: aspect, text_lines: text === 'artwork' ? [] : lines }
}

// xAI image generation. -> async ({ prompt, aspect_ratio, model, timeoutMs }) => { buf, model, revised_prompt }
export function makeImageGen({ key, fetchImpl = fetch } = {}) {
  return async function generateImage({ prompt, aspect_ratio = '3:4', model, timeoutMs = 45000 }) {
    if (!key) throw new FlyerError('not_configured', 'XAI_API_KEY is not set on the server')
    let res
    try {
      res = await fetchImpl(IMAGE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, prompt, n: 1, aspect_ratio, response_format: 'b64_json' }), signal: AbortSignal.timeout(Math.max(1000, timeoutMs)) })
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
      if (res.status === 401 || res.status === 403) throw new FlyerError('image_auth', 'The xAI key was refused by the image API (check XAI_API_KEY and its image permission).')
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
