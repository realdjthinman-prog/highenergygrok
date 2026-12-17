// "Use AI to help design a flyer" for creators (Create from details, and Edit's Flyers sheet): POST /api/social/design-flyer.
//
// Pipeline (each step is a separate, testable function):
//   validateDesignInput(body)          -> clean facts from the event form (title, date/time, venue, lineup, genres, occasions, themes),
//                                         a preset key (src/lib/flyerDesignerPresets.js) and an optional vibe note.
//   buildDesignerPrompt(facts, preset) -> the xAI image prompt. The model letters the TITLE ONLY (image models misspell small text);
//                                         the date, venue and lineup are set afterwards in real fonts (renderDetails), so they are
//                                         always spelled right.
//   checkDesignLimit(userId)           -> per-creator limits (in-memory per warm instance, like api/_lib/rateLimit.js elsewhere).
//   designFlyer(input, deps)           -> generate (xAI, portrait 3:4) -> JPEG -> optional title read-back + one retry -> details
//                                         banner -> R2 (u/<uid>/...-ai-flyer-<slug>.jpg) -> { url, key, width, height, ... }.
// The key (XAI_API_KEY or GROK_API_KEY) comes from env and is never logged or returned.
import { DESIGN_PRESETS, presetByKey, MAX_NOTE } from '../../src/lib/flyerDesignerPresets.js'
import { uploadKey } from '../../src/lib/mediaKeys.js'
import { toJpeg, storeFlyer, readTitle, titleRetryLine, FlyerError } from './ideaFlyer.js'
import { allow } from './rateLimit.js'

export { DESIGN_PRESETS }
export const DESIGN_ASPECT = '3:4'
export const DESIGN_LIMITS = Object.freeze({
  burst: { limit: 6, windowMs: 10 * 60 * 1000 },        // 6 designs in 10 minutes
  daily: { limit: 20, windowMs: 24 * 60 * 60 * 1000 },  // 20 a day
})

export class DesignError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Plain one-line text: no control characters or quote marks (they would break the quoted title in the prompt), squeezed spaces.
export const cleanText = (s, n = 120) => String(s ?? '').replace(/[\u0000-\u001f\u007f"“”«»]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n).trim()
const list = (v, maxItems, maxLen) => (Array.isArray(v) ? v : []).map(x => cleanText(typeof x === 'object' && x ? (x.name ?? x.label ?? '') : x, maxLen)).filter(Boolean)
  .filter((x, i, a) => a.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i).slice(0, maxItems)

/** body -> { facts, preset, note, eventId }. Throws DesignError(400) with a message the creator can act on. */
export function validateDesignInput(body) {
  if (!body || typeof body !== 'object') throw new DesignError(400, 'validation', 'Send the event details as JSON.')
  const title = cleanText(body.title, 90)
  if (title.length < 2) throw new DesignError(400, 'validation', 'Add the event title first. The flyer is built around it.')
  const date = /^\d{4}-\d{2}-\d{2}(T|$)/.test(String(body.event_date || '')) ? String(body.event_date).slice(0, 10) : ''
  if (date && Number.isNaN(Date.parse(date + 'T12:00:00Z'))) throw new DesignError(400, 'validation', 'The date is not a real date.')
  const time = /^([01]\d|2[0-3]):[0-5]\d/.test(String(body.start_time || '')) ? String(body.start_time).slice(0, 5) : ''
  const presetKey = body.preset == null || body.preset === '' ? DESIGN_PRESETS[0].key : String(body.preset)
  const preset = presetByKey(presetKey)
  if (!preset) throw new DesignError(400, 'validation', 'Pick one of the flyer styles.')
  const eventId = body.event_id == null || body.event_id === '' ? null : String(body.event_id)
  if (eventId && !UUID.test(eventId)) throw new DesignError(400, 'validation', 'event_id must be a UUID')
  const facts = {
    title, date, time,
    venue: cleanText(body.venue, 80),
    city: cleanText(body.city, 40),
    lineup: list(body.lineup, 8, 50),
    genres: list(body.genres, 6, 30),
    occasions: list(body.occasions, 3, 40),
    themes: list(body.themes, 4, 40),
    dress_code: cleanText(body.dress_code, 60),
  }
  return { facts, preset, note: cleanText(body.note, MAX_NOTE), eventId }
}

/** "SATURDAY, FEBRUARY 14 · 10 PM"-style date line (upper-cased later by the banner). '' without a date. */
export function whenLine(date, time) {
  if (!date) return ''
  const d = new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
  if (!time) return d
  const [h, m] = time.split(':').map(Number)
  const t = (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' AM' : ' PM')
  return d + ' · ' + t
}

/** The words renderDetails sets in real fonts: only the creator's own fields, nothing invented. */
export function detailWords(facts) {
  return {
    date: whenLine(facts.date, facts.time),
    venue: [facts.venue, facts.city].filter(Boolean).join(', '),
    lineup: facts.lineup.slice(0, 8),
  }
}

/** Mood cues from the categories (never lettered). */
export function moodLine(facts) {
  const bits = []
  if (facts.occasions.length) bits.push('occasion: ' + facts.occasions.join(', '))
  if (facts.themes.length) bits.push('theme: ' + facts.themes.join(', '))
  if (facts.genres.length) bits.push('music: ' + facts.genres.join(', '))
  if (facts.dress_code) bits.push('dress code: ' + facts.dress_code)
  return bits.join('; ')
}

/** -> { prompt, aspect_ratio }. retry: an extra line (e.g. the title misspelling to fix). */
export function buildDesignerPrompt(facts, preset, { note = '', retry = '' } = {}) {
  if (!preset || !presetByKey(preset.key)) throw new DesignError(400, 'validation', 'Unknown flyer style')
  const spaced = facts.title.toUpperCase().replace(/[^A-Z0-9]/g, '').split('').join('-')
  const p = []
  p.push('Design a professional portrait (3:4) event flyer for a real party. It must look like a top local promoter\'s print flyer, not stock art.')
  p.push('', 'STYLE: ' + preset.label)
  p.push('- Scene: ' + preset.scene + '.')
  p.push('- Colour palette (use these, nothing muddy): ' + preset.palette.join(', ') + '.')
  p.push('- Lighting: ' + preset.light + '.')
  const mood = moodLine(facts)
  if (mood) p.push('- Mood cues (shape the scene, never write these words): ' + mood + '.')
  p.push('', 'TITLE (the only text on the image)')
  p.push('- Letter exactly this title, spelled letter for letter: "' + facts.title + '"' + (spaced ? ' (' + spaced + ')' : '') + '.')
  p.push('- Title lettering: ' + preset.title + '. Place it in the upper half, large and fully readable.')
  p.push('- NO OTHER TEXT anywhere: no date, venue, names, prices, times, "presents" lines, logos, hashtags, websites, QR codes, and no writing on clothing, signs or screens.')
  p.push('- Keep the LOWER 30% of the image free of the title and of important detail: darker or simpler there, because the date, venue and lineup are added there afterwards.')
  p.push('', 'RULES')
  p.push('- No recognisable faces or likeness of real people (people only as silhouettes, from behind, or out of focus). No brand logos or trademarks.')
  p.push('- One strong focal subject, clean composition, print-quality detail. No clip-art props floating at the edges, no watermarks, no borders.')
  if (note) p.push('', 'CREATOR VIBE NOTE (apply it only where it does not break the rules above): ' + note)
  if (retry) p.push('', retry)
  return { prompt: p.join('\n').slice(0, 6000), aspect_ratio: DESIGN_ASPECT }
}

/** Per-creator limit. -> { ok: true } or { ok: false, scope, message }. Counts a hit only when allowed. */
export function checkDesignLimit(userId, now = Date.now(), limits = DESIGN_LIMITS) {
  if (!userId) return { ok: false, scope: 'auth', message: 'Sign in first' }
  // check the daily bucket without spending a burst hit first: a creator over the daily cap gets the daily message
  if (!allow('design-day:' + userId, limits.daily.limit, limits.daily.windowMs, now)) return { ok: false, scope: 'daily', message: 'You have used today\'s ' + limits.daily.limit + ' AI flyer designs. Try again tomorrow, or upload your own flyer.' }
  if (!allow('design-burst:' + userId, limits.burst.limit, limits.burst.windowMs, now)) return { ok: false, scope: 'burst', message: 'That\'s a lot of designs in a row. Give it a few minutes, then try again.' }
  return { ok: true }
}

export function designKey({ userId, title, now = Date.now(), rand }) {
  const slug = String(title || 'flyer').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'flyer'
  return uploadKey({ userId, name: 'ai-flyer-' + slug + '.jpg', contentType: 'image/jpeg', now, rand })
}

/**
 * input: validateDesignInput's result + userId. deps: { image (makeImageGen), imageModel, grok?, model?, r2, renderDetails?, now?, log?, budgetMs? }
 * -> { url, key, width, height, preset, title_ok, model, revised_prompt? }. Throws FlyerError (generator / storage) as is.
 */
export async function designFlyer({ facts, preset, note = '', userId }, deps) {
  const now = deps.now || (() => Date.now())
  const start = now()
  const budget = deps.budgetMs || 50000
  const left = () => budget - (now() - start)
  const gen = async (retry) => {
    const { prompt, aspect_ratio } = buildDesignerPrompt(facts, preset, { note, retry })
    const r = await deps.image({ prompt, aspect_ratio, model: deps.imageModel, timeoutMs: Math.max(8000, Math.min(40000, left() - 6000)) })
    return { ...(await toJpeg(r.buf)), model: r.model, revised_prompt: r.revised_prompt }
  }
  let art = await gen('')
  const readBack = (jpg) => (deps.grok && left() > 12000 ? readTitle(deps.grok, { jpg, model: deps.model, expected: facts.title, timeoutMs: Math.min(9000, left() - 9000) }) : Promise.resolve(null))
  let title = await readBack(art.jpg)
  // one retry when the title came back misspelled and there is time for a second image
  if (title && !title.ok && left() > 30000) {
    try {
      const again = await gen(titleRetryLine(facts.title, title.read))
      const t2 = await readBack(again.jpg)
      art = again // the retry carries the spelled-out fix; keep it either way
      title = t2
    } catch (e) { deps.log?.({ action: 'design-flyer', retry_error: String(e?.code || e?.message || e).slice(0, 80) }) }
  }
  let out = { jpg: art.jpg, width: art.width, height: art.height }
  const words = detailWords(facts)
  if (deps.renderDetails && (words.date || words.venue || words.lineup.length)) {
    try {
      const o = await deps.renderDetails(art.jpg, words, { palette: preset.palette, variant: 'bars', seed: (now() % 97) + 1, detail: preset.detail })
      out = { jpg: o.jpg, width: o.width, height: o.height }
    } catch (e) { deps.log?.({ action: 'design-flyer', details_error: String(e?.message || e).slice(0, 120) }) } // keep the art; the details are on the event page anyway
  }
  const key = designKey({ userId, title: facts.title, now: now() })
  const url = await storeFlyer(deps.r2, key, out.jpg)
  return { url, key, width: out.width, height: out.height, preset: preset.key, title_ok: title ? title.ok : null, model: art.model || deps.imageModel }
}

/** FlyerError / DesignError -> { status, code, message } for the router. */
export function designErrorStatus(e) {
  if (e instanceof DesignError) return { status: e.status, code: e.code, message: e.message }
  if (e instanceof FlyerError) {
    const s = { not_configured: 503, storage_not_configured: 503, rate_limited: 429, image_timeout: 504, image_rejected: 422, image_auth: 503 }[e.code] || 502
    const msg = e.code === 'image_rejected' ? 'The image generator turned this one down. Try a different style or vibe note.' : e.code === 'image_auth' || e.code === 'not_configured' ? 'AI flyer design is not available right now.' : e.message
    return { status: s, code: e.code, message: msg }
  }
  return null
}
