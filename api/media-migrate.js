// POST /api/media-migrate   one-time copy of every media file into Cloudflare R2 (docs/r2-media/DEPLOY.md)
//   body {"action": "seed" | "check" | "copy" | "verify" | "status"}
//   seed    list every file the database references (+ the Supabase flyers bucket) in he_private.media_migration
//   check   trim/shape of R2 env (lengths only) plus a tiny PUT+DELETE preflight; call before copy
//   copy    copy the next files (stops after ~40 s; call again until "remaining" is 0). Original names are kept.
//   verify  read each copied file back from R2 and compare its sha256 with the source (call again until 0)
//   status  counts only
// Who may call: a signed-in admin (the button on /profile), or "Authorization: Bearer <MIGRATE_SECRET>".
// Idempotent and resumable: a file is claimed for 15 minutes, a finished file is never copied again, a failed one is
// retried up to 5 times. Nothing here changes any event; the URL rewrite is a separate SQL paste.
// Env: R2_* (see api/_lib/r2.js), SUPABASE_SERVICE_ROLE_KEY, MIGRATE_SECRET (optional).
import { createHash, timingSafeEqual } from 'node:crypto'
import { r2Config, r2CredentialShape, makeR2, preflightR2, safeContentType } from './_lib/r2.js'
import { bearer, userFromToken, userRpc, serviceRpc, readJson, sendJson } from './_lib/supabaseAdmin.js'

export const MAX_COPY_BYTES = 300 * 1024 * 1024   // legacy files only (largest today: a 194 MB .mov); new uploads are capped at 50 MB
const TIME_BUDGET_MS = 40_000

// Copy one file: try src, then alt. -> { ok: true, info } | { ok: false, info: { error, dead?, too_large? } }
// The source is always buffered and the R2 PUT is sent with an explicit Content-Length. Streamed PUTs from a
// Vercel function (no stable Content-Length) are a common R2 400 cause; the largest legacy file is ~194 MB.
export async function copyOne(item, r2, fetchImpl = fetch) {
  const errors = []; let gone = 0; const tried = [item.src, item.alt].filter(Boolean)
  for (const url of tried) {
    let r
    try { r = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(50_000), headers: { 'user-agent': 'HighEnergyMediaMove/1.0' } }) }
    catch (e) { errors.push(`${host(url)}: ${e.name || 'fetch failed'}`); continue }
    const type = safeContentType(r.headers.get('content-type'))
    if (r.status === 404 || r.status === 410 || (r.ok && type === 'text/html')) { gone++; errors.push(`${host(url)}: ${r.ok ? 'html page, not a file' : r.status}`); try { await r.body?.cancel() } catch {} continue }
    if (!r.ok) { errors.push(`${host(url)}: ${r.status}`); try { await r.body?.cancel() } catch {} continue }
    const len = r.headers.get('content-length') != null ? Number(r.headers.get('content-length')) : null
    if (len != null && len > MAX_COPY_BYTES) { try { await r.body?.cancel() } catch {}; return { ok: false, info: { error: `${len} bytes is over the ${MAX_COPY_BYTES} copy limit`, too_large: true } } }
    const chunks = []; let n = 0
    try {
      for await (const c of r.body) {
        n += c.byteLength
        if (n > MAX_COPY_BYTES) { try { await r.body?.cancel() } catch {}; return { ok: false, info: { error: `${n} bytes is over the ${MAX_COPY_BYTES} copy limit`, too_large: true } } }
        chunks.push(Buffer.from(c))
      }
    } catch (e) { errors.push(`${host(url)}: ${e.name || 'read failed'}`); continue }
    if (len != null && n !== len) return { ok: false, info: { error: `short read ${n} of ${len}` } }
    const buf = Buffer.concat(chunks)
    const sha256 = createHash('sha256').update(buf).digest('hex')
    try {
      const put = await r2.put(item.key, buf, { contentType: type, length: buf.byteLength })
      return { ok: true, info: { used_src: url, bytes: buf.byteLength, content_type: type, sha256, etag: put.etag } }
    } catch (e) {
      return { ok: false, info: { error: String(e.message || e).slice(0, 300) } }
    }
  }
  return { ok: false, info: { error: errors.join('; ').slice(0, 480) || 'no source', dead: gone === tried.length } }
}

// Read the object back from R2 (S3 API, not the public address) and hash it.
export async function verifyOne(item, r2) {
  try {
    const r = await r2.get(item.key)
    const h = createHash('sha256'); let bytes = 0
    for await (const c of r.body) { h.update(c); bytes += c.byteLength }
    const r2_sha256 = h.digest('hex')
    return { ok: r2_sha256 === item.sha256 && bytes === Number(item.bytes), info: { r2_sha256, bytes, ...(r2_sha256 === item.sha256 ? {} : { error: 'checksum mismatch after copy' }) } }
  } catch (e) { return { ok: false, info: { error: String(e.message || e).slice(0, 300) } } }
}

function host(u) { try { return new URL(u).host } catch { return 'source' } }

export async function runBatch({ action, rpc, r2, fetchImpl = fetch, now = () => Date.now(), budget = TIME_BUDGET_MS, concurrency = 3 }) {
  const start = now(); let processed = 0; const results = {}
  while (now() - start < budget) {
    const items = await rpc('media_migration_claim', { p_mode: action, p_limit: concurrency })
    if (!Array.isArray(items) || !items.length) break
    let i = 0
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (i < items.length) {
        const it = items[i++]
        let out
        try { out = action === 'copy' ? await copyOne(it, r2, fetchImpl) : await verifyOne(it, r2) }
        catch (e) { out = { ok: false, info: { error: String(e.message || e).slice(0, 300) } } }
        const st = await rpc('media_migration_record', { p_id: it.id, p_mode: action, p_ok: out.ok, p_info: out.info })
        results[st] = (results[st] || 0) + 1; processed++
      }
    }))
  }
  return { processed, results }
}

export async function runCheck({ cfg, r2, preflight }) {
  const shape = r2CredentialShape(cfg)
  let result
  try { result = await (preflight || preflightR2)(r2) }
  catch (e) { result = { ok: false, error: String(e.message || e).slice(0, 300) } }
  const ok = result.ok === true
  const parts = []
  if (!shape.ok) parts.push(shape.issues.join('; '))
  if (!ok) parts.push(result.error || 'R2 preflight failed')
  const keys = ok ? 'R2 keys OK' : (parts.join(' — ') || 'R2 keys failed')
  return { ok, keys, shape, preflight: result, ...(ok ? {} : { error: keys }) }
}

function secretOk(token, secret) {
  if (!secret || !token) return false
  const a = Buffer.from(token), b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env
  const fetchImpl = deps.fetch || fetch
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' })
  const token = bearer(req)
  let allowed = secretOk(token, env.MIGRATE_SECRET)
  if (!allowed) {
    const user = await userFromToken(token, fetchImpl).catch(() => null)
    allowed = !!user && (await userRpc(user.token, 'he_is_admin', {}, fetchImpl).catch(() => false)) === true
  }
  if (!allowed) return sendJson(res, 401, { error: 'Admins only' })
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return sendJson(res, 500, { error: 'SUPABASE_SERVICE_ROLE_KEY is not set in Vercel' })
  const cfg = r2Config(env)
  if (!cfg.ok) return sendJson(res, 500, { error: `R2 is not set up in Vercel: missing or invalid ${cfg.missing.join(', ') || 'R2_PUBLIC_BASE'}` })
  const body = await readJson(req)
  const action = body?.action
  if (!['seed', 'check', 'copy', 'verify', 'status'].includes(action)) return sendJson(res, 400, { error: 'action must be seed, check, copy, verify or status' })
  const rpc = deps.rpc || serviceRpc(env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl)
  try {
    await rpc('media_migration_config', { p_public_base: cfg.publicBase })
    let out = {}
    if (action === 'seed') out = await rpc('media_migration_seed', {})
    if (action === 'check') out = await runCheck({ cfg, r2: deps.r2 || makeR2(cfg, fetchImpl), preflight: deps.preflight })
    if (action === 'copy' || action === 'verify') out = await runBatch({ action, rpc, r2: deps.r2 || makeR2(cfg, fetchImpl), fetchImpl })
    const status = await rpc('media_migration_status', {})
    const by = status?.by_status || {}
    const remaining = action === 'copy' ? (by.pending || 0) + (by.failed || 0) : action === 'verify' ? (by.copied || 0) : undefined
    return sendJson(res, 200, { action, ...out, remaining, status })
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e).slice(0, 300) })
  }
}
