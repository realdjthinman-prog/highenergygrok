// A small in-memory limiter for the claim and link actions (no new service, no new table). Each warm function instance keeps its own counts, so it
// is a first line against someone hammering one instance (guessing links, bulk-claiming with scripts); the database keeps the hard limits that hold
// everywhere (6 claims a minute per account, one pass per account, the link's quantity, the event's capacity).
const buckets = new Map()
const MAX_KEYS = 5000

// -> true when this hit is allowed (and counts it), false when the key is over `limit` hits in the last `windowMs`.
export function allow(key, limit, windowMs, now = Date.now()) {
  if (!key) return true
  const from = now - windowMs
  const list = (buckets.get(key) || []).filter((t) => t > from)
  if (list.length >= limit) { buckets.set(key, list); return false }
  list.push(now)
  buckets.set(key, list)
  if (buckets.size > MAX_KEYS) { for (const k of buckets.keys()) { buckets.delete(k); if (buckets.size <= MAX_KEYS / 2) break } }
  return true
}
export const resetLimits = () => buckets.clear()

// The caller's address as Vercel reports it (the first x-forwarded-for entry is the client). '' when unknown.
export function clientIp(req) {
  const h = req?.headers || {}
  const get = (n) => (typeof h.get === 'function' ? h.get(n) : h[n]) || ''
  const raw = String(get('x-vercel-forwarded-for') || get('x-forwarded-for') || get('x-real-ip') || '').split(',')[0].trim()
  return /^[0-9a-fA-F:.]{3,45}$/.test(raw) ? raw : ''
}
