// Supabase RPC client for hidden recap comments + "N going" counts.
// Degrades quietly when supabase/deploy/recap-social/recap_social.sql has not been applied.
import { supabase } from './supabase'
import { goingCountsMap, isRecapSocialSchemaMissing } from './recapSocial'

export async function listRecapComments(eventId) {
  if (!eventId) return { items: [], schemaReady: true }
  const { data, error } = await supabase.rpc('list_recap_comments', { p_event_id: eventId })
  if (error) {
    if (isRecapSocialSchemaMissing(error)) return { items: [], schemaReady: false }
    throw error
  }
  return { items: Array.isArray(data) ? data : [], schemaReady: true }
}

export async function addRecapComment({ eventId, body }) {
  const { data, error } = await supabase.rpc('add_recap_comment', { p_event_id: eventId, p_body: body })
  if (error) throw error
  return data
}

export async function deleteRecapComment(commentId) {
  const { data, error } = await supabase.rpc('delete_recap_comment', { p_comment_id: commentId })
  if (error) throw error
  return data === true
}

export async function listEventGoingCounts(eventIds) {
  const ids = [...new Set((Array.isArray(eventIds) ? eventIds : []).filter(Boolean))].slice(0, 200)
  if (!ids.length) return {}
  const { data, error } = await supabase.rpc('list_event_going_counts', { p_event_ids: ids })
  if (error) return {}
  return goingCountsMap(data)
}
