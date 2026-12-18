// Hidden recap comments + "N going" count. Pure & node-tested.
//
// Both features ship OFF. Nothing new renders, and no new request is made, until the flag is on.
//
// Turn on for everyone: set RECAP_SOCIAL_ENABLED to true below and deploy (or build with
// VITE_RECAP_SOCIAL=1). Preview for yourself only: open any page with ?recapsocial=1 (saved on that
// device; ?recapsocial=0 turns the preview off again). The preview never changes what others see.

export const RECAP_SOCIAL_ENABLED = false
export const RECAP_SOCIAL_PREVIEW_KEY = 'he-recap-social-preview'
export const COMMENT_MAX_CHARS = 600

function envOn() {
  try {
    return String(import.meta.env?.VITE_RECAP_SOCIAL || '') === '1'
  } catch {
    return false
  }
}

// Reads ?recapsocial=1|0 from a search string and stores the choice. Returns the stored preview state
// afterwards, or null when nothing is stored / storage is unavailable.
export function applyPreviewParam(search, storage) {
  let store = storage
  if (store === undefined) {
    try { store = typeof localStorage !== 'undefined' ? localStorage : null } catch { store = null }
  }
  let v = null
  try { v = new URLSearchParams(String(search || '')).get('recapsocial') } catch { v = null }
  try {
    if (v === '1' || v === 'on' || v === 'true') store?.setItem(RECAP_SOCIAL_PREVIEW_KEY, '1')
    else if (v === '0' || v === 'off' || v === 'false') store?.removeItem(RECAP_SOCIAL_PREVIEW_KEY)
    return store ? store.getItem(RECAP_SOCIAL_PREVIEW_KEY) === '1' : false
  } catch {
    return false
  }
}

// The per-device preview only works on a local dev server or localhost, never on the live site.
export function previewAllowed({ dev, hostname } = {}) {
  let d = dev
  if (d === undefined) { try { d = !!import.meta.env?.DEV } catch { d = false } }
  const h = hostname !== undefined ? hostname : (typeof window !== 'undefined' ? window.location.hostname : '')
  return !!d || h === 'localhost' || h === '127.0.0.1'
}

export function recapSocialOn({ enabled = RECAP_SOCIAL_ENABLED, env = envOn(), search, storage, dev, hostname } = {}) {
  if (enabled || env) return true
  if (!previewAllowed({ dev, hostname })) return false
  const s = search !== undefined ? search : (typeof window !== 'undefined' ? window.location.search : '')
  return applyPreviewParam(s, storage)
}

export function validateCommentInput(body) {
  const text = String(body || '').trim()
  if (!text) return { ok: false, error: 'Write a comment first.' }
  if (text.length > COMMENT_MAX_CHARS) {
    return { ok: false, error: `Keep your comment under ${COMMENT_MAX_CHARS} characters.` }
  }
  return { ok: true, value: text }
}

// Oldest first, like a conversation. Drops rows without an id or body.
export function sortComments(list) {
  return (Array.isArray(list) ? list : [])
    .filter(c => c && c.id && String(c.body || '').trim())
    .slice()
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
}

export function canDeleteComment(comment, { userId = null, isAdmin = false, isEventOwner = false } = {}) {
  if (!comment || !userId) return false
  return comment.user_id === userId || !!isAdmin || !!isEventOwner
}

export function formatCommentTime(iso, now = new Date()) {
  const t = Date.parse(iso || '')
  if (!Number.isFinite(t)) return ''
  const diff = Math.max(0, now.getTime() - t)
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// "12 going". Nothing for 0, missing, or invalid counts.
export function formatGoingCount(n) {
  const v = Number(n)
  if (!Number.isFinite(v) || v <= 0) return null
  return `${Math.floor(v).toLocaleString('en-US')} going`
}

export function goingCountsMap(rows) {
  const map = {}
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row?.event_id) continue
    const n = Number(row.going_count)
    map[row.event_id] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  }
  return map
}

// Missing function/table (SQL not applied yet) -> hide quietly.
export function isRecapSocialSchemaMissing(err) {
  if (!err) return false
  const code = String(err.code || '')
  const msg = String(err.message || err || '')
  return code === '42883' || code === '42P01' || code === 'PGRST202' || /could not find the function|does not exist/i.test(msg)
}

export function commentErrorMessage(err) {
  const msg = String(err?.message || err || '')
  const m = msg.match(/^(sign_in|posting_suspended|not_found|not_past|validation|rate_limited|forbidden):\s*(.*)$/)
  if (m) return m[2] || 'Couldn’t post your comment.'
  if (isRecapSocialSchemaMissing(err)) return 'Comments are not available yet.'
  return 'Couldn’t post your comment. Try again.'
}
