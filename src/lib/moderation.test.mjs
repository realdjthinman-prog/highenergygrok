import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  NEW_ACCOUNT_PENDING_LIMIT, DAILY_EVENT_CAP, moderationCode, moderationErrorText, isPostingBlock, normaliseAccount, blockedNotice, approvalNote,
  eventApprovalBadge, isLive, postedToast, userActions, MODERATION_COPY, shortDate,
} from './moderation.js'
import { roleErrorText, errorCode } from './roles.js'
import { visibilityFilters } from './feed.js'
import { classifyCreateError } from './createErrors.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (f) => readFileSync(join(root, f), 'utf8')

// the limits quoted in the copy are the ones in the migration
const sql = read('supabase/migrations/20261223000000_abuse_protection.sql')
assert.match(sql, new RegExp(`he_new_account_pending_limit\\(\\) returns integer language sql immutable as \\$\\$ select ${NEW_ACCOUNT_PENDING_LIMIT} \\$\\$`))
assert.match(sql, new RegExp(`he_daily_event_cap\\(\\) returns integer language sql immutable as \\$\\$ select ${DAILY_EVENT_CAP} \\$\\$`))
assert.match(MODERATION_COPY.he_post_cap, new RegExp(`${DAILY_EVENT_CAP} new events`))
assert.match(MODERATION_COPY.he_pending_limit, new RegExp(`${NEW_ACCOUNT_PENDING_LIMIT} events`))
// every code the SQL raises has copy
for (const code of ['he_restricted', 'he_banned', 'he_post_cap', 'he_pending_limit', 'event_not_public', 'admin_only', 'admin_target', 'self', 'bad_status', 'bad_decision', 'not_pending', 'not_found'])
  assert.ok(MODERATION_COPY[code], code)
for (const m of sql.matchAll(/detail = '([a-z_]+)'/g)) assert.ok(MODERATION_COPY[m[1]] || ['sign_in', 'reason_too_long', 'note_too_long'].includes(m[1]) || MODERATION_COPY[m[1]] !== undefined, `copy for ${m[1]}`)

// error codes
assert.equal(moderationCode({ details: 'he_restricted', message: 'x' }), 'he_restricted')
assert.equal(moderationCode({ message: 'Admins only' }), 'admin_only')
assert.equal(moderationCode({ message: 'Your account is restricted: you can browse' }), 'he_restricted')
assert.equal(moderationCode({ message: 'This account has been banned from posting' }), 'he_banned')
assert.equal(moderationErrorText({ details: 'he_banned' }), MODERATION_COPY.he_banned)
assert.equal(moderationErrorText({ message: 'boom' }, 'fallback'), 'fallback')
assert.ok(isPostingBlock('he_post_cap') && isPostingBlock('he_banned') && !isPostingBlock('he_cannot_create'))
// the create screens' own error text understands the new codes
assert.equal(errorCode({ details: 'he_pending_limit' }), 'he_pending_limit')
assert.equal(roleErrorText({ details: 'he_restricted' }), MODERATION_COPY.he_restricted)

// account
assert.equal(normaliseAccount(null), null)
assert.equal(normaliseAccount('x'), null)
const a = normaliseAccount({ status: 'restricted', trusted: false, pending_events: 2, rejected_events: 1, approved_events: 0, pending_limit: 3, daily_cap: 10, posted_24h: 4 })
assert.deepEqual(a, { status: 'restricted', canPost: false, trusted: false, pending: 2, rejected: 1, approved: 0, pendingLimit: 3, dailyCap: 10, posted24h: 4 })
assert.equal(normaliseAccount({ status: 'weird' }).status, 'active')
assert.equal(blockedNotice(null), null)
assert.equal(blockedNotice({ status: 'active' }), null)
assert.match(blockedNotice({ status: 'banned' }).title, /banned/)
assert.match(blockedNotice({ status: 'restricted' }).body, /browse/)
const fresh = normaliseAccount({ status: 'active', trusted: false, pending_events: 0, rejected_events: 0 })
assert.match(approvalNote(fresh), /checks your first events/)
assert.equal(approvalNote(fresh, true), null, 'admins never see it')
assert.equal(approvalNote(normaliseAccount({ status: 'active', trusted: true })), null, 'trusted accounts never see it')
assert.equal(approvalNote(null), null)
assert.match(approvalNote(normaliseAccount({ status: 'active', trusted: false, pending_events: 2 })), /1 left/)

// events
assert.equal(eventApprovalBadge({ moderation_status: 'approved' }), null)
assert.equal(eventApprovalBadge({}), null, 'legacy / pre-migration rows show nothing')
assert.equal(eventApprovalBadge({ moderation_status: 'pending' }).label, 'Waiting for approval')
assert.equal(eventApprovalBadge({ moderation_status: 'rejected' }).label, 'Not approved')
assert.ok(isLive({}) && isLive({ moderation_status: 'approved' }) && !isLive({ moderation_status: 'pending' }))
assert.match(postedToast('pending'), /admin will check/); assert.equal(postedToast('approved'), '')

// admin actions per user
assert.deepEqual(userActions({ status: 'active' }), ['restricted', 'banned'])
assert.deepEqual(userActions({ status: 'restricted' }), ['active', 'banned'])
assert.deepEqual(userActions({ status: 'banned' }), ['active', 'restricted'])
assert.deepEqual(userActions({ status: 'active', is_admin: true }), [], 'admins have no buttons')
assert.equal(shortDate('2026-12-08T15:00:00Z'), 'Dec 8, 2026'); assert.equal(shortDate(null), '')

// the feed keeps a signed-in owner's waiting events out of their own feed; the loader falls back before the SQL is pasted
assert.equal(visibilityFilters().moderation, 'moderation_status.eq.approved')
const ev = read('src/lib/events.js')
assert.match(ev, /\.or\(f\.moderation\)/); assert.match(ev, /error\.code === '42703'/)

// wiring: the routes, the gate and the admin page exist
assert.match(read('src/App.jsx'), /path="\/admin\/moderation"/)
assert.match(read('src/pages/CreateGate.jsx'), /blockedNotice\(auth\.account\)/)
assert.match(read('src/pages/Profile.jsx'), /\/admin\/moderation/)
const page = read('src/pages/AdminModeration.jsx')
for (const fn of ['adminListPendingEvents', 'adminReviewEvent', 'adminSearchUsers', 'adminSetUserStatus']) assert.match(page, new RegExp(fn))
const api = read('src/lib/moderationApi.js')
for (const rpc of ['my_account_status', 'admin_search_users', 'admin_set_user_status', 'admin_list_pending_events', 'admin_review_event', 'admin_moderation_counts']) { assert.match(api, new RegExp(rpc)); assert.match(sql, new RegExp(`function public\\.${rpc}\\(`)) }

// main's create flow: the database's account / limit refusals (42501 / P0001 with error.details) get their own line, not "sign in again"
for (const code of ['he_restricted', 'he_banned', 'he_post_cap', 'he_pending_limit']) {
  const r = classifyCreateError({ code: code === 'he_post_cap' || code === 'he_pending_limit' ? 'P0001' : '42501', details: code, message: 'x' }, 'publish')
  assert.equal(r.kind, code); assert.equal(r.text, MODERATION_COPY[code])
}
assert.equal(classifyCreateError({ code: '42501', message: 'new row violates row-level security' }, 'publish').kind, 'sign_in', 'other 42501s unchanged')
assert.match(read('src/pages/CreateGate.jsx'), /approvalNote\(auth\.account, auth\.isAdmin\)/)
assert.match(read('src/pages/CreateGate.jsx'), /SuspendedScreen/, "main's content-flags gate kept")

console.log('moderation.test.mjs ok')
