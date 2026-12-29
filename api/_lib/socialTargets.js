// Admin posting targets: which connected Facebook Pages / Instagram accounts an admin post goes to, and which token each uses.
// Pure (no network); unit-tested in socialTargets.test.mjs. The HTTP side is api/social/[action].js (publishOne).
//
// Targets are Pages / IG professional accounts an admin connected through the site's own Facebook login
// (POST /api/social-import/connect {purpose: 'posting'}). Their Page tokens are the ones import already stores, sealed with
// META_IMPORT_TOKEN_KEY in he_private.social_tokens; an admin turns a connection on as a posting target at /admin/social.
// Resolution order per platform:
//   1. enabled posting targets (supabase: social_post_targets_for)  -> one Graph post per target, each with its own Page token
//   2. the legacy env config (META_SYSTEM_USER_TOKEN + META_PAGE_ID / META_IG_BUSINESS_ID) -> one post, as before
//   3. META_DRY_RUN=1 -> a placeholder target (nothing is posted)
//   4. nothing -> meta_not_configured
// Tokens never leave the server: targets carry the sealed ciphertext and are opened only right before the Graph call.

// Permissions a connection needs to publish (Facebook Login, Page token). Kept in step with he_post_missing_scopes() in SQL.
export const POST_SCOPES = {
  facebook_page: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
  instagram: ['instagram_basic', 'instagram_content_publish', 'pages_read_engagement'],
}
// What the posting connect asks Facebook for (on top of the import scopes).
export const POSTING_REQUEST_SCOPES = ['pages_manage_posts', 'instagram_content_publish', 'instagram_manage_insights']
// Instagram lookups are separate from publishing: a missing lookup permission must not stop existing posts.
export const DISCOVERY_SCOPES = ['instagram_basic', 'instagram_manage_insights', 'pages_read_engagement']
export const DISCOVERY_RECONNECT_MESSAGE = 'Reconnect to enable Instagram lookups. Connect Facebook for posting under Admin → Posting accounts and allow all requested permissions.'

export const platformOf = (connPlatform) => (connPlatform === 'facebook_page' ? 'facebook' : connPlatform === 'instagram' ? 'instagram' : null)

export function missingPostScopes(conn) {
  const need = POST_SCOPES[conn?.platform] || []
  const have = new Set(Array.isArray(conn?.scopes) ? conn.scopes.map(String) : [])
  return need.filter(s => !have.has(s))
}

const nameOf = (c) => String(c?.username ? `@${c.username}` : c?.display_name || c?.account_id || 'this account').slice(0, 80)

// Why a connection cannot be posted to right now, or null. Codes: reconnect_for_posting (permission missing),
// reconnect (token gone / expired / revoked), unsupported (Instagram Login), not_allowed (owner is not an admin).
export function targetProblem(conn, { now = Date.now() } = {}) {
  if (!conn) return { code: 'not_found', message: 'That account is no longer connected' }
  const name = nameOf(conn)
  if (conn.owner_is_admin === false) return { code: 'not_allowed', message: `${name} was connected by someone who is not an admin` }
  if (conn.status && conn.status !== 'active') return { code: 'reconnect', message: `${name} needs to be reconnected (${conn.status}). Reconnect it under Admin → Posting accounts.` }
  if (conn.auth_kind === 'instagram_login') return { code: 'unsupported', message: `${name} was connected with Instagram Login. Reconnect it through Facebook to post.` }
  if (!conn.token_ciphertext) return { code: 'reconnect', message: `${name} has no stored token. Reconnect it under Admin → Posting accounts.` }
  const exp = conn.token_expires_at ? Date.parse(conn.token_expires_at) : NaN
  if (Number.isFinite(exp) && exp <= now) return { code: 'reconnect', message: `${name}'s token expired. Reconnect it under Admin → Posting accounts.` }
  const missing = missingPostScopes(conn)
  if (missing.length) return { code: 'reconnect_for_posting', missing, message: `${name} is missing posting permission (${missing.join(', ')}). Reconnect with posting permission under Admin → Posting accounts.` }
  return null
}

// rows: social_post_targets_for() output (null = the RPC is not deployed yet). meta: metaEnv(). -> { source, targets, error? }
// target: { key, source, connection_id?, account_id, label, token_ciphertext?, problem? }
export function resolveTargets(platform, rows, meta, { now = Date.now() } = {}) {
  if (platform !== 'facebook' && platform !== 'instagram') throw new Error(`unknown platform ${platform}`)
  const mine = (Array.isArray(rows) ? rows : []).filter(r => platformOf(r.platform) === platform && r.enabled !== false)
  if (mine.length) {
    const seen = new Set()
    const targets = []
    for (const r of mine) {
      if (!r.connection_id || seen.has(r.connection_id)) continue
      seen.add(r.connection_id)
      targets.push({ key: `conn:${r.connection_id}`, source: 'connection', connection_id: r.connection_id, account_id: String(r.account_id || ''),
                     label: nameOf(r), token_ciphertext: r.token_ciphertext || null, token_kind: r.token_kind || null,
                     scopes: Array.isArray(r.scopes) ? r.scopes.map(String) : [], problem: targetProblem(r, { now }) })
    }
    return { source: 'connections', targets }
  }
  const envId = platform === 'facebook' ? meta?.pageId : meta?.igId
  if (meta?.configured && envId) return { source: 'env', targets: [{ key: `env:${envId}`, source: 'env', account_id: envId, label: platform === 'facebook' ? 'META_PAGE_ID' : 'META_IG_BUSINESS_ID', problem: null }] }
  if (meta?.dryRun) return { source: 'dry', targets: [{ key: 'dry', source: 'dry', account_id: envId || (platform === 'facebook' ? 'DRY_PAGE' : 'DRY_IG'), label: 'dry run', problem: null }] }
  return {
    source: 'none', targets: [],
    error: { code: 'meta_not_configured', message: `No ${platform === 'facebook' ? 'Facebook Page' : 'Instagram account'} to post to. Connect one with posting permission under Admin → Posting accounts.` },
  }
}

// The token for one target, server side only. openToken = socialImport.openToken (AES-GCM, META_IMPORT_TOKEN_KEY).
export function tokenFor(target, { meta, tokenKey, openToken }) {
  if (target.source === 'env') return meta.token
  if (target.source === 'dry') return meta.token || ''
  if (!tokenKey) { const e = new Error('META_IMPORT_TOKEN_KEY is not set, so stored Page tokens cannot be read'); e.code = 'meta_not_configured'; throw e }
  try { return openToken(target.token_ciphertext, tokenKey) } catch {
    const e = new Error(`${target.label}: the stored token could not be read. Reconnect it under Admin → Posting accounts.`); e.code = 'reconnect'; throw e
  }
}

// Business Discovery needs a Facebook User (or system user) token, not a Page token.
export function discoveryCredentials(target, { meta, tokenKey, openConnectionTokens, now = Date.now() }) {
  if (target.source === 'env') return { token: meta.token || '', secrets: [], problem: null }
  if (target.source !== 'connection') return { token: '', secrets: [], problem: null }
  const have = new Set(Array.isArray(target.scopes) ? target.scopes : [])
  const missing = DISCOVERY_SCOPES.filter(s => !have.has(s))
  if (!tokenKey) { const e = new Error('META_IMPORT_TOKEN_KEY is not set'); e.code = 'meta_not_configured'; throw e }
  let opened
  try { opened = openConnectionTokens(target.token_ciphertext, tokenKey) } catch {
    const e = new Error('The Instagram connection could not be opened'); e.code = 'reconnect'; throw e
  }
  const directUser = target.token_kind === 'user'
  const token = opened.userToken || (directUser ? opened.token : '')
  const expires = opened.userExpiresAt ? Date.parse(opened.userExpiresAt) : NaN
  const expired = Number.isFinite(expires) && expires <= now
  const secrets = [opened.token, opened.userToken].filter(Boolean)
  if (missing.length || !token || expired) {
    const detail = missing.length ? ' Missing permission: ' + missing.join(', ') + '.' : expired ? ' The Facebook user token expired.' : ' This connection has no saved Facebook user token.'
    return { token: '', secrets, problem: { code: 'reconnect_for_discovery', missing, message: DISCOVERY_RECONNECT_MESSAGE + detail } }
  }
  return { token, secrets, problem: null }
}

// Per-target outcomes -> what social_post_finish records for the platform row.
// results: [{ label, status: posted|skipped|failed, external_id?, permalink?, error?, code? }]
export function summarize(results) {
  const list = Array.isArray(results) ? results : []
  const done = list.filter(r => r.status === 'posted' || r.status === 'skipped')
  const failed = list.filter(r => r.status === 'failed')
  const first = done.find(r => r.external_id) || null
  if (list.length && !failed.length) return { ok: true, external_id: first?.external_id ?? null, permalink: first?.permalink ?? null }
  const head = failed[0]?.code || 'meta_error'
  const parts = failed.map(r => `${r.label}: ${String(r.error || r.code || 'failed').replace(/^[a-z_]+:\s*/, '')}`)
  const note = done.length ? ` (posted to ${done.map(r => r.label).join(', ')}; posting again only retries the failed account${failed.length > 1 ? 's' : ''})` : ''
  return {
    ok: false, code: head, rateLimitedOnly: failed.length > 0 && failed.every(r => r.code === 'meta_rate_limited'),
    error: `${head}: ${parts.join('; ')}${note}`.slice(0, 900),
  }
}
