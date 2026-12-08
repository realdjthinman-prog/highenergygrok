// The OAuth return from Facebook / Instagram: /import?connected=N[&skipped=...] or /import?error=code.
// The page can be unmounted and mounted again before it is ready to show anything (RequireAuth shows "Checking sign-in…"
// until the session is known, ImportFlyers shows "Checking your access…" until access and status load, and StrictMode
// mounts twice in dev). So the return is copied into sessionStorage as soon as it is seen, and the URL is only cleaned,
// and the stash only cleared, once the result has actually been shown.
import { parseReturn } from './socialImport.js'

export const RETURN_STASH_KEY = 'he-import-return'
const MAX_AGE_MS = 10 * 60 * 1000

export const hasReturn = (r) => !!r && (r.connected > 0 || !!r.error || (r.skipped || []).length > 0)
export const returnBanner = (r) => (!r ? '' : r.error || ((r.skipped || []).includes('account_taken') ? 'account_taken' : ''))

const store = (s) => s || (typeof sessionStorage !== 'undefined' ? sessionStorage : null)

export function readStash(storage, now = Date.now()) {
  const s = store(storage)
  if (!s) return null
  try {
    const v = JSON.parse(s.getItem(RETURN_STASH_KEY) || 'null')
    if (!v || typeof v !== 'object') return null
    if (!Number.isFinite(v.at) || now - v.at > MAX_AGE_MS) { s.removeItem(RETURN_STASH_KEY); return null }
    const r = { connected: Number(v.connected) || 0, skipped: Array.isArray(v.skipped) ? v.skipped.filter(x => typeof x === 'string') : [], error: typeof v.error === 'string' ? v.error : '' }
    return hasReturn(r) ? r : null
  } catch { return null }
}

export function writeStash(r, storage, now = Date.now()) {
  const s = store(storage)
  if (!s || !hasReturn(r)) return
  try { s.setItem(RETURN_STASH_KEY, JSON.stringify({ connected: r.connected, skipped: r.skipped, error: r.error, at: now })) } catch { /* private mode */ }
}

export function clearStash(storage) {
  const s = store(storage)
  try { s?.removeItem(RETURN_STASH_KEY) } catch { /* private mode */ }
}

// Call on every render of a page that can receive the OAuth return. If the URL carries a return, it is stashed (before
// anything cleans the URL) and returned. Otherwise the stash is used, so a remount after the URL was cleaned still has it.
export function captureReturn(search, storage, now = Date.now()) {
  const fromUrl = parseReturn(search || '')
  if (hasReturn(fromUrl)) { writeStash(fromUrl, storage, now); return { ...fromUrl, fromUrl: true } }
  const stashed = readStash(storage, now)
  return stashed ? { ...stashed, fromUrl: false } : { connected: 0, skipped: [], error: '', fromUrl: false }
}

// The search string without the return params (other params, like the preview ones, stay).
export function stripReturnParams(search) {
  const p = new URLSearchParams(search || '')
  for (const k of ['connected', 'error', 'skipped']) p.delete(k)
  return p
}
