// "Posted" tracking for the Listing kit: per event and site, { posted, url, at }. Works with NO database table:
// everything is kept in this browser's localStorage. When the optional table exists (supabase/migrations/20270108120000_event_listings.sql,
// read with admin_event_listings / written with admin_set_event_listing) the same data is also saved there, so it follows the admin
// across devices; a missing table or function (migration not applied yet) is not an error, the page just says "saved on this device".
const KEY = (eventId) => 'he.listingKit.v1.' + eventId

const clean = (v) => (v && typeof v === 'object' ? { posted: v.posted === true, url: typeof v.url === 'string' ? v.url : '', at: typeof v.at === 'string' ? v.at : '' } : null)

export function readLocal(eventId, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try {
    const raw = JSON.parse(storage?.getItem(KEY(eventId)) || '{}')
    const out = {}
    for (const k of Object.keys(raw || {})) { const c = clean(raw[k]); if (c) out[k] = c }
    return out
  } catch { return {} }
}
export function writeLocal(eventId, status, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try { storage?.setItem(KEY(eventId), JSON.stringify(status)); return true } catch { return false }
}

// Rows from admin_event_listings: [{ site, posted, url, posted_at, updated_at }] -> { [site]: { posted, url, at } }
export function fromRows(rows) {
  const out = {}
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r.site !== 'string') continue
    out[r.site] = { posted: r.posted === true, url: String(r.url || ''), at: r.posted_at || r.updated_at || '' }
  }
  return out
}
// The server copy wins for a site it knows; a site only this browser has stays.
export const mergeStatus = (local, remote) => ({ ...(local || {}), ...(remote || {}) })

export function setSite(status, siteId, patch, now = new Date()) {
  const cur = status?.[siteId] || { posted: false, url: '', at: '' }
  const next = { ...cur, ...patch }
  if ('posted' in patch) next.at = patch.posted ? now.toISOString() : ''
  return { ...(status || {}), [siteId]: next }
}

export const postedCount = (siteIds, status) => siteIds.filter((id) => status?.[id]?.posted).length

// Only an http(s) address is kept as a listing URL.
export function normalizeListingUrl(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  const withProto = /^https?:\/\//i.test(s) ? s : 'https://' + s
  try { const u = new URL(withProto); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.toString() : '' } catch { return '' }
}
