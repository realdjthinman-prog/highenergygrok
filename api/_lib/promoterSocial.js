// Per-promoter social posting helpers: config, feature flag + allow-list, AES-256-GCM token encryption,
// OAuth state + PKCE cookie signing, Meta Login OAuth token exchange & Page/IG discovery, and caption builder.
// Secrets never leave the server and are scrubbed from error messages.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { DEFAULT_GRAPH_VERSION, GRAPH_HOST, redact } from './meta.js'

export const DEFAULT_ORIGIN = 'https://highenergy.app'
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
export const CSRF_COOKIE_NAME = 'he_ps_oauth'

// Exact Meta permissions required for promoter publishing to their own Facebook Pages and linked Instagram accounts.
export const META_PROMOTER_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
  'business_management',
]

export const TIKTOK_PROMOTER_SCOPES = [
  'user.info.basic',
  'video.publish',
  'video.upload',
]

function trimEnv(env, key) {
  return env?.[key] == null ? '' : String(env[key]).trim()
}

function truthy(val) {
  return /^(1|true|yes|on)$/i.test(String(val || '').trim())
}

export function parseEncryptionKey(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  let buf = null
  if (/^[0-9a-f]{64}$/i.test(s)) buf = Buffer.from(s, 'hex')
  else {
    try { buf = Buffer.from(s, 'base64') } catch { buf = null }
  }
  return buf && buf.length === 32 ? buf : null
}

export function promoterSocialEnv(env = process.env) {
  const origin = (trimEnv(env, 'PUBLIC_SITE_ORIGIN') || DEFAULT_ORIGIN).replace(/\/+$/, '')
  const rawAllow = trimEnv(env, 'PROMOTER_SOCIAL_ALLOWLIST')
  const allowAll = rawAllow === '*'
  const allowlist = allowAll
    ? []
    : rawAllow.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)

  const tokenKeyRaw = trimEnv(env, 'TOKEN_ENCRYPTION_KEY') || trimEnv(env, 'META_IMPORT_TOKEN_KEY')
  const tokenKey = parseEncryptionKey(tokenKeyRaw)

  // Promoter posting uses the Events Import Meta app (META_IMPORT_APP_*), with an optional dedicated override.
  // META_APP_ID / META_APP_SECRET belong to the admin-posting app and are deliberately NOT used for OAuth here.
  const metaAppId = trimEnv(env, 'PROMOTER_META_APP_ID') || trimEnv(env, 'META_IMPORT_APP_ID')
  const metaAppSecret = trimEnv(env, 'PROMOTER_META_APP_SECRET') || trimEnv(env, 'META_IMPORT_APP_SECRET')
  // Data deletion / deauthorize signed_request: accept whichever configured Meta app secret signed it.
  const deletionSecrets = [...new Set([
    trimEnv(env, 'PROMOTER_META_APP_SECRET'), trimEnv(env, 'META_IMPORT_APP_SECRET'), trimEnv(env, 'META_APP_SECRET'),
  ].filter(Boolean))]
  const metaLoginConfigId = trimEnv(env, 'META_LOGIN_CONFIG_ID') || trimEnv(env, 'META_IMPORT_POSTING_CONFIG_ID')
  const metaVersionRaw = trimEnv(env, 'META_GRAPH_VERSION') || DEFAULT_GRAPH_VERSION
  const metaVersion = /^v\d+\.\d+$/.test(metaVersionRaw) ? metaVersionRaw : DEFAULT_GRAPH_VERSION

  const tiktokClientKey = trimEnv(env, 'TIKTOK_CLIENT_KEY')
  const tiktokClientSecret = trimEnv(env, 'TIKTOK_CLIENT_SECRET')
  const tiktokWebhookSecret = trimEnv(env, 'TIKTOK_WEBHOOK_SECRET') || tiktokClientSecret

  const enabled = truthy(trimEnv(env, 'PROMOTER_SOCIAL_ENABLED'))
  const dryRun = truthy(trimEnv(env, 'PROMOTER_SOCIAL_DRY_RUN')) || truthy(trimEnv(env, 'META_DRY_RUN'))

  const stateSecret = trimEnv(env, 'PROMOTER_SOCIAL_STATE_SECRET') || tokenKeyRaw || metaAppSecret || trimEnv(env, 'META_IMPORT_STATE_SECRET') || tiktokClientSecret

  return {
    enabled,
    allowAll,
    allowlist,
    dryRun,
    origin,
    tokenKey,
    stateSecret,
    meta: {
      appId: metaAppId,
      appSecret: metaAppSecret,
      configId: metaLoginConfigId,
      version: metaVersion,
      deletionSecrets,
      redirectUri: `${origin}/api/promoter-social/meta-callback`,
      configured: !!(metaAppId && metaAppSecret && tokenKey),
    },
    tiktok: {
      clientKey: tiktokClientKey,
      clientSecret: tiktokClientSecret,
      webhookSecret: tiktokWebhookSecret,
      redirectUri: `${origin}/api/promoter-social/tiktok-callback`,
      configured: !!(tiktokClientKey && tiktokClientSecret && tokenKey),
    },
  }
}

export function isPromoterAllowed(cfg, userInfo) {
  if (!cfg?.enabled || !userInfo?.id) return false
  if (cfg.allowAll) return true
  // Allow-list only: admins are not auto-allowed; list their id or email explicitly.
  const id = String(userInfo.id).trim().toLowerCase()
  const email = String(userInfo.email || '').trim().toLowerCase()
  return cfg.allowlist.includes(id) || (!!email && cfg.allowlist.includes(email))
}

function b64u(buf) {
  return Buffer.from(buf).toString('base64url')
}

function unb64u(str) {
  return Buffer.from(String(str || ''), 'base64url')
}

export function safeEqual(a, b) {
  const ab = Buffer.from(String(a ?? ''), 'utf8')
  const bb = Buffer.from(String(b ?? ''), 'utf8')
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

// ── AES-256-GCM token encryption ("v1.<iv>.<tag>.<ct>") ──
export function sealToken(plaintext, keyBuf) {
  if (!keyBuf || keyBuf.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes (base64 or 64-char hex)')
  if (typeof plaintext !== 'string' || !plaintext) throw new Error('token plaintext is required')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyBuf, iv)
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1.${b64u(iv)}.${b64u(tag)}.${b64u(ct)}`
}

export function openToken(sealed, keyBuf) {
  if (!keyBuf || keyBuf.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes')
  const parts = String(sealed || '').split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('invalid sealed token format')
  const iv = unb64u(parts[1])
  const tag = unb64u(parts[2])
  const ct = unb64u(parts[3])
  const decipher = createDecipheriv('aes-256-gcm', keyBuf, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
}

// ── OAuth state signing + PKCE ──
export function sanitizeReturnPath(path) {
  const s = String(path || '').trim()
  if (!s.startsWith('/') || s.startsWith('//') || /[\r\n]/.test(s)) return '/me/events'
  return s.slice(0, 300)
}

export function generatePkce() {
  const verifier = b64u(randomBytes(32))
  const challenge = b64u(createHash('sha256').update(verifier).digest())
  return { verifier, challenge, method: 'S256' }
}

export function signOAuthState(payload, secret, now = Date.now()) {
  if (!secret) throw new Error('OAuth state secret is not configured')
  const body = b64u(JSON.stringify({ ...payload, t: now }))
  const sig = b64u(createHmac('sha256', secret).update(body).digest())
  return `${body}.${sig}`
}

export function verifyOAuthState(state, secret, now = Date.now()) {
  if (!secret || typeof state !== 'string') return null
  const dot = state.indexOf('.')
  if (dot <= 0 || dot !== state.lastIndexOf('.')) return null
  const body = state.slice(0, dot)
  const sig = state.slice(dot + 1)
  const expected = b64u(createHmac('sha256', secret).update(body).digest())
  if (!safeEqual(sig, expected)) return null
  let data = null
  try { data = JSON.parse(unb64u(body).toString('utf8')) } catch { return null }
  if (!data || typeof data.t !== 'number' || now - data.t > OAUTH_STATE_TTL_MS || data.t - now > 60_000) return null
  return data
}

export function buildOAuthCookie(payload, keyBuf, { maxAge = OAUTH_STATE_TTL_MS / 1000, secure = true } = {}) {
  const val = payload ? encodeURIComponent(sealToken(JSON.stringify(payload), keyBuf)) : ''
  const parts = [
    `${CSRF_COOKIE_NAME}=${val}`,
    'Path=/api/promoter-social',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${payload ? Math.floor(maxAge) : 0}`,
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

export function readOAuthCookie(cookieHeader, keyBuf) {
  const raw = String(cookieHeader || '')
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    if (part.slice(0, idx).trim() === CSRF_COOKIE_NAME) {
      const val = decodeURIComponent(part.slice(idx + 1).trim())
      if (!val) return null
      try { return JSON.parse(openToken(val, keyBuf)) } catch { return null }
    }
  }
  return null
}

// ── Meta Facebook Login / Login for Business OAuth ──
export function buildMetaAuthorizeUrl(cfg, state) {
  const u = new URL(`https://www.facebook.com/${cfg.meta.version}/dialog/oauth`)
  u.searchParams.set('client_id', cfg.meta.appId)
  u.searchParams.set('redirect_uri', cfg.meta.redirectUri)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('state', state)
  if (cfg.meta.configId) {
    u.searchParams.set('config_id', cfg.meta.configId)
  } else {
    u.searchParams.set('scope', META_PROMOTER_SCOPES.join(','))
  }
  u.searchParams.set('auth_type', 'rerequest')
  return u.toString()
}

async function graphJson(url, fetchImpl, secretToRedact) {
  const r = await fetchImpl(url)
  const body = await r.json().catch(() => ({}))
  if (!r.ok || body?.error) {
    const msg = redact(String(body?.error?.message || `HTTP ${r.status}`), secretToRedact).slice(0, 260)
    throw new Error(`Meta OAuth error: ${msg}`)
  }
  return body
}

// Exchange OAuth code -> short-lived user token -> 60-day long-lived user token -> Pages + linked IG accounts.
export async function exchangeMetaOAuthCode(cfg, code, fetchImpl = fetch) {
  const v = cfg.meta.version
  // 1. Code -> short-lived user access token
  const tokenUrl = new URL(`${GRAPH_HOST}/${v}/oauth/access_token`)
  tokenUrl.searchParams.set('client_id', cfg.meta.appId)
  tokenUrl.searchParams.set('client_secret', cfg.meta.appSecret)
  tokenUrl.searchParams.set('redirect_uri', cfg.meta.redirectUri)
  tokenUrl.searchParams.set('code', code)
  const shortRes = await graphJson(tokenUrl.toString(), fetchImpl, cfg.meta.appSecret)
  const shortToken = shortRes.access_token
  if (!shortToken) throw new Error('Meta did not return an access token')

  // 2. Short-lived user token -> 60-day long-lived user token (Page tokens fetched with this do not expire unless revoked)
  const llUrl = new URL(`${GRAPH_HOST}/${v}/oauth/access_token`)
  llUrl.searchParams.set('grant_type', 'fb_exchange_token')
  llUrl.searchParams.set('client_id', cfg.meta.appId)
  llUrl.searchParams.set('client_secret', cfg.meta.appSecret)
  llUrl.searchParams.set('fb_exchange_token', shortToken)
  const llRes = await graphJson(llUrl.toString(), fetchImpl, cfg.meta.appSecret)
  const userToken = llRes.access_token || shortToken
  const expiresSec = Number(llRes.expires_in) || 60 * 24 * 3600
  const userExpiresAt = new Date(Date.now() + expiresSec * 1000).toISOString()

  // 3. Identify Meta user + granted permissions
  const meUrl = new URL(`${GRAPH_HOST}/${v}/me`)
  meUrl.searchParams.set('fields', 'id,name,permissions')
  meUrl.searchParams.set('access_token', userToken)
  const me = await graphJson(meUrl.toString(), fetchImpl, userToken)
  const metaUserId = String(me.id || '')
  const grantedScopes = (Array.isArray(me?.permissions?.data) ? me.permissions.data : [])
    .filter(p => p?.status === 'granted' && p?.permission)
    .map(p => p.permission)

  // 4. List Pages the promoter granted + any linked Instagram professional account
  const pagesUrl = new URL(`${GRAPH_HOST}/${v}/me/accounts`)
  pagesUrl.searchParams.set('fields', 'id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}')
  pagesUrl.searchParams.set('limit', '50')
  pagesUrl.searchParams.set('access_token', userToken)
  const pagesRes = await graphJson(pagesUrl.toString(), fetchImpl, userToken)
  const pages = Array.isArray(pagesRes?.data) ? pagesRes.data : []

  const accounts = []
  for (const p of pages) {
    if (!p?.id || !p?.access_token) continue
    accounts.push({
      platform: 'facebook_page',
      external_account_id: String(p.id),
      provider_user_id: metaUserId,
      display_name: String(p.name || 'Facebook Page'),
      username: null,
      avatar_url: p?.picture?.data?.url || null,
      linked_page_id: String(p.id),
      scopes: grantedScopes.length ? grantedScopes : META_PROMOTER_SCOPES,
      access_token: p.access_token,
      meta_user_token: userToken,
      token_expires_at: null, // Page token obtained via long-lived user token does not expire until revoked
    })
    const ig = p.instagram_business_account
    if (ig?.id) {
      accounts.push({
        platform: 'instagram',
        external_account_id: String(ig.id),
        provider_user_id: metaUserId,
        display_name: String(ig.name || ig.username || p.name || 'Instagram Account'),
        username: ig.username ? String(ig.username) : null,
        avatar_url: ig.profile_picture_url || null,
        linked_page_id: String(p.id),
        scopes: grantedScopes.length ? grantedScopes : META_PROMOTER_SCOPES,
        access_token: p.access_token, // IG Content Publishing uses the linked Page's access token
        meta_user_token: userToken,
        token_expires_at: null,
      })
    }
  }

  return { metaUserId, userToken, userExpiresAt, grantedScopes, accounts }
}

// ── Meta signed_request verification (for Data Deletion & Deauthorize callbacks) ──
export function parseMetaSignedRequest(sr, secret) {
  const secrets = (Array.isArray(secret) ? secret : [secret]).filter(Boolean)
  if (!secrets.length || typeof sr !== 'string' || sr.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(sr)) return null
  const [sig, payload] = sr.split('.')
  const matched = secrets.some(sec => safeEqual(sig, b64u(createHmac('sha256', sec).update(payload).digest())))
  if (!matched) return null
  let data = null
  try { data = JSON.parse(unb64u(payload).toString('utf8')) } catch { return null }
  if (!data || String(data.algorithm || '').toUpperCase() !== 'HMAC-SHA256' || !data.user_id) return null
  return { user_id: String(data.user_id), issued_at: data.issued_at || null }
}

export function generateConfirmationCode() {
  return randomBytes(12).toString('hex')
}

// ── Event share caption + media options ──
export function buildPromoterEventCaption(ev, origin = DEFAULT_ORIGIN) {
  if (!ev) return ''
  const lines = []
  if (ev.title) lines.push(String(ev.title).trim())
  const metaParts = []
  if (ev.starts_at) {
    try {
      const d = new Date(ev.starts_at)
      if (!Number.isNaN(d.getTime())) {
        metaParts.push(new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Detroit',
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        }).format(d) + ' ET')
      }
    } catch { /* ignore */ }
  }
  if (ev.venue) metaParts.push(String(ev.venue).trim())
  if (ev.city) metaParts.push(String(ev.city).trim())
  if (metaParts.length) lines.push(metaParts.join(' • '))
  const link = ev.slug
    ? `${origin.replace(/\/+$/, '')}/${encodeURIComponent(ev.slug)}`
    : `${origin.replace(/\/+$/, '')}/e/${encodeURIComponent(ev.id)}`
  lines.push(`Tickets & details: ${link}`)
  return lines.join('\n\n')
}

export function buildEventMediaOptions(ev) {
  if (!ev) return []
  const out = []
  const seen = new Set()
  const add = (kind, url, label, posterUrl = null) => {
    const clean = String(url || '').trim()
    if (!clean || !/^https:\/\//.test(clean) || seen.has(clean)) return
    seen.add(clean)
    out.push({ kind, url: clean, label, poster_url: posterUrl || null })
  }
  if (ev.flyer_media_type === 'video' && ev.flyer_media_url) {
    add('video', ev.flyer_media_url, 'Animated flyer (MP4)', ev.flyer_url || null)
  }
  if (ev.flyer_url) {
    add('image', ev.flyer_url, 'Event flyer (Image)', ev.flyer_url)
  }
  for (const m of (Array.isArray(ev.media) ? ev.media : [])) {
    if (m?.kind === 'video' && m?.url) add('video', m.url, 'Promo video (MP4)', m.poster_url || ev.flyer_url || null)
    else if (m?.kind === 'image' && m?.url) add('image', m.url, 'Promo flyer (Image)', m.url)
  }
  return out
}
