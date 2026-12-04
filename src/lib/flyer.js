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

// URL to put in an <img>. `w` = display width hint for the proxy's resize.
export function flyerSrc(url, { w } = {}) {
  const u = String(url ?? '').trim()
  if (!u) return ''
  const path = legacyPath(u)
  if (path === null) return u.startsWith('//') ? 'https:' + u : u
  return `/api/flyer?u=${encodeURIComponent(path)}${w ? `&w=${w}` : ''}`
}

// srcset for the proxied flyers so each phone downloads a width that matches its pixels (1x/2x/3x). `sizes` must
// describe the slot the <img> really occupies. Flyers stored at a full public URL (made in this app) have no resized
// variants, so they get no srcset and are used as-is.
export const FLYER_WIDTHS = [480, 720, 960, 1280]
export function flyerSrcSet(url, widths = FLYER_WIDTHS) {
  const u = String(url ?? '').trim()
  if (!u || legacyPath(u) === null) return ''
  return widths.map(w => `${flyerSrc(u, { w })} ${w}w`).join(', ')
}

// Absolute, directly fetchable URL (for link-preview crawlers, which ignore CORP).
export function flyerAbsolute(url) {
  const u = String(url ?? '').trim()
  if (!u) return ''
  const path = legacyPath(u)
  if (path === null) return u.startsWith('//') ? 'https:' + u : u
  return LEGACY_ORIGIN + path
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
