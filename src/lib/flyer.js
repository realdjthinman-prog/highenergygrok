// Files in our Cloudflare R2 bucket (r2.dev now, media.highenergy.app later) go through the same proxy (?r=<key>).
import { r2KeyFromUrl } from './mediaKeys.js'

// Events imported from the original highenergy.app store flyers as site-relative paths
// ("/storage/flyers/img_2838.jpeg") on highenergy.app, which refuses to be embedded by other sites
// (Cross-Origin-Resource-Policy: same-origin). In the app those go through our same-origin proxy
// (api/flyer.js: resized, cached, and readable for colour sampling). Events created in this app store a full
// public Supabase URL, which is used as-is.
export const LEGACY_ORIGIN = 'https://highenergy.app'

function legacyPath(u) {
  if (u.startsWith('//')) u = 'https:' + u
  if (/^https?:\/\//i.test(u)) {
    try {
      const x = new URL(u)
      return x.hostname === 'highenergy.app' || x.hostname === 'www.highenergy.app' ? x.pathname : null
    } catch { return null }
  }
  if (u.startsWith('data:') || u.startsWith('blob:')) return null
  return u.startsWith('/') ? u : '/' + u
}

// Flyers made in this app live in our public Supabase `flyers` bucket. They are served through the same resizing
// proxy (?s=<file>) so a phone never downloads the full-size upload.
export const SUPABASE_FLYERS = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'

// The widths the proxy will produce (it snaps any request up to one of these and never upscales past the source).
export const FLYER_WIDTHS = [320, 480, 640, 960, 1280]
export const FLYER_FULLSCREEN_W = 1920

// Width for the full-screen viewer: the screen's longer device-pixel side, snapped to a proxy width (390pt @3x -> 1280).
// Never more than 1920; the proxy also caps it at the source width.
export function viewerWidth(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return 1280
  const px = Math.max(win.innerWidth || 0, Math.min(win.innerHeight || 0, (win.innerWidth || 0) * 1.6)) * (win.devicePixelRatio || 1)
  return [640, 960, 1280, 1920].find(w => w >= px) || 1920
}

// Same-origin download link (original quality, attachment). '' for flyers we cannot proxy.
export function flyerDownloadUrl(url, name) {
  const base = flyerSrc(url)
  if (!base.startsWith('/api/flyer')) return ''
  return `${base}&download=1&name=${encodeURIComponent(name || 'flyer')}`
}

// Warm the browser cache for the viewer image (low priority; skipped on Data Saver / 2G).
export function prefetchFlyer(src) {
  if (!src || typeof window === 'undefined') return
  const c = navigator.connection
  if (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))) return
  if (prefetched.has(src)) return
  prefetched.add(src)
  const img = new Image()
  img.decoding = 'async'
  try { img.fetchPriority = 'low' } catch { /* older browsers */ }
  img.src = src
}
const prefetched = new Set()

// URL to put in an <img>. `w` = display width hint for the proxy's resize. Always an original-sourced, resized WebP,
// never a stored thumbnail.
export function flyerSrc(url, { w } = {}) {
  const u = String(url ?? '').trim()
  if (!u) return ''
  const r2 = r2KeyFromUrl(u)
  if (r2) return `/api/flyer?r=${encodeURIComponent(r2)}${w ? `&w=${w}` : ''}`
  if (u.startsWith(SUPABASE_FLYERS)) {
    return `/api/flyer?s=${encodeURIComponent(u.slice(SUPABASE_FLYERS.length))}${w ? `&w=${w}` : ''}`
  }
  const path = legacyPath(u)
  if (path === null) return u.startsWith('//') ? 'https:' + u : u
  return `/api/flyer?u=${encodeURIComponent(path)}${w ? `&w=${w}` : ''}`
}

// srcset for proxied flyers: 320/480/640/960/1280 wide WebP built from the full-size original. A 3x phone picks ~960,
// a 1x desktop ~400-480. Anything not proxied (other hosts) gets no srcset and is used as-is.
export function flyerSrcSet(url, widths = FLYER_WIDTHS) {
  if (!flyerSrc(url).startsWith('/api/flyer')) return ''
  return widths.map(w => `${flyerSrc(url, { w })} ${w}w`).join(', ')
}

// Absolute, directly fetchable URL (for link-preview crawlers, which ignore CORP).
export function flyerAbsolute(url) {
  const u = String(url ?? '').trim()
  if (!u) return ''
  const path = legacyPath(u)
  if (path === null) return u.startsWith('//') ? 'https:' + u : u
  return LEGACY_ORIGIN + path
}

// The link-preview picture for /e/<id> (og:image): our proxy's compressed JPEG (long edge <= 800 px, < 250 KB; see api/flyer.js og=1)
// as an absolute URL on `origin`, because WhatsApp & co. drop thumbnails over ~300 KB. A flyer we can't proxy (another host) keeps
// its own address. '' when there is no flyer.
export function flyerOgImage(url, origin) {
  const src = flyerSrc(url)
  if (!src) return ''
  if (!src.startsWith('/api/flyer')) return src
  return `${String(origin || '').replace(/\/+$/, '')}${src}${src.includes('?') ? '&' : '?'}og=1`
}
// Size that picture will have, from the stored flyer size (events.flyer_width / flyer_height): fit inside 800x800, no enlarging.
// null when the size isn't known (never guessed).
export function ogImageSize(width, height, edge = 800) {
  const w = Number(width), h = Number(height)
  if (!(w > 0) || !(h > 0)) return null
  const k = Math.min(1, edge / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) }
}

// ---- from the legacy import (people-venues-matching) ----
export const FLYER_ORIGIN = import.meta.env?.VITE_FLYER_ORIGIN || LEGACY_ORIGIN

export function normalizeFlyerUrl(raw) {
  if (!raw || typeof raw !== 'string') return null
  let u = raw.trim()
  if (!u) return null
  if (u.startsWith('blob:') || u.startsWith('data:')) return u
  if (u.startsWith('gs://')) return 'https://storage.googleapis.com/' + u.slice(5)
  if (/^https?:\/\/[^/]*(replit\.dev|repl\.co|replit\.app)(\/|$)/i.test(u)) u = u.replace(/^https?:\/\/[^/]+/i, '')
  u = u.replace('/objects//objects/', '/objects/')
  if (u.startsWith('/flyers/')) u = '/storage' + u
  if (u.startsWith('/')) return FLYER_ORIGIN + u
  return u
}

// true when the URL carries a signature that expires (these break after ~1 hour and should be re-uploaded / re-pointed)
export function isSignedFlyerUrl(u) {
  return !!u && /[?&](X-Goog-Signature|X-Goog-Expires|Expires|Signature)=/i.test(u)
}
