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
import { privateR2 } from './_lib/partyPackages.js'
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

// Birthday package photos (private bucket, R2_PRIVATE_BUCKET): the database says which are due (tkt_party_sweep: uploads nobody booked after 24 h, photos of
// a night more than 90 days ago, photos of a cancelled / refunded booking after 30 days); this deletes those keys and tells the database it is done.
// Before birthday_packages.sql is applied the RPC does not exist: nothing to do.
const PARTY_KEY = /^party\/[0-9a-f-]{36}\/[A-Za-z0-9._-]{8,120}$/
export async function sweepParty({ key, fetchImpl = fetch, r2, limit = 200 }) {
  const h = { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }
  const rpc = async (fn, body) => {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: h, body: JSON.stringify(body) })
    if (!r.ok) throw new Error(`${fn} failed (${r.status})`)
    return r.json()
  }
  let due
  try { due = await rpc('tkt_party_sweep', { p_limit: limit }) } catch { return null }
  const uploads = (Array.isArray(due?.upload_keys) ? due.upload_keys : []).filter(k => PARTY_KEY.test(k || ''))
  const photos = (Array.isArray(due?.photos) ? due.photos : []).filter(p => p && typeof p.id === 'string' && Array.isArray(p.keys) && p.keys.every(k => PARTY_KEY.test(k || '')))
  const okUploads = []; const okParties = []; let failed = 0
  for (const k of uploads) { try { await r2.del(k); okUploads.push(k) } catch { failed++ } }
  for (const p of photos) {
    let ok = true
    for (const k of p.keys) { try { await r2.del(k) } catch { ok = false } }
    if (ok) okParties.push(p.id); else failed++
  }
  if (okUploads.length || okParties.length) await rpc('tkt_party_sweep_done', { p_upload_keys: okUploads, p_party_ids: okParties })
  return { uploads: okUploads.length, photos: okParties.length, ...(failed ? { failed } : {}) }
}

// Promoter passes: close the ones whose time is up and let the held units of a lapsed link go (tkt_pass_sweep). Best effort: a database that does not have the passes
// SQL yet just answers 404 and this returns null. Reported only when something changed.
export async function sweepPasses({ key, fetchImpl = fetch }) {
  try {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/tkt_pass_sweep`, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: '{}' })
    if (!r.ok) return null
    const j = await r.json()
    return j && (j.closed > 0 || j.orders_released > 0) ? { closed: j.closed, released: j.orders_released } : null
  } catch { return null }
}

export default async function handler(req, res, deps = {}) {
  const send = (code, obj) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)) }
  const env = deps.env || process.env
  const auth = req.headers?.authorization || ''
  if (!env.CRON_SECRET || auth !== `Bearer ${env.CRON_SECRET}`) return send(401, { error: 'unauthorized' })
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return send(500, { error: 'SUPABASE_SERVICE_ROLE_KEY is not set' })
  const cfg = r2Config(env)
  const r2 = deps.r2 || (cfg.ok ? makeR2(cfg, deps.fetch || fetch) : null)
  try {
    const out = await sweep({ key: env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl: deps.fetch || fetch, r2 })
    const priv = deps.privateR2 || privateR2(env, deps.fetch || fetch)
    const party = priv ? await sweepParty({ key: env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl: deps.fetch || fetch, r2: priv }).catch(() => null) : null
    const passes = await sweepPasses({ key: env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl: deps.fetch || fetch })
    return send(200, { ...out, ...(party ? { party } : {}), ...(passes ? { passes } : {}) })
  }
  catch (e) { return send(502, { error: String(e.message || e).slice(0, 200) }) }
}
