// R2 media layout: one bucket (high-energy-media), stable keys. Shared by the browser, the Vercel functions and the
// inventory script. The SQL twin of legacySource() is he_private.media_source() in
// supabase/migrations/20261210000000_r2_media.sql; scripts/r2-keys-parity.test.mjs checks they agree on real rows.
//
//   legacy/<original path>                 files from the original app (highenergy.app / Replit), original names kept
//                                          e.g. /storage/flyers/x.jpeg -> legacy/storage/flyers/x.jpeg
//   u/<user id>/<stamp>-<rand>-<name>      everything uploaded in this app (flyers, video flyers + posters, promo).
//                                          Same path as in the Supabase `flyers` bucket, so copied files keep their
//                                          path and the existing ownership / cleanup rules keep working.
//                                          Admin idea flyers (api/_lib/ideaFlyer.js) use this path too: <name> = idea-flyer-<slug>.jpg.
//   events/<event id>/recap/video/...      reserved: attendee recap videos (not enabled yet)
//   events/<event id>/recap/photo/...      reserved: attendee recap photos (not enabled yet)
//   events/<event id>/audio/...            reserved: event audio / mixes (not enabled yet)
//   avatars/<user id>/<stamp>-<rand>.<ext>  profile pictures (any signed-in user, images only, 2 MB; user profiles phase 1)
//   logos/<venue or organizer id>/...      reserved: logos (not enabled yet)

export const LEGACY_HOSTS = /^(www\.)?highenergy\.app$/i
export const REPLIT_HOSTS = /(^|\.)(replit\.dev|replit\.app|repl\.co)$/i
export const LEGACY_ORIGIN = 'https://highenergy.app'
export const SUPABASE_PUBLIC_FLYERS = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'
// Public hosts that serve this bucket: the r2.dev test address and the later custom domain.
export const R2_PUBLIC_HOST = /^https:\/\/(pub-[0-9a-f]{32}\.r2\.dev|media\.highenergy\.app)\//i

const SAFE_SEG = /^[A-Za-z0-9._~%@+\-]{1,200}$/
const LEGACY_PATH = /^\/(storage|objects)\/[A-Za-z0-9._~%@+\-\/]{1,240}$/
const SB_PATH = /^u\/[0-9a-f-]{36}\/[A-Za-z0-9._~%@+\-]{1,200}$/i

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
export const UPLOAD_TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v',
}

function cleanPath(p) {
  let path = p.split('?')[0].split('#')[0]
  path = path.replace(/^\/objects\/\/objects\//, '/objects/').replace(/\/{2,}/g, '/')
  if (path.startsWith('/flyers/')) path = '/storage' + path
  return path
}

// A value stored in the DB -> where to copy it from and the R2 key, or null when it is not a file of ours
// (Instagram / Facebook / Eventbrite links, data: URLs, empty).
//   { key, src, alt, origin: 'highenergy' | 'replit' | 'supabase' }
//   src = the URL to fetch first; alt = a second URL to try when src is gone (Replit hosts -> highenergy.app)
export function legacySource(raw) {
  if (typeof raw !== 'string') return null
  let u = raw.trim()
  if (!u || /^(data|blob):/i.test(u)) return null
  if (u.startsWith('//')) u = 'https:' + u
  if (u.startsWith(SUPABASE_PUBLIC_FLYERS)) {
    const path = u.slice(SUPABASE_PUBLIC_FLYERS.length).split('?')[0]
    if (!SB_PATH.test(path) || path.includes('..')) return null
    return { key: path, src: SUPABASE_PUBLIC_FLYERS + path, alt: null, origin: 'supabase' }
  }
  let host = null, path
  if (/^https?:\/\//i.test(u)) {
    let x
    try { x = new URL(u) } catch { return null }
    host = x.hostname
    path = x.pathname
    if (!LEGACY_HOSTS.test(host) && !REPLIT_HOSTS.test(host)) return null
  } else {
    path = u.startsWith('/') ? u : '/' + u
  }
  path = cleanPath(path)
  if (!LEGACY_PATH.test(path) || path.includes('..') || path.split('/').slice(1).some(s => !SAFE_SEG.test(s))) return null
  const key = 'legacy' + path
  if (host && REPLIT_HOSTS.test(host)) return { key, src: `https://${host}${path}`, alt: LEGACY_ORIGIN + path, origin: 'replit' }
  return { key, src: LEGACY_ORIGIN + path, alt: null, origin: 'highenergy' }
}

// R2 public URL -> key (any of our public hosts), else null
export function r2KeyFromUrl(u) {
  if (typeof u !== 'string') return null
  const m = R2_PUBLIC_HOST.exec(u.trim())
  if (!m) return null
  const key = u.trim().slice(m[0].length).split('?')[0]
  return isSafeKey(key) ? key : null
}

// Profile pictures: resized to 256 px in the browser, so 2 MB is generous. Images only (no GIF: a picture, not an animation).
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024
export const AVATAR_UPLOAD_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
export function avatarKey({ userId, contentType, now = Date.now(), rand }) {
  if (!/^[0-9a-f-]{36}$/i.test(userId || '')) throw new Error('bad user id')
  const ext = AVATAR_UPLOAD_TYPES[contentType]
  if (!ext) throw new Error('type not allowed')
  return 'avatars/' + userId.toLowerCase() + '/' + now + '-' + (rand || randomHex(8)) + '.' + ext
}
export function isOwnAvatarKey(key, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(userId || '') || typeof key !== 'string') return false
  const m = /^avatars\/([0-9a-f-]{36})\/([A-Za-z0-9_-]{1,80}\.(jpg|png|webp))$/i.exec(key)
  return !!m && m[1].toLowerCase() === userId.toLowerCase()
}

// A key a signed-in user may upload to: their own u/<user id>/ folder, a plain file name.
export function isOwnUploadKey(key, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(userId || '') || typeof key !== 'string') return false
  const m = /^u\/([0-9a-f-]{36})\/([A-Za-z0-9._-]{1,120})$/i.exec(key)
  return !!m && m[1].toLowerCase() === userId.toLowerCase() && !m[2].startsWith('.') && !key.includes('..')
}

export function isSafeKey(key) {
  return typeof key === 'string' && key.length <= 400 && !key.includes('..') && !key.startsWith('/') && !key.includes('//')
    && key.split('/').every(s => SAFE_SEG.test(s))
}

export function publicUrl(base, key) {
  return String(base || '').replace(/\/+$/, '') + '/' + key
}

// File name -> safe name segment (keeps the original name readable)
export function safeName(name, fallbackExt = 'bin') {
  const n = String(name || '').split(/[\\/]/).pop().normalize('NFKD').replace(/[^\w.\-]+/g, '-').replace(/-+/g, '-').replace(/-+\./g, '.').replace(/^[-.]+|[-.]+$/g, '').slice(-80)
  if (!n) return `file.${fallbackExt}`
  return /\.[A-Za-z0-9]{1,5}$/.test(n) ? n : `${n}.${fallbackExt}`
}

// New upload in this app -> u/<user id>/<stamp>-<rand>-<name>. The random part keeps keys unguessable (pending media
// is never listed, and the bucket cannot be listed publicly).
export function uploadKey({ userId, name, contentType, now = Date.now(), rand }) {
  if (!/^[0-9a-f-]{36}$/i.test(userId || '')) throw new Error('bad user id')
  const ext = UPLOAD_TYPES[contentType]
  if (!ext) throw new Error('type not allowed')
  const r = rand || randomHex(8)
  return `u/${userId.toLowerCase()}/${now}-${r}-${safeName(name, ext)}`
}

// Reserved prefixes for future media (kept here so every feature uses the same shape).
// A recap media key a signed-in user may upload to: events/<event id>/recap/(photo|video)/<user id>-<stamp>-<rand>-<name>
export function isOwnRecapKey(key, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(userId || '') || typeof key !== 'string') return false
  const m = /^events\/([0-9a-f-]{36})\/recap\/(photo|video)\/([0-9a-f-]{36})-([A-Za-z0-9._-]{1,160})$/i.exec(key)
  return !!m && m[3].toLowerCase() === userId.toLowerCase() && !m[4].startsWith('.') && !key.includes('..')
}

export function eventMediaKey({ eventId, kind, userId, name, contentType, now = Date.now(), rand }) {
  const prefix = { 'recap-video': 'recap/video', 'recap-photo': 'recap/photo', audio: 'audio', promo: 'promo', flyer: 'flyer' }[kind]
  if (!prefix || !/^[0-9a-f-]{36}$/i.test(eventId || '') || !/^[0-9a-f-]{36}$/i.test(userId || '')) throw new Error('bad event media key')
  return `events/${eventId.toLowerCase()}/${prefix}/${userId.toLowerCase()}-${now}-${rand || randomHex(8)}-${safeName(name, UPLOAD_TYPES[contentType] || 'bin')}`
}

function randomHex(bytes) {
  const a = new Uint8Array(bytes)
  globalThis.crypto.getRandomValues(a)
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('')
}
