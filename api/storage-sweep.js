// GET /api/storage-sweep   (Vercel Cron, once a day; see vercel.json "crons")
// Deletes flyer files that were replaced or removed at least 24 h ago AND that nothing references any more. The
// database decides what is due (storage_cleanup_due re-checks every reference); this function only deletes those
// paths. Nothing else deletes from the bucket: no client can, and legacy highenergy.app files are never queued.
//
// Env: SUPABASE_SERVICE_ROLE_KEY (server-only secret), CRON_SECRET (Vercel sends it as "Authorization: Bearer ...").
export const SUPABASE_URL = 'https://amcigukirevotwxzjlxq.supabase.co'
const SAFE_PATH = /^u\/[0-9a-f-]{36}\/[A-Za-z0-9._~%@+-]{1,200}$/

export async function sweep({ key, fetchImpl = fetch, limit = 100 }) {
  const h = { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }
  const rpc = async (fn, body) => {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: h, body: JSON.stringify(body) })
    if (!r.ok) throw new Error(`${fn} failed (${r.status})`)
    return r.json()
  }
  const due = await rpc('storage_cleanup_due', { p_limit: limit })
  const rows = (Array.isArray(due) ? due : []).filter(d => d.bucket === 'flyers' && SAFE_PATH.test(d.path || ''))
  if (!rows.length) return { due: 0, deleted: 0 }
  const r = await fetchImpl(`${SUPABASE_URL}/storage/v1/object/flyers`, { method: 'DELETE', headers: h, body: JSON.stringify({ prefixes: rows.map(d => d.path) }) })
  const ids = rows.map(d => d.id)
  if (!r.ok) {
    await rpc('storage_cleanup_done', { p_ids: ids, p_error: `storage delete failed (${r.status})` })
    return { due: rows.length, deleted: 0, error: r.status }
  }
  await rpc('storage_cleanup_done', { p_ids: ids })
  return { due: rows.length, deleted: rows.length }
}

export default async function handler(req, res, deps = {}) {
  const send = (code, obj) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)) }
  const env = deps.env || process.env
  const auth = req.headers?.authorization || ''
  if (!env.CRON_SECRET || auth !== `Bearer ${env.CRON_SECRET}`) return send(401, { error: 'unauthorized' })
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return send(500, { error: 'SUPABASE_SERVICE_ROLE_KEY is not set' })
  try { return send(200, await sweep({ key: env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl: deps.fetch || fetch })) }
  catch (e) { return send(502, { error: String(e.message || e).slice(0, 200) }) }
}
