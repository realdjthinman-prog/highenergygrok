// TikTok Login Kit (OAuth 2.0 + PKCE) and Content Posting API v2 client.
// Implements every TikTok Content Posting audit requirement:
//   - PKCE (S256) authorization
//   - Token exchange, automatic refresh (24h access token -> 365d refresh token), and revocation on disconnect
//   - creator_info/query (privacy_level_options, interaction disabled flags, max_video_post_duration_sec)
//   - Strict server-side validation of TikTok UX settings (no default privacy level, commercial content rules,
//     Branded Content cannot be SELF_ONLY, consent accepted)
//   - Direct Post for video (/v2/post/publish/video/init/) and photo (/v2/post/publish/content/init/)
//   - Async publish status polling (/v2/post/publish/status/fetch/)
//   - Dry-run support (PROMOTER_SOCIAL_DRY_RUN=1) so tests never post to real accounts.
import { createHmac } from 'node:crypto'
import { safeEqual, TIKTOK_PROMOTER_SCOPES } from './promoterSocial.js'

export const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/'
export const TIKTOK_API_BASE = 'https://open.tiktokapis.com/v2'

export const TIKTOK_PRIVACY_LABELS = {
  PUBLIC_TO_EVERYONE: 'Everyone (Public)',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me (Private)',
}

export class TikTokError extends Error {
  constructor(code, message, { status = 0, tiktokCode = null } = {}) {
    super(`${code}: ${message}`)
    this.code = code
    this.status = status
    this.tiktokCode = tiktokCode
  }
}

export function scrubTikTokSecret(text, secret) {
  let s = String(text || '')
  if (secret) s = s.split(secret).join('[redacted]')
  return s.replace(/(access_token|refresh_token|client_secret)["']?\s*[:=]\s*["']?[^"'&\s,}]+/gi, '$1=[redacted]')
}

export function buildTikTokAuthorizeUrl(cfg, { state, codeChallenge }) {
  const u = new URL(TIKTOK_AUTH_URL)
  u.searchParams.set('client_key', cfg.tiktok.clientKey)
  u.searchParams.set('redirect_uri', cfg.tiktok.redirectUri)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('scope', TIKTOK_PROMOTER_SCOPES.join(','))
  u.searchParams.set('state', state)
  u.searchParams.set('code_challenge', codeChallenge)
  u.searchParams.set('code_challenge_method', 'S256')
  return u.toString()
}

async function tiktokTokenCall(params, secretToRedact, fetchImpl = fetch) {
  const body = new URLSearchParams(params)
  const r = await fetchImpl(`${TIKTOK_API_BASE}/oauth/token/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  const json = await r.json().catch(() => ({}))
  if (!r.ok || json.error || !json.access_token) {
    const msg = scrubTikTokSecret(json.error_description || json.message || `HTTP ${r.status}`, secretToRedact).slice(0, 260)
    throw new TikTokError('tiktok_auth_error', msg, { status: r.status, tiktokCode: json.error || null })
  }
  const now = Date.now()
  const expiresIn = Number(json.expires_in) || 86400
  const refreshExpiresIn = Number(json.refresh_expires_in) || 365 * 86400
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token || null,
    open_id: String(json.open_id || ''),
    scopes: String(json.scope || '').split(',').map(s => s.trim()).filter(Boolean),
    token_expires_at: new Date(now + expiresIn * 1000).toISOString(),
    refresh_expires_at: new Date(now + refreshExpiresIn * 1000).toISOString(),
  }
}

export async function exchangeTikTokOAuthCode(cfg, { code, codeVerifier }, fetchImpl = fetch) {
  return tiktokTokenCall({
    client_key: cfg.tiktok.clientKey,
    client_secret: cfg.tiktok.clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: cfg.tiktok.redirectUri,
    code_verifier: codeVerifier,
  }, cfg.tiktok.clientSecret, fetchImpl)
}

export async function refreshTikTokAccessToken(cfg, refreshToken, fetchImpl = fetch) {
  return tiktokTokenCall({
    client_key: cfg.tiktok.clientKey,
    client_secret: cfg.tiktok.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  }, cfg.tiktok.clientSecret, fetchImpl)
}

export async function revokeTikTokAccessToken(cfg, accessToken, fetchImpl = fetch) {
  if (!accessToken || !cfg?.tiktok?.clientKey || !cfg?.tiktok?.clientSecret) return
  const body = new URLSearchParams({
    client_key: cfg.tiktok.clientKey,
    client_secret: cfg.tiktok.clientSecret,
    token: accessToken,
  })
  await fetchImpl(`${TIKTOK_API_BASE}/oauth/revoke/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  }).catch(() => {})
}

export async function fetchTikTokUserInfo(accessToken, fetchImpl = fetch) {
  const r = await fetchImpl(`${TIKTOK_API_BASE}/user/info/?fields=open_id,display_name,avatar_url,username`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const json = await r.json().catch(() => ({}))
  const errCode = json?.error?.code
  if (!r.ok || (errCode && errCode !== 'ok')) {
    const msg = scrubTikTokSecret(json?.error?.message || `HTTP ${r.status}`, accessToken).slice(0, 260)
    throw new TikTokError('tiktok_user_error', msg, { status: r.status, tiktokCode: errCode || null })
  }
  const u = json?.data?.user || {}
  return {
    open_id: String(u.open_id || ''),
    display_name: String(u.display_name || u.username || 'TikTok Creator'),
    username: u.username ? String(u.username) : null,
    avatar_url: u.avatar_url || null,
  }
}

export async function queryTikTokCreatorInfo(accessToken, { fetchImpl = fetch, dryRun = false, fallbackLabel = 'TikTok Creator' } = {}) {
  if (dryRun) {
    return {
      creator_nickname: fallbackLabel,
      creator_username: null,
      creator_avatar_url: null,
      privacy_level_options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
      comment_disabled: false,
      duet_disabled: false,
      stitch_disabled: false,
      max_video_post_duration_sec: 600,
      dry_run: true,
    }
  }
  const r = await fetchImpl(`${TIKTOK_API_BASE}/post/publish/creator_info/query/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({}),
  })
  const json = await r.json().catch(() => ({}))
  const errCode = json?.error?.code
  if (!r.ok || (errCode && errCode !== 'ok')) {
    const msg = scrubTikTokSecret(json?.error?.message || `HTTP ${r.status}`, accessToken).slice(0, 260)
    const code = errCode === 'access_token_invalid' || r.status === 401 ? 'tiktok_token_invalid'
      : errCode === 'spam_risk_too_many_posts' || errCode === 'spam_risk_user_banned_from_posting' ? 'tiktok_post_blocked'
      : 'tiktok_creator_info_error'
    throw new TikTokError(code, msg, { status: r.status, tiktokCode: errCode || null })
  }
  const d = json?.data || {}
  return {
    creator_nickname: String(d.creator_nickname || fallbackLabel),
    creator_username: d.creator_username ? String(d.creator_username) : null,
    creator_avatar_url: d.creator_avatar_url || null,
    privacy_level_options: Array.isArray(d.privacy_level_options) ? d.privacy_level_options : [],
    comment_disabled: Boolean(d.comment_disabled),
    duet_disabled: Boolean(d.duet_disabled),
    stitch_disabled: Boolean(d.stitch_disabled),
    max_video_post_duration_sec: Number(d.max_video_post_duration_sec) || 600,
    dry_run: false,
  }
}

// Strict server-side enforcement of TikTok's Content Posting UX Guidelines.
export function validateTikTokPostSettings(settings, creatorInfo, mediaKind = 'video') {
  if (!settings || typeof settings !== 'object') {
    throw new TikTokError('validation', 'TikTok post settings are required (privacy level and user consent).')
  }
  const privacy = String(settings.privacy_level || '').trim()
  if (!privacy) {
    throw new TikTokError('validation', 'Please select a TikTok privacy level before posting.')
  }
  const allowedOptions = Array.isArray(creatorInfo?.privacy_level_options) ? creatorInfo.privacy_level_options : []
  if (allowedOptions.length && !allowedOptions.includes(privacy)) {
    throw new TikTokError('validation', `Selected TikTok privacy level (${privacy}) is not available for this account.`)
  }
  const commercial = Boolean(settings.commercial_content)
  const brandOrganic = commercial && Boolean(settings.brand_organic)
  const brandContent = commercial && Boolean(settings.brand_content)
  if (commercial && !brandOrganic && !brandContent) {
    throw new TikTokError('validation', 'When commercial content disclosure is on, select Your Brand, Branded Content, or both.')
  }
  if (brandContent && privacy === 'SELF_ONLY') {
    throw new TikTokError('validation', 'Branded Content visibility cannot be set to private (Only me).')
  }
  if (!settings.consent_accepted) {
    throw new TikTokError('validation', 'You must agree to TikTok\'s Music Usage Confirmation before posting.')
  }
  const allowComment = !creatorInfo?.comment_disabled && Boolean(settings.allow_comment)
  const allowDuet = mediaKind === 'video' && !creatorInfo?.duet_disabled && Boolean(settings.allow_duet)
  const allowStitch = mediaKind === 'video' && !creatorInfo?.stitch_disabled && Boolean(settings.allow_stitch)

  return {
    privacy_level: privacy,
    allow_comment: allowComment,
    allow_duet: allowDuet,
    allow_stitch: allowStitch,
    commercial_content: commercial,
    brand_organic: brandOrganic,
    brand_content: brandContent,
    consent_accepted: true,
  }
}

export async function publishTikTokPost({ accessToken, mediaKind, mediaUrl, caption, settings, creatorInfo, fetchImpl = fetch, dryRun = false }) {
  if (!/^https:\/\//.test(String(mediaUrl || ''))) {
    throw new TikTokError('validation', 'TikTok media must be a public https URL.')
  }
  const valid = validateTikTokPostSettings(settings, creatorInfo, mediaKind)
  const title = String(caption || '').trim().slice(0, 2200)

  if (dryRun) {
    return {
      publish_id: `dry_tt_${Date.now()}`,
      status: 'posted',
      kind: mediaKind,
      dry_run: true,
      validated_settings: valid,
    }
  }

  const endpoint = mediaKind === 'video'
    ? `${TIKTOK_API_BASE}/post/publish/video/init/`
    : `${TIKTOK_API_BASE}/post/publish/content/init/`

  const postInfo = {
    title,
    privacy_level: valid.privacy_level,
    disable_comment: !valid.allow_comment,
    brand_organic_toggle: valid.brand_organic,
    brand_content_toggle: valid.brand_content,
  }
  if (mediaKind === 'video') {
    postInfo.disable_duet = !valid.allow_duet
    postInfo.disable_stitch = !valid.allow_stitch
  } else {
    postInfo.description = title
  }

  const payload = mediaKind === 'video'
    ? {
        post_info: postInfo,
        source_info: {
          source: 'PULL_FROM_URL',
          video_url: mediaUrl,
        },
      }
    : {
        media_type: 'PHOTO',
        post_mode: 'DIRECT_POST',
        post_info: postInfo,
        source_info: {
          source: 'PULL_FROM_URL',
          photo_images: [mediaUrl],
          photo_cover_index: 0,
        },
      }

  const r = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify(payload),
  })
  const json = await r.json().catch(() => ({}))
  const errCode = json?.error?.code
  if (!r.ok || (errCode && errCode !== 'ok')) {
    const msg = scrubTikTokSecret(json?.error?.message || `HTTP ${r.status}`, accessToken).slice(0, 260)
    throw new TikTokError(errCode || 'tiktok_publish_error', msg, { status: r.status, tiktokCode: errCode || null })
  }
  const publishId = json?.data?.publish_id || null
  if (!publishId) throw new TikTokError('tiktok_publish_error', 'TikTok did not return a publish_id')
  return {
    publish_id: String(publishId),
    status: 'processing',
    kind: mediaKind,
    dry_run: false,
    validated_settings: valid,
  }
}

export async function fetchTikTokPublishStatus({ accessToken, publishId, fetchImpl = fetch, dryRun = false }) {
  if (dryRun) {
    return { status: 'PUBLISH_COMPLETE', publicly_available_post_id: [publishId], fail_reason: null }
  }
  const r = await fetchImpl(`${TIKTOK_API_BASE}/post/publish/status/fetch/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({ publish_id: publishId }),
  })
  const json = await r.json().catch(() => ({}))
  const errCode = json?.error?.code
  if (!r.ok || (errCode && errCode !== 'ok')) {
    const msg = scrubTikTokSecret(json?.error?.message || `HTTP ${r.status}`, accessToken).slice(0, 260)
    throw new TikTokError(errCode || 'tiktok_status_error', msg, { status: r.status, tiktokCode: errCode || null })
  }
  const d = json?.data || {}
  return {
    status: String(d.status || 'PROCESSING_UPLOAD'),
    publicly_available_post_id: Array.isArray(d.publicaly_available_post_id) ? d.publicaly_available_post_id : (Array.isArray(d.publicly_available_post_id) ? d.publicly_available_post_id : []),
    fail_reason: d.fail_reason || null,
  }
}

// Verify TikTok webhook HMAC signature header ("t=...,s=...")
export function verifyTikTokWebhookSignature(rawBody, sigHeader, secret) {
  if (!secret || !sigHeader) return false
  const parts = Object.fromEntries(
    String(sigHeader).split(',').map(p => p.split('=').map(x => x.trim())).filter(kv => kv.length === 2)
  )
  if (!parts.t || !parts.s) return false
  const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest('hex')
  return safeEqual(parts.s.toLowerCase(), expected.toLowerCase())
}

export function needsTokenRefresh(tokenExpiresAt, skewMs = 5 * 60 * 1000, now = Date.now()) {
  if (!tokenExpiresAt) return false
  const ts = new Date(tokenExpiresAt).getTime()
  if (Number.isNaN(ts)) return false
  return ts - now <= skewMs
}
