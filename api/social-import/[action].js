// Import events from your Instagram / Facebook: one Vercel function for every /api/social-import/* action (Hobby allows 12
// functions; the actions share one file like /api/social/*). Contract: docs/social-import/CONTRACT.md.
//   POST /api/social-import/connect         creator   {provider: facebook|instagram, purpose?: 'posting'} -> {url}; sets the CSRF cookie.
//                                                     purpose 'posting' (admins, Facebook only) also asks for pages_manage_posts +
//                                                     instagram_content_publish and returns to /admin/social (admin posting targets)
//   GET  /api/social-import/callback        Meta      ?code&state -> 302 to META_IMPORT_RETURN_PATH?connected=n | ?error=code
//   POST /api/social-import/disconnect      owner     {connection_id} -> revokes what Meta allows, deletes token + unused items
//   POST /api/social-import/sync            owner     {connection_id?} -> sync now (at most once per 2 minutes per connection)
//   POST /api/social-import/draft           creator   {item_id, media_index?, refresh?} -> analyse-flyer on our copy -> draft
//   GET  /api/social-import/status          signed-in feature flag + what is configured (no secrets)
//   GET  /api/social-import/webhook         Meta      hub.challenge verification (META_IMPORT_VERIFY_TOKEN)
//   POST /api/social-import/webhook         Meta      X-Hub-Signature-256 checked; queues + starts a sync of the Page
//   GET  /api/social-import/tick            cron      Authorization: Bearer CRON_SECRET (vercel.json, daily on Hobby)
//   POST /api/social-import/data-deletion   Meta      signed_request -> deletes that user's connections + items, {url, confirmation_code}
//                                           GET/HEAD  200 check page for Meta's dashboard URL check (nothing is deleted)
//   POST /api/social-import/deauthorize     Meta      signed_request -> same deletion (app removed); GET/HEAD 200 as above
//   GET  /api/social-import/deletion-status ?code=    public HTML status page for a confirmation code
// "creator" = signed-in Supabase user for whom he_can_create() is true (admin / approved promoter / venue); every RPC re-checks.
// META_IMPORT_ENABLED unset = the feature is dark: connect / sync / draft / tick answer 503 import_disabled, the webhook
// acknowledges and does nothing. Data deletion always works. META_IMPORT_DRY_RUN=1 = no Meta / Grok calls (fake accounts).
import { waitUntil } from '@vercel/functions'
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, readJson, sendJson } from '../_lib/supabaseAdmin.js'
import { redact } from '../_lib/meta.js'
import {
  authorizeUrl, checkSignature, confirmationCode, csrfCookie, importEnv, newNonce, parseSignedRequest, readCookie, CSRF_COOKIE, POSTING_RETURN_PATH,
  safeEqual, sealConnectionToken, signState, verifyState, webhookTargets,
} from '../_lib/socialImport.js'
import { exchangeFacebook, exchangeInstagram, makeStore, revokeConnection, subscribePage, syncConnection } from '../_lib/socialImportSync.js'
import { SUPABASE_PUBLIC_FLYERS } from '../../src/lib/mediaKeys.js'
import sharp from 'sharp'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BUDGET_MS = 50000
const SYNC_NOW_MIN_MS = 2 * 60 * 1000

export class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }

// PostgREST error -> ApiError. Codes come from error.details (role-gated-create convention).
const STATUS_FOR = { sign_in: 401, he_cannot_create: 403, not_found: 404, validation: 400, already_published: 409, already_linked: 409,
                     not_dismissed: 409, account_taken: 409, not_event_owner: 403 }
export function rpcError(fn, status, body) {
  const code = String(body?.details || '')
  if (STATUS_FOR[code]) return new ApiError(STATUS_FOR[code], code, String(body?.message || code))
  if (status === 401 || body?.code === '42501' || /permission denied/i.test(String(body?.message || ''))) return new ApiError(403, 'forbidden', 'Not allowed')
  return new ApiError(502, 'db_error', `${fn} failed (${status})`)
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


// Bring back this owner's revoked row for the same platform + account so the upsert updates that id.
// Posting targets stay attached to the connection id. Prefer the revoked row
// disconnected most recently, which is the row the last reconnect created.
async function reviveRevokedConnection(ctx, ownerId, account) {
  const key = ctx.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key || !ownerId || !account?.platform || !account?.account_id) return
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }
  const base = `${SUPABASE_URL}/rest/v1/social_connections`
  const platform = encodeURIComponent(account.platform)
  const accountId = encodeURIComponent(String(account.account_id))
  try {
    const live = await ctx.fetch(`${base}?select=id&platform=eq.${platform}&account_id=eq.${accountId}&status=neq.revoked&limit=1`, { headers })
    if (!live.ok) return
    const liveRows = await live.json()
    if (Array.isArray(liveRows) && liveRows.length) return
    const prev = await ctx.fetch(`${base}?select=id&owner_id=eq.${encodeURIComponent(ownerId)}&platform=eq.${platform}&account_id=eq.${accountId}&status=eq.revoked&order=disconnected_at.desc.nullslast,created_at.desc&limit=1`, { headers })
    if (!prev.ok) return
    const rows = await prev.json()
    const id = Array.isArray(rows) && rows[0]?.id
    if (!id || !UUID.test(String(id))) return
    await ctx.fetch(`${base}?id=eq.${encodeURIComponent(id)}&status=eq.revoked`, {
      method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ status: 'active', disconnected_at: null }),
    })
  } catch { /* reconnect still saves a new row if the previous one cannot be restored */ }
}

const actions = {
  async status(req, ctx) {
    method(req, 'GET')
    await requireUser(req, ctx)
    const c = ctx.cfg
    return { enabled: c.enabled, dry_run: c.dryRun, configured: c.configured, missing: c.missing, providers: ['facebook', ...(c.igLogin ? ['instagram'] : [])],
             classifier: c.useVision ? 'vision' : 'heuristic', webhook_ready: !!c.verifyToken, graph_version: c.version }
  },

  async connect(req, ctx, res) {
    method(req, 'POST')
    needEnabled(ctx); needConfigured(ctx)
    const { user } = await requireCreator(req, ctx)
    const b = (await readJson(req)) || {}
    const provider = b.provider == null ? 'facebook' : String(b.provider)
    if (provider !== 'facebook' && provider !== 'instagram') throw new ApiError(400, 'validation', 'provider is facebook or instagram')
    if (provider === 'instagram' && !ctx.cfg.igLogin) throw new ApiError(400, 'provider_unavailable', 'Instagram Login is not set up; connect through Facebook')
    const purpose = b.purpose == null || b.purpose === 'import' ? null : String(b.purpose)
    if (purpose !== null && purpose !== 'posting') throw new ApiError(400, 'validation', 'purpose is import or posting')
    if (purpose === 'posting') {
      // Publish permissions are for the brand accounts admins post to; Instagram Login tokens cannot post through graph.facebook.com.
      if (provider !== 'facebook') throw new ApiError(400, 'validation', 'Posting connects through Facebook (Pages and their linked Instagram accounts)')
      const isAdmin = await makeRpc(bearer(req), ctx.fetch, true)('he_is_admin').catch(() => false)
      if (isAdmin !== true) throw new ApiError(403, 'forbidden', 'Admins only')
    }
    const nonce = newNonce()
    const state = signState({ userId: user.id, provider, nonce, now: ctx.now(), purpose }, ctx.cfg.stateSecret)
    const url = ctx.cfg.dryRun ? `${ctx.cfg.redirectUri}?code=DRYRUN&state=${encodeURIComponent(state)}` : authorizeUrl(ctx.cfg, { provider, state, purpose })
    res.setHeader('set-cookie', csrfCookie(nonce))
    return { url, provider, expires_in: 600, ...(purpose ? { purpose } : {}), ...(ctx.cfg.dryRun ? { dry_run: true } : {}) }
  },

  async callback(req, ctx, res) {
    method(req, 'GET')
    let returnPath = ctx.cfg.returnPath
    const back = (q) => redirect(res, `${ctx.cfg.origin}${returnPath}?${new URLSearchParams(q)}`, csrfCookie(''))
    if (!ctx.cfg.enabled) return back({ error: 'import_disabled' })
    if (!ctx.cfg.configured) return back({ error: 'meta_not_configured' })
    const q = new URL(req.url, 'http://local').searchParams
    // a posting connect goes back to the posting page, also on errors (the state is signed, so this cannot be steered)
    const peek = verifyState(q.get('state') || '', { secret: ctx.cfg.stateSecret, cookieNonce: readCookie(req, CSRF_COOKIE), now: ctx.now() })
    if (peek.ok && peek.purpose === 'posting') returnPath = POSTING_RETURN_PATH
    if (q.get('error')) return back({ error: q.get('error') === 'access_denied' ? 'access_denied' : 'meta_error' })
    const v = peek
    if (!v.ok) return back({ error: v.code })
    const code = q.get('code') || ''
    if (!code || code.length > 2000) return back({ error: 'no_code' })
    const svc = needSvc(ctx)
    let got
    try {
      const opts = { fetch: ctx.fetch, dryRun: ctx.cfg.dryRun, seed: v.userId, posting: v.purpose === 'posting' }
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
        // Disconnect marks the row revoked, and social_connection_upsert only reuses a row that is not revoked.
        // Reconnecting the same account would otherwise insert a new id, leaving posting targets on the revoked row.
        await reviveRevokedConnection(ctx, v.userId, a)
        await svc('social_connection_upsert', {
          p_owner: v.userId, p_platform: a.platform, p_auth_kind: a.auth_kind || (v.provider === 'instagram' ? 'instagram_login' : 'facebook_login'),
          p_account_id: a.account_id, p_username: a.username, p_display_name: a.display_name, p_page_id: a.page_id, p_meta_user_id: got.metaUserId,
          p_scopes: got.scopes, p_token_ciphertext: sealConnectionToken(a, got, ctx.cfg.tokenKey, { posting: v.purpose === 'posting' && v.provider === 'facebook' }), p_token_kind: a.token_kind, p_token_expires_at: a.expires_at,
          p_data_access_expires_at: got.dataAccessExpiresAt,
        })
        done.push(a.platform)
        if (a.platform === 'facebook_page') await subscribePage(a.account_id, a.token, ctx.cfg, { fetch: ctx.fetch })
      } catch (e) {
        failed.push(e instanceof ApiError ? e.code : 'db_error')
      }
    }
    if (!done.length) return back({ error: failed[0] || 'db_error' })
    // first sync in the background so the import list is filling by the time the page loads
    try { ctx.waitUntil(syncDue(ctx, { limit: done.length, deadline: ctx.now() + BUDGET_MS }).catch(() => null)) } catch { /* not on Vercel */ }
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
  // Same Meta app as promoter social posting: also delete that Meta user's promoter connections + encrypted tokens.
  // Best effort, so flyer-import deletion keeps working if the promoter tables are not there yet.
  const promo = await svc('promoter_social_delete_provider_user', { p_provider: 'meta', p_provider_user_id: data.user_id, p_code: code, p_source: source }).catch(() => null)
  ctx.log({ meta_deletion: source, connections: d?.connections_deleted ?? 0, promoter_accounts_deleted: promo?.accounts_deleted ?? null })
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
    if (e instanceof ApiError) return sendJson(res, e.status, { error: e.code, message: e.message })
    ctx.log({ action, error: redact(String(e?.message || e)).slice(0, 300) })
    return sendJson(res, 500, { error: 'server_error', message: 'Something went wrong' })
  }
}
