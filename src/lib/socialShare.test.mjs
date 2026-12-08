import assert from 'node:assert/strict'
import {
  SHARE_COPY, SHARE_KNOWN_ERRORS, shareErrorText, shareErrorCode, shareNext, postRetry,
  toggleItem, moveItem, pickNumber, itemKey, itemRequest, shareBlock,
  accountState, defaultAccountIds, toggleAccount, missingLine, postKind,
  countHashtags, captionIssue, captionLimit, newIdempotencyKey, summarizePosts, retryIds, resultTitle, groupShares, kindLabel,
  shareOffendingItem, safeReturnTo, SHARE_RETURN_TO, normalizeShareStatus, SHARE_DEFAULT_PER_DAY, SHARE_MAX_ITEMS, SHARE_MAX_ACCOUNTS,
} from './socialShare.js'
import { SHARED_ERROR_COPY, parseErrorCode, parseOffendingItem } from './errorCodes.js'

// every code in docs/social-share/CONTRACT.md has copy (request-level and per-post)
for (const c of ['sign_in', 'he_cannot_create', 'share_disabled', 'meta_not_configured', 'validation', 'caption_too_long', 'too_many_hashtags', 'connection_not_found', 'connection_inactive', 'needs_reconnect', 'not_found', 'not_event_owner', 'not_shareable', 'flyer_not_yours', 'duplicate_share', 'share_in_progress', 'rate_limited', 'no_flyer', 'meta_rate_limited', 'meta_timeout', 'meta_error', 'out_of_time', 'gate_unavailable', 'network']) assert.ok(SHARE_KNOWN_ERRORS.includes(c), c)
// shared codes read exactly like roles + import
assert.equal(SHARE_COPY.he_cannot_create, SHARED_ERROR_COPY.he_cannot_create)
assert.equal(SHARE_COPY.network, SHARED_ERROR_COPY.network)
assert.equal(shareErrorCode({ error: 'needs_reconnect', message: 'x' }), 'needs_reconnect')
assert.equal(shareErrorCode({ details: 'rate_limited' }), 'rate_limited')
assert.match(shareErrorText('rate_limited', { maxPerDay: 25 }), /limit of 25 posts/)
assert.equal(shareErrorText('zzz', { fallback: 'x' }), 'x')
assert.equal(shareErrorText('meta_error', { platform: 'facebook_page' }), 'Facebook didn’t accept the post. Nothing was posted.')
assert.match(shareErrorText('meta_rate_limited', { platform: 'instagram' }), /^Instagram is limiting/)
assert.equal(shareNext('needs_reconnect'), 'reconnect'); assert.equal(shareNext('duplicate_share'), 'repeat'); assert.equal(shareNext('he_cannot_create'), 'request')
assert.equal(postRetry('needs_reconnect'), 'reconnect'); assert.equal(postRetry('meta_timeout'), 'retry')
// no copy invents a price or says "free"
for (const t of Object.values(SHARE_COPY)) assert.doesNotMatch(t, /\bfree\b|\$/i)

// selection: pick order is carousel order, max 10, same item twice is a toggle-off
const ev = (n) => ({ event_id: `e${n}` })
let list = []
for (let i = 1; i <= 10; i++) list = toggleItem(list, ev(i)).list
assert.equal(list.length, 10)
assert.deepEqual(toggleItem(list, ev(11)), { list, blocked: 'max' })
assert.equal(toggleItem(list, ev(3)).list.length, 9)
assert.equal(pickNumber(list, ev(4)), 4); assert.equal(pickNumber(list, ev(99)), 0)
assert.deepEqual(moveItem([ev(1), ev(2), ev(3)], 2, 0).map(itemKey), ['e:e3', 'e:e1', 'e:e2'])
assert.deepEqual(moveItem([ev(1), ev(2)], 0, 5).map(itemKey), ['e:e1', 'e:e2'])
assert.deepEqual(itemRequest({ event_id: 'a', title: 'x' }), { event_id: 'a' }); assert.deepEqual(itemRequest({ flyer_key: 'u/1/a.jpg' }), { flyer_key: 'u/1/a.jpg' })
// not_shareable mirror
assert.equal(shareBlock({ flyer_url: 'x' }), ''); assert.equal(shareBlock({ flyer_url: 'x', status: 'cancelled' }), 'cancelled')
assert.equal(shareBlock({ status: 'live' }), 'no flyer'); assert.equal(shareBlock({ flyer_url: 'x', removed_at: 'now' }), 'removed')

// accounts
const conns = [{ id: 'a', platform: 'instagram', status: 'active', can_publish: true, needs_reconnect: false }, { id: 'b', platform: 'facebook_page', status: 'active', can_publish: false, needs_reconnect: true, missing_scopes: ['pages_manage_posts'] }, { id: 'c', status: 'revoked' }]
assert.deepEqual(conns.map(accountState), ['ready', 'reconnect', 'inactive'])
assert.deepEqual(defaultAccountIds(conns), ['a'])
assert.match(missingLine(conns[1]), /post to your Page/)
assert.deepEqual(toggleAccount(['1', '2', '3', '4'], '5'), { ids: ['1', '2', '3', '4'], blocked: 'max' })
assert.deepEqual(toggleAccount(['1'], '1'), { ids: [], blocked: '' })
assert.equal(postKind(1, 'instagram'), 'single'); assert.equal(postKind(3, 'instagram'), 'carousel'); assert.equal(postKind(3, 'facebook_page'), 'album')
assert.equal(kindLabel('carousel', 3), 'Carousel · 3 slides')

// caption limits mirror the server
assert.equal(countHashtags('a #one #two, (#three) b#no'), 3)
assert.equal(captionIssue('x'.repeat(2200), ['instagram']), null)
assert.equal(captionIssue('x'.repeat(2201), ['instagram']).code, 'caption_too_long')
assert.equal(captionIssue('x'.repeat(2201), ['facebook_page']), null)
assert.equal(captionIssue('x'.repeat(5001), ['facebook_page']).code, 'caption_too_long')
assert.equal(captionIssue(Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' '), ['instagram']).code, 'too_many_hashtags')
assert.equal(captionIssue(Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' '), ['facebook_page']), null)
assert.equal(captionLimit(['facebook_page']), 5000); assert.equal(captionLimit(['facebook_page', 'instagram']), 2200)

// idempotency key matches the contract's alphabet and length, and is fresh per call
const k1 = newIdempotencyKey(); const k2 = newIdempotencyKey()
assert.match(k1, /^[A-Za-z0-9._:-]{8,100}$/); assert.notEqual(k1, k2)

// results
const posts = [{ connection_id: 'a', status: 'posted' }, { connection_id: 'b', status: 'failed', error_code: 'meta_timeout' }, { connection_id: 'c', status: 'failed', error_code: 'needs_reconnect' }]
assert.deepEqual(summarizePosts(posts), { total: 3, posted: 1, failed: 2, unknown: 0, state: 'partial' })
assert.deepEqual(retryIds(posts), ['b'])
assert.equal(summarizePosts([{ status: 'failed' }]).state, 'none')
assert.equal(resultTitle(summarizePosts([{ status: 'posted' }, { status: 'posted' }])), 'Posted to 2 accounts')
assert.equal(resultTitle(summarizePosts(posts)), 'Posted to 1 of 3')
assert.equal(groupShares([{ id: '1', request_id: 'r', created_at: 'x' }, { id: '2', request_id: 'r' }, { id: '3', request_id: 's' }]).length, 2)

// ---- Code Guardian 661502c ------------------------------------------------------------------------------------
// shared parser: an OBJECT details (share-out offending item) is skipped; the code still comes from `error`
assert.equal(parseErrorCode({ error: 'not_shareable', message: 'x', details: { event_id: 'e1' } }), 'not_shareable')
assert.equal(parseErrorCode({ error: 'flyer_not_yours', details: { flyer_key: 'u/1/a.jpg' } }), 'flyer_not_yours')
assert.equal(parseErrorCode({ details: 'sign_in', message: 'x' }), 'sign_in')            // RPC: string details still first
assert.equal(parseErrorCode({ code: 'P0001', details: 'he_cannot_create' }), 'he_cannot_create')
assert.equal(parseErrorCode({ code: 'validation' }), 'validation')
assert.deepEqual(parseOffendingItem({ error: 'not_shareable', details: { event_id: 'e1' } }), { event_id: 'e1' })
assert.deepEqual(parseOffendingItem({ error: 'flyer_not_yours', details: { flyer_key: 'u/1/a.jpg' } }), { flyer_key: 'u/1/a.jpg' })
assert.deepEqual(parseOffendingItem({ details: '{"event_id":"e2"}' }), { event_id: 'e2' })
assert.deepEqual(parseOffendingItem({ details: 'not_found', hint: '{"flyer_key":"u/1/b.jpg"}' }), { flyer_key: 'u/1/b.jpg' })
assert.deepEqual(shareOffendingItem(Object.assign(new Error('x'), { event_id: 'e3' })), { event_id: 'e3' })
assert.equal(parseOffendingItem({ details: 'sign_in' }), null)

// return_to allow-list mirrors the backend
assert.equal(safeReturnTo(SHARE_RETURN_TO), '/me/events?share=1')
assert.equal(safeReturnTo('/profile'), '/profile')
assert.equal(safeReturnTo('/import?tab=new'), '/import?tab=new')
for (const bad of ['https://evil.com', '//evil.com', '/admin', '/me/events#x', '/me/events?a=b&', '/me/events?a=<b>', '/../profile', '/me/events\\x', '/me/events?']) assert.equal(safeReturnTo(bad), null, bad)

// /status flags
assert.deepEqual(normalizeShareStatus({ enabled: true, share_enabled: false, share_dry_run: false, connect_enabled: true }), { enabled: false, dry_run: false, connect_enabled: true, max_per_day: SHARE_DEFAULT_PER_DAY, max_items: SHARE_MAX_ITEMS, max_accounts: SHARE_MAX_ACCOUNTS })
const ns = normalizeShareStatus({ enabled: false, share: { enabled: true, dry_run: true } })
assert.equal(ns.enabled, true); assert.equal(ns.dry_run, true); assert.equal(ns.connect_enabled, true)
assert.equal(normalizeShareStatus(null).enabled, false)
assert.equal(normalizeShareStatus({ enabled: true }).connect_enabled, true) // old body: import on
console.log('socialShare tests ok')
