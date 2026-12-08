// Slides for admin social posts: the flyer shown WHOLE (never cropped, never enlarged) on a blurred, darkened copy of
// itself, as a JPEG in R2 at a stable public URL that Meta can fetch. No title, date or brand is drawn on the image:
// the flyer is the image. Sizes: feed 1080x1350 (4:5, every carousel slide the same ratio), story 1080x1920.
// Key: social/slides/{event_id}/{flyer_hash or sha1(flyer_url)[0:16]}-{size}.jpg, so a new flyer gets a new URL and a
// cache hit (R2 HEAD) skips composition. The flyer is fetched through the same allow-listed sources as /api/flyer
// (R2 first, then highenergy.app or the Supabase bucket); any other host is refused (no open fetch / SSRF).
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { flyerSrc } from '../../src/lib/flyer.js'
import { parseRequest, sourcesFor } from '../flyer.js'

export const SIZES = { feed: { width: 1080, height: 1350 }, story: { width: 1080, height: 1920 } }
const MAX_BYTES = 25 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class SlideError extends Error { constructor(code, msg) { super(`${code}: ${msg}`); this.code = code } }

export function slideVersion(card) {
  const h = String(card?.flyer_hash || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32)
  if (h) return h
  const u = String(card?.flyer_url || '').trim()
  if (!u) throw new SlideError('no_flyer', `event ${card?.id} has no flyer`)
  return createHash('sha1').update(u).digest('hex').slice(0, 16)
}

export function slideKey(card, size = 'feed') {
  if (!SIZES[size]) throw new SlideError('validation', `size is feed or story`)
  if (!UUID.test(String(card?.id || ''))) throw new SlideError('validation', 'bad event id')
  return `social/slides/${card.id.toLowerCase()}/${slideVersion(card)}-${size}.jpg`
}

// Allow-listed original sources for a flyer_url, or [] when the host is not ours.
export function flyerSources(flyerUrl, env = process.env) {
  const p = flyerSrc(flyerUrl)
  if (!p.startsWith('/api/flyer?')) return []
  const parsed = parseRequest(p)
  return parsed ? sourcesFor(parsed, env) : []
}

export async function fetchFlyer(card, { fetch: fetchImpl = fetch, env = process.env } = {}) {
  const sources = flyerSources(card?.flyer_url, env)
  if (!sources.length) throw new SlideError('no_flyer', `the flyer for event ${card?.id} is not on a supported host`)
  for (const src of sources) {
    const r = await fetchImpl(src, { redirect: 'follow', signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'HighEnergySocial/1.0' } }).catch(() => null)
    const type = r?.headers?.get('content-type') || ''
    if (r?.ok && /^image\//i.test(type)) {
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.byteLength > MAX_BYTES) throw new SlideError('validation', 'flyer is larger than 25 MB')
      return buf
    }
    try { await r?.body?.cancel() } catch { /* ignore */ }
  }
  throw new SlideError('no_flyer', `could not load the flyer for event ${card?.id}`)
}

export async function composeSlide(input, size = 'feed') {
  // size: 'feed' | 'story' or an explicit { width, height } (share out: 1.91:1 for very wide flyers)
  const { width, height } = (size && typeof size === 'object') ? size : (SIZES[size] || SIZES.feed)
  const src = sharp(input, { failOn: 'none', animated: false }).rotate()
  const meta = await src.metadata()
  if (!meta.width || !meta.height) throw new SlideError('no_flyer', 'the flyer is not a readable image')
  const flat = await src.clone().flatten({ background: '#000' }).toBuffer()
  const bg = await sharp(flat).resize(width, height, { fit: 'cover' }).blur(40).modulate({ brightness: 0.45 }).toBuffer()
  // Whole flyer, scaled down to fit (never up), centred.
  const fg = await sharp(flat).resize(width, height, { fit: 'inside', withoutEnlargement: true }).toBuffer({ resolveWithObject: true })
  const left = Math.round((width - fg.info.width) / 2), top = Math.round((height - fg.info.height) / 2)
  return sharp(bg).composite([{ input: fg.data, left, top }]).jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer()
}

// -> { url, key, width, height, cached }
export async function ensureSlide(card, size, { r2, fetch: fetchImpl = fetch, env = process.env } = {}) {
  if (!r2) throw new SlideError('not_configured', 'R2 is not configured (R2_* env)')
  const key = slideKey(card, size)
  const { width, height } = SIZES[size]
  if (await r2.head(key)) return { url: r2.publicUrl(key), key, width, height, cached: true }
  const jpg = await composeSlide(await fetchFlyer(card, { fetch: fetchImpl, env }), size)
  await r2.put(key, jpg, { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' })
  return { url: r2.publicUrl(key), key, width, height, cached: false }
}
