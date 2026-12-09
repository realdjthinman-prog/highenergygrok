// The ONE module the content-flag screens talk to (migration 20261222000000_content_flags.sql). Errors are thrown as the
// PostgREST error, so error.details keeps the stable code (content_blocked, own_event, too_many, ...).
import { supabase } from './supabase'

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data
}

export const listFlags = (status = 'open') => rpc('admin_list_flags', { p_status: status, p_limit: 200, p_offset: 0 })
export const reviewFlag = (id, action, note) => rpc('admin_review_flag', { p_flag_id: id, p_action: action, p_note: note || null })
export const setPosting = (userId, suspend, reason) => rpc('admin_set_posting', { p_user_id: userId, p_suspend: suspend, p_reason: reason || null })
export const reportEvent = (eventId, reason) => rpc('report_event', { p_event_id: eventId, p_reason: reason || null })
export const myStanding = () => rpc('my_content_standing', {})
export const acceptRules = () => rpc('accept_content_rules', {})

// "Not deployed yet" (before the SQL is pasted)
export const isMissing = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message || ''))
