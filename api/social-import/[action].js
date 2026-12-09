// Import events from your Instagram / Facebook: one Vercel function for every /api/social-import/* action (Hobby allows 12
// functions; the actions share one file like /api/social/*). Contract: docs/social-import/CONTRACT.md.
//   POST /api/social-import/connect         creator   {provider: facebook|instagram} -> {url}; sets the CSRF cookie
//   GET  /api/social-import/callback        Meta      ?code&state -> 302 to META_IMPORT_RETURN_PATH?connected=n | ?error=code
//   POST /api/social-import/disconnect      owner     {connection_id} -> revokes what Meta allows, deletes token + unused items
//   POST /api/social-import/sync            owner     {connection_id?} -> sync now (at most once per 2 minutes per connection)
//   POST /api/social-import/draft           creator   {item_id, media_index?, refresh?} -> analyse-flyer on our copy -> draft
//   GET  /api/social-import/status          signed-in feature flag + what is configured (no secrets)
//   GET  /api/social-import/webhook         Meta      hub.challenge verification (META_IMPORT_VERIFY_TOKEN)
//   POST /api/social-import/webhook         Meta      X-Hub-Signature-256 checked; queues + starts a sync of the Page
//   GET  /api/social-import/tick            cron      Authorization: Bearer CRON_SECRET (vercel.json, daily on Hobby)
//   POST /api/social-import/data-deletion   Meta      signed_request -> deletes that user's connections + items, {url, confirmation_code}
//   POST /api/social-import/deauthorize     Meta      signed_request -> same deletion (app removed)
//   GET  /api/social-import/deletion-status ?code=    public HTML status page for a confirmation code
//   POST /api/social-import/share-preview   creator   {items | event_ids, flyer_keys, connection_ids?, caption?} -> default caption,
//                                                     checks, which accounts can post (docs/social-share/CONTRACT.md)
//   POST /api/social-import/share           creator   {connection_ids, items | event_ids, flyer_keys, caption?, idempotency_key?}
//                                                     -> one post per account (IG single / carousel, FB photo / multi-photo)
// "creator" = signed-in Supabase user for whom he_can_create() is true (admin / approved promoter / venue); every RPC re-checks.
// META_IMPORT_ENABLED unset = the feature is dark: connect / sync / draft / tick answer 503 import_disabled, the webhook
// acknowledges and does nothing. Data deletion always works. META_IMPORT_DRY_RUN=1 = no Meta / Grok calls (fake accounts).
// META_SHARE_ENABLED unset = share out is dark (share-* answer 503 share_disabled) and connect asks for the import permissions only.
// META_SHARE_DRY_RUN=1 = share runs every check, renders the images and logs rows marked dry_run, but makes no Graph POST.
import { waitUntil } from '@vercel/functions'
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, readJson, sendJson } from '../_lib/supabaseAdmin.js'
import { redact } from '../_lib/meta.js'
import {
  authorizeUrl, checkSignature, confirmationCode, csrfCookie, fbScopes, igScopes, importEnv, newNonce, openToken, parseSignedRequest, readCookie,
  CSRF_COOKIE, RETURN_TO_PATHS, safeEqual, safeReturnTo, sealToken, signState, verifyState, webhookTargets, withQuery,
} from '../_lib/socialImport.js'
import {
  captionIssue, contentHash, defaultCaption, graphFor, parseShareRequest, prepareImages, publishPost, shareFailure, ShareError,
} from '../_lib/socialShare.js'
import { exchangeFacebook, exchangeInstagram, makeStore, revokeConnection, subscribePage, syncConnection } from '../_lib/socialImportSync.js'
import { SUPABASE_PUBLIC_FLYERS } from '../../src/lib/mediaKeys.js'
import sharp from 'sharp'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BUDGET_MS = 50000
const SYNC_NOW_MIN_MS = 2 * 60 * 1000

export class ApiError extends Error {
  constructor(status, code, message, details = null) { super(message); this.status = status; this.code = code; this.details = details }
}

// PostgREST error -> ApiError. Codes come from error.details (role-gated-create convention).
const STATUS_FOR = { sign_in: 401, he_cannot_create: 403, not_found: 404, validation: 400, already_published: 409, already_linked: 409,
                     not_dismissed: 409, account_taken: 409, not_event_owner: 403,
                     // share out (social_share_begin)
                     connection_not_found: 404, connection_inactive: 409, needs_reconnect: 409, not_shareable: 422, flyer_not_yours: 403,
                     caption_too_long: 400, duplicate_share: 409, share_in_progress: 409, rate_limited: 429 }
export function rpcError(fn, status, body) {
  const code = String(body?.details || '')
  if (STATUS_FOR[code]) return new ApiError(STATUS_FOR[code], code, String(body?.message || code), offendingItem(body?.hint))
  if (status === 401 || body?.code === '42501' || /permission denied/i.test(String(body?.message || ''))) return new ApiError(403, 'forbidden', 'Not allowed')
  return new ApiError(502, 'db_error', `${fn} failed (${status})`)
}

// social_share_begin puts the offending item in the Postgres HINT as JSON: {"event_id": "..."} or {"flyer_key": "..."}.
export function offendingItem(hint) {
  if (typeof hint !== 'string' || !hint.startsWith('{')) return null
  let j = null; try { j = JSON.parse(hint) } catch { return null }
  if (j && typeof j.event_id === 'string' && UUID.test(j.event_id)) return { event_id: j.event_id }
  if (j && typeof j.flyer_key === 'string' && j.flyer_key.length <= 260) return { flyer_key: j.flyer_key }
  return null
}

function makeRpc(key, fetchImpl, asUser = false) {
  return async (fn, body = {}) => {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST', headers: { apikey: asUser ? ANON_KEY : key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const text = await r.text()
    let json = null; try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
    if (!r.ok) throw rpcError(fn, r.status, json)
    return json
  }
}

function ctxFor(deps) {
  const env = deps.env || process.env
  const fetchImpl = deps.fetch || fetch
  const cfg = importEnv(env)
  const log = deps.log || ((o) => console.log(JSON.stringify({ social_import: true, ...o })))
  const svc = deps.svc || (env.SUPABASE_SERVICE_ROLE_KEY ? makeRpc(env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl) : null)
  let store = null
  return { env, cfg, fetch: fetchImpl, log, svc, now: deps.now || (() => Date.now()), waitUntil: deps.waitUntil || waitUntil,
           userFromToken: deps.userFromToken || userFromToken, deps,
           get store() { if (!store) store = makeStore(env, fetchImpl, deps); return store } }
}

const needSvc = (ctx) => { if (!ctx.svc) throw new ApiError(500, 'not_configured', 'SUPABASE_SERVICE_ROLE_KEY is not set'); return ctx.svc }
const needEnabled = (ctx) => { if (!ctx.cfg.enabled) throw new ApiError(503, 'import_disabled', 'Importing from Instagram / Facebook is not switched on yet') }
// connect / callback serve both import and share out
const needConnectable = (ctx) => { if (!ctx.cfg.enabled && !ctx.cfg.shareEnabled) throw new ApiError(503, 'import_disabled', 'Connecting Instagram / Facebook is not switched on yet') }
const needShare = (ctx) => { if (!ctx.cfg.shareEnabled) throw new ApiError(503, 'share_disabled', 'Sharing to Instagram / Facebook is not switched on yet') }
const needConfigured = (ctx) => {
  if (!ctx.cfg.configured) throw new ApiError(503, 'meta_not_configured', `Missing ${ctx.cfg.missing.join(', ')}`)
}
const method = (req, m) => { if (req.method !== m) throw new ApiError(405, 'method', `${m} only`) }

async function requireUser(req, ctx) {
  const token = bearer(req)
  const user = await ctx.userFromToken(token, ctx.fetch).catch(() => null)
  if (!user) throw new ApiError(401, 'sign_in', 'Sign in first')
  return { user, rpc: makeRpc(token, ctx.fetch, true), token }
}
async function requireCreator(req, ctx) {
  const u = await requireUser(req, ctx)
  let ok
  try { ok = await u.rpc('he_can_create', {}) } catch { throw new ApiError(502, 'gate_unavailable', "Posting access can't be checked right now") }
  if (ok !== true) throw new ApiError(403, 'he_cannot_create', 'Only admins and approved promoters or venues can import events. Ask for access from your profile.')
  return u
}

function redirect(res, url, cookie) {
  res.statusCode = 302
  res.setHeader('location', url)
  res.setHeader('cache-control', 'no-store')
  if (cookie) res.setHeader('set-cookie', cookie)
  res.end()
}

async function rawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody
  const chunks = []
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c)
  return Buffer.concat(chunks)
}

async function formBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body
  const raw = typeof req.body === 'string' ? req.body : (await rawBody(req)).toString('utf8')
  return Object.fromEntries(new URLSearchParams(raw))
}

// Sync queued / due connections until the budget runs out.
async function syncDue(ctx, { limit = 5, deadline = ctx.now() + BUDGET_MS, ids = null } = {}) {
  const svc = needSvc(ctx)
  const list = ids || await svc('social_connections_due', { p_limit: limit, p_min_minutes: 25 }) || []
  const results = []
  for (const id of list) {
    if (ctx.now() > deadline - 8000) break
    const conn = await svc('social_connection_token', { p_connection_id: id })
    if (!conn || conn.status !== 'active') continue
    results.push(await syncConnection(conn, { cfg: ctx.cfg, svc, store: ctx.store, fetch: ctx.fetch, log: ctx.log }, { deadline }))
  }
  return results
}

const publicResult = (r) => ({ id: r.id, platform: r.platform, status: r.status, fetched: r.fetched, new: r.new, flyers: r.flyers, skipped: r.skipped,
  more: !!r.more, ...(r.error ? { error: r.error } : {}), ...(r.errors?.length ? { item_errors: r.errors.length } : {}) })

// Our copy of an item image: only the owner's u/<id>/ key on our R2 public host or the Supabase flyers bucket.
export function ownMediaUrl(m, ownerId, env) {
  const key = String(m?.key || '')
  if (!key.startsWith(`u/${String(ownerId).toLowerCase()}/`) || key.includes('..')) return null
  const base = String(env.R2_PUBLIC_BASE || '').replace(/\/+$/, '')
  const url = String(m?.url || '')
  if ((base && url === `${base}/${key}`) || url === SUPABASE_PUBLIC_FLYERS + key) return url
  return null
}

const actions = {
  async status(req, ctx) {
    method(req, 'GET')
    await requireUser(req, ctx)
    const c = ctx.cfg
    return { enabled: c.enabled, dry_run: c.dryRun, configured: c.configured, missing: c.missing, providers: ['facebook', ...(c.igLogin ? ['instagram'] : [])],
             classifier: c.useVision ? 'vision' : 'heuristic', webhook_ready: !!c.verifyToken, graph_version: c.version,
             share: { enabled: c.shareEnabled, dry_run: c.shareDryRun, max_per_day: c.shareMaxPerDay, max_items: 10, max_accounts: 4,
                      scopes: { facebook: fbScopes(c), instagram: igScopes(c) } },
             // flat share flags; connect_enabled: POST connect works when import or share is on and Meta is configured
             share_enabled: c.shareEnabled, share_dry_run: c.shareDryRun, connect_enabled: (c.enabled || c.shareEnabled) && c.configured }
  },

  async connect(req, ctx, res) {
    method(req, 'POST')
    needConnectable(ctx); needConfigured(ctx)
    const { user } = await requireCreator(req, ctx)
    const b = (await readJson(req)) || {}
    const provider = b.provider == null ? 'facebook' : String(b.provider)
    if (provider !== 'facebook' && provider !== 'instagram') throw new ApiError(400, 'validation', 'provider is facebook or instagram')
    if (provider === 'instagram' && !ctx.cfg.igLogin) throw new ApiError(400, 'provider_unavailable', 'Instagram Login is not set up; connect through Facebook')
    let returnTo = null
    if (b.return_to != null && b.return_to !== '') {
      returnTo = safeReturnTo(b.return_to)
      if (!returnTo) throw new ApiError(400, 'validation', `return_to must be one of ${RETURN_TO_PATHS.join(', ')} (optionally with a simple ?query)`)
    }
    const nonce = newNonce()
    const state = signState({ userId: user.id, provider, nonce, now: ctx.now(), returnTo }, ctx.cfg.stateSecret)
    const url = ctx.cfg.dryRun ? `${ctx.cfg.redirectUri}?code=DRYRUN&state=${encodeURIComponent(state)}` : authorizeUrl(ctx.cfg, { provider, state })
    res.setHeader('set-cookie', csrfCookie(nonce))
    return { url, provider, expires_in: 600, ...(ctx.cfg.dryRun ? { dry_run: true } : {}) }
  },

  async callback(req, ctx, res) {
    method(req, 'GET')
    const q = new URL(req.url, 'http://local').searchParams
    const v = verifyState(q.get('state') || '', { secret: ctx.cfg.stateSecret, cookieNonce: readCookie(req, CSRF_COOKIE), now: ctx.now() })
    // return_to (allow-listed, carried in the signed state) when there is one, else META_IMPORT_RETURN_PATH; connected / error appended
    const back = (qq) => redirect(res, `${ctx.cfg.origin}${withQuery(v.returnTo || ctx.cfg.returnPath, qq)}`, csrfCookie(''))
    if (!ctx.cfg.enabled && !ctx.cfg.shareEnabled) return back({ error: 'import_disabled' })
    if (!ctx.cfg.configured) return back({ error: 'meta_not_configured' })
    if (q.get('error')) return back({ error: q.get('error') === 'access_denied' ? 'access_denied' : 'meta_error' })
    if (!v.ok) return back({ error: v.code })
    const code = q.get('code') || ''
    if (!code || code.length > 2000) return back({ error: 'no_code' })
    const svc = needSvc(ctx)
    let got
    try {
      const opts = { fetch: ctx.fetch, dryRun: ctx.cfg.dryRun, seed: v.userId }
      got = v.provider === 'instagram' ? await exchangeInstagram(code, ctx.cfg, opts) : await exchangeFacebook(code, ctx.cfg, opts)
    } catch (e) {
      ctx.log({ callback_failed: v.userId, error: redact(String(e?.message || e)).slice(0, 200) })
      return back({ error: 'meta_error' })
    }
    if (!got.accounts.length) {
      if (v.provider !== 'facebook') return back({ error: 'no_account' })
      // Diagnostics for no_pages: ids-free, token-free. missing = the import scopes Facebook did not grant.
      const d = got.diag || {}
      const missing = (d.missing || []).filter(x => /^[a-z_]+$/.test(x))
      ctx.log({ callback_no_pages: v.userId, granted: d.granted || got.scopes || [], declined: d.declined || [], me_accounts: d.me_accounts ?? null,
                businesses: d.businesses ?? null, business_pages: d.business_pages ?? null, pages_found: d.pages_found ?? null,
                pages_without_token: d.pages_without_token ?? null, page_token_lookups: d.page_token_lookups ?? null, granular: d.granular || {}, granular_page_targets: d.granular_page_targets ?? null, granular_page_lookups: d.granular_page_lookups ?? 0,
                granular_business_targets: d.granular_business_targets ?? null, businesses_from_granular: d.businesses_from_granular ?? 0,
                ...(d.lookup_errors?.length ? { lookup_errors: d.lookup_errors } : {}) })
      return back({ error: 'no_pages', ...(missing.length ? { missing: missing.join(',') } : {}) })
    }
    const done = [], failed = []
    for (const a of got.accounts) {
      try {
        await svc('social_connection_upsert', {
          p_owner: v.userId, p_platform: a.platform, p_auth_kind: a.auth_kind || (v.provider === 'instagram' ? 'instagram_login' : 'facebook_login'),
          p_account_id: a.account_id, p_username: a.username, p_display_name: a.display_name, p_page_id: a.page_id, p_meta_user_id: got.metaUserId,
          p_scopes: got.scopes, p_token_ciphertext: sealToken(a.token, ctx.cfg.tokenKey), p_token_kind: a.token_kind, p_token_expires_at: a.expires_at,
          p_data_access_expires_at: got.dataAccessExpiresAt,
        })
        done.push(a.platform)
        if (a.platform === 'facebook_page' && ctx.cfg.enabled) await subscribePage(a.account_id, a.token, ctx.cfg, { fetch: ctx.fetch })
      } catch (e) {
        failed.push(e instanceof ApiError ? e.code : 'db_error')
      }
    }
    if (!done.length) return back({ error: failed[0] || 'db_error' })
    // first sync in the background so the import list is filling by the time the page loads (import only)
    if (ctx.cfg.enabled) try { ctx.waitUntil(syncDue(ctx, { limit: done.length, deadline: ctx.now() + BUDGET_MS }).catch(() => null)) } catch { /* not on Vercel */ }
    return back({ connected: String(done.length), ...(failed.length ? { skipped: failed.join(',') } : {}) })
  },

  async disconnect(req, ctx) {
    method(req, 'POST')
    const { user } = await requireUser(req, ctx)
    const b = await readJson(req)
    if (!UUID.test(String(b?.connection_id || ''))) throw new ApiError(400, 'validation', 'connection_id required')
    const svc = needSvc(ctx)
    const conn = await svc('social_connection_token', { p_connection_id: b.connection_id })
    if (!conn) throw new ApiError(404, 'not_found', 'No such connection')
    const isAdmin = conn.owner_id !== user.id ? await makeRpc(bearer(req), ctx.fetch, true)('he_is_admin').catch(() => false) : false
    if (conn.owner_id !== user.id && isAdmin !== true) throw new ApiError(404, 'not_found', 'No such connection')
    const revoke = await revokeConnection(conn, ctx.cfg, { fetch: ctx.fetch })
    const d = await svc('social_connection_disconnect', { p_id: conn.id, p_owner: user.id })
    const keys = Array.isArray(d?.storage_keys) ? d.storage_keys.filter(k => typeof k === 'string' && k.startsWith(`u/${conn.owner_id}/social-`)) : []
    try { await ctx.store.del(keys) } catch { /* best effort */ }
    return { id: conn.id, status: 'revoked', items_deleted: d?.items_deleted ?? 0, images_deleted: keys.length, meta_revoked: revoke.revoked, meta_note: revoke.reason }
  },

  async sync(req, ctx) {
    method(req, 'POST')
    needEnabled(ctx); needConfigured(ctx)
    const { user, rpc } = await requireCreator(req, ctx)
    const b = (await readJson(req)) || {}
    const mine = await rpc('my_social_connections', {})
    let list = (mine || []).filter(c => c.status === 'active')
    if (b.connection_id != null) {
      if (!UUID.test(String(b.connection_id))) throw new ApiError(400, 'validation', 'connection_id must be a uuid')
      list = list.filter(c => c.id === b.connection_id)
      if (!list.length) throw new ApiError(404, 'not_found', 'No such active connection')
    }
    const now = ctx.now()
    const ready = list.filter(c => !c.last_synced_at || now - Date.parse(c.last_synced_at) >= SYNC_NOW_MIN_MS)
    if (!ready.length) throw new ApiError(429, 'too_soon', 'Synced less than 2 minutes ago')
    const results = await syncDue(ctx, { ids: ready.map(c => c.id), deadline: now + 45000 })
    ctx.log({ sync_now: user.id, n: results.length })
    return { results: results.map(publicResult), ...(ctx.cfg.dryRun ? { dry_run: true } : {}) }
  },

  async draft(req, ctx) {
    method(req, 'POST')
    needEnabled(ctx)
    const { user, rpc, token } = await requireCreator(req, ctx)
    const b = await readJson(req)
    if (!UUID.test(String(b?.item_id || ''))) throw new ApiError(400, 'validation', 'item_id required')
    const item = await rpc('import_item_for_draft', { p_item_id: b.item_id })
    const media = Array.isArray(item?.media) ? item.media : []
    const index = b.media_index == null ? Number(item.cover_index || 0) : Number(b.media_index)
    if (!Number.isInteger(index) || index < 0 || index >= media.length) throw new ApiError(400, 'validation', `media_index is 0..${Math.max(0, media.length - 1)}`)
    const m = media[index]
    const url = ownMediaUrl(m, item.owner_id, ctx.env)
    if (!url) throw new ApiError(422, 'no_media', 'The copied image for this post is missing')
    const flyer = { key: m.key, url, mime: m.mime || 'image/jpeg', width: m.width ?? null, height: m.height ?? null, sha256: m.sha256 || null }
    const source = { platform: item.platform, permalink: item.permalink, caption: item.caption, posted_at: item.posted_at,
                     source_column: item.platform === 'instagram' ? 'instagram_post_url' : 'facebook_post_url' }
    if (item.analysis && Number(item.analysis_index ?? 0) === index && !b.refresh) {
      return { item_id: item.id, status: 'drafted', cached: true, media_index: index, analysis: item.analysis, flyer, source }
    }
    // Read our copy (never the Meta CDN) and send it to the existing analyse-flyer function as the user: its role gate,
    // prompt, date / year rules and matching all apply unchanged.
    const r = await ctx.fetch(url, { signal: AbortSignal.timeout(12000) })
    if (!r.ok) throw new ApiError(422, 'no_media', `The copied image could not be read (${r.status})`)
    const jpg = await sharp(Buffer.from(await r.arrayBuffer()), { failOn: 'none' }).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 }).toBuffer()
    const ar = await ctx.fetch(`${SUPABASE_URL}/functions/v1/analyse-flyer`, {
      method: 'POST', headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ imageBase64: jpg.toString('base64'), mimeType: 'image/jpeg' }), signal: AbortSignal.timeout(55000),
    })
    const text = await ar.text()
    let data = null; try { data = JSON.parse(text) } catch { /* not json */ }
    if (!ar.ok) {
      const code = data?.code
      if (code === 'sign_in') throw new ApiError(401, 'sign_in', 'Sign in first')
      if (code === 'he_cannot_create') throw new ApiError(403, 'he_cannot_create', data?.error || 'Not allowed')
      if (code === 'gate_unavailable') throw new ApiError(503, 'gate_unavailable', "Posting access can't be checked right now")
      throw new ApiError(502, 'analysis_failed', `Flyer analysis failed (${ar.status})`)
    }
    if (!data || data.error) throw new ApiError(502, 'analysis_failed', String(data?.error || 'Flyer analysis failed').slice(0, 200))
    await needSvc(ctx)('social_import_item_drafted', { p_item_id: item.id, p_owner: item.owner_id, p_analysis: data, p_index: index })
    ctx.log({ drafted: item.id, by: user.id })
    return { item_id: item.id, status: 'drafted', cached: false, media_index: index, analysis: data, flyer, source }
  },

  async webhook(req, ctx, res) {
    if (req.method === 'GET') {
      const q = new URL(req.url, 'http://local').searchParams
      if (q.get('hub.mode') === 'subscribe' && ctx.cfg.verifyToken && safeEqual(q.get('hub.verify_token') || '', ctx.cfg.verifyToken)) {
        const ch = String(q.get('hub.challenge') || '')
        res.statusCode = 200; res.setHeader('content-type', 'text/plain'); res.end(ch.replace(/[^\w.-]/g, '').slice(0, 200)); return undefined
      }
      throw new ApiError(403, 'forbidden', 'verification failed')
    }
    method(req, 'POST')
    const raw = await rawBody(req)
    if (!checkSignature(raw, req.headers?.['x-hub-signature-256'], [ctx.cfg.appSecret, ctx.cfg.igAppSecret])) throw new ApiError(401, 'bad_signature', 'bad signature')
    let body = null; try { body = JSON.parse(raw.toString('utf8')) } catch { /* ignored below */ }
    const tg = webhookTargets(body)
    if (!ctx.cfg.enabled || !ctx.svc) return { ok: true, queued: 0, ignored: true }
    let queued = 0
    if (tg.pages.length) queued += await ctx.svc('social_import_enqueue', { p_platform: 'facebook_page', p_account_ids: tg.pages })
    if (tg.instagram.length) queued += await ctx.svc('social_import_enqueue', { p_platform: 'instagram', p_account_ids: tg.instagram })
    if (queued) { try { ctx.waitUntil(syncDue(ctx, { limit: 3, deadline: ctx.now() + BUDGET_MS }).catch(() => null)) } catch { /* not on Vercel */ } }
    return { ok: true, queued }
  },

  async tick(req, ctx) {
    method(req, 'GET')
    const secret = ctx.env.CRON_SECRET
    if (!secret || !safeEqual(req.headers?.authorization || '', `Bearer ${secret}`)) throw new ApiError(401, 'unauthorized', 'unauthorized')
    if (!ctx.cfg.enabled) return { skipped: 'import_disabled' }
    needConfigured(ctx)
    const results = await syncDue(ctx, { limit: 10 })
    return { synced: results.length, new: results.reduce((n, r) => n + (r.new || 0), 0), results: results.map(publicResult), ...(ctx.cfg.dryRun ? { dry_run: true } : {}) }
  },

  async 'share-preview'(req, ctx) {
    method(req, 'POST')
    needShare(ctx)
    const { user, rpc } = await requireCreator(req, ctx)
    const r = shareRequest(await readJson(req), { needConnections: false })
    const svc = needSvc(ctx)
    const pre = await svc('social_share_begin', { p_owner: user.id, p_req: beginBody(ctx, r, { check_only: true }) })
    const accounts = await rpc('my_share_connections', {}).catch(() => [])
    const platforms = (pre.posts || []).map(p => p.platform)
    const def = defaultCaption(pre.cards, r.items, { origin: ctx.cfg.origin })
    const caption = r.caption ?? def
    const issue = captionIssue(caption, platforms.length ? platforms : ['instagram'])
    return {
      default_caption: def, caption, caption_length: caption.length, caption_issue: issue,
      items: r.items.map(i => (i.type === 'event' ? { event_id: i.id } : { flyer_key: i.key })),
      kind: r.items.length === 1 ? { instagram: 'photo', facebook_page: 'photo' } : { instagram: 'carousel', facebook_page: 'album' },
      accounts: (accounts || []).map(a => ({ id: a.id, platform: a.platform, username: a.username, display_name: a.display_name, can_publish: a.can_publish,
                                              needs_reconnect: a.needs_reconnect, missing_scopes: a.missing_scopes, selected: r.connectionIds.includes(a.id) })),
      used_24h: pre.used_24h ?? null, max_per_day: pre.max_per_day ?? ctx.cfg.shareMaxPerDay, dry_run: ctx.cfg.shareDryRun,
    }
  },

  async share(req, ctx) {
    method(req, 'POST')
    needShare(ctx); needConfigured(ctx)
    const started = ctx.now()
    const { user } = await requireCreator(req, ctx)
    const r = shareRequest(await readJson(req))
    const svc = needSvc(ctx)
    const dry = ctx.cfg.shareDryRun
    // checks first (no rows yet): ownership, shareable, scopes; then the caption for exactly these accounts
    const pre = await svc('social_share_begin', { p_owner: user.id, p_req: beginBody(ctx, r, { check_only: true }) })
    const caption = r.caption ?? defaultCaption(pre.cards, r.items, { origin: ctx.cfg.origin })
    const issue = captionIssue(caption, (pre.posts || []).map(p => p.platform))
    if (issue) throw new ApiError(400, issue.code, issue.message)
    const begun = await svc('social_share_begin', { p_owner: user.id, p_req: beginBody(ctx, r, { caption, content_hash: contentHash(r.items, caption) }) })
    if (begun.replay) return { request_id: begun.request_id, replay: true, posts: begun.posts, ...(dry ? { dry_run: true } : {}) }
    const posts = begun.posts || []
    const finish = async (p, ok, out) => {
      try {
        await svc('social_share_finish', ok
          ? { p_id: p.id, p_status: 'posted', p_external_id: out.external_id || null, p_permalink: out.permalink || null }
          : { p_id: p.id, p_status: 'failed', p_error_code: out.code, p_error: out.message })
      } catch (e) { ctx.log({ share_finish_failed: p.id, status: ok ? 'posted' : 'failed' }) }  // a posted result is still reported as posted
    }
    const results = []
    let urls
    try {
      urls = await prepareImages(r.items, begun.cards, posts.map(p => p.platform), { store: ctx.store, fetch: ctx.fetch, env: ctx.env, dryRun: dry })
    } catch (e) {
      const f = shareFailure(e)
      for (const p of posts) { await finish(p, false, f); results.push(shareResult(p, 'failed', null, f)) }
      ctx.log({ share: begun.request_id, by: user.id, failed_before_posting: f.code })
      return { request_id: begun.request_id, replay: false, caption, posts: results, ...(dry ? { dry_run: true } : {}) }
    }
    const deadline = started + BUDGET_MS
    for (const p of posts) {
      const left = deadline - ctx.now()
      if (left < 12000) {
        const f = { code: 'out_of_time', message: 'Not posted: ran out of time. Share again to this account.' }
        await finish(p, false, f); results.push(shareResult(p, 'failed', null, f)); continue
      }
      try {
        const conn = await svc('social_connection_token', { p_connection_id: p.connection_id })
        if (!conn || conn.status !== 'active' || conn.owner_id !== user.id) throw new ShareError(409, 'needs_reconnect', 'Reconnect this account')
        const token = conn.token_ciphertext ? openToken(conn.token_ciphertext, ctx.cfg.tokenKey) : null
        if (!token && !dry) throw new ShareError(409, 'needs_reconnect', 'Reconnect this account')
        const graph = graphFor(p, token, { cfg: ctx.cfg, fetch: ctx.fetch, dryRun: dry, sleep: ctx.deps.sleep, now: ctx.deps.now })
        const out = await publishPost(p, urls[p.platform], caption, graph, { maxWaitMs: Math.min(40000, left - 8000) })
        await finish(p, true, out)
        results.push(shareResult(p, 'posted', out))
      } catch (e) {
        const f = shareFailure(e)
        if (f.markReauth) await svc('social_connection_mark', { p_id: p.connection_id, p_status: 'reauth_needed', p_error: f.message }).catch(() => null)
        await finish(p, false, f)
        results.push(shareResult(p, 'failed', null, f))
      }
    }
    ctx.log({ share: begun.request_id, by: user.id, posts: results.map(x => `${x.platform}:${x.status}${x.error_code ? ':' + x.error_code : ''}`), dry_run: dry })
    return { request_id: begun.request_id, replay: false, caption, posts: results, ...(dry ? { dry_run: true } : {}) }
  },

  async 'data-deletion'(req, ctx, res) { return deletion(req, ctx, 'data_deletion', res) },
  async deauthorize(req, ctx, res) { return deletion(req, ctx, 'deauthorize', res) },

  async 'deletion-status'(req, ctx, res) {
    method(req, 'GET')
    const code = new URL(req.url, 'http://local').searchParams.get('code') || ''
    const s = /^[A-Za-z0-9]{12,40}$/.test(code) && ctx.svc ? await ctx.svc('social_import_deletion_status', { p_code: code }).catch(() => null) : null
    const status = s?.status || 'unknown'
    const line = status === 'completed'
      ? `Done. On ${new Date(s.completed_at).toUTCString()} we deleted ${s.connections_deleted} connected account(s), their access tokens and ${s.items_deleted} imported post(s). Events you already published on High Energy stay on your profile; delete them from the app if you want them gone.`
      : status === 'received' ? 'We received your request and are deleting the data.' : 'We could not find a request with this confirmation code.'
    res.statusCode = 200; res.setHeader('content-type', 'text/html; charset=utf-8'); res.setHeader('cache-control', 'no-store')
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>High Energy data deletion</title>
<body style="font-family:system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem"><h1>Data deletion request</h1>
<p>Confirmation code: <b>${code.replace(/[^A-Za-z0-9]/g, '')}</b></p><p>Status: <b>${status}</b></p><p>${line}</p></body>`)
    return undefined
  },
}

function shareRequest(body, opts) {
  try { return parseShareRequest(body, opts) } catch (e) { if (e instanceof ShareError) throw new ApiError(e.status, e.code, e.message); throw e }
}
function beginBody(ctx, r, extra = {}) {
  return { connection_ids: r.connectionIds, event_ids: r.eventIds, flyer_keys: r.flyerKeys, caption: r.caption ?? '', idempotency_key: r.idempotencyKey,
           allow_repeat: r.allowRepeat, dry_run: ctx.cfg.shareDryRun, max_per_day: ctx.cfg.shareMaxPerDay, ...extra }
}
function shareResult(p, status, out, f) {
  return { id: p.id, connection_id: p.connection_id, platform: p.platform, username: p.username ?? null, kind: p.kind, status,
           permalink: out?.permalink ?? null, ...(f ? { error_code: f.code, error: f.message } : {}) }
}

// Meta checks the Data Deletion / Deauthorize callback URLs when they are saved in the dashboard; a GET / HEAD that answered 405
// made it report "callback URL not valid". GET / HEAD now answer 200 (nothing is deleted); the real callback is the signed POST.
async function deletion(req, ctx, source, res) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    res.statusCode = 200; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store')
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true, callback: source, method: 'POST signed_request' }))
    return undefined
  }
  method(req, 'POST')
  const form = await formBody(req)
  const data = parseSignedRequest(form?.signed_request, [ctx.cfg.appSecret, ctx.cfg.igAppSecret])
  if (!data) throw new ApiError(400, 'bad_signed_request', 'invalid signed_request')
  const svc = needSvc(ctx)
  const code = confirmationCode()
  const d = await svc('social_import_delete_meta_user', { p_meta_user_id: data.user_id, p_code: code, p_source: source })
  const keys = (Array.isArray(d?.storage_keys) ? d.storage_keys : []).filter(k => typeof k === 'string' && /^u\/[0-9a-f-]{36}\/social-/.test(k))
  try { await ctx.store.del(keys) } catch { /* best effort */ }
  ctx.log({ meta_deletion: source, connections: d?.connections_deleted ?? 0 })
  return { url: `${ctx.cfg.origin}/api/social-import/deletion-status?code=${code}`, confirmation_code: code }
}

export default async function handler(req, res, deps = {}) {
  const action = String(req.query?.action || new URL(req.url || '/', 'http://local').pathname.split('/').filter(Boolean).pop() || '')
  const fn = Object.hasOwn(actions, action) ? actions[action] : null
  if (!fn) return sendJson(res, 404, { error: 'not_found', message: 'unknown action' })
  const ctx = ctxFor(deps)
  try {
    const out = await fn(req, ctx, res)
    if (out !== undefined && !res.writableEnded) return sendJson(res, 200, out)
  } catch (e) {
    if (e instanceof ApiError) return sendJson(res, e.status, { error: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) })
    ctx.log({ action, error: redact(String(e?.message || e)).slice(0, 300) })
    return sendJson(res, 500, { error: 'server_error', message: 'Something went wrong' })
  }
}
