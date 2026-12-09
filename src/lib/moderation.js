// Pure helpers (no React, no Supabase) for account status (active / restricted / banned) and new-account approval.
// Shaped to supabase/migrations/20261222000000_abuse_protection.sql. Match errors on error.details (see errorCodes.js).
import { SHARED_ERROR_COPY, parseErrorCode } from './errorCodes.js'

// Mirrors he_new_account_pending_limit() / he_daily_event_cap() in SQL (the database is the authority; these only word the notes).
export const NEW_ACCOUNT_PENDING_LIMIT = 3
export const DAILY_EVENT_CAP = 10
export const REASON_MAX = 500
export const NOTE_MAX = 500

export const STATUSES = ['active', 'restricted', 'banned']
export const STATUS_LABEL = { active: 'Active', restricted: 'Restricted', banned: 'Banned' }
export const STATUS_TONE = { active: 'bg-brand/15 text-brand', restricted: 'bg-amber-500/15 text-amber-300', banned: 'bg-red-500/15 text-red-300' }

export const MODERATION_COPY = {
  ...SHARED_ERROR_COPY, // sign_in, network, he_restricted, he_banned, he_post_cap, he_pending_limit (one wording for every screen)
  event_not_public: 'This event isn’t open for reservations.',
  admin_only: 'Only an admin can do that.',
  admin_target: 'Admins can’t be restricted or banned.',
  self: 'You can’t change your own status.',
  not_found: 'We couldn’t find that. Refresh and try again.',
  not_pending: 'Only an event that is waiting can be rejected. Refresh to see the latest.',
  bad_decision: 'Pick Approve or Reject.',
  bad_status: 'That status isn’t available.',
  reason_too_long: `Keep the reason under ${REASON_MAX} characters.`,
  note_too_long: `Keep the note under ${NOTE_MAX} characters.`,
}

/** -> the stable code from a supabase-js error / thrown Error, or ''. */
export function moderationCode(err) {
  const c = parseErrorCode(err)
  if (c) return c
  const m = String(err?.message || '')
  if (/admins only/i.test(m)) return 'admin_only'
  if (/account is restricted/i.test(m)) return 'he_restricted'
  if (/has been banned/i.test(m)) return 'he_banned'
  return ''
}
export const isPostingBlock = (code) => ['he_restricted', 'he_banned', 'he_post_cap', 'he_pending_limit'].includes(code)

export function moderationErrorText(err, fallback = 'Something went wrong. Try again.') {
  return MODERATION_COPY[moderationCode(err)] || fallback
}

/** my_account_status() -> normalised; null (before the migration is live, or signed out) = active and trusted as before. */
export function normaliseAccount(a) {
  if (!a || typeof a !== 'object') return null
  const status = STATUSES.includes(a.status) ? a.status : 'active'
  return {
    status, canPost: status === 'active', trusted: a.trusted === true,
    pending: Number(a.pending_events) || 0, rejected: Number(a.rejected_events) || 0, approved: Number(a.approved_events) || 0,
    pendingLimit: Number(a.pending_limit) || NEW_ACCOUNT_PENDING_LIMIT, dailyCap: Number(a.daily_cap) || DAILY_EVENT_CAP, posted24h: Number(a.posted_24h) || 0,
  }
}

/** What a blocked account sees instead of the create flow. null when posting is fine. */
export function blockedNotice(account) {
  if (!account || account.status === 'active') return null
  if (account.status === 'banned') return { title: 'This account is banned', body: MODERATION_COPY.he_banned }
  return { title: 'Your account is restricted', body: MODERATION_COPY.he_restricted }
}

/** A short line for the create screen of an account whose events still need approval. null for trusted accounts and admins. */
export function approvalNote(account, isAdmin = false) {
  if (!account || isAdmin || account.trusted || account.status !== 'active') return null
  const left = Math.max(0, account.pendingLimit - account.pending - account.rejected)
  return `New here? An admin checks your first events before they go public. They stay private to you until then, and once one is approved the rest go live straight away. You can have ${account.pendingLimit} waiting at a time${left < account.pendingLimit ? ` (${left} left)` : ''}.`
}

/** Pill for an owner's / admin's own event row: pending or rejected only (approved events show no pill). */
export function eventApprovalBadge(ev) {
  const s = ev?.moderation_status
  if (s === 'pending') return { label: 'Waiting for approval', tone: 'bg-amber-500/15 text-amber-300' }
  if (s === 'rejected') return { label: 'Not approved', tone: 'bg-red-500/15 text-red-300' }
  return null
}
export const isLive = (ev) => !ev?.moderation_status || ev.moderation_status === 'approved'

/** Toast line after posting, by the moderation status the new event ended up with. */
export function postedToast(status) {
  return status === 'pending' ? 'Submitted. An admin will check it, then it goes live.' : ''
}

/** Admin user search: the verdict and the action buttons for one row. */
export function userActions(u) {
  if (!u || u.is_admin) return []
  if (u.status === 'banned') return ['active', 'restricted']
  if (u.status === 'restricted') return ['active', 'banned']
  return ['restricted', 'banned']
}
export const ACTION_LABEL = { active: 'Unban / restore', restricted: 'Restrict', banned: 'Ban' }
export const ACTION_CONFIRM = {
  restricted: 'Restrict this user? They can still browse, but can’t post or edit.',
  banned: 'Ban this user? They can’t post, edit or reserve.',
  active: 'Restore this user to normal?',
}

/** Postgres timestamp -> "Dec 8, 2026" (the viewer's own zone is fine for a log line). */
export function shortDate(iso) {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
