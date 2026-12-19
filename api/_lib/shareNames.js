// Optional recipient name on a ticket / pass share link, stored in public.ticket_share_names (supabase/deploy/ticket-share-names).
// Until that SQL is run the table is missing: every call here then quietly answers "no name" and links keep working as before.
import { SUPABASE_URL } from './supabaseAdmin.js'

const KEY = /^[A-Za-z0-9-]{2,80}$/
export const cleanRecipientName = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 60) : '')

function svcHeaders(ctx, extra = {}) {
  const key = ctx?.env?.SUPABASE_SERVICE_ROLE_KEY
  return key ? { apikey: key, Authorization: 'Bearer ' + key, ...extra } : null
}

// -> { key: name } for the keys that have a name. Missing table / error -> {}
export async function readShareNames(ctx, keys) {
  const list = [...new Set((keys || []).map((k) => String(k || '')).filter((k) => KEY.test(k)))]
  const h = svcHeaders(ctx)
  if (!list.length || !h) return {}
  try {
    const r = await ctx.fetch(`${SUPABASE_URL}/rest/v1/ticket_share_names?link_key=in.(${list.map(encodeURIComponent).join(',')})&select=link_key,recipient_name`, { headers: h })
    if (!r.ok) return {}
    const rows = await r.json()
    const out = {}
    for (const row of Array.isArray(rows) ? rows : []) if (row?.link_key && row.recipient_name) out[row.link_key] = row.recipient_name
    return out
  } catch { return {} }
}

// Save (or, with an empty name, clear) the recipient name for one link. -> true when stored, false when it could not be (table missing).
export async function writeShareName(ctx, key, name, userId = null) {
  key = String(key || '')
  const h = svcHeaders(ctx, { 'content-type': 'application/json' })
  if (!KEY.test(key) || !h) return false
  const n = cleanRecipientName(name)
  try {
    if (!n) {
      const r = await ctx.fetch(`${SUPABASE_URL}/rest/v1/ticket_share_names?link_key=eq.${encodeURIComponent(key)}`, { method: 'DELETE', headers: h })
      return r.ok
    }
    const r = await ctx.fetch(`${SUPABASE_URL}/rest/v1/ticket_share_names?on_conflict=link_key`, {
      method: 'POST', headers: { ...h, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ link_key: key, recipient_name: n, created_by: userId || null, updated_at: new Date().toISOString() }]),
    })
    return r.ok
  } catch { return false }
}

// The key in a share url: /p/<key>, /claim/<token>, or highenergy.app/<slug>
export function keyOfUrl(url) {
  try { const p = new URL(String(url)).pathname.replace(/\/+$/, ''); const m = /\/(?:p|claim)\/([A-Za-z0-9-]{2,80})$/.exec(p) || /^\/([A-Za-z0-9-]{2,80})$/.exec(p); return m ? m[1] : '' } catch { return '' }
}
