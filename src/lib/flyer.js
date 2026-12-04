// Events imported from the original highenergy.app store flyers as site-relative paths
// ("/storage/flyers/img_2838.jpeg") that only resolve on highenergy.app. Events created in this app store the
// full public Supabase URL. Normalise both to an absolute URL.
export const LEGACY_ORIGIN = 'https://highenergy.app'

export function flyerSrc(url) {
  const u = String(url ?? '').trim()
  if (!u) return ''
  if (/^https?:\/\//i.test(u) || u.startsWith('data:') || u.startsWith('blob:')) return u
  if (u.startsWith('//')) return 'https:' + u
  return LEGACY_ORIGIN + (u.startsWith('/') ? u : '/' + u)
}
