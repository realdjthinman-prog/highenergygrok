// Session safeguard for the flyer read (the analyse-flyer edge function costs money per call; see also the server-side cache,
// migration 20261230000000_flyer_analysis_cache.sql). The last few ANSWERS are kept in sessionStorage keyed by a sha256 of the
// exact request (every frame's bytes + event_id + the signed-in user), so when a save fails after the read and the user uploads the same file again in
// the same tab, the earlier answer is reused with no network call at all. Cleared when the tab closes; 1 hour max.
// Never throws: no sessionStorage / no crypto / quota / bad JSON = no cache. Blocked or high-moderation answers are never kept.
import { sha256Hex } from './fingerprintClient.js'

export const SESSION_TTL_MS = 60 * 60 * 1000
const PREFIX = 'he.flyerRead.v1.'
const INDEX = `${PREFIX}index`
const KEEP = 3 // a read answer is a few KB; the request itself is never stored

const defaultStorage = () => { try { return globalThis.sessionStorage || null } catch { return null } }

// `sub` of a JWT (the answer carries that user's moderation read_id, so it is only reused for the same user). '' when unreadable.
export function userOf(token) {
  try {
    const part = String(token || '').split('.')[1] || ''
    const sub = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')))?.sub
    return typeof sub === 'string' ? sub : ''
  } catch { return '' }
}

// request body (buildAnalyseRequest + event_id) + the caller's user id -> 64-hex key, or null when it cannot be keyed
export async function readKey(body, user = '', subtle = globalThis.crypto?.subtle) {
  if (!body || typeof body !== 'object') return null
  const frames = Array.isArray(body.images) && body.images.length ? body.images.map(i => i?.imageBase64) : [body.imageBase64]
  if (!frames.every(f => typeof f === 'string' && f)) return null
  return sha256Hex(`v1|${user}|${body.event_id || ''}|${body.mediaKind || ''}|${frames.join('|')}`, subtle)
}

export function cacheable(data) {
  return !!data && typeof data === 'object' && !data.error && !data.blocked && data.moderation?.level !== 'high'
}

export function sessionGet(key, { storage = defaultStorage(), now = Date.now() } = {}) {
  if (!key || !storage) return null
  try {
    const raw = storage.getItem(PREFIX + key)
    if (!raw) return null
    const { at, data } = JSON.parse(raw)
    if (!(now - at < SESSION_TTL_MS) || !cacheable(data)) { storage.removeItem(PREFIX + key); return null }
    return data
  } catch { return null }
}

export function sessionPut(key, data, { storage = defaultStorage(), now = Date.now() } = {}) {
  if (!key || !storage || !cacheable(data)) return false
  try {
    let idx = []
    try { idx = JSON.parse(storage.getItem(INDEX) || '[]').filter(k => k !== key) } catch { idx = [] }
    storage.setItem(PREFIX + key, JSON.stringify({ at: now, data }))
    idx.push(key)
    while (idx.length > KEEP) storage.removeItem(PREFIX + idx.shift())
    storage.setItem(INDEX, JSON.stringify(idx))
    return true
  } catch { return false } // quota / private mode
}
