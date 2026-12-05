// POST /api/fingerprint  (signed-in users only)
//   body {"url": "<public URL of the flyer you just uploaded>", "poster_url": "<its poster, for a video or animated flyer>"}
//   -> {v, sha256, phash, width, height, bytes, mime, url, sig, video?: {sha256, bytes}}
//
// The fingerprint comes from the bytes that are actually STORED, never from what the browser says. submit_flyer
// trusts a fingerprint only when `sig` checks out (HMAC with FINGERPRINT_HMAC_KEY, which only this function and the
// database know). Only files in the caller's own u/<user id>/ folder of the flyers bucket can be fingerprinted (no
// open fetcher, no hash oracle for other people's files).
//
// Env: FINGERPRINT_HMAC_KEY (same value as he_private.settings 'fingerprint_hmac_key'; optional but recommended).
import { createHash, createHmac } from 'node:crypto'
import { fingerprintImage, fpPayload, FingerprintError, MAX_IMAGE_BYTES } from './_lib/fingerprint.js'

export const SUPABASE_URL = 'https://amcigukirevotwxzjlxq.supabase.co'
// public anon key (also in src/lib/supabase.js); used only to ask Auth who the caller is
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'
const PUBLIC_FLYERS = `${SUPABASE_URL}/storage/v1/object/public/flyers/`
const MAX_VIDEO_BYTES = 200 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OBJ = /^u\/([0-9a-f-]{36})\/[A-Za-z0-9._~%@+-]{1,200}$/

// Our public file addresses: the Supabase flyers bucket, and (once set) the R2 public address. Same u/<user>/ paths.
export function publicBases(env = process.env) {
  const r2 = String(env.R2_PUBLIC_BASE || '').replace(/\/+$/, '')
  return [PUBLIC_FLYERS, ...(/^https:\/\/[a-z0-9.-]+$/i.test(r2) ? [r2 + '/'] : [])]
}

// -> { base, path } inside one of our stores, or null when the URL isn't a file in this user's folder
export function ownObject(url, uid, env = process.env) {
  if (typeof url !== 'string' || !UUID.test(uid || '')) return null
  const base = publicBases(env).find(b => url.startsWith(b))
  if (!base) return null
  const path = url.slice(base.length).split('?')[0]
  if (path.includes('..') || path.includes('//')) return null
  const m = OBJ.exec(path)
  return m && m[1].toLowerCase() === uid.toLowerCase() ? { base, path } : null
}

// -> object path inside the bucket, or null when the URL isn't a file in this user's folder
export function ownObjectPath(url, uid, env = process.env) {
  return ownObject(url, uid, env)?.path || null
}

export function parseBody(body, uid, env = process.env) {
  let b = body
  if (typeof b === 'string') { try { b = JSON.parse(b) } catch { return { error: 'Body must be JSON' } } }
  if (!b || typeof b !== 'object') return { error: 'Body must be JSON' }
  const main = ownObject(b.url, uid, env)
  if (!main) return { error: 'url must be a file you uploaded to the flyers bucket' }
  let poster = null
  if (b.poster_url != null) {
    poster = ownObject(b.poster_url, uid, env)
    if (!poster) return { error: 'poster_url must be a file you uploaded to the flyers bucket' }
  }
  return { url: main.base + main.path, posterUrl: poster ? poster.base + poster.path : null }
}

export async function verifyUser(authHeader, fetchImpl = fetch) {
  const m = /^Bearer\s+(.+)$/i.exec(authHeader || '')
  if (!m || m[1] === ANON_KEY) return null
  const r = await fetchImpl(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${m[1]}` } })
  if (!r.ok) return null
  const u = await r.json().catch(() => null)
  return u && UUID.test(u.id || '') ? { id: u.id } : null
}

async function readCapped(res, cap) {
  const len = Number(res.headers.get('content-length') || 0)
  if (len > cap) throw new FingerprintError('too_large', 'File is too large')
  const chunks = []; let n = 0
  for await (const c of res.body) { n += c.length; if (n > cap) throw new FingerprintError('too_large', 'File is too large'); chunks.push(Buffer.from(c)) }
  return Buffer.concat(chunks)
}

export function sign(fp, url, key = process.env.FINGERPRINT_HMAC_KEY) {
  return key ? createHmac('sha256', key).update(fpPayload(fp, url)).digest('hex') : null
}

export async function fingerprintRequest({ url, posterUrl }, fetchImpl = fetch) {
  const get = async (u, cap) => {
    const r = await fetchImpl(u, { cache: 'no-store' })
    if (!r.ok) throw new FingerprintError('fetch', `Could not read the uploaded file (${r.status})`)
    return { buf: await readCapped(r, cap), type: r.headers.get('content-type') || '' }
  }
  if (posterUrl) {
    // video / animated flyer: exact hash of the ORIGINAL, picture hash of the server-stored poster
    const [orig, poster] = await Promise.all([get(url, MAX_VIDEO_BYTES), get(posterUrl, MAX_IMAGE_BYTES)])
    const p = await fingerprintImage(poster.buf)
    const fp = { v: p.v, sha256: createHash('sha256').update(orig.buf).digest('hex'), phash: p.phash, width: p.width, height: p.height, bytes: orig.buf.length,
      mime: orig.type.split(';')[0] || null, poster: { sha256: p.sha256, bytes: p.bytes } }
    return { ...fp, url, sig: sign(fp, url) }
  }
  const img = await get(url, MAX_IMAGE_BYTES)
  const fp = await fingerprintImage(img.buf)
  return { ...fp, url, sig: sign(fp, url) }
}

export default async function handler(req, res, deps = {}) {
  const send = (code, obj) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)) }
  if (req.method !== 'POST') return send(405, { error: 'POST only' })
  const user = await (deps.verifyUser || verifyUser)(req.headers?.authorization || req.headers?.Authorization)
  if (!user) return send(401, { error: 'Sign in first' })
  let body = req.body
  if (body == null) { const chunks = []; for await (const c of req) chunks.push(c); body = Buffer.concat(chunks).toString('utf8') }
  const parsed = parseBody(body, user.id)
  if (parsed.error) return send(400, { error: parsed.error })
  try {
    return send(200, await fingerprintRequest(parsed, deps.fetch || fetch))
  } catch (e) {
    if (e instanceof FingerprintError) return send(e.code === 'too_large' || e.code === 'too_many_pixels' ? 413 : 422, { error: e.message, code: e.code })
    return send(500, { error: 'Could not fingerprint the flyer' })
  }
}
