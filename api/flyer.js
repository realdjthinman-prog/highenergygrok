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
//   GET /api/flyer?r=<key in our R2 bucket>&w=960             (R2_PUBLIC_BASE + key; e.g. legacy/storage/flyers/x.jpeg)
//
// R2 (docs/r2-media): every file is tried in R2 first when R2_PUBLIC_BASE is set, then where it used to live:
//   r=legacy/<path>  -> highenergy.app/<path>      r=u/<user>/<file> -> Supabase flyers bucket
//   u=/<path>        -> R2 legacy/<path> first, then highenergy.app
//   GET /api/flyer?u=...&download=1&name=best-of-the-best-2026-2026-12-12
//       -> the original bytes (or a full-size JPEG when the original is too big for a function response), sent as an
//          attachment named <name>.<ext>. Same allow-list as above.
//   GET /api/flyer?u=/objects/uploads/x.mov&raw=1
//       -> 302 to the file itself, for promo / live / recap video and audio (too big for a function response).
//          highenergy.app answers its media with CORP same-origin plus a 302 to a signed, 1-hour Google Cloud Storage
//          url (CORS *, byte ranges); we hand the browser a fresh copy of that redirect, so <video> plays it and
//          Save can fetch the bytes. Only a storage.googleapis.com target is followed (no open redirect).
//          ?s=...&raw=1 redirects to the public Supabase file (no poster substitution).
//
//   GET /api/flyer?r=<key>&og=1
//       -> the link-preview picture (og:image of /e/<id>, built by middleware.js): a baseline JPEG, long edge <= 800 px,
//          under ~250 KB, flattened on the app's dark background. WhatsApp (and some others) drop or shrink thumbnails
//          over ~300 KB, and many flyers are 400-500 KB+; the JPEG keeps the whole flyer, never cropped. Works with
//          u= / s= / r= like the rest.
//
// Always fetches the FULL-SIZE original (never the old app's "-thumb.webp" 800px thumbnail), then builds a WebP at
// the requested width with sharp. The width snaps up to one of WIDTHS and is never larger than the source (no
// upscaling), so small originals just come back at their own size. Only a fixed set of paths on highenergy.app and
// our own Supabase flyers bucket is fetchable (no open proxy / SSRF).
import { posterKeyForVideo } from '../src/lib/flyerMedia.js'
import { isSafeKey } from '../src/lib/mediaKeys.js'

const ORIGIN = 'https://highenergy.app'
const SUPABASE_FLYERS = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'
const ALLOWED = /^\/(storage\/flyers|objects\/(uploads|instagram|reels))\/[A-Za-z0-9._~%@+\-\/]{1,200}$/
const SB_FILE = /^[A-Za-z0-9._~%@+\-]{1,200}(\/[A-Za-z0-9._~%@+\-]{1,200}){0,3}$/
const THUMB = /-thumb\.\w+$/i
export const WIDTHS = [320, 480, 640, 960, 1280, 1920]
const DEFAULT_W = 960
const QUALITY = 78
const MAX_BYTES = 25 * 1024 * 1024
const FN_LIMIT = 4_400_000 // Vercel function responses are capped at ~4.5 MB
// Link-preview picture (og=1): long edge in px, byte budget, and the JPEG qualities / edges tried until it fits.
export const OG_EDGE = 800
export const OG_MAX_BYTES = 250 * 1024
export const OG_BG = '#080808'
const OG_QUALITIES = [84, 76, 68, 60, 52, 44]
const OG_EDGES = [OG_EDGE, 680, 560, 480]

function r2Base(env = process.env) {
  const b = String(env.R2_PUBLIC_BASE || '').replace(/\/+$/, '')
  return /^https:\/\/[a-z0-9.-]+$/i.test(b) ? b : ''
}

// Where to fetch a parsed request from, in order (R2 first, then the old home of the file).
export function sourcesFor(parsed, env = process.env) {
  const base = r2Base(env)
  const k = parsed.key
  if (k.startsWith('/')) return [...(base ? [`${base}/legacy${k}`] : []), ORIGIN + k]                       // ?u=
  if (k.startsWith('legacy/')) return [...(base ? [`${base}/${k}`] : []), ORIGIN + k.slice(6)]              // ?r=legacy/...
  if (parsed.url.startsWith(SUPABASE_FLYERS) && !base) return [parsed.url]                                   // ?s=
  return [...(base ? [`${base}/${k}`] : []), SUPABASE_FLYERS + k]                                           // ?r=u/... or ?s=
}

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
  const raw = q.get('raw') === '1'
  const og = q.get('og') === '1' && !download && !raw
  const name = (q.get('name') || 'flyer').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'flyer'
  const u = q.get('u')
  if (u != null) {
    if (!ALLOWED.test(u) || u.includes('..') || u.includes('//') || THUMB.test(u)) return null
    return { url: ORIGIN + u, key: u, w, download, name, raw, og }
  }
  const r = q.get('r')
  if (r != null) {
    if (!isSafeKey(r) || !/^(legacy\/(storage|objects)\/|u\/[0-9a-f-]{36}\/)/i.test(r) || THUMB.test(r)) return null
    const key = posterKeyForVideo(r)
    const base = r2Base()
    const fallback = key.startsWith('legacy/') ? ORIGIN + key.slice(6) : SUPABASE_FLYERS + key
    return { url: base ? `${base}/${key}` : fallback, key, w, download, name, og }
  }
  const s = q.get('s')
  if (s != null) {
    if (!SB_FILE.test(s) || s.includes('..') || THUMB.test(s)) return null
    // A video flyer is stored as <stem>.mp4 plus <stem>-poster.jpg; asking the proxy for the video gives the poster.
    // (An animated GIF / WebP is resized by sharp as its first frame, i.e. also a still poster.)
    const key = raw ? s : posterKeyForVideo(s)
    return { url: SUPABASE_FLYERS + key, key, w, download, name, raw, og }
  }
  return null
}

// Flyer files never change in place (a new flyer is a new file name), so every response is cacheable for a year on
// the CDN and in the browser; repeat opens never touch the function.
export const CACHE = 'public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable'
// Media redirects: a fresh signed url is good for an hour, so the redirect itself is cached for at most 40 minutes.
export const RAW_CACHE = 'public, max-age=600, s-maxage=1800'
export const RAW_TARGET = /^https:\/\/storage\.googleapis\.com\/[^\s]+$/
const EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' }

// The link-preview JPEG: whole flyer (fit inside OG_EDGE x OG_EDGE, never cropped or enlarged), flattened on the dark
// background (transparent PNGs), baseline (the most compatible for crawlers), and under OG_MAX_BYTES by lowering the
// quality first, then the size. -> { data, width, height }
export async function encodeOgJpeg(sharp, input, { maxBytes = OG_MAX_BYTES } = {}) {
  let last = null
  for (const edge of OG_EDGES) {
    const base = sharp(input, { failOn: 'none' }).rotate().resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' }).flatten({ background: OG_BG })
    for (const quality of OG_QUALITIES) {
      const { data, info } = await base.clone().jpeg({ quality, progressive: false, optimiseCoding: true, chromaSubsampling: '4:2:0' }).toBuffer({ resolveWithObject: true })
      last = { data, width: info.width, height: info.height }
      if (data.length <= maxBytes) return last
    }
  }
  return last
}

export default async function handler(req, res) {
  const parsed = parseRequest(req.url)
  const send = (code, body, headers = {}) => { res.statusCode = code; for (const [k, v] of Object.entries(headers)) res.setHeader(k, v); res.end(body) }
  if (!parsed) return send(400, 'Bad flyer path', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=3600' })

  if (parsed.raw) {
    if (parsed.url.startsWith(SUPABASE_FLYERS)) return send(302, '', { location: parsed.url, 'cache-control': CACHE })
    try {
      const up = await fetch(parsed.url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'HighEnergyFlyerProxy/1.0' } })
      const loc = up.headers.get('location') || ''
      if (up.status >= 300 && up.status < 400 && RAW_TARGET.test(loc)) return send(302, '', { location: loc, 'cache-control': RAW_CACHE, 'referrer-policy': 'no-referrer' })
      return send(up.status === 404 ? 404 : 502, 'Media not available', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=60' })
    } catch {
      return send(502, 'Media fetch failed', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=60' })
    }
  }

  try {
    let up, type = ''
    for (const src of sourcesFor(parsed)) {
      up = await fetch(src, { redirect: 'follow', signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'HighEnergyFlyerProxy/1.0' } }).catch(() => null)
      type = up?.headers.get('content-type') || ''
      if (up?.ok && /^image\//i.test(type)) break
      try { await up?.body?.cancel() } catch { /* ignore */ }
    }
    if (!up) throw new Error('fetch failed')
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

    if (parsed.og) {
      try {
        const sharp = (await import('sharp')).default
        const o = await encodeOgJpeg(sharp, body)
        return send(200, o.data, {
          'content-type': 'image/jpeg',
          'cache-control': CACHE,
          'cross-origin-resource-policy': 'cross-origin',
          'x-content-type-options': 'nosniff',
          'x-og-size': `${o.width}x${o.height}`,
        })
      } catch { return send(502, 'Preview image failed', { 'content-type': 'text/plain', 'cache-control': 'public, s-maxage=60' }) }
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
