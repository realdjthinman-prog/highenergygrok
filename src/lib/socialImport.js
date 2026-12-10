import { SHARED_ERROR_COPY, parseErrorCode } from './errorCodes.js'

// Pure helpers (no React, no Supabase) for "Import events from Instagram / Facebook".
// Shaped to docs/social-import/CONTRACT.md (feat/social-flyer-import @ 404a5a9). Errors are matched on a stable code:
// RPCs put it in error.details, HTTP endpoints return { error: <code> }, the OAuth callback redirects with ?error=<code>.

export const SYNC_COOLDOWN_MS = 2 * 60 * 1000 // sync answers 429 too_soon inside this window
export const REAUTH_WARN_MS = 7 * 24 * 3600 * 1000 // data_access_expires_at within a week -> offer Reconnect

export const TABS = [['new', 'New'], ['dismissed', 'Dismissed'], ['drafted', 'Drafted'], ['published', 'Published']]
export const TAB_KEYS = TABS.map(t => t[0])
export const tabFromParam = (v) => (TAB_KEYS.includes(v) ? v : 'new')

// One line per code in the contract. Friendly, no jargon, always says what to do next.
const COPY = {
  ...SHARED_ERROR_COPY, // sign_in, he_cannot_create, gate_unavailable, network (shared with roles)
  import_disabled: 'Importing from Instagram and Facebook isn’t switched on yet.',
  meta_not_configured: 'Importing isn’t set up yet. Nothing is wrong with your account. Check back soon.',
  provider_unavailable: 'Instagram sign-in isn’t available. Connect through Facebook instead. Your Instagram comes along with your Page.',
  validation: 'Something about that request wasn’t right. Refresh and try again.',
  not_found: 'We couldn’t find that. It may already be gone. Refresh and try again.',
  too_soon: 'You just synced. Give it a couple of minutes before checking again.',
  no_media: 'We don’t have a copy of that flyer image. Upload the flyer instead.',
  analysis_failed: 'We couldn’t read that flyer. Try again, or upload the flyer instead.',
  already_published: 'That post already became an event.',
  already_linked: 'That post is already linked to a different event.',
  not_event_owner: 'That event isn’t yours, so we can’t link the post to it.',
  not_dismissed: 'Only dismissed posts can be restored.',
  // OAuth callback redirect (?error=)
  access_denied: 'You cancelled the Facebook dialog. Nothing was connected.',
  csrf: 'That sign-in link expired. Try connecting again.',
  bad_state: 'That sign-in link expired. Try connecting again.',
  state_expired: 'That sign-in link expired. Try connecting again.',
  no_pages: 'We didn’t find a Facebook Page you manage. Instagram has to be a Business or Creator account linked to a Facebook Page.',
  no_account: 'Facebook didn’t finish connecting. Try again.',
  meta_error: 'Facebook didn’t finish connecting. Try again.',
  no_code: 'Facebook didn’t finish connecting. Try again.',
  db_error: 'Facebook didn’t finish connecting. Try again.',
  account_taken: 'That account is already connected to another High Energy account. Each Instagram or Facebook account can be linked to one High Energy account at a time. Sign in to the other account to disconnect it, then connect it here.',
}
export const KNOWN_ERRORS = Object.keys(COPY)

// The same codes as a few words (error banners on the Profile screen). Never longer than one line at 360px; unknown codes get a
// generic line, same as importErrorText.
const TERSE = {
  sign_in: 'Sign in first', he_cannot_create: 'Needs posting access', gate_unavailable: 'Try again in a minute', network: 'You look offline',
  import_disabled: 'Importing is off', meta_not_configured: 'Not set up yet', provider_unavailable: 'Connect through Facebook',
  too_soon: 'Just synced. Wait a moment', access_denied: 'Cancelled. Nothing connected', csrf: 'Link expired. Try again', bad_state: 'Link expired. Try again',
  state_expired: 'Link expired. Try again', no_pages: 'No Facebook Page found', no_account: 'Didn’t connect. Try again', meta_error: 'Didn’t connect. Try again',
  no_code: 'Didn’t connect. Try again', db_error: 'Didn’t connect. Try again', account_taken: 'Already linked to another account',
}
export const terseErrorText = (err, fallback = 'Something went wrong. Try again') => TERSE[importErrorCode(err)] || fallback

// What the UI offers next, per code: 'retry' (try connecting again), 'request' (request access), 'upload' (use /create), 'none'.
const NEXT = {
  he_cannot_create: 'request', access_denied: 'retry', csrf: 'retry', bad_state: 'retry', state_expired: 'retry',
  no_account: 'retry', meta_error: 'retry', no_code: 'retry', db_error: 'retry', gate_unavailable: 'retry',
  no_media: 'upload', analysis_failed: 'upload', no_pages: 'help', account_taken: 'none',
}
export const errorNext = (code) => NEXT[code] || 'none'

// Shared parser (errorCodes.js): error.details for RPCs, {code} / {error} for /api responses.
export const importErrorCode = (err) => parseErrorCode(err)
export const importErrorText = (err, fallback = 'Something went wrong. Try again.') => COPY[importErrorCode(err)] || fallback

// ---- the OAuth return: /import?connected=N[&skipped=account_taken,...] or /import?error=code ---------------------
export function parseReturn(search) {
  const p = new URLSearchParams(search || '')
  const n = Number.parseInt(p.get('connected') || '', 10)
  const connected = Number.isFinite(n) && n > 0 ? Math.min(n, 9) : 0
  const skipped = (p.get('skipped') || '').split(',').map(s => s.trim()).filter(s => /^[a-z_]+$/.test(s))
  const raw = (p.get('error') || '').trim()
  const error = /^[a-z_]+$/.test(raw) ? raw : ''
  return { connected, skipped, error }
}
export const connectedText = (n) => (n === 1 ? 'Connected 1 account. Checking it for flyers…' : `Connected ${n} accounts. Checking them for flyers…`)

// ---- connections --------------------------------------------------------------------------------------------
export const platformName = (platform) => (platform === 'instagram' ? 'Instagram' : 'Facebook Page')
export const platformShort = (platform) => (platform === 'instagram' ? 'Instagram' : 'Facebook')
export const accountLabel = (c) => (c.platform === 'instagram' ? `@${String(c.username || '').replace(/^@/, '')}` : (c.display_name || c.username || 'Facebook Page'))

/** 'active' | 'reconnect' | 'error'. Reconnect covers a lapsed token (status) and access that ends within a week. */
export function connectionState(c, now = Date.now()) {
  if (!c) return 'error'
  if (c.status === 'reauth_needed') return 'reconnect'
  const exp = Date.parse(c.data_access_expires_at || '')
  if (Number.isFinite(exp) && exp - now < REAUTH_WARN_MS) return 'reconnect'
  if (c.status === 'error') return 'error'
  return 'active'
}
export function reconnectDays(c, now = Date.now()) {
  const exp = Date.parse(c?.data_access_expires_at || '')
  if (!Number.isFinite(exp)) return null
  return Math.max(0, Math.ceil((exp - now) / 86400e3))
}
export const newCount = (conns) => (conns || []).reduce((n, c) => n + (c.counts?.new || 0), 0)
export function tabCounts(conns) {
  const t = { new: 0, dismissed: 0, drafted: 0, published: 0 }
  for (const c of conns || []) for (const k of TAB_KEYS) t[k] += c.counts?.[k] || 0
  return t
}
export function lastSynced(conns) {
  let best = 0
  for (const c of conns || []) { const t = Date.parse(c.last_synced_at || ''); if (Number.isFinite(t) && t > best) best = t }
  return best ? new Date(best).toISOString() : null
}

// ---- sync cooldown (a sync inside the window answers too_soon) -----------------------------------------------
export function cooldownLeftMs(lastSyncedIso, now = Date.now()) {
  const t = Date.parse(lastSyncedIso || '')
  if (!Number.isFinite(t)) return 0
  return Math.max(0, SYNC_COOLDOWN_MS - (now - t))
}
export function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
/** One line for the result of POST /sync: { results: [{ status, new, flyers }] }. */
export function syncSummary(results) {
  const rs = results || []
  const flyers = rs.reduce((n, r) => n + (r.flyers || 0), 0)
  const needs = rs.some(r => r.status === 'reauth_needed')
  const more = rs.some(r => r.more)
  if (needs && !flyers) return 'One of your accounts needs to be reconnected.'
  if (!flyers) return 'Nothing new. We’ll keep checking.'
  return `Found ${flyers} new flyer${flyers === 1 ? '' : 's'}.${more ? ' More posts are waiting for the next check.' : ''}`
}

// ---- items --------------------------------------------------------------------------------------------------
export const itemTitleHint = (it) => String(it?.caption || '').split('\n').map(s => s.trim()).find(Boolean) || ''
export const itemCover = (it) => {
  const m = Array.isArray(it?.media) ? it.media : []
  return m[Number.isInteger(it?.cover_index) ? it.cover_index : 0] || m[0] || null
}
export const sourceLabel = (it) => (it?.source === 'story' ? `${platformShort(it.platform === 'instagram' ? 'instagram' : 'facebook_page')} story` : `${platformShort(it.platform === 'instagram' ? 'instagram' : 'facebook_page')} post`)
export const sourceColumn = (platform) => (platform === 'instagram' ? 'instagram_post_url' : 'facebook_post_url')
