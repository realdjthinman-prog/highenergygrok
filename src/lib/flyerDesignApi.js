// POST /api/social/design-flyer (api/_lib/flyerDesigner.js). -> { url, key, width, height, preset, title_ok }. Throws an Error with a
// message the creator can read (and .code / .status) when the server says no.
import { supabase } from './supabase'

export async function requestFlyerDesign(body, { signal } = {}) {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token || ''
  let res
  try {
    res = await fetch('/api/social/design-flyer', { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(body || {}) })
  } catch (e) {
    if (e?.name === 'AbortError') throw e
    throw Object.assign(new Error('Could not reach the server. Check your connection and try again.'), { code: 'network', status: 0 })
  }
  const j = await res.json().catch(() => null)
  if (!res.ok || !j?.url) throw Object.assign(new Error(j?.message || (res.status === 504 ? 'The designer took too long. Try again.' : 'The flyer could not be designed. Try again.')), { code: j?.error || 'error', status: res.status })
  return j
}
