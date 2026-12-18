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
  const { width, height } = SIZES[size] || SIZES.feed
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

// ── Animated flyer videos for Instagram Reels ──
// An event whose flyer is a video (events.flyer_media_type = 'video', events.flyer_media_url = the MP4 / MOV) is posted to
// Instagram as a Reel of that video, with the composed feed slide (the static poster) as the cover. he_social_cards does not
// return the animated media columns, so they are read from public.events with the service role (no database change).
// Instagram's Reel spec wants MP4 / MOV with the moov atom at the front and no edit lists. Browser / ffmpeg exports often carry
// an edit list (the NYE Ball video does), so edit-list boxes (edts) are renamed to free boxes of the same size: the file keeps
// its layout and byte offsets, and every frame decodes the same (checked on the NYE Ball video). The cleaned copy is stored in
// R2 at social/reels/{event_id}/{sha1}.mp4 and that URL is sent to Instagram.
import { r2KeyFromUrl } from '../../src/lib/mediaKeys.js'

export const REEL_MAX_BYTES = 300 * 1024 * 1024
const SUPABASE_FLYERS_PREFIX = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'

export class ReelError extends Error { constructor(code, msg) { super(`${code}: ${msg}`); this.code = code } }

// Reads flyer_media_type / flyer_media_url for the cards. Throws ReelError when they cannot be read, so an animated event is
// never silently posted as a picture because the lookup failed.
export async function loadFlyerMedia(cards, { fetch: fetchImpl = fetch, supabaseUrl, serviceKey } = {}) {
  const list = (cards || []).map(c => ({ ...c }))
  if (list.every(c => 'flyer_media_type' in c)) return list
  const ids = list.map(c => String(c.id || '').toLowerCase()).filter(id => UUID.test(id))
  if (!ids.length) return list
  if (!serviceKey) throw new ReelError('not_configured', 'SUPABASE_SERVICE_ROLE_KEY is not set, so the animated flyer could not be checked')
  let rows
  try {
    const r = await fetchImpl(`${supabaseUrl}/rest/v1/events?id=in.(${ids.join(',')})&select=id,flyer_media_type,flyer_media_url`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, signal: AbortSignal.timeout(9000),
    })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    rows = await r.json()
  } catch (e) {
    throw new ReelError('db_error', `could not check whether the flyer is animated (${String(e?.message || e).slice(0, 120)})`)
  }
  const byId = new Map((Array.isArray(rows) ? rows : []).map(r => [String(r.id).toLowerCase(), r]))
  return list.map(c => {
    if ('flyer_media_type' in c) return c
    const r = byId.get(String(c.id || '').toLowerCase())
    if (!r) throw new ReelError('db_error', `could not check whether the flyer for event ${c.id} is animated (event not found)`)
    return { ...c, flyer_media_type: r.flyer_media_type || 'image', flyer_media_url: r.flyer_media_url || null }
  })
}

// -> { reel: false } | { reel: true, url } | { reel: false, problem } (an animated video we cannot post as a Reel).
// Only a single-event Instagram post becomes a Reel. GIF / animated WebP flyers (flyer_media_type 'gif') are not videos
// Instagram accepts, so they keep posting the picture.
export function reelPlan(cards) {
  if (!Array.isArray(cards) || cards.length !== 1) return { reel: false }
  const c = cards[0]
  if (c.flyer_media_type !== 'video') return { reel: false }
  const url = String(c.flyer_media_url || '').trim()
  if (!url) return { reel: false }
  if (!/^https:\/\//i.test(url)) return { reel: false, problem: 'the animated flyer video is not a public https URL' }
  if (!/\.(mp4|m4v|mov)(\?|#|$)/i.test(url)) return { reel: false, problem: 'the animated flyer video is not an MP4 or MOV, which Instagram Reels require' }
  return { reel: true, url }
}

function videoSources(url, env) {
  const out = []
  const key = r2KeyFromUrl(url)
  const base = String(env.R2_PUBLIC_BASE || '').replace(/\/+$/, '')
  if (key) return [url]
  if (base && url.startsWith(base + '/')) return [url]
  if (url.startsWith(SUPABASE_FLYERS_PREFIX)) return [url]
  try {
    const u = new URL(url)
    if ((u.hostname === 'highenergy.app' || u.hostname === 'www.highenergy.app') && /^\/(storage\/flyers|objects\/)\//.test(u.pathname)) return [url]
  } catch { /* not a URL */ }
  return out
}

function readBoxes(buf, start, end) {
  const out = []
  let o = start
  while (o + 8 <= end) {
    let size = buf.readUInt32BE(o)
    const type = buf.toString('latin1', o + 4, o + 8)
    let hdr = 8
    if (size === 1) { if (o + 16 > end) throw new ReelError('video_unreadable', 'the animated flyer video has a bad MP4 box'); size = Number(buf.readBigUInt64BE(o + 8)); hdr = 16 }
    else if (size === 0) size = end - o
    if (size < hdr || o + size > end) throw new ReelError('video_unreadable', 'the animated flyer video has a bad MP4 box')
    out.push({ offset: o, size, type, hdr })
    o += size
  }
  return out
}

// Renames every edts box under moov/trak to free (same size). -> { changed, moovBeforeMdat, isMp4, durationSec }
export function normalizeReelMp4(input) {
  const buf = Buffer.from(input)
  const top = readBoxes(buf, 0, buf.length)
  const ftyp = top.find(b => b.type === 'ftyp')
  const moov = top.find(b => b.type === 'moov')
  const mdat = top.find(b => b.type === 'mdat')
  if (!ftyp || !moov || !mdat) throw new ReelError('video_unreadable', 'the animated flyer video is not an MP4 / MOV file')
  let changed = false
  let durationSec = null
  for (const b of readBoxes(buf, moov.offset + moov.hdr, moov.offset + moov.size)) {
    if (b.type === 'mvhd') {
      const v = buf[b.offset + b.hdr]
      const p = b.offset + b.hdr + 4
      const [scale, dur] = v === 1 ? [buf.readUInt32BE(p + 16), Number(buf.readBigUInt64BE(p + 20))] : [buf.readUInt32BE(p + 8), buf.readUInt32BE(p + 12)]
      if (scale > 0) durationSec = dur / scale
    }
    if (b.type !== 'trak') continue
    for (const t of readBoxes(buf, b.offset + b.hdr, b.offset + b.size)) {
      if (t.type === 'edts') { buf.write('free', t.offset + 4, 'latin1'); changed = true }
    }
  }
  return { buf, changed, moovBeforeMdat: moov.offset < mdat.offset, durationSec }
}

// -> { url, prepared } public https URL of the video to give Instagram.
export async function ensureReelVideo(card, videoUrl, { r2, fetch: fetchImpl = fetch, env = process.env } = {}) {
  const sources = videoSources(videoUrl, env)
  if (!sources.length) throw new ReelError('video_unavailable', 'the animated flyer video is not on a supported host')
  let raw = null
  for (const src of sources) {
    const r = await fetchImpl(src, { redirect: 'follow', signal: AbortSignal.timeout(20000) }).catch(() => null)
    if (r?.ok) { raw = Buffer.from(await r.arrayBuffer()); break }
  }
  if (!raw) throw new ReelError('video_unavailable', 'could not load the animated flyer video')
  if (raw.byteLength > REEL_MAX_BYTES) throw new ReelError('video_unreadable', 'the animated flyer video is larger than 300 MB')
  const n = normalizeReelMp4(raw)
  if (n.durationSec != null && (n.durationSec < 3 || n.durationSec > 15 * 60)) throw new ReelError('video_unreadable', `the animated flyer video is ${n.durationSec.toFixed(1)} s; Instagram Reels must be 3 seconds to 15 minutes`)
  if (!n.changed && n.moovBeforeMdat) return { url: videoUrl, prepared: false }
  if (!n.moovBeforeMdat) throw new ReelError('video_unreadable', 'the animated flyer video is not stream-ready (moov atom at the end), so Instagram cannot use it')
  if (!r2) throw new ReelError('not_configured', 'R2 is not configured (R2_* env), so the Reel video could not be prepared')
  if (!UUID.test(String(card?.id || ''))) throw new ReelError('validation', 'bad event id')
  const key = `social/reels/${String(card.id).toLowerCase()}/${createHash('sha1').update(n.buf).digest('hex').slice(0, 16)}.${/\.mov(\?|#|$)/i.test(videoUrl) ? 'mov' : 'mp4'}`
  if (!(await r2.head(key))) await r2.put(key, n.buf, { contentType: /\.mov$/i.test(key) ? 'video/quicktime' : 'video/mp4', cacheControl: 'public, max-age=31536000, immutable' })
  return { url: r2.publicUrl(key), prepared: true }
}
