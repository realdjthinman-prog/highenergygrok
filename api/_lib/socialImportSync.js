// Import events from Instagram / Facebook: the network parts (Meta OAuth + Graph reads, copying images to our storage,
// the cheap flyer classifier, one sync run). Pure helpers live in socialImport.js.
//
// API paths (docs/social-import/DEPLOY.md has the sources):
//   Facebook Login for Business (default): graph.facebook.com
//     code -> /oauth/access_token -> fb_exchange_token (long-lived user token, ~60 days) -> /me/accounts (Page tokens; a Page
//     token made from a long-lived user token has no expiry) -> /{page}/posts and /{ig-id}/media, /{ig-id}/stories.
//     /{page}/subscribed_apps?subscribed_fields=feed so the Page feed webhook fires.
//   Instagram Login (optional, META_IG_APP_ID / META_IG_APP_SECRET): api.instagram.com/oauth/access_token ->
//     graph.instagram.com/access_token?grant_type=ig_exchange_token (60 days) -> /me/media; refreshed with
//     /refresh_access_token once the token is 24 h old and within REFRESH_WINDOW of expiry.
// Tokens: decrypted only in memory, never logged (redact()), never returned. META_IMPORT_DRY_RUN=1: no Meta / Grok call is
// made; fake accounts and two generated images per connection exercise the whole pipeline.
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { GraphError, mapGraphError, redact } from './meta.js'
import { r2Config, uploadsOnR2, makeR2 } from './r2.js'
import { SUPABASE_URL } from './supabaseAdmin.js'
import { SUPABASE_PUBLIC_FLYERS } from '../../src/lib/mediaKeys.js'
import {
  FB_POST_FIELDS, IG_MEDIA_FIELDS, IG_STORY_FIELDS, buildVisionRequest, captionScore, combineVerdict, importKey,
  normalizeFbPost, normalizeIgMedia, openToken, parseVisionVerdict, sealToken,
} from './socialImport.js'

export const MAX_ITEMS_PER_SYNC = 15          // the original's per-tick cap
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024
export const REFRESH_WINDOW_MS = 10 * 24 * 3600 * 1000
const DAY_MS = 24 * 3600 * 1000

// ── Graph GET / POST / DELETE with a per-call token (host graph.facebook.com or graph.instagram.com) ──
export function graphClient({ host = 'https://graph.facebook.com', version, token, fetch: fetchImpl = fetch, dryRun = false, dry }) {
  const base = version ? `${host}/${version}` : host
  return async function call(method, path, params = {}) {
    if (dryRun) return dry ? dry(method, path, params) : {}
    const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), ...(token ? { access_token: token } : {}) })
    const url = method === 'GET' || method === 'DELETE' ? `${base}/${path}?${q}` : `${base}/${path}`
    let r, body
    try {
      r = await fetchImpl(url, method === 'GET' || method === 'DELETE' ? { method, signal: AbortSignal.timeout(15000) }
        : { method, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: q.toString(), signal: AbortSignal.timeout(15000) })
      body = await r.json().catch(() => ({}))
    } catch (e) {
      throw new GraphError('meta_error', `network: ${redact(String(e?.message || e), token).slice(0, 200)}`, { transient: true })
    }
    if (r.ok && !body?.error) return body
    if (body && !body.error && body.error_message) body = { error: { message: body.error_message, code: body.code } } // api.instagram.com shape
    throw mapGraphError(r.status, body, token)
  }
}

// ── dry run fakes ──
const fakeId = (s, n = 15) => String(BigInt('0x' + createHash('sha1').update(String(s)).digest('hex').slice(0, 12)) % (10n ** BigInt(n))).padStart(n, '9')
export function dryGraph(seed, { posting = false } = {}) {
  return (method, path) => {
    const page = fakeId(`page:${seed}`), ig = fakeId(`ig:${seed}`, 17)
    if (path === 'oauth/access_token' || path === 'access_token' || path === 'refresh_access_token') return { access_token: `DRYTOKEN${fakeId(seed)}`, expires_in: 5184000 }
    if (path === 'me') return { id: fakeId(`me:${seed}`), name: 'Dry Run', user_id: ig, username: 'dry_run_ig' }
    if (path === 'debug_token') return { data: { data_access_expires_at: Math.floor(Date.now() / 1000) + 90 * 86400 } }
    if (path === 'me/permissions') return { data: ['pages_show_list', 'pages_read_engagement', 'pages_manage_metadata', 'instagram_basic', ...(posting ? ['pages_manage_posts', 'instagram_content_publish', 'instagram_manage_insights'] : [])].map(p => ({ permission: p, status: 'granted' })) }
    if (path === 'me/accounts') return { data: [{ id: page, name: 'Dry Run Page', access_token: `DRYPAGE${page}`, tasks: ['CREATE_CONTENT'], instagram_business_account: { id: ig, username: 'dry_run_ig', name: 'Dry Run IG' } }] }
    if (path.endsWith('/subscribed_apps')) return { success: true }
    const day = new Date(Date.now() - DAY_MS).toISOString()
    if (path.endsWith('/media') || path.endsWith('/posts')) {
      const id = path.split('/')[0]
      return { data: [
        { id: `${id}01`, media_type: 'IMAGE', media_url: `https://dry-run.invalid/flyer/${id}01.jpg`, permalink: `https://www.instagram.com/p/DRY${id}01/`, timestamp: day,
          caption: 'DRY RUN: Saturday Dec 19 doors 9pm, tickets link in bio', message: 'DRY RUN: Saturday Dec 19 doors 9pm', created_time: day,
          full_picture: `https://dry-run.invalid/flyer/${id}01.jpg`, permalink_url: `https://www.facebook.com/${id}01` },
        { id: `${id}02`, media_type: 'IMAGE', media_url: `https://dry-run.invalid/photo/${id}02.jpg`, permalink: `https://www.instagram.com/p/DRY${id}02/`, timestamp: day,
          caption: 'DRY RUN: thank you all', message: 'DRY RUN: thank you all', created_time: day, full_picture: `https://dry-run.invalid/photo/${id}02.jpg`,
          permalink_url: `https://www.facebook.com/${id}02` },
      ] }
    }
    if (path.endsWith('/stories')) return { data: [] }
    return {}
  }
}

async function dryImage(url) {
  const flyer = url.includes('/flyer/')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="100%" height="100%" fill="${flyer ? '#1a0033' : '#335533'}"/>
    <text x="50%" y="45%" font-size="64" fill="#fff" text-anchor="middle" font-family="sans-serif">${flyer ? 'DRY RUN FLYER' : 'DRY RUN PHOTO'}</text></svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer()
}

// ── Pages through a business portfolio (fallback when me/accounts is empty) ──
const PAGE_FIELDS = 'id,name,access_token,tasks,instagram_business_account{id,username,name}'
// A Page fetched by id (not through me/accounts) has no `tasks` field; asking for it fails with (#100).
const PAGE_NODE_FIELDS = 'id,name,access_token,instagram_business_account{id,username,name}'
const MAX_BIZ_PAGES = 2        // me/businesses: at most 2 result pages
const MAX_BUSINESSES = 5       // businesses looked into
const MAX_EDGE_PAGES = 2       // owned_pages / client_pages: at most 2 result pages each
const MAX_TOKEN_LOOKUPS = 10   // GET /{page-id}?fields=access_token
const FALLBACK_BUDGET_MS = 20000   // the whole business-portfolio fallback (the callback function allows 60 s in total)
export const DIAG_SCOPES = ['pages_show_list', 'business_management', 'pages_read_engagement', 'instagram_basic']
export const GRANULAR_PAGE_SCOPES = ['pages_show_list', 'pages_read_engagement']

// debug_token data.granular_scopes -> { scope: number of target ids | 'all' } (no target_ids key = granted for everything).
// Scope names are cleaned to [a-z_]; no ids are returned.
export function granularCounts(list) {
  const out = {}
  for (const g of Array.isArray(list) ? list : []) {
    const scope = String(g?.scope || '').toLowerCase().replace(/[^a-z_]/g, '').slice(0, 60)
    if (!scope) continue
    out[scope] = Array.isArray(g.target_ids) ? g.target_ids.length : 'all'
  }
  return out
}

// GET an edge, following paging.cursors.after for at most maxPages pages. Errors are noted (redacted) and give what we have.
async function listEdge(user, path, params, maxPages, note, where) {
  const out = []
  let after = null
  for (let i = 0; i < maxPages; i++) {
    let r
    try { r = await user('GET', path, after ? { ...params, after } : params) } catch (e) { note(where, e); break }
    out.push(...(Array.isArray(r?.data) ? r.data : []))
    after = r?.paging?.next ? r.paging?.cursors?.after : null
    if (!after) break
  }
  return out
}

// ── OAuth exchanges ──
// Facebook Login for Business -> { metaUserId, userToken, expiresAt, dataAccessExpiresAt, scopes, accounts: [{platform, account_id, ...token}] }
export async function exchangeFacebook(code, cfg, { fetch: fetchImpl = fetch, dryRun = false, seed = 'x', now = () => Date.now(), posting = false } = {}) {
  const dry = dryRun ? dryGraph(seed, { posting }) : undefined
  const app = graphClient({ version: cfg.version, fetch: fetchImpl, dryRun, dry })
  const short = await app('GET', 'oauth/access_token', { client_id: cfg.appId, client_secret: cfg.appSecret, redirect_uri: cfg.redirectUri, code })
  if (!short?.access_token) throw new GraphError('meta_error', 'no access token from Facebook')
  const long = await app('GET', 'oauth/access_token', { grant_type: 'fb_exchange_token', client_id: cfg.appId, client_secret: cfg.appSecret, fb_exchange_token: short.access_token })
  const userToken = long?.access_token || short.access_token
  const expiresIn = Number(long?.expires_in || short.expires_in || 0)
  const user = graphClient({ version: cfg.version, token: userToken, fetch: fetchImpl, dryRun, dry })
  const me = await user('GET', 'me', { fields: 'id,name' })
  const perms = await user('GET', 'me/permissions').catch(() => ({ data: [] }))
  const scopes = (perms?.data || []).filter(p => p.status === 'granted').map(p => String(p.permission)).slice(0, 40)
  let dataAccessExpiresAt = null
  let granularScopes = []
  try {
    const dbg = await app('GET', 'debug_token', { input_token: userToken, access_token: `${cfg.appId}|${cfg.appSecret}` })
    const s = Number(dbg?.data?.data_access_expires_at)
    if (s > 0) dataAccessExpiresAt = new Date(s * 1000).toISOString()
    if (Array.isArray(dbg?.data?.granular_scopes)) granularScopes = dbg.data.granular_scopes
  } catch { /* optional */ }
  // granular_scopes: which Pages / businesses / IG accounts each permission was granted for. Counts only leave this function.
  const granular = granularCounts(granularScopes)
  const granularTargets = (names) => {
    const ids = []
    for (const g of granularScopes) {
      if (!names.includes(String(g?.scope || '')) || !Array.isArray(g?.target_ids)) continue
      for (const id of g.target_ids) if (/^[0-9]{1,40}$/.test(String(id)) && !ids.includes(String(id))) ids.push(String(id))
    }
    return ids
  }
  const diag = { me_accounts: 0, businesses: 0, business_pages: 0, page_token_lookups: 0, lookup_errors: [] }
  const found = new Map()   // page id -> page object (with access_token when known)
  const add = (list) => {
    for (const p of Array.isArray(list) ? list : []) {
      const id = String(p?.id || '')
      if (!/^[0-9]+$/.test(id)) continue
      const prev = found.get(id)
      // keep the copy that has a Page token / the linked IG account
      if (!prev) found.set(id, { ...p })
      else {
        const merged = { ...prev }
        for (const [k, v] of Object.entries(p)) if ((merged[k] == null || merged[k] === '') && v != null && v !== '') merged[k] = v
        found.set(id, merged)
      }
    }
  }
  const note = (where, e) => diag.lookup_errors.push(`${where}: ${redact(String(e?.message || e), userToken).slice(0, 120)}`)

  const mine = await user('GET', 'me/accounts', { fields: PAGE_FIELDS, limit: 50 }).catch(e => { note('me/accounts', e); return { data: [] } })
  diag.me_accounts = (mine?.data || []).length
  add(mine?.data)
  let businesses = []
  diag.granular = granular
  diag.granular_page_targets = granularTargets(GRANULAR_PAGE_SCOPES).length
  diag.granular_business_targets = granularTargets(['business_management']).length
  const deadline = now() + FALLBACK_BUDGET_MS
  const timedOut = () => { if (now() < deadline) return false; if (!diag.lookup_errors.includes('fallback: time budget reached')) diag.lookup_errors.push('fallback: time budget reached'); return true }
  if (![...found.values()].some(p => p.access_token)) {
    // Pages owned by (or shared with) a business portfolio are often missing from me/accounts. Look them up through
    // me/businesses -> owned_pages / client_pages (needs business_management).
    // Pages Facebook granted for specific Page ids (granular_scopes) that me/accounts did not return: fetch them directly.
    for (const id of granularTargets(GRANULAR_PAGE_SCOPES).slice(0, MAX_TOKEN_LOOKUPS)) {
      if (found.has(id) || timedOut()) continue
      diag.granular_page_lookups = (diag.granular_page_lookups || 0) + 1
      try { add([await user('GET', id, { fields: PAGE_NODE_FIELDS })]) } catch (e) { note('granular page', e) }
    }
    if (![...found.values()].some(p => p.access_token)) businesses = await listEdge(user, 'me/businesses', { fields: 'id,name', limit: 25 }, MAX_BIZ_PAGES, note, 'me/businesses')
    diag.businesses = businesses.length
    if (!businesses.length && ![...found.values()].some(p => p.access_token)) {
      // me/businesses empty: the business ids the business_management permission was granted for
      businesses = granularTargets(['business_management']).map(id => ({ id }))
      diag.businesses_from_granular = businesses.length
    }
    for (const b of businesses.slice(0, MAX_BUSINESSES)) {
      if ([...found.values()].some(p => p.access_token)) break
      if (!/^[0-9]+$/.test(String(b?.id || ''))) continue
      for (const edge of ['owned_pages', 'client_pages']) {
        if (timedOut()) break
        const list = await listEdge(user, `${b.id}/${edge}`, { fields: PAGE_FIELDS, limit: 25 }, MAX_EDGE_PAGES, note, edge)
        diag.business_pages += list.length
        add(list)
      }
    }
    // Page tokens can be missing on the business edges: ask for the Page directly with the user token.
    for (const p of [...found.values()]) {
      if (p.access_token || diag.page_token_lookups >= MAX_TOKEN_LOOKUPS || timedOut()) continue
      diag.page_token_lookups += 1
      try {
        const d = await user('GET', String(p.id), { fields: 'access_token,name,instagram_business_account{id,username,name}' })
        if (d?.access_token) p.access_token = d.access_token
        if (!p.name && d?.name) p.name = d.name
        if (!p.instagram_business_account && d?.instagram_business_account) p.instagram_business_account = d.instagram_business_account
      } catch (e) { note(`page ${p.id} token`, e) }
    }
  }
  const accounts = []
  for (const p of found.values()) {
    if (!p.access_token) continue
    accounts.push({ platform: 'facebook_page', account_id: String(p.id), username: null, display_name: p.name || null, page_id: null, token: p.access_token, token_kind: 'page', expires_at: null })
    const ig = p.instagram_business_account
    if (ig && /^[0-9]+$/.test(String(ig.id || ''))) {
      accounts.push({ platform: 'instagram', account_id: String(ig.id), username: ig.username || null, display_name: ig.name || null, page_id: String(p.id), token: p.access_token, token_kind: 'page', expires_at: null })
    }
  }
  const permRows = Array.isArray(perms?.data) ? perms.data : []
  diag.granted = scopes
  diag.declined = permRows.filter(p => p.status !== 'granted').map(p => String(p.permission)).slice(0, 40)
  diag.pages_found = found.size
  diag.pages_without_token = [...found.values()].filter(p => !p.access_token).length
  diag.missing = DIAG_SCOPES.filter(x => !scopes.includes(x))
  return { metaUserId: me?.id ? String(me.id) : null, userToken, expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
           dataAccessExpiresAt, scopes, accounts, diag }
}

// Instagram Login -> { metaUserId, accounts: [one instagram account with an ig_user token] }
export async function exchangeInstagram(code, cfg, { fetch: fetchImpl = fetch, dryRun = false, seed = 'x' } = {}) {
  const dry = dryRun ? dryGraph(seed) : undefined
  let short
  if (dryRun) short = { access_token: 'DRYIGSHORT', user_id: fakeId(`ig:${seed}`, 17), permissions: 'instagram_business_basic' }
  else {
    const r = await fetchImpl('https://api.instagram.com/oauth/access_token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cfg.igAppId, client_secret: cfg.igAppSecret, grant_type: 'authorization_code', redirect_uri: cfg.redirectUri, code: String(code).replace(/#_$/, '') }).toString(),
      signal: AbortSignal.timeout(15000) })
    const b = await r.json().catch(() => ({}))
    short = Array.isArray(b?.data) ? b.data[0] : b
    if (!r.ok || !short?.access_token) throw mapGraphError(r.status, b?.error ? b : { error: { message: b?.error_message || 'code exchange failed', code: b?.code } })
  }
  const ig = graphClient({ host: 'https://graph.instagram.com', fetch: fetchImpl, dryRun, dry, token: short.access_token })
  const long = await ig('GET', 'access_token', { grant_type: 'ig_exchange_token', client_secret: cfg.igAppSecret })
  const token = long?.access_token || short.access_token
  const me = await graphClient({ host: 'https://graph.instagram.com', version: cfg.version, token, fetch: fetchImpl, dryRun, dry })('GET', 'me', { fields: 'user_id,username,name,account_type' })
  const id = String(me?.user_id || me?.id || short.user_id || '')
  if (!/^[0-9]+$/.test(id)) throw new GraphError('meta_error', 'Instagram did not return an account id')
  const expiresIn = Number(long?.expires_in || 0)
  const scopes = String(short.permissions || '').split(',').map(s => s.trim()).filter(Boolean)
  return { metaUserId: String(short.user_id || id), scopes, dataAccessExpiresAt: null,
    accounts: [{ platform: 'instagram', account_id: id, username: me?.username || null, display_name: me?.name || null, page_id: null, token, token_kind: 'ig_user',
                 expires_at: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null, auth_kind: 'instagram_login' }] }
}

// ── storage: our copy of each image (Instagram / Facebook CDN URLs expire) ──
export function makeStore(env, fetchImpl = fetch, deps = {}) {
  if (deps.store) return deps.store
  if (uploadsOnR2(env)) {
    const r2 = deps.r2 || makeR2(r2Config(env), fetchImpl)
    return {
      kind: 'r2',
      async put(key, buf) { await r2.put(key, buf, { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' }); return r2.publicUrl(key) },
      async del(keys) { for (const k of keys) { try { await r2.del(k) } catch { /* best effort */ } } },
      url: (key) => r2.publicUrl(key),
    }
  }
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  return {
    kind: 'supabase',
    async put(k, buf) {
      if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set')
      const r = await fetchImpl(`${SUPABASE_URL}/storage/v1/object/flyers/${k}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'image/jpeg', 'x-upsert': 'true', 'cache-control': '31536000' }, body: buf })
      if (!r.ok) throw new Error(`storage upload failed (${r.status})`)
      return SUPABASE_PUBLIC_FLYERS + k
    },
    async del(keys) {
      if (!key || !keys.length) return
      await fetchImpl(`${SUPABASE_URL}/storage/v1/object/flyers`, { method: 'DELETE', headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: keys }) }).catch(() => null)
    },
    url: (k) => SUPABASE_PUBLIC_FLYERS + k,
  }
}

const META_CDN = /^https:\/\/([a-z0-9-]+\.)*(cdninstagram\.com|fbcdn\.net|fbsbx\.com|facebook\.com|instagram\.com)\//i
// Download one CDN image (Meta CDN hosts only: no open fetch), normalise to JPEG (max 2048 px), -> {buf, width, height, sha256}
export async function fetchImage(url, { fetch: fetchImpl = fetch, dryRun = false } = {}) {
  let raw
  if (dryRun && url.startsWith('https://dry-run.invalid/')) raw = await dryImage(url)
  else {
    if (!META_CDN.test(url)) throw new Error('image is not on a Meta CDN host')
    const r = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(12000) })
    const type = r.headers.get('content-type') || ''
    const len = Number(r.headers.get('content-length') || 0)
    if (!r.ok || !/^image\//i.test(type)) throw new Error(`image download failed (${r.status} ${type.slice(0, 40)})`)
    if (len > MAX_IMAGE_BYTES) throw new Error('image is too large')
    raw = Buffer.from(await r.arrayBuffer())
    if (raw.byteLength > MAX_IMAGE_BYTES) throw new Error('image is too large')
  }
  const out = await sharp(raw, { failOn: 'none', animated: false }).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#000' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer({ resolveWithObject: true })
  return { buf: out.data, width: out.info.width, height: out.info.height, sha256: createHash('sha256').update(out.data).digest('hex') }
}

// ── classifier ──
export async function classify(candidate, coverUrl, cfg, { fetch: fetchImpl = fetch, dryRun = false, log = () => {} } = {}) {
  const h = captionScore(candidate.caption)
  let v = null
  if (cfg.useVision && cfg.xaiKey && !dryRun && coverUrl) {
    try {
      const r = await fetchImpl('https://api.x.ai/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${cfg.xaiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(buildVisionRequest({ imageUrl: coverUrl, model: cfg.classifyModel })), signal: AbortSignal.timeout(20000) })
      if (r.ok) v = parseVisionVerdict(await r.json().catch(() => null))
      else log({ classify_http: r.status })
    } catch (e) { log({ classify_error: String(e?.message || e).slice(0, 120) }) }
  }
  return combineVerdict(h, v)
}

// ── one connection ──
// conn = social_connection_token row. -> { id, fetched, new, flyers, skipped, errors[], status }
export async function syncConnection(conn, ctx, { deadline = Date.now() + 45000, max = MAX_ITEMS_PER_SYNC } = {}) {
  const { cfg, svc, store, log = () => {} } = ctx
  const fetchImpl = ctx.fetch || fetch
  const dryRun = cfg.dryRun
  const out = { id: conn.id, platform: conn.platform, fetched: 0, new: 0, flyers: 0, skipped: 0, errors: [] }
  if (!conn.token_ciphertext) { await svc('social_connection_mark', { p_id: conn.id, p_status: 'reauth_needed', p_error: 'no token: connect again' }); return { ...out, status: 'reauth_needed' } }
  if (!conn.can_create) return { ...out, status: 'skipped_no_access' }
  let token
  try { token = openToken(conn.token_ciphertext, cfg.tokenKey) } catch { await svc('social_connection_mark', { p_id: conn.id, p_status: 'reauth_needed', p_error: 'token could not be read: connect again' }); return { ...out, status: 'reauth_needed' } }
  const igLogin = conn.auth_kind === 'instagram_login'
  const dry = dryRun ? dryGraph(conn.account_id) : undefined
  try {
    // Instagram Login tokens: refresh when >= 24 h old and within 10 days of expiry (60 days each time).
    if (igLogin && conn.token_expires_at) {
      const exp = Date.parse(conn.token_expires_at), issued = Date.parse(conn.token_refreshed_at || conn.token_issued_at || 0)
      if (exp < Date.now()) { await svc('social_connection_mark', { p_id: conn.id, p_status: 'reauth_needed', p_error: 'Instagram token expired: connect again' }); return { ...out, status: 'reauth_needed' } }
      if (exp - Date.now() < REFRESH_WINDOW_MS && Date.now() - issued > DAY_MS) {
        const r = await graphClient({ host: 'https://graph.instagram.com', token, fetch: fetchImpl, dryRun, dry })('GET', 'refresh_access_token', { grant_type: 'ig_refresh_token' })
        if (r?.access_token) {
          token = r.access_token
          await svc('social_connection_mark', { p_id: conn.id, p_token_ciphertext: sealToken(token, cfg.tokenKey), p_token_expires_at: new Date(Date.now() + Number(r.expires_in || 5184000) * 1000).toISOString() })
          out.refreshed = true
        }
      }
    }
    const g = graphClient({ host: igLogin ? 'https://graph.instagram.com' : 'https://graph.facebook.com', version: cfg.version, token, fetch: fetchImpl, dryRun, dry })
    const since = Math.floor((Date.now() - cfg.lookbackDays * DAY_MS) / 1000)
    let cands = []
    if (conn.platform === 'facebook_page') {
      const r = await g('GET', `${conn.account_id}/posts`, { fields: FB_POST_FIELDS, limit: 25, since })
      cands = (r?.data || []).map(normalizeFbPost).filter(Boolean)
    } else {
      const who = igLogin ? 'me' : conn.account_id
      const r = await g('GET', `${who}/media`, { fields: IG_MEDIA_FIELDS, limit: 25, since })
      cands = (r?.data || []).map(m => normalizeIgMedia(m)).filter(Boolean)
      try {
        const s = await g('GET', `${who}/stories`, { fields: IG_STORY_FIELDS })
        cands = cands.concat((s?.data || []).map(m => normalizeIgMedia(m, { source: 'story' })).filter(Boolean))
      } catch (e) { if (e?.code === 'meta_invalid') throw e }
    }
    const cutoff = Date.now() - cfg.lookbackDays * DAY_MS
    cands = cands.filter(c => !c.posted_at || Date.parse(c.posted_at) >= cutoff)
    out.fetched = cands.length
    const known = new Set(cands.length ? await svc('social_import_known_media', { p_platform: conn.platform, p_media_ids: cands.map(c => c.media_id) }) : [])
    const todo = cands.filter(c => !known.has(c.media_id))
    out.skipped = cands.length - todo.length
    for (const c of todo.slice(0, max)) {
      if (Date.now() > deadline - 6000) { out.deferred = true; break }
      try {
        const media = []
        for (const [i, im] of c.images.entries()) {
          const img = await fetchImage(im.url, { fetch: fetchImpl, dryRun })
          const key = importKey(conn.owner_id, conn.platform, c.media_id, i)
          const url = await store.put(key, img.buf)
          media.push({ key, url, mime: 'image/jpeg', width: img.width, height: img.height, sha256: img.sha256, child_id: im.child_id, media_type: im.media_type })
        }
        const verdict = await classify(c, media[0]?.url, cfg, { fetch: fetchImpl, dryRun, log })
        const r = await svc('social_import_upsert_item', { p_connection_id: conn.id, p_item: {
          media_id: c.media_id, source: c.source, media_type: c.media_type, permalink: c.permalink, caption: c.caption, posted_at: c.posted_at,
          media, cover_index: 0, ...verdict } })
        if (r?.inserted) { out.new += 1; if (verdict.is_flyer) out.flyers += 1 }
      } catch (e) {
        if (e?.code === 'meta_invalid') throw e
        out.errors.push(`${c.media_id}: ${redact(String(e?.message || e), token).slice(0, 160)}`)
      }
    }
    const more = todo.length > max || out.deferred
    await svc('social_connection_mark', { p_id: conn.id, p_error: out.errors.length ? out.errors.slice(0, 3).join('; ') : null, p_synced: !more })
    return { ...out, status: 'ok', more: !!more }
  } catch (e) {
    const msg = redact(String(e?.message || e), token).slice(0, 300)
    const reauth = e?.code === 'meta_invalid'
    await svc('social_connection_mark', { p_id: conn.id, p_status: reauth ? 'reauth_needed' : null, p_error: msg }).catch(() => null)
    log({ sync_failed: conn.id, error: msg })
    return { ...out, status: reauth ? 'reauth_needed' : 'error', error: msg }
  }
}

// Best-effort: make the Page's feed webhook fire for our app. -> true / false
export async function subscribePage(pageId, pageToken, cfg, { fetch: fetchImpl = fetch } = {}) {
  if (cfg.dryRun) return true
  try { const r = await graphClient({ version: cfg.version, token: pageToken, fetch: fetchImpl })('POST', `${pageId}/subscribed_apps`, { subscribed_fields: 'feed' }); return r?.success === true } catch { return false }
}

// Disconnect: stop the Page webhook for our app. Instagram Login has no token revoke endpoint; the token is deleted.
export async function revokeConnection(conn, cfg, { fetch: fetchImpl = fetch } = {}) {
  if (cfg.dryRun || !conn?.token_ciphertext) return { revoked: false, reason: cfg.dryRun ? 'dry_run' : 'no_token' }
  let token
  try { token = openToken(conn.token_ciphertext, cfg.tokenKey) } catch { return { revoked: false, reason: 'token_unreadable' } }
  try {
    if (conn.platform === 'facebook_page' && conn.auth_kind !== 'instagram_login') {
      const r = await graphClient({ version: cfg.version, token, fetch: fetchImpl })('DELETE', `${conn.account_id}/subscribed_apps`)
      return { revoked: r?.success === true, reason: 'page_unsubscribed' }
    }
    return { revoked: false, reason: conn.auth_kind === 'instagram_login' ? 'no_revoke_endpoint' : 'page_token_shared' }
  } catch (e) { return { revoked: false, reason: redact(String(e?.message || e), token).slice(0, 120) } }
}
