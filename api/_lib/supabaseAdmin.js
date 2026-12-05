// Small helpers shared by the server functions: who is calling, and service-role RPCs. No secrets are returned.
export const SUPABASE_URL = 'https://amcigukirevotwxzjlxq.supabase.co'
// public anon key (also in src/lib/supabase.js)
export const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function bearer(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers?.authorization || req.headers?.Authorization || '')
  return m ? m[1].trim() : ''
}

// Signed-in user from a Supabase access token -> { id, token } or null
export async function userFromToken(token, fetchImpl = fetch) {
  if (!token || token === ANON_KEY) return null
  const r = await fetchImpl(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } })
  if (!r.ok) return null
  const u = await r.json().catch(() => null)
  return u && UUID.test(u.id || '') ? { id: u.id, token } : null
}

// RPC as the signed-in user (RLS / auth.uid() apply)
export async function userRpc(token, fn, body = {}, fetchImpl = fetch) {
  const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${fn} failed (${r.status})`)
  return r.json()
}

export function serviceRpc(key, fetchImpl = fetch) {
  return async (fn, body = {}) => {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error(`${fn} failed (${r.status}) ${t.slice(0, 160)}`) }
    return r.json()
  }
}

export async function readJson(req) {
  let body = req.body
  if (body == null) { const chunks = []; for await (const c of req) chunks.push(c); body = Buffer.concat(chunks).toString('utf8') }
  if (typeof body === 'string') { try { body = body ? JSON.parse(body) : {} } catch { return null } }
  return body && typeof body === 'object' ? body : null
}

export function sendJson(res, code, obj) {
  res.statusCode = code; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj))
}
