// Browser calls for personal profile invites. Until the migration is applied every call answers "nothing"
// (PGRST202 / 42883 / 404), so the site behaves exactly as before: no invite welcome, no VIP badge, /i/<code> says invites aren't open.
import { supabase } from './supabase'
import { isMissing } from './profileApi'
import { isInviteCode } from './profileInvites'

let missing = false
export const invitesMissing = () => missing

async function rpc(name, args) {
  if (missing) return { missing: true }
  let res
  try { res = await supabase.rpc(name, args) } catch { return { error: 'network' } }
  if (res.error) {
    if (isMissing(res.error)) { missing = true; return { missing: true } }
    return { error: res.error }
  }
  return { data: res.data }
}

// anon: { display_name, inviter_name, vip_badge, claimed, has_free_ticket, event_* } or null. status: ok | missing | not_found | error
export async function getInvitePreview(code) {
  if (!isInviteCode(code)) return { status: 'not_found', invite: null }
  const r = await rpc('get_profile_invite_preview', { p_code: code })
  if (r.missing) return { status: 'missing', invite: null }
  if (r.error) return { status: 'error', invite: null }
  return r.data ? { status: 'ok', invite: r.data } : { status: 'not_found', invite: null }
}

export async function getMyPendingInvite() {
  const r = await rpc('get_my_pending_invite', {})
  return r.data && typeof r.data === 'object' ? r.data : null
}

export async function claimMyProfileInvite(code = null, displayName = null) {
  const r = await rpc('claim_my_profile_invite', { p_code: isInviteCode(code) ? code : null, p_display_name: displayName || null })
  if (r.missing) throw Object.assign(new Error('Invites are not switched on yet'), { code: 'not_deployed' })
  if (r.error) throw Object.assign(new Error(r.error.message || 'Could not claim'), { code: r.error.details || 'error' })
  return r.data
}
