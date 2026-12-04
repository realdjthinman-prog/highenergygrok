// Same-origin flyer proxy.
//
// Events imported from the original app store flyers as site-relative paths ("/storage/flyers/x.jpeg") that live
// on highenergy.app. That server answers with `Cross-Origin-Resource-Policy: same-origin`, so browsers refuse to
// show those images on any other site (net::ERR_BLOCKED_BY_RESPONSE.NotSameOrigin). This function fetches them
// server-side, resizes (some originals are 8 MB), and serves them from our own origin with long CDN caching.
// Same-origin also lets the app read the flyer's colours for the card accent.
//
//   GET /api/flyer?u=/storage/flyers/img_2838.jpeg[&w=900]
//
// Only a fixed set of legacy flyer paths on highenergy.app is fetchable (no open proxy / SSRF).
const ORIGIN = 'https://highenergy.app'
const ALLOWED = /^\/(storage\/flyers|objects\/(uploads|instagram))\/[A-Za-z0-9._~%@+\-\/]{1,200}$/
const MAX_BYTES = 25 * 1024 * 1024
const FN_LIMIT = 4_400_000 // Vercel function responses are capped at ~4.5 MB

export function parseRequest(reqUrl) {
  const url = new URL(reqUrl, 'http://local')
  const path = url.searchParams.get('u') || ''
  if (!ALLOWED.test(path) || path.includes('..') || path.includes('//')) return null
  const w = Math.min(2000, Math.max(200, parseInt(url.searchParams.get('w') || '900', 10) || 900))
  return { path, w }
}

export default async function handler(req, res) {
  const parsed = parseRequest(req.url)
  const send = (code, body, headers = {}) => { res.statusCode = code; for (const [k, v] of Object.entries(headers)) res.setHeader(k, v); res.end(body) }
  if (!parsed) return send(400, 'Bad flyer path', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=3600' })

  try {
    const up = await fetch(ORIGIN + parsed.path, { redirect: 'follow', signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'HighEnergyFlyerProxy/1.0' } })
    const type = up.headers.get('content-type') || ''
    if (!up.ok || !/^image\//i.test(type)) return send(up.status === 404 ? 404 : 502, 'Flyer not available', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=300' })
    let body = Buffer.from(await up.arrayBuffer())
    if (body.length > MAX_BYTES) return send(413, 'Flyer too large', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=3600' })

    let outType = type
    try {
      const sharp = (await import('sharp')).default
      body = await sharp(body, { failOn: 'none' }).rotate().resize({ width: parsed.w, withoutEnlargement: true, kernel: 'lanczos3' }).sharpen({ sigma: 0.5, m1: 0.6, m2: 1.2 }).webp({ quality: parsed.w >= 900 ? 84 : 88, smartSubsample: true, effort: 4 }).toBuffer()
      outType = 'image/webp'
    } catch (e) {
      if (body.length > FN_LIMIT) return send(413, 'Flyer too large to proxy', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=300' })
    }
    return send(200, body, {
      'content-type': outType,
      'cache-control': 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800',
      'cross-origin-resource-policy': 'cross-origin',
      'x-content-type-options': 'nosniff',
    })
  } catch {
    return send(502, 'Flyer fetch failed', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=60' })
  }
}
