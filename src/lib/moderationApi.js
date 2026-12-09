// RPC wrappers for account status and the approval queue (supabase/migrations/20261222000000_abuse_protection.sql).
// Errors are thrown as ModerationError with the stable code from error.details (see moderation.js).
import { supabase } from './supabase'
import { moderationCode, normaliseAccount } from './moderation'

export class ModerationError extends Error {
  constructor(code, message) { super(message || code); this.code = code; this.details = code }
}

async function rpc(name, args) {
  let res
  try { res = await supabase.rpc(name, args) } catch (e) { throw new ModerationError('network', e?.message) }
  if (res.error) throw new ModerationError(moderationCode(res.error) || 'error', res.error.message)
  return res.data
}

const isMissing = (e) => e && (e.code === 'PGRST202' || e.code === '42883' || e.status === 404 || /could not find the function/i.test(e.message || ''))

/** The signed-in user's status. null when the migration isn't live yet (everyone counts as active), so nothing breaks before the SQL is pasted. */
export async function myAccountStatus() {
  const { data, error } = await supabase.rpc('my_account_status')
  if (error) { if (isMissing(error)) return null; throw new ModerationError(moderationCode(error) || 'error', error.message) }
  return normaliseAccount(data)
}

export const adminSearchUsers = (query = '', status = null, limit = 20) => rpc('admin_search_users', { p_query: query || null, p_status: status, p_limit: limit })
export const adminSetUserStatus = (userId, status, reason = '') => rpc('admin_set_user_status', { p_user_id: userId, p_status: status, p_reason: reason || null })
export const adminListPendingEvents = (status = 'pending', limit = 50, offset = 0) => rpc('admin_list_pending_events', { p_status: status, p_limit: limit, p_offset: offset })
export const adminReviewEvent = (eventId, decision, note = '') => rpc('admin_review_event', { p_event_id: eventId, p_decision: decision, p_note: note || null })
export async function adminModerationCounts() {
  const { data, error } = await supabase.rpc('admin_moderation_counts')
  if (error) return null
  return data
}
