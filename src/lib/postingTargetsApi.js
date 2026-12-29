// The ONE module /admin/social talks to: posting targets (migration 20261231200000_admin_posting_targets.sql) and the
// posting connect (POST /api/social-import/connect {purpose: 'posting'}, which asks Facebook for the publish permissions).
import { supabase } from './supabase'

export const isMissing = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message || ''))

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data
}

export const listPostingTargets = () => rpc('social_post_target_list', {})
export async function listDiscoveryStatus() {
  const { data } = await supabase.auth.getSession()
  const res = await fetch('/api/social/instagram-discovery-status', {
    credentials: 'same-origin', cache: 'no-store',
    headers: { authorization: 'Bearer ' + (data?.session?.access_token || '') },
  })
  if (!res.ok) throw new Error('Could not load Instagram lookup permissions')
  const j = await res.json()
  return { connections: Array.isArray(j.connections) ? j.connections : [], meta_app_id: j.meta_app_id || null }
}
export const setPostingTarget = (connectionId, enabled) => rpc('social_post_target_set', { p_connection_id: connectionId, p_enabled: !!enabled })

export async function connectForPosting() {
  const { data } = await supabase.auth.getSession()
  const res = await fetch('/api/social-import/connect', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${data?.session?.access_token || ''}` },
    body: JSON.stringify({ provider: 'facebook', purpose: 'posting' }),
  })
  const j = await res.json().catch(() => null)
  if (!res.ok) { const e = new Error(j?.message || 'Could not start the Facebook login'); e.code = j?.error || 'error'; throw e }
  if (j?.url) window.location.assign(j.url)
  return j
}
