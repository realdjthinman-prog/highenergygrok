// RPC wrappers for the admin concept ideas (supabase/migrations/20261225000000_event_ideas.sql). Admins only: the database refuses others.
import { supabase } from './supabase'

async function rpc(name, args) {
  const res = await supabase.rpc(name, args)
  if (res.error) throw res.error
  return res.data
}
export const listEventIdeas = (status = null, limit = 60) => rpc('admin_list_event_ideas', { p_status: status, p_limit: limit })
export const updateEventIdea = (id, status = null, patch = null) => rpc('admin_update_event_idea', { p_id: id, p_status: status, p_patch: patch })
export const eventIdeaOptions = () => rpc('admin_event_idea_options', {})
