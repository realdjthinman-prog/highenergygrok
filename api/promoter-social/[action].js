// Per-promoter social posting API: one Vercel function for all /api/promoter-social/* actions.
//   GET  /api/promoter-social/status                 auth       feature flag + allow-list + connected accounts (no tokens)
//   GET  /api/promoter-social/event?event_id=        auth+allow event details, flyer/MP4 media options, suggested caption, post log
//   POST /api/promoter-social/connect                auth+allow { provider: 'meta'|'tiktok', return_to } -> { authorize_url } + HttpOnly CSRF/PKCE cookie
//   GET  /api/promoter-social/meta-callback          oauth      code -> long-lived token -> Pages + IG accounts -> encrypted in Supabase -> 302
//   GET  /api/promoter-social/tiktok-callback        oauth      code + PKCE verifier -> access+refresh tokens -> encrypted in Supabase -> 302
//   POST /api/promoter-social/disconnect             auth+allow { account_id } -> revokes TikTok token (best effort), deletes encrypted tokens
//   GET  /api/promoter-social/tiktok-creator-info    auth+allow ?account_id= -> auto-refreshes token if needed -> creator_info/query
//   POST /api/promoter-social/post                   auth+allow { event_id, account_ids, caption, media_kind, media_url, tiktok_settings } -> publishes & logs
//   POST /api/promoter-social/post-status            auth+allow { post_id } -> polls async IG Reel or TikTok publish status
//   GET|HEAD|POST /api/promoter-social/meta-data-deletion  Meta signed_request -> deletes user's connections+tokens -> { url, confirmation_code }
//   GET|HEAD|POST /api/promoter-social/meta-deauthorize    Meta signed_request -> same deletion
//   GET|HEAD|POST /api/promoter-social/tiktok-webhook      TikTok revoke/deauthorize webhook -> deletes user's TikTok tokens+account
//   GET  /api/promoter-social/deletion-status?code=  public     HTML confirmation status page for Meta / TikTok data deletion
import { randomBytes } from 'node:crypto'
import { bearer, userFromToken, serviceRpc, readJson, sendJson } from '../_lib/supabaseAdmin.js'
import { createGraph, redact } from '../_lib/meta.js'
import {
  promoterSocialEnv,
  isPromoterAllowed,
  sealToken,
  openToken,
  sanitizeReturnPath,
  generatePkce,
  signOAuthState,
  verifyOAuthState,
  buildOAuthCookie,
  readOAuthCookie,
  buildMetaAuthorizeUrl,
  exchangeMetaOAuthCode,
  parseMetaSignedRequest,
  generateConfirmationCode,
  buildPromoterEventCaption,
  buildEventMediaOptions,
} from '../_lib/promoterSocial.js'
import {
  buildTikTokAuthorizeUrl,
  exchangeTikTokOAuthCode,
  refreshTikTokAccessToken,
  revokeTikTokAccessToken,
  fetchTikTokUserInfo,
  queryTikTokCreatorInfo,
  publishTikTokPost,
  fetchTikTokPublishStatus,
  verifyTikTokWebhookSignature,
  needsTokenRefresh,
  TikTokError,
} from '../_lib/tiktok.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || code)
    this.status = status
    this.code = code
  }
}

function requireMethod(req, ...allowed) {
  if (!allowed.includes(req.method)) throw new ApiError(405, 'method_not_allowed', `Expected ${allowed.join(' or ')}`)
}

async function readRawBody(req) {
  if (typeof req.body === 'string') return req.body
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8')
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body)
  const chunks = []
  for await (const c of req) chunks.push(c)
  return Buffer.concat(chunks).toString('utf8')
}

async function readFormBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body
  const raw = await readRawBody(req)
  if (!raw) return {}
  if (raw.trim().startsWith('{')) {
    try { return JSON.parse(raw) } catch { return {} }
  }
  return Object.fromEntries(new URLSearchParams(raw))
}

function redirect(res, location, cookie = null) {
  res.statusCode = 302
  res.setHeader('location', location)
  res.setHeader('cache-control', 'no-store')
  if (cookie) res.setHeader('set-cookie', cookie)
  res.end()
}

function appendQuery(path, params) {
  const u = new URL(path, 'https://placeholder.local')
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') u.searchParams.set(k, String(v))
  }
  return u.pathname + u.search
}

function ctxFor(deps = {}) {
  const env = deps.env || process.env
  const cfg = deps.cfg || promoterSocialEnv(env)
  const fetchImpl = deps.fetch || fetch
  const svcKey = env.SUPABASE_SERVICE_ROLE_KEY || ''
  const svc = deps.svc || (svcKey ? serviceRpc(svcKey, fetchImpl) : null)
  const getUser = deps.userFromToken || ((tok) => userFromToken(tok, fetchImpl))
  const log = deps.log || ((obj) => console.log(JSON.stringify({ scope: 'promoter_social', ...obj })))
  return { cfg, env, fetch: fetchImpl, svc, getUser, log }
}

function needSvc(ctx) {
  if (!ctx.svc) throw new ApiError(503, 'server_unconfigured', 'Server database credentials are not configured')
  return ctx.svc
}

async function requireUser(req, ctx) {
  const tok = bearer(req)
  const user = await ctx.getUser(tok)
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in required')
  const svc = needSvc(ctx)
  const info = await svc('promoter_social_user_info', { p_user_id: user.id })
  if (!info?.id) throw new ApiError(401, 'unauthorized', 'User not found')
  return info
}

async function requireAllowed(req, ctx) {
  const user = await requireUser(req, ctx)
  if (!ctx.cfg.enabled) throw new ApiError(503, 'feature_disabled', 'Promoter social posting is not enabled yet')
  if (!isPromoterAllowed(ctx.cfg, user)) {
    throw new ApiError(403, 'not_in_allowlist', 'Your account is not enabled for promoter social posting during review')
  }
  return user
}

async function ensureFreshTikTokToken(ctx, accountRow) {
  const acc = accountRow?.account
  if (!acc || acc.platform !== 'tiktok') throw new ApiError(400, 'invalid_account', 'Not a TikTok account')
  if (!accountRow.access_token_enc) throw new ApiError(401, 'token_missing', 'Reconnect your TikTok account')
  let accessToken = openToken(accountRow.access_token_enc, ctx.cfg.tokenKey)
  if (!needsTokenRefresh(acc.token_expires_at)) return accessToken

  if (!accountRow.refresh_token_enc) {
    await ctx.svc('promoter_social_update_tokens', {
      p_account_id: acc.id,
      p_access_token_enc: null,
      p_status: 'expired',
    })
    throw new ApiError(401, 'token_expired', 'TikTok session expired. Please reconnect your TikTok account.')
  }

  const refreshToken = openToken(accountRow.refresh_token_enc, ctx.cfg.tokenKey)
  try {
    const refreshed = await refreshTikTokAccessToken(ctx.cfg, refreshToken, ctx.fetch)
    const newAccessEnc = sealToken(refreshed.access_token, ctx.cfg.tokenKey)
    const newRefreshEnc = refreshed.refresh_token ? sealToken(refreshed.refresh_token, ctx.cfg.tokenKey) : null
    await ctx.svc('promoter_social_update_tokens', {
      p_account_id: acc.id,
      p_access_token_enc: newAccessEnc,
      p_refresh_token_enc: newRefreshEnc,
      p_token_expires_at: refreshed.token_expires_at,
      p_refresh_expires_at: refreshed.refresh_expires_at,
      p_status: 'connected',
    })
    accessToken = refreshed.access_token
    return accessToken
  } catch (e) {
    await ctx.svc('promoter_social_update_tokens', {
      p_account_id: acc.id,
      p_access_token_enc: null,
      p_status: 'expired',
    })
    throw new ApiError(401, 'token_refresh_failed', 'TikTok session expired. Please reconnect your TikTok account.')
  }
}

function accountLabel(acc) {
  if (!acc) return ''
  if (acc.platform === 'instagram' || acc.platform === 'tiktok') {
    return acc.username ? `@${String(acc.username).replace(/^@/, '')}` : acc.display_name
  }
  return acc.display_name || acc.external_account_id
}

async function handleMetaDeletion(req, ctx, source, res) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    res.statusCode = 200
    res.setHeader('content-type', 'application/json')
    res.setHeader('cache-control', 'no-store')
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true, callback: source, method: 'POST signed_request' }))
    return undefined
  }
  requireMethod(req, 'POST')
  const form = await readFormBody(req)
  const parsed = parseMetaSignedRequest(form?.signed_request, ctx.cfg.meta.deletionSecrets)
  if (!parsed) throw new ApiError(400, 'bad_signed_request', 'Invalid Meta signed_request')
  const svc = needSvc(ctx)
  const code = generateConfirmationCode()
  const out = await svc('promoter_social_delete_provider_user', {
    p_provider: 'meta',
    p_provider_user_id: parsed.user_id,
    p_code: code,
    p_source: source,
  })
  // The Events Import app shares this Meta app, so a deletion request also removes that user's import connections.
  // Best effort: a missing import function must not fail the promoter deletion.
  const imp = await svc('social_import_delete_meta_user', { p_meta_user_id: parsed.user_id, p_code: code, p_source: source }).catch(() => null)
  ctx.log({ meta_deletion: source, accounts_deleted: out?.accounts_deleted ?? 0, import_connections_deleted: imp?.connections_deleted ?? null })
  return {
    url: `${ctx.cfg.origin}/api/promoter-social/deletion-status?code=${code}`,
    confirmation_code: code,
  }
}

const actions = {
  async status(req, ctx) {
    requireMethod(req, 'GET')
    const user = await requireUser(req, ctx)
    const allowed = isPromoterAllowed(ctx.cfg, user)
    const accounts = allowed ? (await ctx.svc('promoter_social_list_accounts', { p_user_id: user.id })) || [] : []
    return {
      enabled: ctx.cfg.enabled,
      allowed,
      dry_run: ctx.cfg.dryRun,
      providers: {
        meta: ctx.cfg.meta.configured,
        tiktok: ctx.cfg.tiktok.configured,
      },
      accounts,
    }
  },

  async event(req, ctx) {
    requireMethod(req, 'GET')
    const user = await requireAllowed(req, ctx)
    const u = new URL(req.url || '/', 'http://local')
    const eventId = String(u.searchParams.get('event_id') || '').trim()
    if (!UUID_RE.test(eventId)) throw new ApiError(400, 'invalid_event_id', 'Valid event_id is required')

    const [ev, accounts, posts] = await Promise.all([
      ctx.svc('promoter_social_get_event_for_user', { p_user_id: user.id, p_event_id: eventId }),
      ctx.svc('promoter_social_list_accounts', { p_user_id: user.id }),
      ctx.svc('promoter_social_list_event_posts', { p_user_id: user.id, p_event_id: eventId }),
    ])
    if (!ev) throw new ApiError(404, 'event_not_found', 'Event not found or you do not have permission to manage it')

    return {
      event: ev,
      media_options: buildEventMediaOptions(ev),
      suggested_caption: buildPromoterEventCaption(ev, ctx.cfg.origin),
      accounts: accounts || [],
      posts: posts || [],
      dry_run: ctx.cfg.dryRun,
      providers: {
        meta: ctx.cfg.meta.configured,
        tiktok: ctx.cfg.tiktok.configured,
      },
    }
  },

  async connect(req, ctx, res) {
    requireMethod(req, 'POST')
    const user = await requireAllowed(req, ctx)
    const body = await readJson(req)
    if (!body) throw new ApiError(400, 'bad_json', 'JSON body required')
    const provider = String(body.provider || '').trim().toLowerCase()
    const returnTo = sanitizeReturnPath(body.return_to)

    if (provider !== 'meta' && provider !== 'tiktok') {
      throw new ApiError(400, 'invalid_provider', 'provider must be meta or tiktok')
    }
    if (provider === 'meta' && !ctx.cfg.meta.configured) {
      throw new ApiError(503, 'meta_not_configured', 'Meta OAuth credentials are not configured yet')
    }
    if (provider === 'tiktok' && !ctx.cfg.tiktok.configured) {
      throw new ApiError(503, 'tiktok_not_configured', 'TikTok OAuth credentials are not configured yet')
    }

    const nonce = randomBytes(16).toString('base64url')
    const pkce = provider === 'tiktok' ? generatePkce() : null
    const state = signOAuthState({ u: user.id, p: provider, n: nonce, r: returnTo }, ctx.cfg.stateSecret)

    const cookiePayload = pkce ? { n: nonce, v: pkce.verifier } : { n: nonce }
    const secure = ctx.cfg.origin.startsWith('https://')
    res.setHeader('set-cookie', buildOAuthCookie(cookiePayload, ctx.cfg.tokenKey, { secure }))

    const authorizeUrl = provider === 'meta'
      ? buildMetaAuthorizeUrl(ctx.cfg, state)
      : buildTikTokAuthorizeUrl(ctx.cfg, { state, codeChallenge: pkce.challenge })

    return { authorize_url: authorizeUrl }
  },

  async 'meta-callback'(req, ctx, res) {
    requireMethod(req, 'GET')
    const u = new URL(req.url || '/', 'http://local')
    const stateParam = u.searchParams.get('state') || ''
    const code = u.searchParams.get('code') || ''
    const oauthError = u.searchParams.get('error') || ''
    const state = verifyOAuthState(stateParam, ctx.cfg.stateSecret)
    const returnTo = sanitizeReturnPath(state?.r)
    const clearCookie = buildOAuthCookie(null, ctx.cfg.tokenKey, { secure: ctx.cfg.origin.startsWith('https://') })

    if (!state || state.p !== 'meta') {
      return redirect(res, appendQuery('/me/events', { social_error: 'invalid_state' }), clearCookie)
    }
    const cookie = ctx.cfg.tokenKey ? readOAuthCookie(req.headers?.cookie, ctx.cfg.tokenKey) : null
    if (!cookie || cookie.n !== state.n) {
      return redirect(res, appendQuery(returnTo, { social_error: 'csrf_mismatch' }), clearCookie)
    }
    if (oauthError || !code) {
      return redirect(res, appendQuery(returnTo, { social_error: oauthError || 'oauth_cancelled' }), clearCookie)
    }

    try {
      const svc = needSvc(ctx)
      const exchanged = await exchangeMetaOAuthCode(ctx.cfg, code, ctx.fetch)
      let saved = 0
      for (const acc of exchanged.accounts) {
        await svc('promoter_social_upsert_account', {
          p_user_id: state.u,
          p_platform: acc.platform,
          p_external_account_id: acc.external_account_id,
          p_provider_user_id: acc.provider_user_id,
          p_display_name: acc.display_name,
          p_username: acc.username,
          p_avatar_url: acc.avatar_url,
          p_linked_page_id: acc.linked_page_id,
          p_scopes: acc.scopes,
          p_token_expires_at: acc.token_expires_at,
          p_refresh_expires_at: null,
          p_access_token_enc: sealToken(acc.access_token, ctx.cfg.tokenKey),
          p_refresh_token_enc: null,
          p_meta_user_token_enc: acc.meta_user_token ? sealToken(acc.meta_user_token, ctx.cfg.tokenKey) : null,
        })
        saved += 1
      }
      const query = saved > 0 ? { connected: 'meta', count: String(saved) } : { social_error: 'no_pages_granted' }
      return redirect(res, appendQuery(returnTo, query), clearCookie)
    } catch (e) {
      ctx.log({ action: 'meta-callback', error: redact(String(e?.message || e), ctx.cfg.meta.appSecret).slice(0, 260) })
      return redirect(res, appendQuery(returnTo, { social_error: 'meta_exchange_failed' }), clearCookie)
    }
  },

  async 'tiktok-callback'(req, ctx, res) {
    requireMethod(req, 'GET')
    const u = new URL(req.url || '/', 'http://local')
    const stateParam = u.searchParams.get('state') || ''
    const code = u.searchParams.get('code') || ''
    const oauthError = u.searchParams.get('error') || ''
    const state = verifyOAuthState(stateParam, ctx.cfg.stateSecret)
    const returnTo = sanitizeReturnPath(state?.r)
    const clearCookie = buildOAuthCookie(null, ctx.cfg.tokenKey, { secure: ctx.cfg.origin.startsWith('https://') })

    if (!state || state.p !== 'tiktok') {
      return redirect(res, appendQuery('/me/events', { social_error: 'invalid_state' }), clearCookie)
    }
    const cookie = ctx.cfg.tokenKey ? readOAuthCookie(req.headers?.cookie, ctx.cfg.tokenKey) : null
    if (!cookie || cookie.n !== state.n || !cookie.v) {
      return redirect(res, appendQuery(returnTo, { social_error: 'csrf_mismatch' }), clearCookie)
    }
    if (oauthError || !code) {
      return redirect(res, appendQuery(returnTo, { social_error: oauthError || 'oauth_cancelled' }), clearCookie)
    }

    try {
      const svc = needSvc(ctx)
      const tok = await exchangeTikTokOAuthCode(ctx.cfg, { code, codeVerifier: cookie.v }, ctx.fetch)
      const profile = await fetchTikTokUserInfo(tok.access_token, ctx.fetch).catch(() => ({
        open_id: tok.open_id,
        display_name: 'TikTok Creator',
        username: null,
        avatar_url: null,
      }))
      const openId = profile.open_id || tok.open_id
      await svc('promoter_social_upsert_account', {
        p_user_id: state.u,
        p_platform: 'tiktok',
        p_external_account_id: openId,
        p_provider_user_id: openId,
        p_display_name: profile.display_name || 'TikTok Creator',
        p_username: profile.username,
        p_avatar_url: profile.avatar_url,
        p_linked_page_id: null,
        p_scopes: tok.scopes,
        p_token_expires_at: tok.token_expires_at,
        p_refresh_expires_at: tok.refresh_expires_at,
        p_access_token_enc: sealToken(tok.access_token, ctx.cfg.tokenKey),
        p_refresh_token_enc: tok.refresh_token ? sealToken(tok.refresh_token, ctx.cfg.tokenKey) : null,
        p_meta_user_token_enc: null,
      })
      return redirect(res, appendQuery(returnTo, { connected: 'tiktok' }), clearCookie)
    } catch (e) {
      ctx.log({ action: 'tiktok-callback', error: String(e?.message || e).slice(0, 260) })
      return redirect(res, appendQuery(returnTo, { social_error: 'tiktok_exchange_failed' }), clearCookie)
    }
  },

  async disconnect(req, ctx) {
    requireMethod(req, 'POST')
    const user = await requireAllowed(req, ctx)
    const body = await readJson(req)
    const accountId = String(body?.account_id || '').trim()
    if (!UUID_RE.test(accountId)) throw new ApiError(400, 'invalid_account_id', 'Valid account_id is required')

    const existing = await ctx.svc('promoter_social_get_account_with_tokens', {
      p_user_id: user.id,
      p_account_id: accountId,
    })
    if (existing?.account?.platform === 'tiktok' && existing.access_token_enc && ctx.cfg.tokenKey && !ctx.cfg.dryRun) {
      try {
        const token = openToken(existing.access_token_enc, ctx.cfg.tokenKey)
        await revokeTikTokAccessToken(ctx.cfg, token, ctx.fetch)
      } catch { /* best effort revoke */ }
    }
    const res = await ctx.svc('promoter_social_disconnect_account', {
      p_user_id: user.id,
      p_account_id: accountId,
    })
    return { disconnected: Boolean(res?.disconnected), account_id: accountId }
  },

  async 'tiktok-creator-info'(req, ctx) {
    requireMethod(req, 'GET')
    const user = await requireAllowed(req, ctx)
    const u = new URL(req.url || '/', 'http://local')
    const accountId = String(u.searchParams.get('account_id') || '').trim()
    if (!UUID_RE.test(accountId)) throw new ApiError(400, 'invalid_account_id', 'Valid account_id is required')

    const row = await ctx.svc('promoter_social_get_account_with_tokens', {
      p_user_id: user.id,
      p_account_id: accountId,
    })
    if (!row?.account || row.account.platform !== 'tiktok') {
      throw new ApiError(404, 'account_not_found', 'TikTok account not found')
    }
    const accessToken = ctx.cfg.dryRun ? 'dry_run_token' : await ensureFreshTikTokToken(ctx, row)
    const info = await queryTikTokCreatorInfo(accessToken, {
      fetchImpl: ctx.fetch,
      dryRun: ctx.cfg.dryRun,
      fallbackLabel: row.account.display_name || 'TikTok Creator',
    })
    return { account_id: accountId, creator_info: info }
  },

  async post(req, ctx) {
    requireMethod(req, 'POST')
    const user = await requireAllowed(req, ctx)
    const body = await readJson(req)
    if (!body) throw new ApiError(400, 'bad_json', 'JSON body required')

    const eventId = String(body.event_id || '').trim()
    if (!UUID_RE.test(eventId)) throw new ApiError(400, 'invalid_event_id', 'Valid event_id is required')

    const accountIds = (Array.isArray(body.account_ids) ? body.account_ids : [])
      .map(id => String(id || '').trim())
      .filter(id => UUID_RE.test(id))
    const uniqueAccountIds = [...new Set(accountIds)]
    if (!uniqueAccountIds.length) throw new ApiError(400, 'no_accounts', 'Select at least one connected account')

    const mediaKind = body.media_kind === 'video' ? 'video' : 'image'
    const mediaUrl = String(body.media_url || '').trim()
    if (!/^https:\/\//.test(mediaUrl)) throw new ApiError(400, 'invalid_media', 'Select a valid event flyer or video')

    const caption = String(body.caption || '').trim().slice(0, 2200)
    const tiktokSettings = body.tiktok_settings || null

    const ev = await ctx.svc('promoter_social_get_event_for_user', { p_user_id: user.id, p_event_id: eventId })
    if (!ev) throw new ApiError(404, 'event_not_found', 'Event not found or you do not have permission to manage it')

    // Ensure mediaUrl belongs to this event's flyer/media options
    const allowedMedia = buildEventMediaOptions(ev)
    const matchedMedia = allowedMedia.find(m => m.url === mediaUrl && m.kind === mediaKind)
    if (!matchedMedia) {
      throw new ApiError(400, 'media_not_on_event', 'Selected media must belong to this event')
    }

    const results = []
    for (const accId of uniqueAccountIds) {
      const row = await ctx.svc('promoter_social_get_account_with_tokens', {
        p_user_id: user.id,
        p_account_id: accId,
      })
      if (!row?.account) {
        results.push({ account_id: accId, status: 'failed', error_code: 'account_not_found', error_message: 'Connected account not found' })
        continue
      }
      const acc = row.account
      const label = accountLabel(acc)

      const logRow = await ctx.svc('promoter_social_create_post', {
        p_user_id: user.id,
        p_event_id: eventId,
        p_account_id: acc.id,
        p_platform: acc.platform,
        p_account_label: label,
        p_media_kind: mediaKind,
        p_media_url: mediaUrl,
        p_caption: caption,
        p_dry_run: ctx.cfg.dryRun,
        p_tiktok_settings: acc.platform === 'tiktok' ? tiktokSettings : null,
      })

      try {
        if (acc.platform === 'facebook_page') {
          const token = ctx.cfg.dryRun ? 'dry_run_token' : openToken(row.access_token_enc, ctx.cfg.tokenKey)
          const graph = createGraph({ version: ctx.cfg.meta.version, token, fetch: ctx.fetch, dryRun: ctx.cfg.dryRun, log: ctx.log })
          const out = mediaKind === 'video'
            ? await graph.postFacebookVideo({ pageId: acc.external_account_id, videoUrl: mediaUrl, description: caption })
            : await graph.postFacebook({ pageId: acc.external_account_id, imageUrls: [mediaUrl], caption })
          const finished = await ctx.svc('promoter_social_finish_post', {
            p_post_id: logRow.id,
            p_status: 'posted',
            p_external_post_id: out.external_id || null,
            p_permalink: out.permalink || null,
          })
          results.push(finished)
        } else if (acc.platform === 'instagram') {
          const token = ctx.cfg.dryRun ? 'dry_run_token' : openToken(row.access_token_enc, ctx.cfg.tokenKey)
          const graph = createGraph({ version: ctx.cfg.meta.version, token, fetch: ctx.fetch, dryRun: ctx.cfg.dryRun, log: ctx.log })
          const out = mediaKind === 'video'
            ? await graph.postInstagramReel({ igId: acc.external_account_id, videoUrl: mediaUrl, coverUrl: matchedMedia.poster_url, caption, maxWaitMs: 25000 })
            : await graph.postInstagram({ igId: acc.external_account_id, imageUrls: [mediaUrl], caption, maxWaitMs: 25000 })
          const isPending = Boolean(out?.pending)
          const finished = await ctx.svc('promoter_social_finish_post', {
            p_post_id: logRow.id,
            p_status: isPending ? 'processing' : 'posted',
            p_external_post_id: out.external_id || null,
            p_container_id: out.container_id || null,
            p_permalink: out.permalink || null,
          })
          results.push(finished)
        } else if (acc.platform === 'tiktok') {
          const accessToken = ctx.cfg.dryRun ? 'dry_run_token' : await ensureFreshTikTokToken(ctx, row)
          const creatorInfo = await queryTikTokCreatorInfo(accessToken, {
            fetchImpl: ctx.fetch,
            dryRun: ctx.cfg.dryRun,
            fallbackLabel: label,
          })
          const out = await publishTikTokPost({
            accessToken,
            mediaKind,
            mediaUrl,
            caption,
            settings: tiktokSettings,
            creatorInfo,
            fetchImpl: ctx.fetch,
            dryRun: ctx.cfg.dryRun,
          })
          const finished = await ctx.svc('promoter_social_finish_post', {
            p_post_id: logRow.id,
            p_status: out.status === 'posted' ? 'posted' : 'processing',
            p_external_post_id: out.publish_id,
            p_container_id: out.publish_id,
            p_permalink: null,
          })
          results.push(finished)
        }
      } catch (e) {
        const errCode = e?.code || 'post_failed'
        const errMsg = redact(String(e?.message || 'Publishing failed'), '').slice(0, 300)
        const finished = await ctx.svc('promoter_social_finish_post', {
          p_post_id: logRow.id,
          p_status: 'failed',
          p_error_code: errCode,
          p_error_message: errMsg,
        })
        results.push(finished)
      }
    }

    const posts = await ctx.svc('promoter_social_list_event_posts', { p_user_id: user.id, p_event_id: eventId })
    return { results, posts: posts || [], dry_run: ctx.cfg.dryRun }
  },

  async 'post-status'(req, ctx) {
    requireMethod(req, 'POST')
    const user = await requireAllowed(req, ctx)
    const body = await readJson(req)
    const eventId = String(body?.event_id || '').trim()
    const postId = String(body?.post_id || '').trim()
    if (!UUID_RE.test(eventId) || !UUID_RE.test(postId)) {
      throw new ApiError(400, 'invalid_input', 'Valid event_id and post_id are required')
    }
    const posts = (await ctx.svc('promoter_social_list_event_posts', { p_user_id: user.id, p_event_id: eventId })) || []
    const post = posts.find(p => p.id === postId)
    if (!post) throw new ApiError(404, 'post_not_found', 'Post not found')
    if (post.status !== 'processing' || !post.container_id || !post.account_id) return { post }

    const row = await ctx.svc('promoter_social_get_account_with_tokens', {
      p_user_id: user.id,
      p_account_id: post.account_id,
    })
    if (!row?.account) return { post }

    if (post.platform === 'instagram') {
      const token = ctx.cfg.dryRun ? 'dry_run_token' : openToken(row.access_token_enc, ctx.cfg.tokenKey)
      const graph = createGraph({ version: ctx.cfg.meta.version, token, fetch: ctx.fetch, dryRun: ctx.cfg.dryRun, log: ctx.log })
      const out = await graph.resumeInstagramReel({ igId: row.account.external_account_id, containerId: post.container_id, maxWaitMs: 12000 })
      if (out?.pending) return { post }
      const updated = await ctx.svc('promoter_social_finish_post', {
        p_post_id: post.id,
        p_status: 'posted',
        p_external_post_id: out.external_id || post.external_post_id,
        p_permalink: out.permalink || null,
      })
      return { post: updated }
    }

    if (post.platform === 'tiktok') {
      const accessToken = ctx.cfg.dryRun ? 'dry_run_token' : await ensureFreshTikTokToken(ctx, row)
      const st = await fetchTikTokPublishStatus({
        accessToken,
        publishId: post.container_id,
        fetchImpl: ctx.fetch,
        dryRun: ctx.cfg.dryRun,
      })
      if (st.status === 'PUBLISH_COMPLETE') {
        const pubId = st.publicly_available_post_id?.[0] || post.external_post_id
        const permalink = row.account.username && pubId
          ? `https://www.tiktok.com/@${encodeURIComponent(row.account.username.replace(/^@/, ''))}/video/${encodeURIComponent(pubId)}`
          : null
        const updated = await ctx.svc('promoter_social_finish_post', {
          p_post_id: post.id,
          p_status: 'posted',
          p_external_post_id: pubId,
          p_permalink: permalink,
        })
        return { post: updated }
      }
      if (st.status === 'FAILED') {
        const updated = await ctx.svc('promoter_social_finish_post', {
          p_post_id: post.id,
          p_status: 'failed',
          p_error_code: 'tiktok_publish_failed',
          p_error_message: String(st.fail_reason || 'TikTok could not publish this post').slice(0, 300),
        })
        return { post: updated }
      }
      return { post, tiktok_status: st.status }
    }

    return { post }
  },

  async 'meta-data-deletion'(req, ctx, res) {
    return handleMetaDeletion(req, ctx, 'data_deletion', res)
  },

  async 'meta-deauthorize'(req, ctx, res) {
    return handleMetaDeletion(req, ctx, 'deauthorize', res)
  },

  async 'tiktok-webhook'(req, ctx, res) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.statusCode = 200
      res.setHeader('content-type', 'application/json')
      res.setHeader('cache-control', 'no-store')
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true, callback: 'tiktok_webhook' }))
      return undefined
    }
    requireMethod(req, 'POST')
    const raw = await readRawBody(req)
    const sig = req.headers?.['tiktok-signature'] || req.headers?.['TikTok-Signature'] || ''
    if (ctx.cfg.tiktok.webhookSecret && sig) {
      if (!verifyTikTokWebhookSignature(raw, sig, ctx.cfg.tiktok.webhookSecret)) {
        throw new ApiError(401, 'bad_signature', 'Invalid TikTok webhook signature')
      }
    }
    let payload = {}
    try { payload = raw ? JSON.parse(raw) : {} } catch { throw new ApiError(400, 'bad_json', 'Invalid JSON') }
    const eventType = String(payload.event || payload.event_type || '').toLowerCase()
    const openId = String(payload.user_openid || payload.open_id || payload?.content?.user_openid || '').trim()
    if (openId && (eventType.includes('authorization.removed') || eventType.includes('revoke') || eventType.includes('deauthorize'))) {
      const svc = needSvc(ctx)
      const code = generateConfirmationCode()
      await svc('promoter_social_delete_provider_user', {
        p_provider: 'tiktok',
        p_provider_user_id: openId,
        p_code: code,
        p_source: eventType || 'tiktok_revoke',
      })
      ctx.log({ tiktok_deletion: eventType, open_id_present: true })
      return { ok: true, confirmation_code: code, status_url: `${ctx.cfg.origin}/api/promoter-social/deletion-status?code=${code}` }
    }
    return { ok: true, ignored: true }
  },

  async 'deletion-status'(req, ctx, res) {
    requireMethod(req, 'GET')
    const u = new URL(req.url || '/', 'http://local')
    const code = String(u.searchParams.get('code') || '').trim()
    const record = /^[A-Za-z0-9]{12,48}$/.test(code) && ctx.svc
      ? await ctx.svc('promoter_social_deletion_status', { p_code: code }).catch(() => null)
      : null
    const status = record?.status || 'unknown'
    const safeCode = code.replace(/[^A-Za-z0-9]/g, '')
    const detail = status === 'completed'
      ? `Completed on ${new Date(record.completed_at).toUTCString()}. Deleted ${record.accounts_deleted} connected ${record.provider} account(s) and all associated encrypted access tokens.`
      : status === 'received'
        ? 'Your data deletion request has been received and is being processed.'
        : 'We could not find a data deletion request matching this confirmation code.'

    res.statusCode = 200
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Data Deletion Status | High Energy Events</title></head><body style="font-family:system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem;background:#080808;color:#fafafa"><h1>Data Deletion Request</h1><p>Confirmation code: <b>${safeCode || 'N/A'}</b></p><p>Status: <b>${status}</b></p><p>${detail}</p><p><a href="/data-deletion" style="color:#ecae13">Data deletion instructions</a> · <a href="/privacy" style="color:#ecae13">Privacy Policy</a></p></body></html>`)
    return undefined
  },
}

export default async function handler(req, res, deps = {}) {
  const action = String(
    req.query?.action ||
    new URL(req.url || '/', 'http://local').pathname.split('/').filter(Boolean).pop() ||
    ''
  )
  const fn = Object.hasOwn(actions, action) ? actions[action] : null
  if (!fn) return sendJson(res, 404, { error: 'not_found', message: 'Unknown action' })
  const ctx = ctxFor(deps)
  try {
    const out = await fn(req, ctx, res)
    if (out !== undefined && !res.writableEnded) return sendJson(res, 200, out)
  } catch (e) {
    if (e instanceof ApiError) return sendJson(res, e.status, { error: e.code, message: e.message })
    if (e instanceof TikTokError) return sendJson(res, e.status >= 400 && e.status < 500 ? e.status : 400, { error: e.code, message: e.message })
    ctx.log({ action, error: redact(String(e?.message || e)).slice(0, 260) })
    return sendJson(res, 500, { error: 'server_error', message: 'Something went wrong' })
  }
}
