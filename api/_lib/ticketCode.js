// The rotating ticket code (docs/ticketing/API_CONTRACT.md §4). Pure functions, no I/O, shared by api/rsvp/[action].js and its tests.
//   QR text:  https://highenergy.app/t/<view_id>#c=<code>
//   window  = floor(unix_seconds / 30)
//   code    = first 8 chars of base32 (RFC 4648, upper case, no padding) of HMAC-SHA256(qr_secret, "HE1|" + view_id + "|" + window)
// The server accepts w-1, w, w+1 (constant-time compare). An older window (a screenshot) is "stale"; nothing matching is "none".
// qr_secret: 32 random bytes per seat (the database makes it), handed to the holder's browser as base64url without padding.
import { createHmac, timingSafeEqual, randomBytes, createHash } from 'node:crypto'

export const WINDOW_S = 30
export const CODE_LEN = 8
export const STALE_WINDOWS = 12 * 60 * 2          // look back 12 hours for an old screenshot (1440 windows)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const VIEW_ID = /^[0-9A-Za-z]{22}$/
export const CODE = /^[A-Z2-7]{8}$/
export const LEGACY_TOKEN = /^[0-9a-f]{32}$/

export function base32(buf) {
  let bits = 0, value = 0, out = ''
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export const windowAt = (ms) => Math.floor(ms / 1000 / WINDOW_S)

function secretBuf(secret) {
  if (Buffer.isBuffer(secret)) return secret
  const s = String(secret || '')
  if (/^[0-9a-f]{64}$/i.test(s)) return Buffer.from(s, 'hex')
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

// The 8-char code for one seat and window.
export function codeFor(secret, viewId, window) {
  const mac = createHmac('sha256', secretBuf(secret)).update(`HE1|${viewId}|${window}`).digest()
  return base32(mac).slice(0, CODE_LEN)
}

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

// -> { mode: 'live', window } | { mode: 'stale', window } | { mode: 'none' }
// Every candidate in the live range is computed and compared (no early exit), so the timing does not tell which window matched.
export function verifyCode(secret, viewId, code, nowMs) {
  const c = String(code || '').toUpperCase()
  if (!CODE.test(c)) return { mode: 'none' }
  const key = secretBuf(secret)
  const w = windowAt(nowMs)
  let hit = null
  for (const cand of [w - 1, w, w + 1]) { if (same(codeFor(key, viewId, cand), c) && hit === null) hit = cand }
  if (hit !== null) return { mode: 'live', window: hit }
  for (let cand = w - 2; cand >= w - STALE_WINDOWS; cand--) { if (same(codeFor(key, viewId, cand), c)) return { mode: 'stale', window: cand } }
  return { mode: 'none' }
}

// What the door camera read -> { kind: 'live', view_id, code } | { kind: 'static', view_id } | { kind: 'legacy', token } | { kind: 'bad' }
// Accepts the full QR URL (any host: a screenshot of a preview deploy still says which seat), /t/<view_id>, "<view_id>.<code>",
// a bare view_id, an old /ticket/<token> link or a bare 32-hex token.
export function parseQr(text) {
  const s = String(text || '').trim()
  if (!s || s.length > 500) return { kind: 'bad' }
  let m = /(?:^|\/)t\/([0-9A-Za-z]{22})(?:[/?][^#]*)?(?:#(.*))?$/.exec(s)
  if (m) {
    const frag = new URLSearchParams(m[2] || '')
    const code = String(frag.get('c') || '').toUpperCase()
    return CODE.test(code) ? { kind: 'live', view_id: m[1], code } : { kind: 'static', view_id: m[1] }
  }
  m = /^([0-9A-Za-z]{22})[.\s:]([A-Za-z2-7]{8})$/.exec(s)
  if (m) return { kind: 'live', view_id: m[1], code: m[2].toUpperCase() }
  if (VIEW_ID.test(s)) return { kind: 'static', view_id: s }
  m = /(?:^|\/)ticket\/([0-9a-fA-F]{32})(?:[/?#].*)?$/.exec(s)
  if (m) return { kind: 'legacy', token: m[1].toLowerCase() }
  if (/^[0-9a-fA-F]{32}$/.test(s)) return { kind: 'legacy', token: s.toLowerCase() }
  return { kind: 'bad' }
}

// Guest pay-link access key: random, given once in the Stripe return URL fragment (#a=); only its sha256 is stored.
export const newAccessKey = () => randomBytes(24).toString('base64url')
export const ACCESS_KEY = /^[A-Za-z0-9_-]{32}$/
// Unguessable group link token (reservations.group_token): g_ + 24 base64url chars (144 bits).
export const GROUP_TOKEN = /^g_[A-Za-z0-9_-]{20,40}$/
export const accessHash = (key) => (ACCESS_KEY.test(String(key || '')) ? createHash('sha256').update(String(key)).digest('hex') : null)
