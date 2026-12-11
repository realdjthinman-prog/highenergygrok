// Admin event ideas: ONE Vercel function for every idea action (Hobby allows 12 functions; later the flyer and publish actions
// of event generation join this file as more `action`s instead of new functions).
//   POST /api/admin/ideas?action=seed   admin  { seed: { description?, title?, date? | date_from?+date_to? | weekday?, venue_id?, people?, themes? }, test_label? }
//        -> { id, idea, warnings, locked, from_description }   one idea filled in by Grok, saved as status 'new'
//   POST /api/admin/ideas?action=batch  admin  { count: 1-4 } -> { ids, ideas, rejected, topped_up }
//   POST /api/admin/ideas?action=flyer  admin  { id, style?: 'refs:all' (default with 2+ references) | 'ref:<event id>' | 'preset:<key>', text?: 'full' | 'artwork', format?: 'portrait' | 'story' | 'square', note?: short tweak (<= 140) }
//        -> { id, url, key, width, height, style, text, format, model, prompt, refs: { mode, sent, total, failed?, fallback? }, saved, idea? }
//           one proposed flyer (xAI image API -> R2). With references, their pictures are fetched server-side and sent to /v1/images/edits as style references;
//           if that call is refused (HTTP 4xx) the same prompt goes to /v1/images/generations with the merged style notes instead (refs.mode 'text').
//           Calling it again is "Regenerate": every result is kept in the idea's flyers history (last 12, admin_set_idea_flyer) and becomes the current flyer.
//   POST /api/admin/ideas?action=publish admin { id, flyer_url?, force? }
//        -> 200 { action: 'drafted' | 'already', event_id, hidden, idea? }   a HIDDEN event made through submit_flyer (admin_publish_event_idea)
//        -> 409 { error: 'match', event_id, event }   an event that looks the same exists; resend with force: true for a separate draft
//        -> 501 not_installed until supabase/migrations/20261231240000_event_idea_publish.sql is applied
// Admin = a signed-in Supabase user for whom he_is_admin() is true. Every database call runs AS THAT USER (the admin_* RPCs re-check
// he_require_admin), so no service role key is needed here. Env (server only): XAI_API_KEY (or GROK_API_KEY), optional GROK_MODEL,
// optional XAI_IMAGE_MODEL (default grok-imagine-image-2.0); the flyer action also needs the R2_* storage env (api/_lib/r2.js).
// No secret is logged or returned.
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, readJson, sendJson } from '../_lib/supabaseAdmin.js'
import { computePatterns, localDate, LEAD_DAYS } from '../_lib/eventIdeas.js'
import { generateSeeded, generateBatchWeb, normalizeSeed, horizonFor } from '../_lib/ideaSeed.js'
import { makeGrok, grokKey, grokModel } from '../_lib/grok.js'
import { buildFlyerPrompt, makeImageGen, imageModel, toJpeg, flyerKey, storeFlyer, loadRefImages, refHosts, FlyerError } from '../_lib/ideaFlyer.js'
import { r2Config, makeR2 } from '../_lib/r2.js'
import { parseStyle, defaultStyle, FORMAT_RATIO, MAX_REF_IMAGES } from '../../src/lib/ideaFlyerStyles.js'

const BUDGET_MS = 54000   // maxDuration 60 s (vercel.json)

export class ApiError extends Error { constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra } }

function ctxFor(deps) {
  const env = deps.env || process.env
  const fetchImpl = deps.fetch || fetch
  const now = deps.now || (() => Date.now())
  return { env, fetch: fetchImpl, now, log: deps.log || ((o) => console.log(JSON.stringify({ ideas: true, ...o }))),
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
  const text = body.text == null ? 'full' : String(body.text)
  if (!['full', 'artwork'].includes(text)) throw new ApiError(400, 'validation', "text is 'full' or 'artwork'")
  const format = body.format == null ? 'portrait' : String(body.format)
  if (!Object.hasOwn(FORMAT_RATIO, format)) throw new ApiError(400, 'validation', 'format is portrait, story or square')
  let style = null
  if (body.style != null && body.style !== '') { style = parseStyle(body.style); if (!style) throw new ApiError(400, 'validation', 'unknown style') }
  const note = body.note == null ? '' : String(body.note).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (note.length > 140) throw new ApiError(400, 'validation', 'The tweak note is at most 140 characters')
  return { id: id.toLowerCase(), style, text, format, note }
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

  async flyer(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const { user, rpc } = await requireAdmin(req, ctx)
    const q = parseFlyerBody(await readJson(req))
    if (!ctx.hasImageKey) throw new ApiError(503, 'not_configured', 'XAI_API_KEY is not set on the server')
    if (!ctx.r2) throw new ApiError(503, 'storage_not_configured', 'R2 storage is not configured on the server (R2_* env)')
    const idea = await findIdea(rpc, q.id)
    if (!idea) throw new ApiError(404, 'not_found', 'Idea not found')
    const styleValue = q.style ? (q.style.all ? 'refs:all' : q.style.ref ? `ref:${q.style.ref}` : `preset:${q.style.preset}`) : defaultStyle(idea)
    const chosen = parseStyle(styleValue)
    const allRefs = (idea.style_refs || []).filter(r => r?.event_id)
    let style, refList = []
    if (chosen.all) {
      if (!allRefs.length) throw new ApiError(400, 'validation', 'This idea has no style references. Pick a preset.')
      refList = allRefs.slice(0, MAX_REF_IMAGES)
      style = { refs: await refStyles(rpc, idea.id, refList) }
    } else if (chosen.ref) {
      const ref = allRefs.find(r => String(r.event_id).toLowerCase() === chosen.ref)
      if (!ref) throw new ApiError(400, 'validation', 'That style reference is not on this idea')
      refList = [ref]
      style = await refStyle(rpc, idea.id, ref)
    } else style = { preset: chosen.preset }
    // The references' own pictures go to the image API as style references (xAI image edits); a reference that cannot be fetched is skipped.
    const loaded = refList.length ? await loadRefImages(refList, { fetchImpl: ctx.fetch, allowHosts: refHosts(ctx.env) }) : { images: [], failed: [] }
    const refs = { mode: loaded.images.length ? 'images' : 'text', sent: loaded.images.length, total: refList.length, ...(loaded.failed.length ? { failed: loaded.failed.length } : {}) }
    const build = (n) => buildFlyerPrompt(idea, style, { text: q.text, format: q.format, images: n, note: q.note })
    let built = build(loaded.images.length)
    const t0 = ctx.now()
    let img
    try {
      img = await ctx.image({ prompt: built.prompt, aspect_ratio: built.aspect_ratio, model: ctx.imageModel, images: loaded.images.map(i => i.dataUri) })
    } catch (e) {
      // The image-edit call was refused as a bad request (a 4xx other than auth / rate limit / moderation): make the flyer from the merged
      // style notes alone instead of failing, and say so.
      if (!(loaded.images.length && e instanceof FlyerError && e.code === 'image_error' && /^Image API 4\d\d/.test(e.message))) throw e
      built = build(0)
      refs.mode = 'text'; refs.fallback = String(e.message).slice(0, 160)
      ctx.log({ action: 'flyer', id: idea.id, refs_fallback: refs.fallback })
      img = await ctx.image({ prompt: built.prompt, aspect_ratio: built.aspect_ratio, model: ctx.imageModel, images: [] })
    }
    const { jpg, width, height } = await toJpeg(img.buf)
    const key = flyerKey({ userId: user.id, title: idea.title, now: ctx.now() })
    const url = await storeFlyer(ctx.r2, key, jpg)
    const meta = { key, style: styleValue, text: q.text, format: q.format, model: ctx.imageModel, width, height }
    let saved = false, updated = null
    try { updated = await rpc('admin_set_idea_flyer', { p_id: idea.id, p_url: url, p_meta: meta }); saved = true } catch (e) {
      if (!(e instanceof ApiError && e.code === 'missing_rpc')) ctx.log({ action: 'flyer', id: idea.id, save_error: String(e?.message || e).slice(0, 200) })
    }
    ctx.log({ action: 'flyer', id: idea.id, style: styleValue, text: q.text, format: q.format, refs: refs.mode, refs_sent: refs.sent, note: !!q.note, bytes: jpg.byteLength, ms: ctx.now() - t0, saved })
    return { id: idea.id, url, ...meta, prompt: built.prompt, refs, saved, ...(updated ? { idea: updated } : {}) }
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
