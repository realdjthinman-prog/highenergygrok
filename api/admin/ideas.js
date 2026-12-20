// Admin event ideas: ONE Vercel function for every idea action (Hobby allows 12 functions; later the flyer and publish actions
// of event generation join this file as more `action`s instead of new functions).
//   POST /api/admin/ideas?action=seed   admin  { seed: { description?, title?, date? | date_from?+date_to? | weekday?, venue_id?, people?, themes? }, test_label? }
//        -> { id, idea, warnings, locked, from_description }   one idea filled in by Grok, saved as status 'new'
//   POST /api/admin/ideas?action=batch  admin  { count: 1-4 } -> { ids, ideas, rejected, topped_up }
//   POST /api/admin/ideas?action=flyer  admin  { id, style?: 'refs:all' (default with 2+ references) | 'ref:<event id>' | 'preset:<key>', text?: 'party' (default: AI title only + our details in real fonts) | 'overlay' (art only + all text in real fonts) | 'full' (AI lettering) | 'artwork',
//                                                 format?: 'portrait' | 'story' | 'square', note?: short tweak (<= 140), photos?: true to add related Openverse photos (off by default),
//                                                 palette?: 'creative' for a bolder (still coherent) colour scheme, avoid?: the last 1-2 art direction keys used for this idea (so the next flyer looks different) }
//        -> { id, url, key, width, height, style, text, format, model, prompt, refs: { mode, sent, total, photos, posters, failed?, fallback? },
//             sources: [{ role, title, creator, license, license_url, url }] (attribution of the open images used), overlay: { layout, type, fonts } | null,
//             palette: { name, harmony, creative, colors (primary), schemes: [{ label, name, colors: [{ role, name, hex }] } x2] } (the two schemes used), timing: { setup_ms, image_ms, total_ms, budget_ms }, direction?: { key, label } (the art direction, party mode), details_style?: { key, label } (plain | banner | shadow | script | outline), variation?: { run, treatment, focal, camera, zone, lead } (party), checks: { glow: { neon, peaks }, glowy, title: { read, ok } | null, retried, retry_reason },
//             saved, idea? }
//           one proposed flyer (xAI image API -> R2). With references, their pictures are fetched server-side and sent to /v1/images/edits as style references;
//           if that call is refused (HTTP 4xx) the same prompt goes to /v1/images/generations with the merged style notes instead (refs.mode 'text').
//           Calling it again is "Regenerate": every result is kept in the idea's flyers history (last 12, admin_set_idea_flyer) and becomes the current flyer.
//   POST /api/admin/ideas?action=concepts admin { id, facts: { title, date, start_time?, end_time?, venue: { name, address?, city? }, venue_mode?: 'name' | 'full',
//                                                 lineup?: [names], tickets?, dress_code? }, avoid?: [{ template, name }] (client history fallback) }
//        -> { id, concepts: [{ name, pitch, template, effect, fonts, palette, motif, cta, checklist, kits, bg, seed, variant, source, labels, preview (small data URI) }] x3,
//             source: 'grok' | 'local' | 'mixed', tags (mood words, never printed), history: 'server' | 'client', timing }
//           Grok pitches ~3 concepts as template parameters (api/_lib/flyerConcept.js); without a key / on failure the local engine does.
//   POST /api/admin/ideas?action=flyer with text: 'concept', facts, concept (one of the pitched concepts), format?, art?: false (no AI background)
//        -> { id, url, key, width, height, format, text: 'concept', concept, variants: { portrait, story, square: { url, key, width, height } },
//             layout: [items], checks: { proof, title, retried, retry_reason }, bg: { mode: 'ai' | 'vector', model?, error? }, timing, saved, idea? }
//           Vector templates (api/_lib/flyerTemplates.js) with every letter from the facts; optional calm TEXTLESS Grok Imagine background;
//           one spec renders all three sizes; never the same template as the idea's last 2 (concept history RPCs, SQL 20270101000000, or the client's list).
//        media?: { lineup: [{ name, mode: 'text'|'logo'|'photo', data?: data URI (PNG/JPEG/WebP/SVG) | url?: saved picture, person_id?, save?, named? }],
//                  venue?: { mode, data? | url?, save?, venue_id? }, background?: { data | url, kind: 'photo'|'texture' } }   (round 10, api/_lib/flyerMedia.js)
//        -> adds media: { placed: [{ who, kind, treatment }], saved, kept_on_flyer: [{ who, why }], warnings }; bg.mode 'custom' (own background, no image call) | 'wash'
//           every act shown as a logo / photo is still named (caption, or alt when "logo shows the name"); 413 media_too_large, 400 for other bad files
//   POST /api/admin/ideas?action=people_media admin { ids: [person uuid], venue_id? } -> { available, people: [{ id, name, image_url, logo_url, can_edit }], venue }
//           available: false until supabase/migrations/20270102000000_people_media.sql is applied (repo only)
//   POST /api/admin/ideas?action=publish admin { id, flyer_url?, force? }
//        -> 200 { action: 'drafted' | 'already', event_id, hidden, idea? }   a HIDDEN event made through submit_flyer (admin_publish_event_idea)
//        -> 409 { error: 'match', event_id, event }   an event that looks the same exists; resend with force: true for a separate draft
//        -> 501 not_installed until supabase/migrations/20261231240000_event_idea_publish.sql is applied
// Admin = a signed-in Supabase user for whom he_is_admin() is true. Every database call runs AS THAT USER (the admin_* RPCs re-check
// he_require_admin), so no service role key is needed here. Env (server only): XAI_API_KEY (or GROK_API_KEY), optional GROK_MODEL,
// optional XAI_IMAGE_MODEL (default grok-imagine-image-2.0); the flyer action also needs the R2_* storage env (api/_lib/r2.js).
// No secret is logged or returned.
import sharp from 'sharp'
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, readJson, sendJson } from '../_lib/supabaseAdmin.js'
import { listSignups } from '../_lib/adminSignups.js'
import { computePatterns, localDate, LEAD_DAYS } from '../_lib/eventIdeas.js'
import { generateSeeded, generateBatchWeb, normalizeSeed, horizonFor } from '../_lib/ideaSeed.js'
import { makeGrok, grokKey, grokModel } from '../_lib/grok.js'
import { pickDetailStyle, DETAIL_STYLES } from '../_lib/flyerDetails.js'
import { buildFlyerPrompt, makeImageGen, imageModel, toJpeg, flyerKey, storeFlyer, loadRefImages, refHosts, FlyerError, mergeStyles, flyerWords,
  loadOpenImages, shrinkDataUri, orderImages, glowScore, GLOW_RETRY_LINE, GLOW_LIMITS, PARTY_GLOW_RETRY_LINE, pickVariation, directionKeys, loadRefDetails, buildPartyPrompt, canvasImage,
  readTitle, titleRetryLine } from '../_lib/ideaFlyer.js'
import { pickScheme, paletteLines, paletteDrift, publicScheme } from '../_lib/flyerPalette.js'
import { renderDetails, DETAIL_VARIANTS } from '../_lib/flyerDetails.js'
import { renderOverlay, pickLayout } from '../_lib/flyerOverlay.js'
import { findOpenImages, attribution } from '../_lib/openImages.js'
import { renderConcept, SIZES, placeholderArt, schemeRoles } from '../_lib/flyerTemplates.js'
import { parseMedia, loadMedia, customBackground, MediaError } from '../_lib/flyerMedia.js'
import { uploadKey } from '../../src/lib/mediaKeys.js'
import { normalizeFacts, pitchConcepts, validateConcept, moodTags, avoidFrom, proofCheck, publicConcept, backgroundPrompt } from '../_lib/flyerConcept.js'
import { r2Config, makeR2 } from '../_lib/r2.js'
import { parseStyle, defaultStyle, FORMAT_RATIO, MAX_REF_IMAGES } from '../../src/lib/ideaFlyerStyles.js'

const BUDGET_MS = 54000   // maxDuration 60 s (vercel.json): seed / batch
// The flyer action has maxDuration 120 s (vercel.json; a Vercel preview build accepted it, so the plan allows it). Budget leaves ~15 s margin.
const FLYER_BUDGET_MS = 105000
const IMAGE_CAP_MS = 80000      // hard cap on ONE xAI image call
const PARTY_REFS = 3            // mood-board references sent after the canvas (fewer / smaller images = a faster edit)

export class ApiError extends Error { constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra } }

function ctxFor(deps) {
  const env = deps.env || process.env
  const fetchImpl = deps.fetch || fetch
  const now = deps.now || (() => Date.now())
  return { env, fetch: fetchImpl, now, rand: deps.rand || Math.random, log: deps.log || ((o) => console.log(JSON.stringify({ ideas: true, ...o }))),
    grok: deps.grok || makeGrok({ key: grokKey(env), fetchImpl }), model: grokModel(env), hasKey: !!deps.grok || !!grokKey(env),
    image: deps.image || makeImageGen({ key: grokKey(env), fetchImpl }), imageModel: imageModel(env), hasImageKey: !!deps.image || !!grokKey(env),
    r2: deps.r2 !== undefined ? deps.r2 : (r2Config(env).ok ? makeR2(r2Config(env), fetchImpl) : null) }
}

// PostgREST call as the signed-in user; "validation: ..." / "not_found: ..." messages from the RPCs become 400 / 404.
export function userRpcFor(token, fetchImpl) {
  return async (fn, body = {}) => {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const text = await r.text()
    let json = null; try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
    if (!r.ok) {
      const msg = String(json?.message || json?.error || `HTTP ${r.status}`)
      if (json?.code === 'PGRST202') throw new ApiError(501, 'missing_rpc', `${fn} is not installed`)
      // create-path gates (abuse protection, content rules, creator role) keep their own code and message
      const detail = String(json?.details || '')
      if (/^(he_[a-z_]+|posting_suspended|rules_not_accepted|content_blocked)$/.test(detail)) throw new ApiError(detail === 'he_post_cap' ? 429 : 403, detail, msg.slice(0, 200))
      const pe = /^(publish_event|submit_flyer): (.*)$/s.exec(msg)
      if (pe) throw new ApiError(400, 'validation', pe[2].slice(0, 200))
      if (json?.code === '42501' || /admins only|permission denied/i.test(msg)) throw new ApiError(403, 'forbidden', 'Admins only')
      const m = /^(validation|not_found):\s*(.*)$/s.exec(msg)
      if (m) throw new ApiError(m[1] === 'validation' ? 400 : 404, m[1], m[2])
      throw new ApiError(502, 'db_error', `${fn} failed (${r.status})`)
    }
    return json
  }
}

async function requireAdmin(req, ctx) {
  const token = bearer(req)
  const user = await userFromToken(token, ctx.fetch)
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
  const rpc = userRpcFor(token, ctx.fetch)
  const ok = await rpc('he_is_admin').catch(() => false)
  if (ok !== true) throw new ApiError(403, 'forbidden', 'Admins only')
  return { user, rpc }
}

// Real data for the generator: idea source (2-year flyer styles), every venue / performer (so new ones can be seeded), the board.
export async function loadSource(rpc) {
  const [src, opts, board] = await Promise.all([rpc('admin_event_idea_source', { p_style_years: 2 }), rpc('admin_event_idea_options', {}), rpc('admin_list_event_ideas', { p_status: null, p_limit: 200 })])
  if (!src || !Array.isArray(src.events)) throw new ApiError(502, 'db_error', 'The idea source could not be loaded')
  const people = new Map((src.people || []).map(p => [p.id, p]))
  for (const p of opts?.people || []) people.set(p.id, { ...(people.get(p.id) || {}), id: p.id, name: p.name, type: p.type, aliases: p.aliases || [] })
  const venues = new Map((src.venues || []).map(v => [v.id, v]))
  for (const v of opts?.venues || []) venues.set(v.id, { ...(venues.get(v.id) || {}), id: v.id, name: v.name, city: v.city, aliases: v.aliases || [] })
  const boardTitles = (Array.isArray(board) ? board : []).filter(i => i.status !== 'dismissed').map(i => i.title)
  return { src: { ...src, people: [...people.values()], venues: [...venues.values()] }, boardTitles }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FLYER_STATUS = { validation: 400, not_configured: 503, storage_not_configured: 503, image_auth: 503, rate_limited: 429, image_rejected: 422,
  image_timeout: 504, image_unavailable: 502, image_error: 502, storage_error: 502 }

// Validated flyer request -> { id, style, styleValue, text, format } (throws 400)
export function parseFlyerBody(body) {
  if (!body || typeof body !== 'object') throw new ApiError(400, 'validation', 'Send JSON')
  const id = String(body.id || '').trim()
  if (!UUID.test(id)) throw new ApiError(400, 'validation', 'id must be an idea id')
  const text = body.text == null ? 'party' : String(body.text)
  if (!['party', 'overlay', 'full', 'artwork', 'concept'].includes(text)) throw new ApiError(400, 'validation', "text is 'party', 'overlay', 'full', 'artwork' or 'concept'")
  const format = body.format == null ? 'portrait' : String(body.format)
  if (!Object.hasOwn(FORMAT_RATIO, format)) throw new ApiError(400, 'validation', 'format is portrait, story or square')
  let style = null
  if (body.style != null && body.style !== '') { style = parseStyle(body.style); if (!style) throw new ApiError(400, 'validation', 'unknown style') }
  const note = body.note == null ? '' : String(body.note).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (note.length > 140) throw new ApiError(400, 'validation', 'The tweak note is at most 140 characters')
  if (text === 'concept') {
    const { preview, labels, ...concept } = body.concept && typeof body.concept === 'object' ? body.concept : {}   // the card picture is not needed back
    if (!concept.template || JSON.stringify(concept).length > 6000) throw new ApiError(400, 'validation', 'concept is one of the pitched concepts')
    const nf = normalizeFacts(body.facts || {})
    if (nf.errors.length) throw new ApiError(400, 'validation', nf.errors.join('; '))
    let media = null
    try { media = parseMedia(body.media, nf.facts.lineup) } catch (e) { if (e instanceof MediaError) throw new ApiError(e.code === 'media_too_large' ? 413 : 400, e.code, e.message); throw e }
    return { id: id.toLowerCase(), text, format, facts: nf.facts, concept, art: body.art !== false, media }
  }
  return { id: id.toLowerCase(), style, text, format, note, photos: body.photos === true, palette: body.palette === 'creative' ? 'creative' : 'auto',
    avoid: (Array.isArray(body.avoid) ? body.avoid : []).filter(k => typeof k === 'string' && directionKeys().includes(k)).slice(0, 4) }
}

// Full flyer_styles for the idea's references (admin_idea_flyer_styles, SQL 20261231230000); before that SQL is applied, the
// smaller style subset from admin_event_idea_source (palette, layout, mood, themes) is used instead.
async function refStyle(rpc, ideaId, ref) {
  try {
    const rows = await rpc('admin_idea_flyer_styles', { p_id: ideaId })
    const hit = (Array.isArray(rows) ? rows : []).find(r => String(r.event_id).toLowerCase() === ref.event_id.toLowerCase())
    if (hit) return { ref: ref.event_id, title: ref.title, style: hit.style || {} }
  } catch (e) { if (!(e instanceof ApiError && e.code === 'missing_rpc')) throw e }
  const src = await rpc('admin_event_idea_source', { p_style_years: 2 })
  const s = (src?.styles || []).find(x => String(x.event_id).toLowerCase() === ref.event_id.toLowerCase())
  return { ref: ref.event_id, title: ref.title, style: s || {} }
}

// Style objects for several references at once (one RPC call): [{ ref, title, style }] in the idea's order.
async function refStyles(rpc, ideaId, refs) {
  let rows = null
  try { const r = await rpc('admin_idea_flyer_styles', { p_id: ideaId }); rows = Array.isArray(r) ? r : [] } catch (e) { if (!(e instanceof ApiError && e.code === 'missing_rpc')) throw e }
  let src = null
  return Promise.all(refs.map(async (ref) => {
    const hit = rows?.find(r => String(r.event_id).toLowerCase() === String(ref.event_id).toLowerCase())
    if (hit) return { ref: ref.event_id, title: ref.title, style: hit.style || {} }
    src = src || await rpc('admin_event_idea_source', { p_style_years: 2 })
    const s = (src?.styles || []).find(x => String(x.event_id).toLowerCase() === String(ref.event_id).toLowerCase())
    return { ref: ref.event_id, title: ref.title, style: s || {} }
  }))
}

const label = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 20)

const actions = {
  // GET (or POST) ?action=signups  admin  [&provider=google|email|phone|...&q=search]
  //   -> { total, loaded, truncated, provider_counts: { google, email, ... }, matched, users: [{ id, email, phone, name, providers, primary_provider, created_at, last_sign_in_at, confirmed }], generated_at }
  //   Recent Supabase Auth sign-ups, newest first, read with the server-only service role key (GoTrue admin API). Safe fields only.
  async signups(req, ctx) {
    if (req.method !== 'GET' && req.method !== 'POST') throw new ApiError(405, 'method', 'GET or POST only')
    await requireAdmin(req, ctx)
    const key = ctx.env.SUPABASE_SERVICE_ROLE_KEY
    if (!key) throw new ApiError(503, 'not_configured', 'Sign-ups are not available: the server is missing its Supabase service key.')
    const url = new URL(req.url || '/', 'http://local')
    const param = (k) => String(req.query?.[k] ?? url.searchParams.get(k) ?? '')
    try {
      return await listSignups({ url: SUPABASE_URL, key, fetchImpl: ctx.fetch, provider: param('provider'), q: param('q') })
    } catch (e) {
      if (e?.status) throw new ApiError(502, 'auth_admin_error', 'Could not load users from Supabase Auth (' + e.status + ').')
      throw e
    }
  },
  // GET-ish helper for the concept form: the lineup people's saved photo / logo + the venue logo, and whether this user may overwrite them.
  // POST { ids: [person uuid], venue_id? } -> { available, people: [{ id, name, image_url, logo_url, can_edit }], venue }  (available: false before SQL 20270102000000)
  async people_media(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const { rpc } = await requireAdmin(req, ctx)
    const body = await readJson(req) || {}
    const ids = (Array.isArray(body.ids) ? body.ids : []).filter(x => UUID.test(String(x))).slice(0, 12)
    const venue = UUID.test(String(body.venue_id || '')) ? body.venue_id : null
    try {
      const r = await rpc('admin_people_media', { p_ids: ids, p_venue: venue })
      return { available: true, people: Array.isArray(r?.people) ? r.people : [], venue: r?.venue || null }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'missing_rpc') return { available: false, people: [], venue: null }
      throw e
    }
  },
  async seed(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const deadline = ctx.now() + BUDGET_MS
    const { rpc } = await requireAdmin(req, ctx)
    if (!ctx.hasKey) throw new ApiError(503, 'not_configured', 'XAI_API_KEY is not set on the server')
    const body = await readJson(req)
    if (!body) throw new ApiError(400, 'validation', 'Send JSON')
    const { src, boardTitles } = await loadSource(rpc)
    const today = localDate(new Date(ctx.now()).toISOString())
    const pre = normalizeSeed(body.seed || {}, src, today)
    if (pre.errors.length) throw new ApiError(400, 'validation', pre.errors.join('; '))
    const patterns = computePatterns(src, { today, horizon: horizonFor(pre.lock, today) })
    const out = await generateSeeded({ raw: body.seed || {}, src, patterns, callGrok: ctx.grok, model: ctx.model, leadDays: LEAD_DAYS, avoidTitles: boardTitles, deadline, now: ctx.now })
    if (!out.ok) throw new ApiError(out.error === 'validation' ? 400 : 422, out.error, out.message, { rejected: (out.rejected || []).slice(0, 6) })
    const idea = out.idea
    const tl = label(body.test_label)
    if (tl) { idea.title = `${tl} · ${idea.title}`.slice(0, 140); idea.inputs.test = true }
    const id = await rpc('admin_insert_event_idea', { p_idea: idea, p_batch: tl ? 'seed-test' : 'seed', p_model: ctx.model })
    ctx.log({ action: 'seed', id, attempts: out.attempts, warnings: out.warnings.length, locked: idea.inputs.locked })
    return { id, idea: await findIdea(rpc, id), warnings: out.warnings, locked: idea.inputs.locked || [], from_description: out.from_description || [] }
  },

  async batch(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const deadline = ctx.now() + BUDGET_MS
    const { rpc } = await requireAdmin(req, ctx)
    if (!ctx.hasKey) throw new ApiError(503, 'not_configured', 'XAI_API_KEY is not set on the server')
    const body = (await readJson(req)) || {}
    const count = Math.min(4, Math.max(1, Number.parseInt(body.count, 10) || 3))
    const { src, boardTitles } = await loadSource(rpc)
    const today = localDate(new Date(ctx.now()).toISOString())
    const patterns = computePatterns(src, { today })
    const out = await generateBatchWeb({ src, patterns, callGrok: ctx.grok, count, model: ctx.model, leadDays: LEAD_DAYS, avoidTitles: boardTitles, deadline, now: ctx.now })
    if (!out.accepted.length) throw new ApiError(422, 'no_idea', 'Grok could not build ideas that pass the checks this time. Try again.', { rejected: out.rejected.slice(0, 6) })
    const ids = []
    for (const idea of out.accepted) ids.push(await rpc('admin_insert_event_idea', { p_idea: idea, p_batch: `web-${today}`, p_model: ctx.model }))
    ctx.log({ action: 'batch', count, accepted: ids.length, topped_up: out.toppedUp })
    return { ids, accepted: ids.length, topped_up: out.toppedUp, rejected: out.rejected.slice(0, 8).map(r => ({ title: r.title, problems: r.problems })) }
  },

  async concepts(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const start = ctx.now()
    const { rpc } = await requireAdmin(req, ctx)
    const body = await readJson(req)
    const id = String(body?.id || '').trim().toLowerCase()
    if (!UUID.test(id)) throw new ApiError(400, 'validation', 'id must be an idea id')
    const nf = normalizeFacts(body?.facts || {})
    if (nf.errors.length) throw new ApiError(400, 'validation', nf.errors.join('; '))
    const idea = await findIdea(rpc, id)
    if (!idea) throw new ApiError(404, 'not_found', 'Idea not found')
    const history = await conceptHistory(rpc, id)
    const avoid = avoidFrom(history || [], Array.isArray(body?.avoid) ? body.avoid.slice(0, 4) : [])
    const r = await pitchConcepts({ facts: nf.facts, idea, avoid, callGrok: ctx.hasKey ? ctx.grok : null, model: ctx.model, seed: Math.floor(ctx.rand() * 1e9), timeoutMs: 30000 })
    const tPitch = ctx.now() - start
    // small previews (nothing stored) so the admin picks from pictures, not descriptions: the art frame over a soft palette wash when the
    // concept will get Imagine art (the real art is only made for the picked concept), else the vector template
    const artOn = body?.art !== false && ctx.hasImageKey
    const concepts = await Promise.all(r.concepts.map(async (c) => {
      let preview = null
      try { const out = await renderConcept(c, nf.facts, 'portrait', { quality: 70, bgImage: artOn && c.bg.ai ? await placeholderArt(c) : null }); preview = `data:image/jpeg;base64,${(await sharp(out.buf).resize({ width: 300 }).jpeg({ quality: 70 }).toBuffer()).toString('base64')}` } catch { /* card without a picture */ }
      return { ...publicConcept(c), preview }
    }))
    ctx.log({ action: 'concepts', id, source: r.source, error: r.error || null, templates: concepts.map(c => c.template).join(','), mediums: concepts.map(c => c.medium).join(','), avoided: avoid.templates.join(','), history: history ? 'server' : 'client', ms: ctx.now() - start })
    return { id, concepts, source: r.source, tags: r.tags, history: history ? 'server' : 'client', avoided: avoid.templates, ...(r.error ? { grok_error: r.error.replace(/^\w+:\s*/, '').slice(0, 120) } : {}), timing: { pitch_ms: tPitch, total_ms: ctx.now() - start } }
  },

  async flyer(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const start = ctx.now(), deadline = start + FLYER_BUDGET_MS
    const { user, rpc } = await requireAdmin(req, ctx)
    const q = parseFlyerBody(await readJson(req))
    if (q.text === 'concept') return conceptFlyer(ctx, { user, rpc, q, start, deadline })
    if (!ctx.hasImageKey) throw new ApiError(503, 'not_configured', 'XAI_API_KEY is not set on the server')
    if (!ctx.r2) throw new ApiError(503, 'storage_not_configured', 'R2 storage is not configured on the server (R2_* env)')
    const idea = await findIdea(rpc, q.id)
    if (!idea) throw new ApiError(404, 'not_found', 'Idea not found')
    const styleValue = q.style ? (q.style.all ? 'refs:all' : q.style.ref ? `ref:${q.style.ref}` : `preset:${q.style.preset}`) : defaultStyle(idea)
    const chosen = parseStyle(styleValue)
    const allRefs = (idea.style_refs || []).filter(r => r?.event_id)
    let style, refList = []
    const party0 = q.text === 'party'
    if (chosen.all) {
      if (!allRefs.length) throw new ApiError(400, 'validation', 'This idea has no style references. Pick a preset.')
      refList = allRefs.slice(0, party0 ? PARTY_REFS : MAX_REF_IMAGES)
      style = { refs: await refStyles(rpc, idea.id, refList) }
    } else if (chosen.ref) {
      const ref = allRefs.find(r => String(r.event_id).toLowerCase() === chosen.ref)
      if (!ref) throw new ApiError(400, 'validation', 'That style reference is not on this idea')
      refList = [ref]
      style = await refStyle(rpc, idea.id, ref)
    } else style = { preset: chosen.preset }
    const merged = style.preset ? {} : mergeStyles((style.refs || [style]).map(r => r.style))
    const layout = pickLayout(merged.layouts)
    const party = q.text === 'party'
    const run = (idea.flyers || []).length                 // Regenerate count -> a different variation every time
    const variation = party ? pickVariation(idea, style, run, { creative: q.palette === 'creative', avoid: q.avoid, rand: ctx.rand }) : null
    // ONE colour scheme per generation, chosen before prompting; the prompt, the details overlay and the UI swatches all use it.
    const detailStyle = party ? pickDetailStyle(variation.direction.key, ctx.rand) : null
    const scheme = variation?.scheme || pickScheme(idea, style, { run, creative: q.palette === 'creative' })
    // In parallel: the references' own pictures and, only when an admin turns it on, 1-2 related openly licensed photos (Openverse).
    // No public posters any more: the user wants only our own flyers as inputs.
    const [loaded, open, refDet] = await Promise.all([
      refList.length ? loadRefImages(refList, { fetchImpl: ctx.fetch, allowHosts: refHosts(ctx.env) }) : { images: [], failed: [] },
      q.photos ? findOpenImages(idea, { fetchImpl: ctx.fetch, photos: 2, posters: 0, seed: `${idea.id}:${run}` })
        .then(async (f) => ({ photos: await loadOpenImages(f.photos, { fetchImpl: ctx.fetch }) }))
        .catch(() => ({ photos: [] })) : { photos: [] },
      party && refList.length ? loadRefDetails(refList, { fetchImpl: ctx.fetch }).catch(() => new Map()) : new Map(),
    ])
    let refUris = await Promise.all(loaded.images.map(i => shrinkDataUri(i.dataUri, party ? 384 : 512)))
    // Rotate which reference leads, so no single flyer dominates every run.
    // What each reference's own text says (title vs lineup / venue / date), in the same order as the images that are sent.
    const typoOf = (id) => (style.refs || [style]).find(r => String(r.ref).toLowerCase() === String(id).toLowerCase())?.style?.typography
    let refMeta = loaded.images.map(i => ({ ...(refDet.get(i.event_id) || { title: i.title }), title: refDet.get(i.event_id)?.title || i.title, typography: typoOf(i.event_id) }))
    if (refUris.length > 1) { const k = run % refUris.length; refUris = [...refUris.slice(k), ...refUris.slice(0, k)]; refMeta = [...refMeta.slice(k), ...refMeta.slice(0, k)] }
    // The references' own glow level: the glow check only objects to MORE glow than our flyers already have.
    const refGlow = (await Promise.all(refUris.map(u => glowScore(Buffer.from(u.split(',')[1], 'base64')).catch(() => null)))).filter(Boolean)
    const glowLimit = { neon: Math.max(GLOW_LIMITS.neon, ...refGlow.map(g => g.neon + 0.03)), peaks: Math.max(GLOW_LIMITS.peaks, ...refGlow.map(g => g.peaks + 0.03)) }
    const isGlowy = (g) => g.neon >= glowLimit.neon || g.peaks >= glowLimit.peaks
    let order, counts, canvas = null
    if (party) {
      // Composition: /v1/images/edits edits image 1. A blank dark canvas goes first, so the model paints a NEW flyer and the
      // references (2-5) only steer the look.
      canvas = refUris.length || open.photos.length ? await canvasImage(q.format, variation.lead) : null
      const o = orderImages({ photos: open.photos.map(p => p.dataUri), refs: refUris, posters: [] }, Math.min(PARTY_REFS, MAX_REF_IMAGES - (canvas ? 1 : 0)))
      order = { images: canvas ? [canvas, ...o.images] : o.images, counts: o.counts }
    } else order = orderImages({ photos: open.photos.map(p => p.dataUri), refs: refUris, posters: [] })
    counts = { ...order.counts, photoTopics: [...new Set(open.photos.slice(0, order.counts.photos).map(p => p.query))] }
    const usedPhotos = open.photos.slice(0, order.counts.photos)
    const sources = usedPhotos.map(p => attribution(p, 'photo'))
    const refs = { mode: order.images.length ? 'images' : 'text', sent: order.counts.refs, total: refList.length, photos: order.counts.photos, posters: 0,
      ...(canvas ? { canvas: true } : {}), ...(loaded.failed.length ? { failed: loaded.failed.length } : {}) }
    const build = (imgs, extra) => {
      const b = party
        ? buildPartyPrompt(idea, style, { format: q.format, variation, refs: imgs ? counts.refs + counts.photos : 0, canvas: imgs && !!canvas, note: q.note, refInfo: imgs ? [...open.photos.slice(0, counts.photos).map(() => ({ photo: true })), ...refMeta.slice(0, counts.refs)] : [] })
        : (() => { const b0 = buildFlyerPrompt(idea, style, { text: q.text, format: q.format, images: imgs ? counts : 0, note: q.note, layout }); return { ...b0, prompt: `${b0.prompt}\n\n${paletteLines(scheme).join('\n')}` } })()
      return extra ? { ...b, prompt: `${b.prompt}\n${extra}` } : b
    }
    const timeLeft = () => Math.max(5000, Math.min(IMAGE_CAP_MS, deadline - ctx.now() - 15000))
    let built = build(true)
    const t0 = ctx.now()
    let images = order.images
    const gen = async (extra) => {
      built = build(images.length > 0, extra)
      try {
        return await ctx.image({ prompt: built.prompt, aspect_ratio: built.aspect_ratio, model: ctx.imageModel, images, timeoutMs: timeLeft() })
      } catch (e) {
        // The image-edit call was refused as a bad request (a 4xx other than auth / rate limit / moderation): make the flyer from the merged
        // style notes alone instead of failing, and say so.
        if (!(images.length && e instanceof FlyerError && e.code === 'image_error' && /^Image API 4\d\d/.test(e.message))) throw e
        images = []; built = build(false, extra)
        refs.mode = 'text'; refs.fallback = String(e.message).slice(0, 160); sources.length = 0; delete refs.canvas
        ctx.log({ action: 'flyer', id: idea.id, refs_fallback: refs.fallback })
        return ctx.image({ prompt: built.prompt, aspect_ratio: built.aspect_ratio, model: ctx.imageModel, images: [], timeoutMs: timeLeft() })
      }
    }
    const tSetup = ctx.now() - start
    let art = await toJpeg((await gen(null)).buf)
    const tImage = ctx.now() - start - tSetup
    const lettered = party || q.text === 'full'
    // Details overlay for a given art (real fonts, the scheme's colours). Never throws: if lettering fails the art is kept and the UI says so.
    const finish = async (a) => {
      if (!(q.text === 'overlay' || party)) return { jpg: a.jpg, width: a.width, height: a.height, overlay: null }
      try {
        if (party) {
          const w = flyerWords(idea)
          const o = await renderDetails(a.jpg, { date: w.date, venue: w.venue, lineup: w.lineup }, { palette: merged.palette, variant: DETAIL_VARIANTS[run % DETAIL_VARIANTS.length], seed: run + 1, scheme, detail: detailStyle })
          return { jpg: o.jpg, width: o.width, height: o.height, overlay: { details: o.variant, style: o.detail, colors: o.colors } }
        }
        const o = await renderOverlay(a.jpg, flyerWords(idea), { palette: scheme.colors.filter(c => /background|support|accent/.test(c.role)).map(c => c.hex), typography: merged.typography, layouts: merged.layouts }, { layout })
        return { jpg: o.jpg, width: o.width, height: o.height, overlay: { layout: o.layout, type: o.type, fonts: o.fonts } }
      } catch (e) {
        const msg = String(e?.message || e).slice(0, 160)
        ctx.log({ action: 'flyer', id: idea.id, overlay_error: msg })
        return { jpg: a.jpg, width: a.width, height: a.height, overlay: { error: msg } }
      }
    }
    // The checks (title read-back, glow, palette drift) and the details overlay run IN PARALLEL on the first art.
    const checkDrift = async (jpg) => { const d = await paletteDrift(jpg, scheme).catch(() => null); return d || { off: 0, vivid: 0, drifted: false } }
    const readBack = async (jpg) => {
      const t = Math.min(8000, deadline - ctx.now() - 20000)   // skipped when time is short
      return lettered && ctx.hasKey && t >= 3000 ? readTitle(ctx.grok, { jpg, model: ctx.model, expected: idea.title, timeoutMs: t }) : null
    }
    let fin = finish(art)
    let [title, glow, drift] = await Promise.all([readBack(art.jpg), glowScore(art.jpg), checkDrift(art.jpg)])
    glow = { ...glow, glowy: isGlowy(glow) }
    // At most ONE retry in total, and only when more than 45% of the budget is still left. Drift is a warning only (no retry).
    let retried = false, retryReason = null
    const roomForRetry = () => deadline - ctx.now() > FLYER_BUDGET_MS * 0.45
    const reason = title && !title.ok ? 'title' : glow.glowy ? 'glow' : null
    if (reason && roomForRetry()) {
      retried = true; retryReason = reason
      try {
        const extra = reason === 'title' ? titleRetryLine(idea.title, title.read) : (party ? PARTY_GLOW_RETRY_LINE : GLOW_RETRY_LINE)
        const again = await toJpeg((await gen(extra)).buf)
        const [g2, t2] = await Promise.all([glowScore(again.jpg), readBack(again.jpg)])
        const gl2 = { ...g2, glowy: isGlowy(g2) }
        const better = reason === 'title' ? (!t2 || t2.ok) : !(gl2.glowy && g2.neon + g2.peaks >= glow.neon + glow.peaks)
        if (better && !(reason === 'glow' && t2 && !t2.ok && title?.ok)) { art = again; glow = gl2; if (t2 || reason === 'title') title = t2; drift = await checkDrift(art.jpg); fin = finish(art) }
      } catch (e) {
        // The retry is a bonus: if it fails or times out, keep the first picture (never lose a good first result).
        ctx.log({ action: 'flyer', id: idea.id, retry_failed: String(e?.message || e).slice(0, 120) })
      }
    }
    const { jpg, width, height, overlay } = await fin
    const key = flyerKey({ userId: user.id, title: idea.title, now: ctx.now() })
    const url = await storeFlyer(ctx.r2, key, jpg)
    const meta = { key, style: styleValue, text: q.text, format: q.format, model: ctx.imageModel, width, height }
    let saved = false, updated = null
    try { updated = await rpc('admin_set_idea_flyer', { p_id: idea.id, p_url: url, p_meta: meta }); saved = true } catch (e) {
      if (!(e instanceof ApiError && e.code === 'missing_rpc')) ctx.log({ action: 'flyer', id: idea.id, save_error: String(e?.message || e).slice(0, 200) })
    }
    ctx.log({ action: 'flyer', id: idea.id, style: styleValue, text: q.text, format: q.format, refs: refs.mode, refs_sent: refs.sent, photos: refs.photos,
      treatment: variation?.treatment, direction: variation?.direction.key, details: detailStyle, ref_labels: refMeta.length, palette: scheme.pair || scheme.name, palette_off: drift.off, glow: glow.neon + '/' + glow.peaks, title_ok: title ? title.ok : null, retried: retryReason, note: !!q.note, bytes: jpg.byteLength, ms: ctx.now() - t0, setup_ms: tSetup, image_ms: tImage, total_ms: ctx.now() - start, saved })
    return { id: idea.id, url, ...meta, prompt: built.prompt, refs, sources, overlay, palette: publicScheme(scheme),
      ...(variation ? { direction: { key: variation.direction.key, label: variation.direction.label }, details_style: { key: detailStyle, label: DETAIL_STYLES[detailStyle] }, variation: { run, direction: variation.direction.key, treatment: variation.treatment, focal: variation.focal, camera: variation.camera, zone: variation.zone, lead: variation.lead } } : {}),
      checks: { glow: { neon: glow.neon, peaks: glow.peaks }, glowy: glow.glowy, title: title ? { read: title.read, ok: title.ok } : null, palette_off: drift.off, retried, retry_reason: retryReason },
      timing: { setup_ms: tSetup, image_ms: tImage, total_ms: ctx.now() - start, budget_ms: FLYER_BUDGET_MS },
      saved, ...(updated ? { idea: updated } : {}) }
  },

  // Idea + its flyer -> a hidden draft event through the normal create path (submit_flyer), all inside admin_publish_event_idea.
  async publish(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const { rpc } = await requireAdmin(req, ctx)
    const q = parsePublishBody(await readJson(req))
    let r
    try {
      r = await rpc('admin_publish_event_idea', { p_id: q.id, p_flyer_url: q.flyer_url, p_force: q.force })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'missing_rpc') throw new ApiError(501, 'not_installed', 'Publish needs its database step, which is not applied yet.')
      throw e
    }
    const action = String(r?.action || '')
    ctx.log({ action: 'publish', id: q.id, result: action, force: q.force, event_id: r?.event_id || null })
    if (action === 'drafted' || action === 'already') return { action, event_id: r.event_id, hidden: true, ...(r.idea ? { idea: r.idea } : {}), message: r.message }
    if (action === 'match') throw new ApiError(409, 'match', r.message || 'An event that looks the same is already posted.', { event_id: r.event_id, event: r.event || null })
    throw new ApiError(409, action || 'not_created', r?.message || 'The event was not created.', { event_id: r?.event_id || null })
  },
}

export function parsePublishBody(body) {
  if (!body || typeof body !== 'object') throw new ApiError(400, 'validation', 'Send JSON')
  const id = String(body.id || '').trim()
  if (!UUID.test(id)) throw new ApiError(400, 'validation', 'id must be an idea id')
  let flyer = body.flyer_url == null || body.flyer_url === '' ? null : String(body.flyer_url).trim()
  if (flyer && (!/^https:\/\/[A-Za-z0-9.-]+\//.test(flyer) || flyer.length > 600)) throw new ApiError(400, 'validation', 'flyer_url must be an https URL')
  if (body.force != null && typeof body.force !== 'boolean') throw new ApiError(400, 'validation', 'force is true or false')
  return { id: id.toLowerCase(), flyer_url: flyer, force: body.force === true }
}

// Concept history (SQL 20270101000000_idea_concept_history.sql). Before that SQL is applied the RPCs are missing and the client's own
// list (localStorage, sent as avoid) is used instead, so merging the code first is safe.
async function conceptHistory(rpc, id) {
  try { const h = await rpc('admin_idea_concept_history', { p_id: id }); return Array.isArray(h) ? h : [] } catch (e) {
    if (e instanceof ApiError && (e.code === 'missing_rpc' || e.status === 404)) return null
    throw e
  }
}
const CONCEPT_ASPECT = { portrait: '4:5', story: '9:16', square: '1:1' }

// text: 'concept' flyer: validated spec + facts -> optional textless Imagine background -> vector templates in all 3 sizes -> proof -> R2.
async function conceptFlyer(ctx, { user, rpc, q, start, deadline }) {
  if (!ctx.r2) throw new ApiError(503, 'storage_not_configured', 'R2 storage is not configured on the server (R2_* env)')
  const idea = await findIdea(rpc, q.id)
  if (!idea) throw new ApiError(404, 'not_found', 'Idea not found')
  const facts = q.facts
  let concept = validateConcept(q.concept, { facts, idea, tags: moodTags(facts, idea), seed: Number(q.concept.seed) || 1 })
  if (!concept) throw new ApiError(400, 'validation', 'That concept does not fit this title (pitch new concepts)')
  // 0. entertainer / venue media (round 10): uploads + saved pictures, logos prepped; a picture that fails falls back to the text name
  const media = q.media ? await loadMedia(q.media, { fetchImpl: ctx.fetch, allowHosts: refHosts(ctx.env) }) : null
  const A = schemeRoles(concept.palette.a), B = schemeRoles(concept.palette.b), grade = { dark: A.deep, light: A.paper, accent: B.accent }
  const bgFor = async (fmt, img) => {      // the admin's own photo / texture is re-graded per size; AI art is shared
    if (media?.background) { const [w, h] = fmt === 'story' ? [1080, 1920] : fmt === 'square' ? [1080, 1080] : [1080, 1350]; return customBackground(media.background.png, { w, h, medium: concept.medium, palette: grade, seed: concept.seed || 7 }) }
    return img
  }
  // 1. optional calm, TEXTLESS background (Grok Imagine /generations, no references); vector motif when off, slow or failing.
  //    A custom background replaces Grok entirely (no image call). Media without any art uses the palette wash so the art frame (and its slots) still exists.
  let bgImage = null; const bg = { mode: 'vector' }
  const tBg0 = ctx.now()
  if (media?.background) { bgImage = await bgFor(q.format); bg.mode = 'custom'; bg.medium = concept.medium || null; bg.kind = media.background.kind }
  else if (concept.bg.ai && q.art && ctx.hasImageKey && deadline - ctx.now() > 60000) {
    try {
      const out = await ctx.image({ prompt: backgroundPrompt(concept, facts), aspect_ratio: CONCEPT_ASPECT[q.format], model: ctx.imageModel, images: [], timeoutMs: Math.min(IMAGE_CAP_MS, 45000, deadline - ctx.now() - 40000) })
      const jpg = await sharp(out.buf, { failOn: 'none' }).resize({ width: 1080, height: 1920, fit: 'inside' }).jpeg({ quality: 82 }).toBuffer()
      bgImage = `data:image/jpeg;base64,${jpg.toString('base64')}`; bg.mode = 'ai'; bg.model = ctx.imageModel; bg.medium = concept.medium || null
    } catch (e) { bg.error = String(e?.code || e?.message || e).replace(/Bearer\s+\S+/g, 'Bearer ***').slice(0, 80) }
  }
  if (!bgImage && media?.any) { bgImage = await placeholderArt(concept); bg.mode = 'wash' }
  const tBg = ctx.now() - tBg0
  const noArt = media?.any ? bgImage : null      // the read-back retry may drop AI art, but never the frame the media sits in
  // 2. render + deterministic proof (fit, contrast, tokens); a failing proof tries safer variants (house fonts / plain extrude / no art)
  const attempt = async (spec, img) => { const r = await renderConcept(spec, facts, q.format, { bgImage: img, media }); return { r, spec, img, proof: proofCheck(r.items, facts, spec, r.width, r.height, { requireNames: !!media?.any }) } }
  let cur = await attempt(concept, bgImage)
  let retried = false, retryReason = null
  if (cur.proof.missing?.length) throw new ApiError(500, 'proof_failed', `${cur.proof.missing.map(m => m.name).join(', ')} would not be named on the flyer; nothing was saved.`)
  if (cur.proof.tokens.length) { ctx.log({ action: 'flyer', id: idea.id, concept_tokens: cur.proof.tokens.slice(0, 3) }); throw new ApiError(500, 'proof_failed', 'A printed word did not come from the facts; nothing was saved.') }
  if (!cur.proof.ok) {
    retried = true; retryReason = 'proof'
    for (const alt of [{ ...concept, fonts: 'poster' }, { ...concept, fonts: 'poster', effect: 'extrude' }]) { const a = await attempt(alt, bgImage); if (a.proof.ok) { cur = a; break } }
  }
  // 3. optional vision read-back of the title (Grok), at most one retry: without the AI background
  let title = null
  const visionMs = Math.min(9000, deadline - ctx.now() - 25000)
  if (ctx.hasKey && visionMs >= 3000) {
    title = await readTitle(ctx.grok, { jpg: cur.r.buf, model: ctx.model, expected: facts.title, timeoutMs: visionMs })
    if (title && !title.ok && cur.img && cur.img !== noArt && !retried) {
      retried = true; retryReason = 'title'
      const fallback = media?.any ? await placeholderArt(concept) : null
      const a = await attempt(cur.spec, fallback)
      if (a.proof.ok) { cur = a; bg.mode = fallback ? 'wash' : 'vector'; bg.dropped = 'title read-back' }
    }
  }
  concept = cur.spec
  // 4. all three sizes from the same spec (and background), stored in R2; the requested size becomes the idea's flyer
  const variants = {}
  const tStore0 = ctx.now()
  for (const fmt of Object.keys(SIZES)) {
    const r = fmt === q.format ? cur.r : await renderConcept(concept, facts, fmt, { bgImage: bg.mode === 'custom' ? await bgFor(fmt) : cur.img, media })
    const key = flyerKey({ userId: user.id, title: `${facts.title}${fmt === q.format ? '' : '-' + fmt}`, now: ctx.now() })
    variants[fmt] = { url: await storeFlyer(ctx.r2, key, r.buf), key, width: r.width, height: r.height }
  }
  const main = variants[q.format]
  // 5. save uploads back to the person / venue for next time (only when asked; the RPC decides who may: the entertainer, their manager, an admin)
  const mediaOut = media ? await saveMediaBack(ctx, rpc, user, idea, media) : null
  const meta = { key: main.key, style: `concept:${concept.template}`, text: 'concept', format: q.format, model: bg.mode === 'ai' ? ctx.imageModel : 'vector', width: main.width, height: main.height }
  let saved = false, updated = null
  try { updated = await rpc('admin_set_idea_flyer', { p_id: idea.id, p_url: main.url, p_meta: meta }); saved = true } catch (e) {
    if (!(e instanceof ApiError && e.code === 'missing_rpc')) ctx.log({ action: 'flyer', id: idea.id, save_error: String(e?.message || e).slice(0, 200) })
  }
  let history = 'client'
  try { await rpc('admin_note_idea_concept', { p_id: idea.id, p_entry: { template: concept.template, name: concept.name, effect: concept.effect, palette: concept.palette_key || 'custom', medium: concept.medium || null } }); history = 'server' } catch (e) {
    if (!(e instanceof ApiError && (e.code === 'missing_rpc' || e.status === 404))) ctx.log({ action: 'flyer', id: idea.id, history_error: String(e?.message || e).slice(0, 120) })
  }
  const total = ctx.now() - start
  ctx.log({ action: 'flyer', id: idea.id, text: 'concept', template: concept.template, effect: concept.effect, fonts: concept.fonts, palette: concept.palette_key, format: q.format, bg: bg.mode, bg_error: bg.error || null, proof_ok: cur.proof.ok, title_ok: title ? title.ok : null, retried: retryReason, render_ms: cur.r.ms, bg_ms: tBg, store_ms: ctx.now() - tStore0, total_ms: total, saved, history })
  return { id: idea.id, url: main.url, ...meta, concept: publicConcept(concept), variants, layout: cur.r.items.map(({ id, field, text, font, size, bbox, fill, anim, media: m, alt }) => ({ id, field, text, font, size, bbox, fill, anim, ...(m ? { media: m, alt } : {}) })),
    ...(media ? { media: { placed: cur.r.media, saved: mediaOut.saved, kept_on_flyer: mediaOut.kept, warnings: [...media.warnings, ...mediaOut.warnings] } } : {}),
    checks: { proof: { ok: cur.proof.ok, fit: cur.proof.fit.length, contrast: cur.proof.contrast.length }, title: title ? { read: title.read, ok: title.ok } : null, retried, retry_reason: retryReason },
    bg, history, timing: { bg_ms: tBg, render_ms: cur.r.ms, total_ms: total, budget_ms: FLYER_BUDGET_MS }, saved, ...(updated ? { idea: updated } : {}) }
}

// Uploads the admin asked to keep ("save to profile for next time"): stored once in R2 as the cleaned PNG (SVGs are never stored
// raw), then set_person_media / set_venue_logo (SQL 20270102000000) decides: the entertainer themself, a person_managers row, or
// an admin may overwrite; anyone else's upload stays on this flyer only. Before that SQL is applied nothing is saved back.
async function saveMediaBack(ctx, rpc, user, idea, media) {
  const saved = [], kept = [], warnings = []
  const jobs = media.lineup.map(m => ({ m, who: m.name, kind: m.mode, target: m.person_id ? { fn: 'set_person_media', args: { p_person: m.person_id, p_kind: m.mode } } : null }))
  if (media.venue && media.venue.mode === 'logo') jobs.push({ m: media.venue, who: 'venue', kind: 'logo', target: (media.venue.venue_id || idea.venue_id) ? { fn: 'set_venue_logo', args: { p_venue: media.venue.venue_id || idea.venue_id } } : null })
  for (const { m, who, kind, target } of jobs) {
    if (!m?.save || !m.png || m.mode === 'text') continue
    if (!target) { kept.push({ who, why: 'not linked to a saved profile' }); continue }
    try {
      const slug = String(who).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'media'
      const key = uploadKey({ userId: user.id, name: `${kind === 'logo' ? 'logo' : 'photo'}-${slug}.png`, contentType: 'image/png', now: ctx.now() })
      const png = kind === 'logo' ? m.logo.png : m.png
      await ctx.r2.put(key, png, { contentType: 'image/png', length: png.byteLength })
      await rpc(target.fn, { ...target.args, p_url: ctx.r2.publicUrl(key) })
      saved.push({ who, kind })
    } catch (e) {
      const why = e instanceof ApiError && e.code === 'missing_rpc' ? 'saving needs SQL 20270102000000 (not applied yet)' : (e instanceof ApiError && e.code === 'forbidden') ? 'only the entertainer, their manager or an admin can change it' : 'could not be saved'
      kept.push({ who, why }); if (why === 'could not be saved') warnings.push(`${who}: the picture was used on this flyer but not saved for next time`)
    }
  }
  return { saved, kept, warnings }
}

async function findIdea(rpc, id) {
  const list = await rpc('admin_list_event_ideas', { p_status: 'all', p_limit: 200 }).catch(() => [])
  return (Array.isArray(list) ? list : []).find(i => i.id === id) || null
}

export default async function handler(req, res, deps = {}) {
  const url = new URL(req.url || '/', 'http://local')
  const action = String(req.query?.action || url.searchParams.get('action') || '')
  const fn = Object.hasOwn(actions, action) ? actions[action] : null
  if (!fn) return sendJson(res, 404, { error: 'not_found', message: 'unknown action' })
  const ctx = ctxFor(deps)
  try {
    return sendJson(res, 200, await fn(req, ctx))
  } catch (e) {
    if (e instanceof ApiError) return sendJson(res, e.status, { error: e.code, message: e.message, ...(e.extra || {}) })
    if (e instanceof FlyerError) {
      const status = FLYER_STATUS[e.code] || 502
      if (status >= 500) ctx.log({ action, error: e.code, message: String(e.message).slice(0, 200) })
      return sendJson(res, status, { error: e.code, message: String(e.message).replace(/Bearer\s+\S+/g, 'Bearer ***').replace(/\bxai-[A-Za-z0-9]{8,}/g, 'xai-***').slice(0, 400), ...(e.extra || {}) })
    }
    if (e?.code === 'grok_unavailable' || e?.code === 'grok_error') return sendJson(res, 502, { error: e.code, message: e.message.replace(/Bearer\s+\S+/g, 'Bearer ***').slice(0, 200) })
    if (/admins only|42501/i.test(String(e?.message))) return sendJson(res, 403, { error: 'forbidden', message: 'Admins only' })
    ctx.log({ action, error: String(e?.message || e).slice(0, 300) })
    return sendJson(res, 500, { error: 'server_error', message: `Something went wrong on the server: ${String(e?.message || e).replace(/Bearer\s+\S+/g, 'Bearer ***').replace(/\bxai-[A-Za-z0-9]{8,}/g, 'xai-***').slice(0, 160)}` })
  }
}
