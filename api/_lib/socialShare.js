// Share out: post your own flyers / events to your own connected Facebook Page and / or Instagram professional account.
// Pure helpers + the network part used by api/social-import/[action].js (share-preview / share). Contract: docs/social-share/CONTRACT.md.
//
// Ported from the original app's server/social-poster.ts: single image post, IG carousel (child containers -> poll status ->
// CAROUSEL container -> media_publish), FB multi-photo (/photos published=false -> /feed attached_media), caption. The Graph calls
// themselves are api/_lib/meta.js createGraph (postInstagram / postFacebook / igQuota / waitForContainer), shared with admin posting.
// Changed from the original (he-knowledge 22 §1.7, quirks-and-patches.md):
//   - container status is polled with backoff up to a deadline (no fixed 3 s / 5 s sleeps); a failed child fails the post instead of
//     silently posting fewer slides
//   - IG frames never break the 4:5..1.91:1 rule and every carousel slide has the same ratio (the original's framed image was taller
//     than 4:5, and IG crops carousel slides to the first one)
//   - images are stable public JPEGs in our storage (content-addressed), not 24 h signed URLs left behind; sources are only our own
//     storage (R2 / Supabase flyers / highenergy.app legacy) through the flyer allow-list, never an arbitrary URL
//   - the caption is the user's text or built from the event rows only (title, date, time, venue, lineup, tickets, link): no AI copy,
//     no invented hashtags, no hard-coded brand lines, no generic tier labels
//   - Graph version from META_GRAPH_VERSION; per-connection Page / IG token decrypted only for the call; one row per account in
//     social_shares (status, permalink, error) with idempotency, a per-user limit and a duplicate guard; each post gets its own id
//   - logs carry ids and error codes only (no tokens, captions or image URLs)
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { createGraph, GraphError, GRAPH_HOST, MAX_SLIDES, redact } from './meta.js'
import { composeSlide, fetchFlyer, SlideError } from './socialImage.js'
import { eventBlock, IG_CAPTION_MAX, MAX_HASHTAGS } from '../../src/lib/socialCaption.js'
import { formatDateRange } from '../../src/lib/eventTime.js'
import { SUPABASE_PUBLIC_FLYERS } from '../../src/lib/mediaKeys.js'

export const SHARE_MAX_ITEMS = MAX_SLIDES          // IG carousel: 2..10; FB multi-photo: same cap
export const SHARE_MAX_CONNECTIONS = 4
export const FB_CAPTION_MAX = 5000                 // our cap (Facebook allows far more)
export const IG_GRAPH_HOST = 'https://graph.instagram.com'
// IG feed ratio limits (width / height) and the frames we produce
export const IG_MIN_RATIO = 4 / 5
export const IG_MAX_RATIO = 1.91
export const FRAME_PORTRAIT = { width: 1080, height: 1350 }   // 4:5, every carousel slide and too-tall singles
export const FRAME_WIDE = { width: 1080, height: 566 }        // 1.91:1, too-wide singles
const AS_IS_MAX = { instagram: 1440, facebook_page: 2048 }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KEY = /^u\/[0-9a-f-]{36}\/[A-Za-z0-9._~%@+\-]{1,200}\.(jpe?g|png|webp|avif|gif)$/i
const IDEM = /^[A-Za-z0-9._:-]{8,100}$/

export class ShareError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }
const bad = (msg) => new ShareError(400, 'validation', msg)

// Request body -> normalised request. Items keep the picked order: `items: [{event_id} | {flyer_key}]`, or `event_ids` then
// `flyer_keys`. `caption` omitted / null = the default built from the events; '' = no caption.
export function parseShareRequest(b, { needConnections = true } = {}) {
  if (!b || typeof b !== 'object') throw bad('JSON body required')
  const conns = b.connection_ids == null ? [] : b.connection_ids
  if (!Array.isArray(conns) || conns.some(id => !UUID.test(String(id)))) throw bad('connection_ids is a list of connection ids')
  const connectionIds = [...new Set(conns.map(id => String(id).toLowerCase()))]
  if (needConnections && connectionIds.length < 1) throw bad('Pick at least one connected account')
  if (connectionIds.length > SHARE_MAX_CONNECTIONS) throw bad(`Pick at most ${SHARE_MAX_CONNECTIONS} accounts`)
  let raw
  if (Array.isArray(b.items)) raw = b.items
  else {
    if ((b.event_ids != null && !Array.isArray(b.event_ids)) || (b.flyer_keys != null && !Array.isArray(b.flyer_keys))) throw bad('event_ids / flyer_keys are lists')
    raw = [...(b.event_ids || []).map(event_id => ({ event_id })), ...(b.flyer_keys || []).map(flyer_key => ({ flyer_key }))]
  }
  const items = raw.map(it => {
    if (it && it.event_id != null && it.flyer_key == null) {
      if (!UUID.test(String(it.event_id))) throw bad('event_id must be an event id')
      return { type: 'event', id: String(it.event_id).toLowerCase() }
    }
    if (it && it.flyer_key != null && it.event_id == null) {
      const key = String(it.flyer_key)
      if (!KEY.test(key) || key.includes('..')) throw bad('flyer_key must be one of your uploaded images (u/<your id>/...)')
      return { type: 'key', key }
    }
    throw bad('each item is {event_id} or {flyer_key}')
  })
  if (!items.length) throw bad('Pick at least one flyer or event')
  if (items.length > SHARE_MAX_ITEMS) throw bad(`Pick at most ${SHARE_MAX_ITEMS} flyers or events (Instagram carousel limit)`)
  const ids = items.map(i => i.id || i.key)
  if (new Set(ids).size !== ids.length) throw bad('The same flyer is picked twice')
  let caption = null
  if (b.caption != null) {
    if (typeof b.caption !== 'string') throw bad('caption is text')
    caption = b.caption.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
  }
  const idempotencyKey = b.idempotency_key == null || b.idempotency_key === '' ? null : String(b.idempotency_key)
  if (idempotencyKey && !IDEM.test(idempotencyKey)) throw bad('idempotency_key is 8-100 of A-Z a-z 0-9 . _ : -')
  return {
    connectionIds, items, caption, idempotencyKey, allowRepeat: b.allow_repeat === true,
    eventIds: items.filter(i => i.type === 'event').map(i => i.id), flyerKeys: items.filter(i => i.type === 'key').map(i => i.key),
  }
}

const trimText = (s) => String(s ?? '').replace(/\r\n?/g, '\n').trim()
const eventLink = (card, origin) => (card?.id ? `${String(origin || '').replace(/\/+$/, '')}/e/${encodeURIComponent(card.id)}` : '')
const ELLIPSIS = '\u2026'

// Short title line for a multi-event caption: the stored title (not the display fallbacks of eventTitle) + the event date.
export function titleDateLine(card, now = new Date()) {
  return [trimText(card?.title).replace(/\s+/g, ' '), formatDateRange(card, now)].filter(Boolean).join(' \u00b7 ')
}

// Fit the trimmable texts into `room` characters: texts that fit their even share stay whole, the rest are cut to the even
// share with an ellipsis (water-filling). Each cut text gets at most `room_i - 1` characters plus "\u2026".
export function evenTrim(texts, room) {
  const chars = texts.map(t => Array.from(t))
  const out = chars.map(c => c.join(''))
  if (chars.reduce((n, c) => n + c.length, 0) <= room) return out
  const order = chars.map((c, i) => [c.length, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let left = Math.max(0, room), k = order.length
  for (const [len, i] of order) {
    const share = Math.floor(left / k)
    if (len <= share) { left -= len; k -= 1; continue }
    // cut this and every longer text: an even budget each (remainder one by one), minus the ellipsis
    const rest = order.slice(order.length - k)
    rest.forEach(([, j], n) => {
      const budget = share + (n < left % k ? 1 : 0)
      out[j] = budget <= 0 ? '' : chars[j].slice(0, Math.max(0, budget - 1)).join('').trimEnd() + ELLIPSIS
    })
    break
  }
  return out
}

// Default caption (user, 2026-12-08: "captions from the event descriptions"). One block per picked event, picked order.
//   one event:      <description verbatim, trimmed>\n\n<link>       (no title line)
//   several events: <title \u00b7 date>\n<description>\n<link>    per event, blocks separated by a blank line
//   empty description: that event falls back to the built-from-fields block (socialCaption.eventBlock: title, date/time,
//                      venue, lineup, tickets, link)
// Uploads without an event add nothing. Blocks are joined with a blank line. If the whole caption is over Instagram's 2200
// characters, the descriptions are trimmed evenly with "\u2026"; title lines and links are never dropped. No AI copy, no
// hashtags, no invented text.
export function defaultCaption(cards, items, { origin, now = new Date(), max = IG_CAPTION_MAX } = {}) {
  const byId = new Map((Array.isArray(cards) ? cards : []).map(c => [String(c.id).toLowerCase(), c]))
  const ordered = items.filter(i => i.type === 'event').map(i => byId.get(i.id)).filter(Boolean)
  const several = ordered.length > 1
  const blocks = ordered.map(card => {
    const desc = trimText(card.description)
    const link = eventLink(card, origin)
    if (!desc) return { fixed: eventBlock(card, { origin, now }), desc: null }
    if (!several) return { pre: '', desc, post: link ? `\n\n${link}` : '' }
    const head = titleDateLine(card, now)
    return { pre: head ? `${head}\n` : '', desc, post: link ? `\n${link}` : '' }
  })
  const render = (texts) => blocks.map((b, i) => (b.desc === null ? b.fixed : `${b.pre}${texts[i]}${b.post}`)).filter(Boolean).join('\n\n').trim()
  const descs = blocks.map(b => b.desc ?? '')
  const full = render(descs)
  if (full.length <= max || !descs.some(Boolean)) return full
  const fixed = full.length - descs.reduce((n, d) => n + d.length, 0)
  return render(evenTrim(descs, max - fixed))
}

// -> null or { code, message } for the platforms in this share
export function captionIssue(caption, platforms) {
  const text = String(caption || '')
  if (platforms.includes('instagram')) {
    if (text.length > IG_CAPTION_MAX) return { code: 'caption_too_long', message: `The Instagram caption is ${text.length} characters (limit ${IG_CAPTION_MAX})` }
    const tags = (text.match(/(^|\s)#[^\s#]+/g) || []).length
    if (tags > MAX_HASHTAGS) return { code: 'too_many_hashtags', message: `Instagram allows ${MAX_HASHTAGS} hashtags; this caption has ${tags}` }
  }
  if (text.length > FB_CAPTION_MAX) return { code: 'caption_too_long', message: `The caption is ${text.length} characters (limit ${FB_CAPTION_MAX})` }
  return null
}

export function contentHash(items, caption) {
  return createHash('sha256').update(JSON.stringify([items.map(i => i.id || i.key), String(caption || '')])).digest('hex').slice(0, 32)
}

// Frame for one image. Decision: PAD, never crop or reject. A flyer's text runs to the edges, so cropping loses details and
// rejecting most flyers (usually taller than 4:5) is useless.
//   Instagram carousel: every slide 1080x1350 (4:5) padded with a blurred copy of the flyer -> one ratio for all slides
//   Instagram single: as is when 4:5..1.91:1 (JPEG, <= 1440 wide); taller -> 4:5 pad; wider -> 1.91:1 pad
//   Facebook: as is (JPEG, <= 2048 px), no padding
export function frameFor(platform, width, height, { carousel = false } = {}) {
  if (platform === 'facebook_page') return { mode: 'as_is', max: AS_IS_MAX.facebook_page }
  if (carousel) return { mode: 'pad', ...FRAME_PORTRAIT }
  const r = width && height ? width / height : 0
  if (r >= IG_MIN_RATIO - 0.005 && r <= IG_MAX_RATIO + 0.005) return { mode: 'as_is', max: AS_IS_MAX.instagram }
  return r > IG_MAX_RATIO ? { mode: 'pad', ...FRAME_WIDE } : { mode: 'pad', ...FRAME_PORTRAIT }
}
export const frameName = (f) => (f.mode === 'pad' ? `pad${f.width}x${f.height}` : `fit${f.max}`)

export async function render(buf, frame) {
  if (frame.mode === 'pad') return composeSlide(buf, { width: frame.width, height: frame.height })
  return sharp(buf, { failOn: 'none', animated: false }).rotate().flatten({ background: '#000' })
    .resize(frame.max, frame.max, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88, mozjpeg: true }).toBuffer()
}

// Source bytes for an item: an event's flyer, or your uploaded file, both only from our storage (fetchFlyer's allow-list:
// R2 public base, the Supabase flyers bucket, highenergy.app legacy paths). Never a URL from the request.
export function sourceCard(item, cardsById) {
  if (item.type === 'event') {
    const c = cardsById.get(item.id)
    if (!c) throw new ShareError(404, 'not_found', 'No such event')
    return { id: c.id, flyer_url: c.flyer_url }
  }
  return { id: item.key, flyer_url: SUPABASE_PUBLIC_FLYERS + item.key }
}

// Build (once) the public JPEG URLs each platform needs. store: makeStore() from socialImportSync (R2 when MEDIA_STORAGE=r2,
// else the Supabase flyers bucket). Keys: social/share/<sha256 of the frame>-<frame>.jpg (same flyer + frame = same file).
// dryRun: frames are rendered but not uploaded; URLs are https://dry-run.invalid/...
export async function prepareImages(items, cards, platforms, { store, fetch: fetchImpl = fetch, env = process.env, dryRun = false } = {}) {
  const cardsById = new Map((cards || []).map(c => [String(c.id).toLowerCase(), c]))
  const sources = []
  for (const it of items) {
    let buf
    try { buf = await fetchFlyer(sourceCard(it, cardsById), { fetch: fetchImpl, env }) } catch (e) {
      throw new ShareError(422, 'no_flyer', e instanceof SlideError ? `Could not load the flyer for ${it.type === 'event' ? 'an event' : 'an upload'}` : 'Could not load a flyer')
    }
    let meta
    try { meta = await sharp(buf, { failOn: 'none', animated: false }).rotate().metadata() } catch { meta = null }
    if (!meta?.width || !meta?.height) throw new ShareError(422, 'no_flyer', 'A picked file is not a readable image')
    const swap = (meta.orientation || 1) >= 5
    sources.push({ buf, width: swap ? meta.height : meta.width, height: swap ? meta.width : meta.height })
  }
  const carousel = items.length > 1
  const out = {}, cache = new Map()
  for (const platform of [...new Set(platforms)]) {
    out[platform] = []
    for (const s of sources) {
      const frame = frameFor(platform, s.width, s.height, { carousel })
      const ck = `${frameName(frame)}:${createHash('sha256').update(s.buf).digest('hex')}`
      if (!cache.has(ck)) {
        const jpg = await render(s.buf, frame)
        const key = `social/share/${createHash('sha256').update(jpg).digest('hex').slice(0, 32)}-${frameName(frame)}.jpg`
        cache.set(ck, dryRun ? `https://dry-run.invalid/${key}` : await store.put(key, jpg))
      }
      out[platform].push(cache.get(ck))
    }
  }
  return out
}

export function graphFor(post, token, { cfg, fetch: fetchImpl = fetch, dryRun = false, sleep, now } = {}) {
  return createGraph({ version: cfg.version, token, fetch: fetchImpl, dryRun, log: () => {}, host: post.auth_kind === 'instagram_login' ? IG_GRAPH_HOST : GRAPH_HOST,
                       ...(sleep ? { sleep } : {}), ...(now ? { now } : {}) })
}

// One post to one account -> { external_id, permalink, kind }
export async function publishPost(post, urls, caption, graph, { maxWaitMs = 40000 } = {}) {
  if (post.platform === 'facebook_page') return graph.postFacebook({ pageId: post.account_id, imageUrls: urls, caption })
  if (post.platform === 'instagram') return graph.postInstagram({ igId: post.account_id, imageUrls: urls, caption, maxWaitMs })
  throw new ShareError(400, 'validation', 'unsupported platform')
}

// Graph error -> what the share log and the client see. Token gone (190 / 102) -> reconnect and mark the connection;
// permission missing (10 / 200-299) -> reconnect (the import side may still work, so the connection is not marked).
export function shareFailure(e) {
  if (e instanceof GraphError) {
    const msg = redact(String(e.message || '')).replace(/^[a-z_]+: /, '').slice(0, 300)
    if (e.code === 'meta_invalid' && (e.graphCode === 190 || e.graphCode === 102)) return { code: 'needs_reconnect', message: msg, markReauth: true }
    if (e.code === 'meta_invalid') return { code: 'needs_reconnect', message: msg, markReauth: false }
    return { code: e.code || 'meta_error', message: msg, markReauth: false, transient: !!e.transient }
  }
  if (e instanceof ShareError) return { code: e.code, message: e.message.slice(0, 300), markReauth: false }
  return { code: 'server_error', message: 'Posting failed', markReauth: false }
}
