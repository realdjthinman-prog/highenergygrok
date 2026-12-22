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
import { isOwnUploadKey, isOwnRecapKey, MAX_UPLOAD_BYTES, UPLOAD_TYPES, isOwnAvatarKey, AVATAR_MAX_BYTES, AVATAR_UPLOAD_TYPES } from '../src/lib/mediaKeys.js'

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

// {"kind": "avatar", "files": [one file]}: a profile picture. Any signed-in account (no posting access needed), only its own
// avatars/<user id>/ folder, JPEG / PNG / WebP up to 2 MB (the browser resizes to 256 px first). The picture is shown to others
// only after POST /api/rsvp/profile-avatar has checked it (user profiles phase 1).
export function validateAvatarFiles(files, userId) {
  if (!Array.isArray(files) || files.length !== 1) return 'Send one picture'
  const f = files[0]
  if (!f || typeof f !== 'object') return 'Bad file entry'
  if (!isOwnAvatarKey(f.path, userId)) return 'path must be a picture in your own avatars/<user id>/ folder'
  if (!AVATAR_UPLOAD_TYPES[f.contentType]) return 'Use a JPG, PNG or WebP picture'
  const n = Number(f.size)
  if (!Number.isInteger(n) || n < 1) return 'size is required'
  if (n > AVATAR_MAX_BYTES) return 'Pictures can be up to 2 MB'
  return null
}

// {"kind": "recap", "files": [1-2 files]}: past-event recap photos & videos (plus optional poster frame).
// Any signed-in user (no posting access needed), only their own events/<event id>/recap/(photo|video)/<user id>-* keys.
export const DJ_FLYER_MAX_FILES = 20
export const DJ_FLYER_MAX_BYTES = 15 * 1024 * 1024
export const DJ_FLYER_TYPES = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1, 'image/gif': 1, 'image/heic': 1, 'image/heif': 1 }

export function validateDjFlyerFiles(files, userId) {
  if (!Array.isArray(files) || files.length < 1 || files.length > DJ_FLYER_MAX_FILES) {
    return `Send between 1 and ${DJ_FLYER_MAX_FILES} flyer images`
  }
  for (const f of files) {
    if (!f || typeof f !== 'object') return 'Bad file entry'
    if (!isOwnUploadKey(f.path, userId)) return 'path must be a file in your own u/<user id>/ folder'
    if (!DJ_FLYER_TYPES[f.contentType]) return `File type ${String(f.contentType).slice(0, 40)} is not allowed`
    const n = Number(f.size)
    if (!Number.isInteger(n) || n < 1) return 'size is required'
    if (n > DJ_FLYER_MAX_BYTES) return 'Each flyer image can be up to 15 MB'
  }
  return null
}

export function validateRecapFiles(files, userId) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 2) return 'Send one or two files'
  for (const f of files) {
    if (!f || typeof f !== 'object') return 'Bad file entry'
    if (!isOwnRecapKey(f.path, userId)) return 'path must be a recap file in your own events/<event id>/recap/ folder'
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
  const body = await readJson(req)
  if (body?.kind === 'avatar') {
    const badAvatar = validateAvatarFiles(body.files, user.id)
    if (badAvatar) return sendJson(res, 400, { error: badAvatar })
    const r2a = deps.r2 || makeR2(r2Config(env), deps.fetch || fetch)
    const f = body.files[0]
    return sendJson(res, 200, { files: [{ path: f.path, uploadUrl: await r2a.presignPut(f.path, { contentType: f.contentType, length: Number(f.size) }), publicUrl: r2a.publicUrl(f.path), headers: { 'content-type': f.contentType, 'if-none-match': '*' } }] })
  }
  if (body?.kind === 'dj_flyer') {
    let mayDj = null
    try {
      mayDj = await (deps.canSubmitDj || (t => userRpc(t, 'he_can_submit_dj_flyer', {}, deps.fetch || fetch)))(user.token)
    } catch {
      try { mayDj = await (deps.canCreate || (t => userRpc(t, 'he_can_create', {}, deps.fetch || fetch)))(user.token) } catch { mayDj = null }
    }
    if (mayDj == null) return sendJson(res, 502, { code: 'gate_unavailable', error: "Posting access can't be checked right now" })
    if (mayDj !== true) return sendJson(res, 403, { code: 'he_cannot_create', error: 'Only verified DJs, promoters, venues or admins can upload flyers.' })
    const badDj = validateDjFlyerFiles(body.files, user.id)
    if (badDj) return sendJson(res, 400, { error: badDj })
    const r2d = deps.r2 || makeR2(r2Config(env), deps.fetch || fetch)
    const files = []
    for (const f of body.files) {
      files.push({ path: f.path, uploadUrl: await r2d.presignPut(f.path, { contentType: f.contentType, length: Number(f.size) }), publicUrl: r2d.publicUrl(f.path), headers: { 'content-type': f.contentType, 'if-none-match': '*' } })
    }
    return sendJson(res, 200, { files })
  }
  if (body?.kind === 'recap') {
    const badRecap = validateRecapFiles(body.files, user.id)
    if (badRecap) return sendJson(res, 400, { error: badRecap })
    const r2r = deps.r2 || makeR2(r2Config(env), deps.fetch || fetch)
    const files = []
    for (const f of body.files) {
      files.push({ path: f.path, uploadUrl: await r2r.presignPut(f.path, { contentType: f.contentType, length: Number(f.size) }), publicUrl: r2r.publicUrl(f.path), headers: { 'content-type': f.contentType, 'if-none-match': '*' } })
    }
    return sendJson(res, 200, { files })
  }
  let may
  try { may = await (deps.canCreate || (t => userRpc(t, 'he_can_create', {}, deps.fetch || fetch)))(user.token) } catch { may = null }
  if (may == null) return sendJson(res, 502, { code: 'gate_unavailable', error: "Posting access can't be checked right now" })
  if (may !== true) return sendJson(res, 403, { code: 'he_cannot_create', error: 'Only admins and approved promoters or venues can post events. Ask for access from your profile.' })
  const bad = validateFiles(body?.files, user.id)
  if (bad) return sendJson(res, 400, { error: bad })
  const r2 = deps.r2 || makeR2(r2Config(env), deps.fetch || fetch)
  const files = []
  for (const f of body.files) {
    files.push({ path: f.path, uploadUrl: await r2.presignPut(f.path, { contentType: f.contentType, length: Number(f.size) }), publicUrl: r2.publicUrl(f.path), headers: { 'content-type': f.contentType, 'if-none-match': '*' } })
  }
  return sendJson(res, 200, { files })
}
