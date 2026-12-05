// Same-origin flyer proxy.
//
// Events imported from the original app store flyers as site-relative paths ("/storage/flyers/x.jpeg") that live
// on highenergy.app. That server answers with `Cross-Origin-Resource-Policy: same-origin`, so browsers refuse to
// show those images on any other site (net::ERR_BLOCKED_BY_RESPONSE.NotSameOrigin). This function fetches them
// server-side, resizes (some originals are 8 MB), and serves them from our own origin with long CDN caching.
// Same-origin also lets the app read the flyer's colours for the card accent.
//
//   GET /api/flyer?u=/storage/flyers/img_2838.jpeg&w=960      (legacy highenergy.app original)
//   GET /api/flyer?s=<file in our Supabase flyers bucket>&w=960
//   GET /api/flyer?u=...&download=1&name=best-of-the-best-2026-2026-12-12
//       -> the original bytes (or a full-size JPEG when the original is too big for a function response), sent as an
//          attachment named <name>.<ext>. Same allow-list as above.
//
// Always fetches the FULL-SIZE original (never the old app's "-thumb.webp" 800px thumbnail), then builds a WebP at
// the requested width with sharp. The width snaps up to one of WIDTHS and is never larger than the source (no
// upscaling), so small originals just come back at their own size. Only a fixed set of paths on highenergy.app and
// our own Supabase flyers bucket is fetchable (no open proxy / SSRF).
import { posterKeyForVideo } from '../src/lib/flyerMedia.js'

const ORIGIN = 'https://highenergy.app'
const SUPABASE_FLYERS = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'
const ALLOWED = /^\/(storage\/flyers|objects\/(uploads|instagram))\/[A-Za-z0-9._~%@+\-\/]{1,200}$/
const SB_FILE = /^[A-Za-z0-9._~%@+\-]{1,200}(\/[A-Za-z0-9._~%@+\-]{1,200}){0,3}$/
const THUMB = /-thumb\.\w+$/i
export const WIDTHS = [320, 480, 640, 960, 1280, 1920]
const DEFAULT_W = 960
const QUALITY = 78
const MAX_BYTES = 25 * 1024 * 1024
const FN_LIMIT = 4_400_000 // Vercel function responses are capped at ~4.5 MB

export function snapWidth(raw) {
  const n = parseInt(raw || '', 10)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_W
  return WIDTHS.find(w => w >= n) || WIDTHS[WIDTHS.length - 1]
}

// -> { url, key, w } or null. `url` is always an original, never a stored thumbnail.
export function parseRequest(reqUrl) {
  const q = new URL(reqUrl, 'http://local').searchParams
  const w = snapWidth(q.get('w'))
  const download = q.get('download') === '1'
  const name = (q.get('name') || 'flyer').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'flyer'
  const u = q.get('u')
  if (u != null) {
    if (!ALLOWED.test(u) || u.includes('..') || u.includes('//') || THUMB.test(u)) return null
    return { url: ORIGIN + u, key: u, w, download, name }
  }
  const s = q.get('s')
  if (s != null) {
    if (!SB_FILE.test(s) || s.includes('..') || THUMB.test(s)) return null
    // A video flyer is stored as <stem>.mp4 plus <stem>-poster.jpg; asking the proxy for the video gives the poster.
    // (An animated GIF / WebP is resized by sharp as its first frame, i.e. also a still poster.)
    const key = posterKeyForVideo(s)
    return { url: SUPABASE_FLYERS + key, key, w, download, name }
  }
  return null
}

// Flyer files never change in place (a new flyer is a new file name), so every response is cacheable for a year on
// the CDN and in the browser; repeat opens never touch the function.
export const CACHE = 'public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable'
const EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' }

export default async function handler(req, res) {
  const parsed = parseRequest(req.url)
  const send = (code, body, headers = {}) => { res.statusCode = code; for (const [k, v] of Object.entries(headers)) res.setHeader(k, v); res.end(body) }
  if (!parsed) return send(400, 'Bad flyer path', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=3600' })

  try {
    const up = await fetch(parsed.url, { redirect: 'follow', signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'HighEnergyFlyerProxy/1.0' } })
    const type = up.headers.get('content-type') || ''
    if (!up.ok || !/^image\//i.test(type)) return send(up.status === 404 ? 404 : 502, 'Flyer not available', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=300' })
    let body = Buffer.from(await up.arrayBuffer())
    if (body.length > MAX_BYTES) return send(413, 'Flyer too large', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=3600' })

    if (parsed.download) {
      // Original quality. Only if it is too big for a function response is it re-encoded (full size, JPEG q90).
      let out = body, outType = type.split(';')[0].toLowerCase()
      if (!EXT[outType] || out.length > FN_LIMIT) {
        try {
          const sharp = (await import('sharp')).default
          out = await sharp(body, { failOn: 'none' }).rotate().jpeg({ quality: 90, mozjpeg: true }).toBuffer()
          outType = 'image/jpeg'
        } catch { return send(413, 'Flyer too large to download', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=300' }) }
        if (out.length > FN_LIMIT) return send(413, 'Flyer too large to download', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=300' })
      }
      return send(200, out, {
        'content-type': outType,
        'content-disposition': `attachment; filename="${parsed.name}.${EXT[outType]}"`,
        'cache-control': CACHE,
        'cross-origin-resource-policy': 'cross-origin',
        'x-content-type-options': 'nosniff',
      })
    }

    let outType = type
    let srcDims = ''
    try {
      const sharp = (await import('sharp')).default
      const meta = await sharp(body, { failOn: 'none' }).metadata()
      srcDims = `${meta.width}x${meta.height}`
      body = await sharp(body, { failOn: 'none' }).rotate().resize({ width: parsed.w, withoutEnlargement: true, kernel: 'lanczos3' }).sharpen({ sigma: 0.5, m1: 0.6, m2: 1.2 }).webp({ quality: QUALITY, smartSubsample: true, effort: 4 }).toBuffer()
      outType = 'image/webp'
    } catch (e) {
      if (body.length > FN_LIMIT) return send(413, 'Flyer too large to proxy', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=300' })
    }
    return send(200, body, {
      'content-type': outType,
      'cache-control': CACHE,
      'cross-origin-resource-policy': 'cross-origin',
      'x-content-type-options': 'nosniff',
      ...(srcDims ? { 'x-flyer-source': srcDims } : {}),
    })
  } catch {
    return send(502, 'Flyer fetch failed', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=60' })
  }
}
