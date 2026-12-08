import { SHARED_ERROR_COPY, parseErrorCode } from './errorCodes.js'

// Pure helpers (no React, no Supabase) for "Share to Instagram / Facebook".
// Shaped to docs/social-share/CONTRACT.md (feat/social-share-out @ 29aa925). Errors are matched on a stable code:
// RPCs put it in error.details, the HTTP endpoints return { error: <code>, message }, and each post in a share
// answer carries its own error_code.

export const SHARE_MAX_ITEMS = 10 // one carousel / album
export const SHARE_MAX_ACCOUNTS = 4
export const IG_CAPTION_MAX = 2200
export const FB_CAPTION_MAX = 5000
export const IG_MAX_HASHTAGS = 30
export const SHARE_DEFAULT_PER_DAY = 25

export const platformKey = (p) => (p === 'instagram' ? 'instagram' : 'facebook_page')
export const sharePlatformName = (p) => (p === 'instagram' ? 'Instagram' : 'Facebook')
export const kindLabel = (kind, n = 1) => (kind === 'carousel' ? `Carousel · ${n} slides` : kind === 'album' ? `Album · ${n} photos` : kind === 'single' ? 'Single post' : 'Post')

// ---- errors: one line per code in the contract (CONTRACT.md → Error codes) -----------------------------------------
export const SHARE_COPY = {
  ...SHARED_ERROR_COPY, // sign_in, he_cannot_create, gate_unavailable, network (shared with roles + import)
  share_disabled: 'Sharing to Instagram and Facebook isn’t switched on yet.',
  meta_not_configured: 'Sharing isn’t set up yet. Nothing is wrong with your account. Check back soon.',
  validation: 'Pick 1 to 10 events and 1 to 4 accounts, with no event twice. Then try again.',
  caption_too_long: `That caption is too long. Instagram allows ${IG_CAPTION_MAX.toLocaleString('en-US')} characters and Facebook ${FB_CAPTION_MAX.toLocaleString('en-US')}. Shorten it and try again.`,
  too_many_hashtags: `Instagram allows up to ${IG_MAX_HASHTAGS} hashtags. Remove a few and try again.`,
  connection_not_found: 'We can’t find that account anymore. Refresh and pick again.',
  connection_inactive: 'That account was disconnected or stopped working. Reconnect it from your profile.',
  needs_reconnect: 'Reconnect this account to let High Energy post to it. It takes a minute and nothing you’ve imported is lost.',
  not_found: 'We couldn’t find one of those events. It may have been removed. Take it off your selection and try again.',
  not_event_owner: 'You can only share events you posted yourself.',
  not_shareable: 'One of those events can’t be shared. It’s hidden, removed, cancelled, postponed, or has no flyer. Take it off your selection and try again.',
  flyer_not_yours: 'That flyer isn’t in your uploads, so we can’t post it.',
  duplicate_share: 'You already posted this exact set, with this caption, to this account in the last 24 hours.',
  share_in_progress: 'Another share of yours is still posting. Give it a minute, then try again.',
  rate_limited: 'You’ve reached today’s posting limit. It frees up over the next 24 hours.',
  // per post (inside a 200 answer)
  no_flyer: 'We couldn’t load a flyer image for this one. Nothing was posted.',
  meta_rate_limited: 'Instagram or Facebook is limiting posts right now. Nothing was posted. Try again later.',
  meta_timeout: 'Instagram was still processing the images. Nothing was posted. Try again in a few minutes.',
  meta_error: 'Instagram or Facebook didn’t accept the post. Nothing was posted.',
  out_of_time: 'We ran out of time before reaching this account. Nothing was posted. Share again.',
}
export const SHARE_KNOWN_ERRORS = Object.keys(SHARE_COPY)

// What the UI offers next, per code: 'reconnect', 'request' (request access), 'retry', 'repeat' (post again anyway),
// 'fix' (go back and change the selection / caption), 'wait', 'none'.
const NEXT = {
  needs_reconnect: 'reconnect', connection_inactive: 'reconnect', he_cannot_create: 'request',
  duplicate_share: 'repeat', share_in_progress: 'wait', rate_limited: 'none',
  validation: 'fix', caption_too_long: 'fix', too_many_hashtags: 'fix', not_found: 'fix', not_shareable: 'fix',
  not_event_owner: 'fix', flyer_not_yours: 'fix', connection_not_found: 'fix',
  network: 'retry', gate_unavailable: 'retry', no_flyer: 'retry', meta_rate_limited: 'retry', meta_timeout: 'retry',
  meta_error: 'retry', out_of_time: 'retry',
}
export const shareNext = (code) => NEXT[code] || 'none'

export const shareErrorCode = (err) => parseErrorCode(err)
export function shareErrorText(err, { maxPerDay = SHARE_DEFAULT_PER_DAY, platform = '', fallback = 'Something went wrong. Try again.' } = {}) {
  const c = shareErrorCode(err)
  const who = platform ? sharePlatformName(platform) : ''
  if (who && c === 'meta_error') return `${who} didn’t accept the post. Nothing was posted.`
  if (who && c === 'meta_rate_limited') return `${who} is limiting posts right now. Nothing was posted. Try again later.`
  if (c === 'rate_limited') return `You’ve reached today’s limit of ${maxPerDay} posts (one per account). It frees up over the next 24 hours.`
  return SHARE_COPY[c] || fallback
}
/** A post that failed: retry it as is, or reconnect first, or nothing helps right now. */
export const postRetry = (code) => (code === 'needs_reconnect' ? 'reconnect' : code === 'duplicate_share' ? 'repeat' : 'retry')

// ---- selection (items keep the order they were picked in: that is the carousel / album / caption order) --------------
export const itemKey = (it) => (it?.event_id ? `e:${it.event_id}` : it?.flyer_key ? `f:${it.flyer_key}` : '')
export const itemRequest = (it) => (it.event_id ? { event_id: it.event_id } : { flyer_key: it.flyer_key })

/** -> { list, blocked } where blocked is 'max' when a new pick would be the 11th. */
export function toggleItem(list, item, max = SHARE_MAX_ITEMS) {
  const k = itemKey(item)
  if (!k) return { list, blocked: '' }
  if (list.some(x => itemKey(x) === k)) return { list: list.filter(x => itemKey(x) !== k), blocked: '' }
  if (list.length >= max) return { list, blocked: 'max' }
  return { list: [...list, item], blocked: '' }
}
export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const next = list.slice(); const [x] = next.splice(from, 1); next.splice(to, 0, x); return next
}
/** The pick number shown on a checked card (1-based), or 0. */
export const pickNumber = (list, item) => list.findIndex(x => itemKey(x) === itemKey(item)) + 1

/** Events the share backend will refuse (not_shareable): hidden / removed / cancelled / postponed / discontinued / no flyer. */
export function shareBlock(ev) {
  if (!ev) return 'missing'
  if (ev.removed_at || ev.status === 'removed') return 'removed'
  if (ev.status === 'cancelled') return 'cancelled'
  if (ev.status === 'postponed') return 'postponed'
  if (ev.discontinued || ev.hidden) return 'hidden'
  if (!ev.flyer_url) return 'no flyer'
  return ''
}

// ---- accounts ------------------------------------------------------------------------------------------------
/** 'ready' | 'reconnect' | 'inactive' — from my_share_connections() / share-preview accounts. */
export function accountState(c) {
  if (!c) return 'inactive'
  if (c.status && c.status !== 'active' && c.status !== 'reauth_needed') return 'inactive'
  if (c.needs_reconnect || c.status === 'reauth_needed' || c.can_publish === false) return 'reconnect'
  return 'ready'
}
export const readyAccounts = (conns) => (conns || []).filter(c => accountState(c) === 'ready')
export const needReconnect = (conns) => (conns || []).filter(c => accountState(c) === 'reconnect')
export const scopeLabel = (s) => ({ pages_manage_posts: 'post to your Page', instagram_content_publish: 'post to Instagram', instagram_business_content_publish: 'post to Instagram' }[s] || '')
export function missingLine(c) {
  const labels = [...new Set((c?.missing_scopes || []).map(scopeLabel).filter(Boolean))]
  return labels.length ? `Needs permission to ${labels.join(' and ')}.` : 'Needs permission to post.'
}
/** Toggle one account in the pick list (max 4). */
export function toggleAccount(ids, id, max = SHARE_MAX_ACCOUNTS) {
  if (ids.includes(id)) return { ids: ids.filter(x => x !== id), blocked: '' }
  if (ids.length >= max) return { ids, blocked: 'max' }
  return { ids: [...ids, id], blocked: '' }
}
/** Which accounts to tick when the sheet opens: the ready ones, at most 4. */
export const defaultAccountIds = (conns) => readyAccounts(conns).slice(0, SHARE_MAX_ACCOUNTS).map(c => c.id)
export const postKind = (n, platform) => (n <= 1 ? 'single' : platform === 'instagram' ? 'carousel' : 'album')

// ---- caption --------------------------------------------------------------------------------------------------
export const countHashtags = (text) => (String(text || '').match(/(^|[\s(])#[\p{L}\p{N}_]+/gu) || []).length
/** Mirrors the server: IG <= 2200 chars and <= 30 hashtags, FB <= 5000. null when fine, else { code, message }. */
export function captionIssue(caption, platforms) {
  const text = String(caption || '')
  const ps = (platforms && platforms.length ? platforms : ['instagram']).map(platformKey)
  if (ps.includes('instagram') && text.length > IG_CAPTION_MAX) return { code: 'caption_too_long', message: SHARE_COPY.caption_too_long }
  if (ps.includes('facebook_page') && text.length > FB_CAPTION_MAX) return { code: 'caption_too_long', message: SHARE_COPY.caption_too_long }
  if (ps.includes('instagram') && countHashtags(text) > IG_MAX_HASHTAGS) return { code: 'too_many_hashtags', message: SHARE_COPY.too_many_hashtags }
  return null
}
/** The limit the counter shows: the tightest one among the picked platforms. */
export const captionLimit = (platforms) => ((platforms || []).map(platformKey).includes('instagram') || !(platforms || []).length ? IG_CAPTION_MAX : FB_CAPTION_MAX)

// ---- posting + results ----------------------------------------------------------------------------------------
/** A fresh key per tap (8-100 chars of A-Za-z0-9._:-). Reuse it only to retry the SAME tap (network error). */
export function newIdempotencyKey() {
  const r = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `he-share-${r}`
}
export function summarizePosts(posts) {
  const ps = posts || []
  const posted = ps.filter(p => p.status === 'posted').length
  const unknown = ps.filter(p => p.status === 'unknown').length
  const failed = ps.filter(p => p.status === 'failed').length
  const state = posted === ps.length && ps.length ? 'all' : posted === 0 && unknown === 0 ? 'none' : 'partial'
  return { total: ps.length, posted, failed, unknown, state }
}
/** The connection ids a "Retry" should send: failed posts whose cause a retry can fix (not needs_reconnect). */
export const retryIds = (posts) => (posts || []).filter(p => p.status === 'failed' && postRetry(p.error_code) === 'retry').map(p => p.connection_id)
export const resultTitle = (s, dry = false) => (dry ? 'Test run finished' : s.state === 'all' ? (s.total === 1 ? 'Posted' : `Posted to ${s.total} accounts`) : s.state === 'none' ? 'Nothing was posted' : `Posted to ${s.posted} of ${s.total}`)

/** A history row's status → pill label. 'unknown' = stuck in posting > 15 min: Meta may or may not have published it. */
export const STATUS_LABEL = { posting: 'Posting', posted: 'Posted', failed: 'Not posted', unknown: 'Check account' }
export const UNKNOWN_COPY = 'We lost track of this one. It may or may not have posted, so check the account before sharing again.'
/** Rows from my_shares share one request_id per tap: group them (newest first, order kept). */
export function groupShares(rows) {
  const out = []; const by = new Map()
  for (const r of rows || []) {
    const k = r.request_id || r.id
    if (!by.has(k)) { const g = { key: k, created_at: r.created_at, item_count: r.item_count, event_ids: r.event_ids || [], flyer_keys: r.flyer_keys || [], caption: r.caption, dry_run: !!r.dry_run, rows: [] }; by.set(k, g); out.push(g) }
    by.get(k).rows.push(r)
  }
  return out
}
