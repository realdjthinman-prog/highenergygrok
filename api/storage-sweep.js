// GET /api/storage-sweep   (Vercel Cron, once a day; see vercel.json "crons")
// Deletes flyer files that were replaced or removed at least 24 h ago AND that nothing references any more. The
// database decides what is due (storage_cleanup_due re-checks every reference); this function only deletes those
// paths. Nothing else deletes from the bucket: no client can, and legacy highenergy.app files are never queued.
//
// Env: SUPABASE_SERVICE_ROLE_KEY (server-only secret), CRON_SECRET (Vercel sends it as "Authorization: Bearer ...").
// With R2 set up (R2_* env, api/_lib/r2.js) the same u/<user>/ path is deleted from R2 as well: uploads made after the
// move live there, older ones in the Supabase bucket, and copies of those in R2 under the same path. Deleting a key
// that does not exist is not an error in either store.
import { r2Config, makeR2 } from './_lib/r2.js'
export const SUPABASE_URL = 'https://amcigukirevotwxzjlxq.supabase.co'
const SAFE_PATH = /^u\/[0-9a-f-]{36}\/[A-Za-z0-9._~%@+-]{1,200}$/

export async function sweep({ key, fetchImpl = fetch, limit = 100, r2 = null }) {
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
  if (r2) {
    const failed = []
    for (const d of rows) { try { await r2.del(d.path) } catch (e) { failed.push(d.id) } }
    const okIds = ids.filter(i => !failed.includes(i))
    if (okIds.length) await rpc('storage_cleanup_done', { p_ids: okIds })
    if (failed.length) await rpc('storage_cleanup_done', { p_ids: failed, p_error: 'R2 delete failed' })
    return { due: rows.length, deleted: okIds.length, ...(failed.length ? { r2_failed: failed.length } : {}) }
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
  const cfg = r2Config(env)
  const r2 = deps.r2 || (cfg.ok ? makeR2(cfg, deps.fetch || fetch) : null)
  try { return send(200, await sweep({ key: env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl: deps.fetch || fetch, r2 })) }
  catch (e) { return send(502, { error: String(e.message || e).slice(0, 200) }) }
}
