// POST /api/media-upload   (signed-in users) -> presigned R2 PUT URLs for a flyer / video flyer / promo upload
//   body {"files": [{"path": "u/<your user id>/<stamp>-<rand>.jpg", "contentType": "image/jpeg", "size": 123456}, ...]}  (1-2 files)
//   200 {"files": [{"path", "uploadUrl", "publicUrl", "headers": {"content-type"}}]}
//   503 {"code": "r2_off"}   new uploads are not on R2 yet (MEDIA_STORAGE != 'r2' or R2 env missing): use the Supabase bucket
//   403 {"code": "he_cannot_create"}   signed in, but not an admin / approved promoter / venue (role-gated create,
//        migration 20261217000000: the same he_can_create() the flyers bucket upload policy uses)
//   502 {"code": "gate_unavailable"}   the access check could not be made (fails closed)
// Rules: only your own u/<user id>/ folder, at most 50 MB per file (Content-Length is signed, so a bigger body is
// refused by R2), never overwrites (If-None-Match: *), only the allowed image / video types, URLs valid for 10 minutes. Keys are the same paths the
// Supabase flyers bucket uses, so ownership checks, fingerprints and the cleanup sweep work unchanged.
import { r2Config, uploadsOnR2, makeR2 } from './_lib/r2.js'
import { bearer, userFromToken, userRpc, readJson, sendJson } from './_lib/supabaseAdmin.js'
import { isOwnUploadKey, MAX_UPLOAD_BYTES, UPLOAD_TYPES } from '../src/lib/mediaKeys.js'

export function validateFiles(files, userId) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 2) return 'Send one or two files'
  for (const f of files) {
    if (!f || typeof f !== 'object') return 'Bad file entry'
    if (!isOwnUploadKey(f.path, userId)) return 'path must be a file in your own u/<user id>/ folder'
    if (!UPLOAD_TYPES[f.contentType]) return `File type ${String(f.contentType).slice(0, 40)} is not allowed`
    const n = Number(f.size)
    if (!Number.isInteger(n) || n < 1) return 'size is required'
    if (n > MAX_UPLOAD_BYTES) return 'Files can be up to 50 MB'
  }
  return null
}

export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' })
  if (!uploadsOnR2(env)) return sendJson(res, 503, { code: 'r2_off', error: 'Uploads go to the Supabase flyers bucket' })
  const user = await (deps.userFromToken || userFromToken)(bearer(req), deps.fetch || fetch).catch(() => null)
  if (!user) return sendJson(res, 401, { error: 'Sign in first' })
  let may
  try { may = await (deps.canCreate || (t => userRpc(t, 'he_can_create', {}, deps.fetch || fetch)))(user.token) } catch { may = null }
  if (may == null) return sendJson(res, 502, { code: 'gate_unavailable', error: "Posting access can't be checked right now" })
  if (may !== true) return sendJson(res, 403, { code: 'he_cannot_create', error: 'Only admins and approved promoters or venues can post events. Ask for access from your profile.' })
  const body = await readJson(req)
  const bad = validateFiles(body?.files, user.id)
  if (bad) return sendJson(res, 400, { error: bad })
  const r2 = deps.r2 || makeR2(r2Config(env), deps.fetch || fetch)
  const files = []
  for (const f of body.files) {
    files.push({ path: f.path, uploadUrl: await r2.presignPut(f.path, { contentType: f.contentType, length: Number(f.size) }), publicUrl: r2.publicUrl(f.path), headers: { 'content-type': f.contentType, 'if-none-match': '*' } })
  }
  return sendJson(res, 200, { files })
}
