// Import events from a promoter's / venue's own Instagram or Facebook Page: the pure parts (no network), unit-tested in
// socialImport.test.mjs. The Graph calls and the sync live in socialImportSync.js; the HTTP routes in api/social-import/[action].js.
//
//   importEnv(env)                       env -> config (feature flag, dry run, secrets present?, URLs). Never returns secret values
//                                        except to the server code that needs them.
//   signState / verifyState              OAuth `state`: HMAC-SHA256 over {u: user id, p: provider, n: nonce, t: issued ms}, 10 min TTL.
//                                        The nonce is ALSO set as an HttpOnly cookie by /connect and must match at /callback (CSRF:
//                                        a state minted for one browser cannot be completed in another).
//   checkSignature(raw, header, secrets) X-Hub-Signature-256 = "sha256=" + hex HMAC-SHA256(raw body, app secret), timing-safe.
//   parseSignedRequest(sr, secrets)      Meta data-deletion / deauthorize `signed_request` (base64url sig . base64url JSON payload).
//   sealToken / openToken                AES-256-GCM with META_IMPORT_TOKEN_KEY (32 bytes, base64 or hex): "v1.<iv>.<tag>.<ct>".
//   normalizeIgMedia / normalizeFbPost   Graph rows -> import candidates {media_id, source, media_type, permalink, caption, posted_at, images[]}.
//   captionScore(caption)                cheap flyer heuristic, 0..1 + reasons.
//   buildVisionRequest / parseVisionVerdict   the small Grok vision yes/no call and its answer.
//   combineVerdict(h, v)                 final {is_flyer, flyer_score, classify_method, classify_reason}.
//   webhookTargets(body)                 Page ids whose feed got a new / edited post (Instagram has no new-media webhook field).
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const DEFAULT_RETURN_PATH = '/import'
export const STATE_TTL_MS = 10 * 60 * 1000
export const CSRF_COOKIE = 'he_si_csrf'
export const FB_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_metadata', 'instagram_basic', 'business_management']
export const IG_SCOPES = ['instagram_business_basic']
export const PROVIDERS = ['facebook', 'instagram']
// Admin posting (POST /api/social-import/connect {purpose: 'posting'}): the import scopes plus publishing and Instagram insights.
// Same list as POSTING_REQUEST_SCOPES in socialTargets.js. Admin-only; the callback then returns to POSTING_RETURN_PATH.
export const POSTING_SCOPES = ['pages_manage_posts', 'instagram_content_publish', 'instagram_manage_insights']
export const POSTING_RETURN_PATH = '/admin/social'

const t = (env, k) => (env[k] == null ? '' : String(env[k]).trim())
const on = (v) => /^(1|true|yes|on)$/i.test(v)

export function importEnv(env = process.env) {
  const origin = (t(env, 'PUBLIC_SITE_ORIGIN') || 'https://highenergy.app').replace(/\/+$/, '')
  const cfg = {
    enabled: on(t(env, 'META_IMPORT_ENABLED')),
    dryRun: on(t(env, 'META_IMPORT_DRY_RUN')),
    // META_IMPORT_APP_* = a separate Meta app for import; falls back to the admin-posting app's META_APP_*
    appId: t(env, 'META_IMPORT_APP_ID') || t(env, 'META_APP_ID'), appSecret: t(env, 'META_IMPORT_APP_SECRET') || t(env, 'META_APP_SECRET'),
    configId: t(env, 'META_IMPORT_CONFIG_ID'),
    // Facebook Login for Business only: a configuration that includes the publish permissions (falls back to configId)
    postingConfigId: t(env, 'META_POSTING_CONFIG_ID'),
    igAppId: t(env, 'META_IG_APP_ID'), igAppSecret: t(env, 'META_IG_APP_SECRET'),
    stateSecret: t(env, 'META_IMPORT_STATE_SECRET'), tokenKey: t(env, 'META_IMPORT_TOKEN_KEY'),
    verifyToken: t(env, 'META_IMPORT_VERIFY_TOKEN'),
    version: /^v\d+\.\d+$/.test(t(env, 'META_GRAPH_VERSION')) ? t(env, 'META_GRAPH_VERSION') : 'v24.0',
    origin,
    redirectUri: t(env, 'META_IMPORT_REDIRECT_URI') || `${origin}/api/social-import/callback`,
    returnPath: /^\/[A-Za-z0-9/_-]*$/.test(t(env, 'META_IMPORT_RETURN_PATH')) ? t(env, 'META_IMPORT_RETURN_PATH') : DEFAULT_RETURN_PATH,
    classifier: ['heuristic', 'vision', 'auto'].includes(t(env, 'META_IMPORT_CLASSIFIER')) ? t(env, 'META_IMPORT_CLASSIFIER') : 'auto',
    xaiKey: t(env, 'XAI_API_KEY') || t(env, 'GROK_API_KEY'),
    classifyModel: t(env, 'META_IMPORT_CLASSIFY_MODEL') || t(env, 'GROK_MODEL') || 'grok-4.3',
    lookbackDays: Math.min(Math.max(parseInt(t(env, 'META_IMPORT_LOOKBACK_DAYS'), 10) || 14, 1), 90),
  }
  cfg.useVision = cfg.classifier === 'vision' || (cfg.classifier === 'auto' && !!cfg.xaiKey)
  cfg.igLogin = !!(cfg.igAppId && cfg.igAppSecret)
  const need = { META_IMPORT_APP_ID: cfg.appId, META_IMPORT_APP_SECRET: cfg.appSecret, META_IMPORT_STATE_SECRET: cfg.stateSecret.length >= 32 ? 'ok' : '',
                 META_IMPORT_TOKEN_KEY: keyBytes(cfg.tokenKey) ? 'ok' : '' }
  cfg.missing = Object.entries(need).filter(([, v]) => !v).map(([k]) => k)
  cfg.configured = cfg.missing.length === 0
  return cfg
}

// ── base64url ──
export const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')

export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''))
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

// ── OAuth state + CSRF nonce ──
export function newNonce() { return b64u(randomBytes(18)) }

export function signState({ userId, provider, nonce, now = Date.now(), purpose = null }, secret) {
  if (!secret || secret.length < 32) throw new Error('META_IMPORT_STATE_SECRET must be at least 32 characters')
  const payload = b64u(JSON.stringify({ u: userId, p: provider, n: nonce, t: now, ...(purpose === 'posting' ? { k: 'post' } : {}) }))
  return `${payload}.${b64u(createHmac('sha256', secret).update(payload).digest())}`
}

// -> { ok: true, userId, provider, nonce, purpose? } | { ok: false, code }. purpose: 'posting' (admin posting connect) or absent.
export function verifyState(state, { secret, cookieNonce, now = Date.now(), ttl = STATE_TTL_MS } = {}) {
  if (typeof state !== 'string' || state.length > 600 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(state)) return { ok: false, code: 'bad_state' }
  const [payload, sig] = state.split('.')
  if (!secret || !safeEqual(sig, b64u(createHmac('sha256', secret).update(payload).digest()))) return { ok: false, code: 'bad_state' }
  let p
  try { p = JSON.parse(unb64u(payload).toString('utf8')) } catch { return { ok: false, code: 'bad_state' } }
  if (!p || !/^[0-9a-f-]{36}$/i.test(p.u || '') || !PROVIDERS.includes(p.p) || typeof p.n !== 'string' || !Number.isFinite(p.t)) return { ok: false, code: 'bad_state' }
  if (now - p.t > ttl || p.t - now > 60_000) return { ok: false, code: 'state_expired' }
  if (!safeEqual(p.n, cookieNonce)) return { ok: false, code: 'csrf' }
  if (p.k != null && p.k !== 'post') return { ok: false, code: 'bad_state' }
  return { ok: true, userId: p.u, provider: p.p, nonce: p.n, ...(p.k === 'post' ? { purpose: 'posting' } : {}) }
}

export function readCookie(req, name) {
  const raw = req.headers?.cookie || ''
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1))
  }
  return ''
}

export function csrfCookie(nonce, { maxAge = STATE_TTL_MS / 1000 } = {}) {
  return `${CSRF_COOKIE}=${nonce ? encodeURIComponent(nonce) : ''}; Path=/api/social-import; HttpOnly; Secure; SameSite=Lax; Max-Age=${nonce ? maxAge : 0}`
}

export function authorizeUrl(cfg, { provider, state, purpose = null }) {
  if (provider === 'instagram') {
    const u = new URL('https://www.instagram.com/oauth/authorize')
    u.searchParams.set('client_id', cfg.igAppId); u.searchParams.set('redirect_uri', cfg.redirectUri)
    u.searchParams.set('response_type', 'code'); u.searchParams.set('scope', IG_SCOPES.join(',')); u.searchParams.set('state', state)
    return u.toString()
  }
  const u = new URL(`https://www.facebook.com/${cfg.version}/dialog/oauth`)
  u.searchParams.set('client_id', cfg.appId); u.searchParams.set('redirect_uri', cfg.redirectUri)
  u.searchParams.set('response_type', 'code'); u.searchParams.set('state', state)
  // Facebook Login for Business: the configuration (config_id) carries the permissions; classic scope otherwise.
  // Posting: the publish permissions on top (or the posting configuration when Login for Business is used).
  const posting = purpose === 'posting'
  const configId = posting ? (cfg.postingConfigId || cfg.configId) : cfg.configId
  if (configId) u.searchParams.set('config_id', configId)
  else u.searchParams.set('scope', (posting ? [...FB_SCOPES, ...POSTING_SCOPES] : FB_SCOPES).join(','))
  // As the original site did: show the permission + Page / Instagram selection screens again on every connect, so a Page that
  // was not granted to this app before can be granted now (without it Facebook may reuse the earlier, empty selection).
  u.searchParams.set('auth_type', 'rerequest')
  return u.toString()
}

// ── webhooks ──
export function checkSignature(raw, header, secrets) {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(header || '').trim())
  if (!m) return false
  const body = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw ?? ''), 'utf8')
  return (secrets || []).filter(Boolean).some(s => safeEqual(m[1].toLowerCase(), createHmac('sha256', s).update(body).digest('hex')))
}

const FEED_ITEMS = new Set(['post', 'photo', 'status', 'video', 'share'])
// Page webhooks (object "page", field "feed"): a new or edited post -> sync that Page and its linked Instagram account.
export function webhookTargets(body) {
  const out = { pages: [], instagram: [] }
  if (!body || typeof body !== 'object' || !Array.isArray(body.entry)) return out
  for (const e of body.entry) {
    const id = String(e?.id || '')
    if (!/^[0-9]{1,40}$/.test(id)) continue
    if (body.object === 'page') {
      const hit = (e.changes || []).some(c => c?.field === 'feed' && FEED_ITEMS.has(c?.value?.item) && ['add', 'edited'].includes(c?.value?.verb))
      if (hit && !out.pages.includes(id)) out.pages.push(id)
    } else if (body.object === 'instagram') {
      // No Instagram webhook field announces new media (comments / mentions / messages / story_insights only); a
      // mention of the account is still a hint that something happened, so queue a poll.
      const hit = (e.changes || []).some(c => c?.field === 'mentions')
      if (hit && !out.instagram.includes(id)) out.instagram.push(id)
    }
  }
  return out
}

// ── data deletion / deauthorize ──
export function parseSignedRequest(sr, secrets) {
  if (typeof sr !== 'string' || sr.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(sr)) return null
  const [sig, payload] = sr.split('.')
  const ok = (secrets || []).filter(Boolean).some(s => safeEqual(b64u(createHmac('sha256', s).update(payload).digest()), sig))
  if (!ok) return null
  let data
  try { data = JSON.parse(unb64u(payload).toString('utf8')) } catch { return null }
  if (!data || String(data.algorithm || '').toUpperCase() !== 'HMAC-SHA256' || !data.user_id) return null
  return { ...data, user_id: String(data.user_id) }
}

export function confirmationCode() { return randomBytes(12).toString('hex').toUpperCase() }

// ── token sealing ──
export function keyBytes(key) {
  const s = String(key || '').trim()
  if (/^[0-9a-f]{64}$/i.test(s)) return Buffer.from(s, 'hex')
  try { const b = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); return b.length === 32 ? b : null } catch { return null }
}

export function sealToken(token, key) {
  const k = keyBytes(key); if (!k) throw new Error('META_IMPORT_TOKEN_KEY must be 32 bytes (64 hex or base64)')
  if (!token) throw new Error('no token')
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', k, iv)
  const ct = Buffer.concat([c.update(String(token), 'utf8'), c.final()])
  return `v1.${b64u(iv)}.${b64u(c.getAuthTag())}.${b64u(ct)}`
}

// Admin posting connects keep the long-lived Facebook user token beside the Page token, inside the same encrypted value.
// The outer v1 format is unchanged, so the database needs no migration. openToken still returns only the primary token,
// which keeps posting, import sync and disconnect on the Page token.
const BUNDLE_PREFIX = 'he-social-token-bundle:'

export function sealConnectionToken(account, got, key, { posting = false } = {}) {
  if (posting && account.platform === 'instagram' && account.token_kind === 'page' && got.userToken) {
    return sealToken(BUNDLE_PREFIX + JSON.stringify({ token: account.token, userToken: got.userToken, userExpiresAt: got.expiresAt || null }), key)
  }
  return sealToken(account.token, key)
}

function decryptToken(sealed, key) {
  const k = keyBytes(key); if (!k) throw new Error('META_IMPORT_TOKEN_KEY must be 32 bytes (64 hex or base64)')
  const m = /^v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(sealed || ''))
  if (!m) throw new Error('token is not sealed')
  const d = createDecipheriv('aes-256-gcm', k, unb64u(m[1]))
  d.setAuthTag(unb64u(m[2]))
  return Buffer.concat([d.update(unb64u(m[3])), d.final()]).toString('utf8')
}

export function openConnectionTokens(sealed, key) {
  const plain = decryptToken(sealed, key)
  if (!plain.startsWith(BUNDLE_PREFIX)) return { token: plain, userToken: null, userExpiresAt: null }
  let b
  try { b = JSON.parse(plain.slice(BUNDLE_PREFIX.length)) } catch { throw new Error('token bundle is invalid') }
  if (!b || typeof b.token !== 'string' || !b.token || typeof b.userToken !== 'string' || !b.userToken) throw new Error('token bundle is invalid')
  return { token: b.token, userToken: b.userToken, userExpiresAt: b.userExpiresAt || null }
}

export function openToken(sealed, key) {
  return openConnectionTokens(sealed, key).token
}

// ── media normalisation ──
const MAX_IMAGES = 10
const ts = (v) => { const d = new Date(v); return Number.isFinite(d.getTime()) ? d.toISOString() : null }
const httpsUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null)

// IG media (graph.facebook.com /{ig-id}/media or graph.instagram.com /me/media, fields IG_MEDIA_FIELDS) -> candidate.
// Images only: IMAGE -> media_url; VIDEO / REELS -> thumbnail_url (the poster frame; promo reels are often flyers);
// CAROUSEL_ALBUM -> each child's image (or thumbnail for a video child), at most 10.
export const IG_MEDIA_FIELDS = 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}'
export const IG_STORY_FIELDS = 'id,media_type,media_url,thumbnail_url,permalink,timestamp'
export const FB_POST_FIELDS = 'id,message,created_time,permalink_url,full_picture,attachments{media_type,media,target,subattachments{media_type,media,target}}'

export function normalizeIgMedia(m, { source = 'post' } = {}) {
  if (!m || !/^[0-9_]{1,60}$/.test(String(m.id || ''))) return null
  const type = String(m.media_type || '').toUpperCase()
  const img = (x) => (String(x?.media_type || '').toUpperCase() === 'VIDEO' ? httpsUrl(x?.thumbnail_url) : httpsUrl(x?.media_url) || httpsUrl(x?.thumbnail_url))
  let images = []
  if (type === 'CAROUSEL_ALBUM') {
    images = (m.children?.data || []).map((c, i) => ({ child_id: String(c?.id || i), url: img(c), media_type: String(c?.media_type || '').toUpperCase() || null }))
      .filter(x => x.url).slice(0, MAX_IMAGES)
  } else {
    const u = img(m)
    if (u) images = [{ child_id: String(m.id), url: u, media_type: type || null }]
  }
  if (!images.length) return null
  return {
    media_id: String(m.id), source, media_type: m.media_product_type === 'REELS' ? 'REELS' : (type || null),
    permalink: httpsUrl(m.permalink), caption: typeof m.caption === 'string' ? m.caption.slice(0, 5000) : null,
    posted_at: ts(m.timestamp), images,
  }
}

const FB_IMAGE = new Set(['photo', 'album', 'image', 'cover_photo', 'profile_media'])
// Page post -> candidate (photos only; video / link / share posts are skipped). Dedupe key = the post id.
export function normalizeFbPost(p) {
  if (!p || !/^[0-9_]{1,80}$/.test(String(p.id || ''))) return null
  const att = p.attachments?.data?.[0]
  const subs = att?.subattachments?.data
  let images = []
  if (Array.isArray(subs) && subs.length) {
    images = subs.map((s, i) => ({ child_id: String(s?.target?.id || `${p.id}:${i}`), url: FB_IMAGE.has(String(s?.media_type || '').toLowerCase()) ? httpsUrl(s?.media?.image?.src) : null, media_type: s?.media_type || null }))
      .filter(x => x.url).slice(0, MAX_IMAGES)
  } else if (att && FB_IMAGE.has(String(att.media_type || '').toLowerCase()) && httpsUrl(att.media?.image?.src)) {
    images = [{ child_id: String(att.target?.id || p.id), url: att.media.image.src, media_type: att.media_type }]
  } else if (!att && httpsUrl(p.full_picture)) {
    images = [{ child_id: String(p.id), url: p.full_picture, media_type: 'photo' }]
  }
  if (!images.length) return null
  return {
    media_id: String(p.id), source: 'post', media_type: images.length > 1 ? 'ALBUM' : 'PHOTO', permalink: httpsUrl(p.permalink_url),
    caption: typeof p.message === 'string' ? p.message.slice(0, 5000) : null, posted_at: ts(p.created_time), images,
  }
}

// ── flyer heuristic (caption) ──
const MONTH = '(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)'
const DAY = '(mon|tues?|wed(nes)?|thu(rs?)?|fri|sat(ur)?|sun)(day)?'
const RULES = [
  { re: new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(st|nd|rd|th)?\\b|\\b\\d{1,2}/\\d{1,2}(/\\d{2,4})?\\b|\\b${DAY}\\b|\\btonight\\b|\\bthis (weekend|${DAY})\\b`, 'i'), w: 0.3, why: 'date' },
  { re: /\b\d{1,2}(:\d{2})?\s?(am|pm)\b|\bdoors?\b|\b\d{1,2}\s?-\s?\d{1,2}\s?(am|pm)?\b/i, w: 0.2, why: 'time' },
  { re: /\b(party|concert|show(case)?|live|tickets?|rsvp|link in bio|presents|hosted by|host(s|ed)?|line-?up|dj'?s?|special guests?|admission|cover|free (before|entry)|21\+|18\+|venue|celebrat(e|ion)|memorial|homegoing|funeral|viewing|service|brunch|day party|open mic|festival|tour|night|lounge|club|grand opening|fundraiser|benefit)\b/i, w: 0.25, why: 'event words' },
  { re: /\$\s?\d+|\bfree\b/i, w: 0.1, why: 'price' },
  { re: /(@[A-Za-z0-9._]{2,30}.*){2,}/s, w: 0.05, why: 'tags' },
  { re: /\b(address|ave(nue)?|st(reet)?\.?|blvd|rd\.?|detroit|mi\b|michigan)\b/i, w: 0.1, why: 'place' },
]

export function captionScore(caption) {
  const c = String(caption || '').trim()
  if (!c) return { score: 0.35, reasons: ['no caption'] }
  let s = 0
  const reasons = []
  for (const r of RULES) if (r.re.test(c)) { s += r.w; reasons.push(r.why) }
  return { score: Math.round(Math.min(1, s) * 100) / 100, reasons: reasons.length ? reasons : ['no event cues'] }
}

// ── vision yes / no ──
export const VISION_PROMPT = 'Is this image an event flyer or poster: a graphic announcing a specific upcoming or past event (party, club night, concert, show, open mic, brunch, festival, fundraiser, memorial / funeral program, etc.) with printed event details such as a title, date, time, venue or lineup? A plain photo of people or a place, a meme, a product shot or a quote card is NOT a flyer. Answer only with the JSON object.'
export const VISION_SCHEMA = {
  type: 'json_schema',
  json_schema: { name: 'flyer_verdict', strict: true, schema: { type: 'object', additionalProperties: false, required: ['is_flyer', 'confidence', 'reason'],
    properties: { is_flyer: { type: 'boolean' }, confidence: { type: 'number' }, reason: { type: 'string' } } } },
}

export function buildVisionRequest({ imageUrl, model = 'grok-4.3' }) {
  return {
    model, temperature: 0, max_tokens: 120, response_format: VISION_SCHEMA,
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: imageUrl, detail: 'low' } }, { type: 'text', text: VISION_PROMPT }] }],
  }
}

// chat completion JSON (or just its content string) -> { is_flyer, confidence, reason } | null
export function parseVisionVerdict(resp) {
  let content = typeof resp === 'string' ? resp : resp?.choices?.[0]?.message?.content
  if (Array.isArray(content)) content = content.map(p => p?.text || '').join('')
  if (typeof content !== 'string') return null
  const m = /\{[\s\S]*\}/.exec(content.replace(/```(json)?/gi, ''))
  if (!m) return null
  let o
  try { o = JSON.parse(m[0]) } catch { return null }
  const yes = o.is_flyer === true || o.is_flyer === 'true' || o.is_flyer === 'yes'
  const no = o.is_flyer === false || o.is_flyer === 'false' || o.is_flyer === 'no'
  if (!yes && !no) return null
  let conf = Number(o.confidence)
  if (!Number.isFinite(conf)) conf = 0.7
  if (conf > 1 && conf <= 100) conf /= 100
  conf = Math.min(1, Math.max(0, conf))
  return { is_flyer: yes, confidence: Math.round(conf * 100) / 100, reason: String(o.reason || '').replace(/\s+/g, ' ').slice(0, 200) }
}

export function combineVerdict(h, v) {
  if (v) {
    const p = v.is_flyer ? v.confidence : 1 - v.confidence
    const score = Math.round((0.8 * p + 0.2 * h.score) * 100) / 100
    return { is_flyer: score >= 0.5, flyer_score: score, classify_method: 'vision', classify_reason: `${v.is_flyer ? 'flyer' : 'not a flyer'}: ${v.reason || 'vision'}`.slice(0, 300) }
  }
  return { is_flyer: h.score >= 0.45, flyer_score: h.score, classify_method: 'heuristic', classify_reason: h.reasons.join(', ').slice(0, 300) }
}

// Storage key for a copied image: the user's own upload folder (same rules as /api/media-upload), so the create flow can
// publish it as flyer_url without uploading it again.
export function importKey(ownerId, platform, mediaId, index) {
  const p = platform === 'facebook_page' ? 'fb' : 'ig'
  const id = String(mediaId).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80)
  return `u/${String(ownerId).toLowerCase()}/social-${p}-${id}-${index}.jpg`
}
