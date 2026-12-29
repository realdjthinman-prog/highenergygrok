// Read-only Instagram Business Discovery for the event sweep. One Graph GET; no database writes.
import { createHash, timingSafeEqual } from 'node:crypto'
import { GRAPH_HOST, redact } from './meta.js'

export const DEFAULT_DISCOVERY_LIMIT = 12
export const MAX_DISCOVERY_LIMIT = 25
const USERNAME = /^[A-Za-z0-9._]{1,30}$/

// Hash both sides so the comparison is constant-time even when lengths differ.
export function discoverySecretMatches(req, env) {
  const secret = env?.IG_DISCOVERY_SECRET
  if (typeof secret !== 'string' || !secret.trim()) return false
  const auth = req.headers?.authorization || req.headers?.Authorization
  if (typeof auth !== 'string' || !auth) return false
  const a = createHash('sha256').update(auth).digest()
  const b = createHash('sha256').update(`Bearer ${secret}`).digest()
  return timingSafeEqual(a, b)
}

export function parseDiscoveryQuery(req) {
  const url = new URL(req.url || '/', 'http://local')
  const get = (name) => {
    const all = url.searchParams.getAll(name)
    if (all.length > 1) return null
    if (req.query && Object.hasOwn(req.query, name)) {
      const v = req.query[name]
      if (typeof v !== 'string') return null
      if (all.length && all[0] !== v) return null
      return v
    }
    return all.length ? all[0] : undefined
  }
  const username = get('username')
  if (typeof username !== 'string' || !USERNAME.test(username)) {
    return { error: 'username must be 1-30 Instagram characters: letters, numbers, periods and underscores' }
  }
  const raw = get('limit')
  let limit = DEFAULT_DISCOVERY_LIMIT
  if (raw !== undefined) {
    if (typeof raw !== 'string' || !/^[0-9]{1,2}$/.test(raw) || Number(raw) < 1 || Number(raw) > MAX_DISCOVERY_LIMIT) {
      return { error: `limit must be an integer from 1 to ${MAX_DISCOVERY_LIMIT}` }
    }
    limit = Number(raw)
  }
  return { username, limit }
}

export function discoveryFields(username, limit) {
  return `business_discovery.username(${username}){username,name,followers_count,media_count,media.limit(${limit}){id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_url,media_type,thumbnail_url}}}`
}

function pick(obj, fields) {
  const out = {}
  for (const f of fields) {
    const v = obj?.[f]
    if (typeof v === 'string' || typeof v === 'number') out[f] = v
  }
  return out
}

export function publicDiscovery(d, limit) {
  const account = pick(d, ['id', 'username', 'name', 'followers_count', 'media_count'])
  account.media = (Array.isArray(d?.media?.data) ? d.media.data : []).slice(0, limit).filter(Boolean).map(m => {
    const out = pick(m, ['id', 'caption', 'media_type', 'media_url', 'thumbnail_url', 'permalink', 'timestamp'])
    if (Array.isArray(m.children?.data)) out.children = m.children.data.filter(Boolean).map(c => pick(c, ['media_url', 'media_type', 'thumbnail_url']))
    return out
  })
  return account
}

export function scrubDiscovery(value, secrets) {
  const clean = (s) => {
    let out = String(s)
    for (const secret of secrets) {
      if (!secret) continue
      out = out.split(String(secret)).join('[redacted]')
      out = out.split(encodeURIComponent(String(secret))).join('[redacted]')
    }
    return redact(out)
  }
  const walk = (v) => {
    if (typeof v === 'string') return clean(v)
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [clean(k), walk(x)]))
    return v
  }
  return walk(value)
}

function usageOf(headers) {
  const usage = {}
  for (const name of ['x-app-usage', 'x-business-use-case-usage', 'x-ad-account-usage', 'x-page-usage']) {
    const v = headers?.get?.(name)
    if (v == null) continue
    try { usage[name] = JSON.parse(v) } catch { usage[name] = v }
  }
  return usage
}

const RATE = new Set([4, 9, 17, 32, 613, 80001, 80002])

export async function fetchDiscovery({ accountId, token, version, username, limit, fetch: fetchImpl = fetch }) {
  const url = new URL(`${GRAPH_HOST}/${version}/${encodeURIComponent(accountId)}`)
  url.searchParams.set('fields', discoveryFields(username, limit))
  let r, body
  try {
    r = await fetchImpl(url.toString(), { method: 'GET', headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(20000) })
    body = await r.json().catch(() => null)
  } catch (e) {
    return { status: 502, body: { error: 'meta_error', message: 'Instagram lookup failed', usage: {},
      meta: { code: null, subcode: null, message: e?.name === 'TimeoutError' ? 'Meta request timed out' : 'Could not reach Meta' } } }
  }
  const usage = usageOf(r.headers)
  if (!r.ok || body?.error || !body?.business_discovery || typeof body.business_discovery !== 'object') {
    const e = body?.error && typeof body.error === 'object' ? body.error : {}
    const code = Number.isFinite(Number(e.code)) && e.code != null ? Number(e.code) : null
    const subcode = Number.isFinite(Number(e.error_subcode)) && e.error_subcode != null ? Number(e.error_subcode) : null
    const limited = r.status === 429 || RATE.has(code)
    return { status: limited ? 429 : 502, body: {
      error: limited ? 'meta_rate_limited' : 'meta_error', message: 'Instagram lookup failed', usage,
      meta: { code, subcode, message: String(e.message || `Meta returned HTTP ${r.status} without account data`).slice(0, 1000) },
    } }
  }
  return { status: 200, body: { ok: true, account: publicDiscovery(body.business_discovery, limit), usage } }
}
