// Flyer URL helpers. Legacy events keep flyers as links to the OLD site (https://highenergy.app/storage/flyers/<file>,
// https://highenergy.app/objects/uploads/<id>). The old site answers those with a redirect to a short-lived signed
// Google Cloud Storage link, so the stored value must be the old-site URL, never a signed GCS link.
// Run 15_load_legacy_events.sql already normalizes URLs in the database; this is the same logic for anything that slipped through.
export const FLYER_ORIGIN = import.meta.env.VITE_FLYER_ORIGIN || 'https://highenergy.app'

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
