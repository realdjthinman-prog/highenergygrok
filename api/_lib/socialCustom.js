// Custom posts in the admin roundup tool.
//
// A custom post is an ordinary social_sets row (kind 'manual') whose filter carries the uploaded media under one reserved key:
//   filter._he_custom = { feed: [https urls], stories: [https urls], video: https url | null, anchor_event_id }
// No schema change: social_set_items still needs 1..10 events because social_post_begin / social_schedule check the set's
// events, so a custom post keeps ONE anchor event. The anchor is never posted: the feed uses the uploaded feed images (or the
// video), stories use the uploaded story images, and the caption is posted exactly as saved (no auto @mentions).
import { createHash } from 'node:crypto'

export const CUSTOM_KEY = '_he_custom'
export const MAX_CUSTOM_IMAGES = 10
const PUBLIC_BASE = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/'

export function customOf(filter) {
  const c = filter && typeof filter === 'object' ? filter[CUSTOM_KEY] : null
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null
  const list = (v) => (Array.isArray(v) ? v.filter(u => typeof u === 'string' && /^https:\/\//i.test(u)) : [])
  return {
    feed: list(c.feed),
    stories: list(c.stories),
    video: typeof c.video === 'string' && /^https:\/\//i.test(c.video) ? c.video : null,
    anchor_event_id: typeof c.anchor_event_id === 'string' ? c.anchor_event_id : null,
  }
}

export function isCustomSet(set) {
  return Boolean(customOf(set?.filter))
}

// Validate media from the admin UI. Only files in the site's own public media storage are accepted.
export function cleanCustomMedia({ feed, stories, video } = {}) {
  const check = (u, what) => {
    const s = String(u || '').trim()
    if (!s.startsWith(PUBLIC_BASE)) throw Object.assign(new Error(`${what} must be an uploaded file on the site's media storage`), { code: 'validation', status: 400 })
    return s
  }
  const f = (Array.isArray(feed) ? feed : []).map(u => check(u, 'A feed image'))
  const st = (Array.isArray(stories) ? stories : []).map(u => check(u, 'A story image'))
  const v = video ? check(video, 'The video') : null
  if (f.length > MAX_CUSTOM_IMAGES || st.length > MAX_CUSTOM_IMAGES) throw Object.assign(new Error(`At most ${MAX_CUSTOM_IMAGES} images each for the feed and stories`), { code: 'validation', status: 400 })
  if (!f.length && !st.length && !v) throw Object.assign(new Error('Add at least one feed image, story image or video'), { code: 'validation', status: 400 })
  return { feed: f, stories: st, video: v }
}

export function customProblem(custom, placement) {
  if (!custom) return null
  if ((placement === 'feed' || placement === 'both') && !custom.feed.length && !custom.video) return 'Add a feed image or a video, or post as Stories only'
  if ((placement === 'stories' || placement === 'both') && !custom.stories.length) return 'Add at least one story image, or post as Feed only'
  return null
}

// Instagram only accepts JPEG images. Convert anything else once and cache it in R2.
export async function jpegUrls(urls, ctx) {
  const out = []
  for (const url of urls) {
    if (/\.jpe?g(\?|#|$)/i.test(url)) { out.push(url); continue }
    if (!ctx.r2) throw new Error('R2 is not configured, so this image cannot be converted to JPEG')
    const key = `social/custom/${createHash('sha1').update(url).digest('hex').slice(0, 20)}.jpg`
    if (!(await ctx.r2.head(key))) {
      const r = await ctx.fetch(url)
      if (!r.ok) throw new Error(`could not read uploaded image (${r.status})`)
      const sharp = (await import('sharp')).default
      const jpg = await sharp(Buffer.from(await r.arrayBuffer())).flatten({ background: '#000000' }).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer()
      await ctx.r2.put(key, jpg, { contentType: 'image/jpeg' })
    }
    out.push(ctx.r2.publicUrl(key))
  }
  return out
}

// Synthetic story "cards": publishStories keys each slide by index + card id, so each story frame gets its own stable id.
export function customStoryCards(stories) {
  return stories.map((url, i) => ({ id: `custom-${i + 1}-${createHash('sha1').update(url).digest('hex').slice(0, 8)}`, flyer_url: url }))
}

function svcHeaders(ctx) {
  const key = ctx.env?.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw Object.assign(new Error('SUPABASE_SERVICE_ROLE_KEY is not set'), { code: 'not_configured', status: 500 })
  return { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }
}

async function rest(ctx, path, init = {}) {
  const base = ctx.supabaseUrl
  const r = await ctx.fetch(`${base}/rest/v1/${path}`, { ...init, headers: { ...svcHeaders(ctx), ...(init.headers || {}) } })
  const text = await r.text()
  let json = null; try { json = text ? JSON.parse(text) : null } catch { /* ignore */ }
  if (!r.ok) throw Object.assign(new Error(`db ${r.status}: ${String(json?.message || text).slice(0, 200)}`), { code: 'db_error', status: 502 })
  return json
}

export async function listCustom(ctx) {
  const rows = await rest(ctx, `social_sets?filter->_he_custom=not.is.null&select=id,kind,name,status,filter,caption,platforms,scheduled_for,created_at,updated_at&order=created_at.desc&limit=30`)
  const ids = (rows || []).map(r => r.id)
  let posts = []
  if (ids.length) posts = await rest(ctx, `social_posts?set_id=in.(${ids.join(',')})&select=id,set_id,platform,kind,status,permalink,error,scheduled_for,posted_at&order=created_at.asc`)
  return (rows || []).map(r => ({ ...r, custom: customOf(r.filter), posts: (posts || []).filter(p => p.set_id === r.id) }))
}

async function pickAnchor(ctx) {
  const rows = await rest(ctx, 'events?removed_at=is.null&is_hidden=eq.false&flyer_url=not.is.null&select=id,status,is_discontinued&order=created_at.desc&limit=25')
  const ok = (rows || []).find(e => !e.is_discontinued && !['cancelled', 'postponed', 'removed'].includes(e.status || 'active'))
  if (!ok) throw Object.assign(new Error('No event is available to anchor the custom post'), { code: 'not_found', status: 404 })
  return ok.id
}

export async function createCustom(ctx, { name, caption, feed, stories, video, placement }, actor) {
  const media = cleanCustomMedia({ feed, stories, video })
  const nm = String(name || '').trim().slice(0, 120) || 'Custom post'
  const anchor = await pickAnchor(ctx)
  const filter = { [CUSTOM_KEY]: { ...media, anchor_event_id: anchor } }
  if (placement === 'stories' || placement === 'both') filter._he_placement = placement
  const cap = typeof caption === 'string' && caption.trim() ? caption : null
  const rows = await rest(ctx, 'social_sets', { method: 'POST', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ kind: 'manual', name: nm, status: 'draft', filter, caption: cap, caption_edited: Boolean(cap), include_hashtags: false, created_by: actor || null }) })
  const set = rows[0]
  await rest(ctx, 'social_set_items', { method: 'POST', body: JSON.stringify({ set_id: set.id, event_id: anchor, sort_order: 1 }) })
  await refreshCustomHash(ctx, set.id)
  return set.id
}

// content_hash must equal he_social_hash(set) or posting stops with needs_review. he_social_hash is service-role only.
export async function refreshCustomHash(ctx, id) {
  const h = await ctx.svc('he_social_hash', { p_set: id })
  await rest(ctx, `social_sets?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ content_hash: h, needs_review: false }) })
}

export async function updateCustom(ctx, id, patch) {
  const rows = await rest(ctx, `social_sets?id=eq.${encodeURIComponent(id)}&select=id,status,filter,caption`)
  const set = rows?.[0]
  if (!set || !customOf(set.filter)) throw Object.assign(new Error('no such custom post'), { code: 'not_found', status: 404 })
  if (['posting', 'posted', 'scheduled'].includes(set.status)) throw Object.assign(new Error('This custom post is already posted or scheduled'), { code: 'conflict', status: 409 })
  const prev = customOf(set.filter)
  const body = {}
  if (patch.feed !== undefined || patch.stories !== undefined || patch.video !== undefined) {
    const media = cleanCustomMedia({
      feed: patch.feed !== undefined ? patch.feed : prev.feed,
      stories: patch.stories !== undefined ? patch.stories : prev.stories,
      video: patch.video !== undefined ? patch.video : prev.video,
    })
    body.filter = { ...set.filter, [CUSTOM_KEY]: { ...media, anchor_event_id: prev.anchor_event_id } }
  }
  if (typeof patch.name === 'string' && patch.name.trim()) body.name = patch.name.trim().slice(0, 120)
  if (typeof patch.caption === 'string') { body.caption = patch.caption.trim() ? patch.caption : null; body.caption_edited = Boolean(body.caption) }
  if (Object.keys(body).length) {
    body.updated_at = new Date().toISOString()
    await rest(ctx, `social_sets?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) })
  }
  // Saving again is also how an admin clears needs_review if the anchor event changed.
  await refreshCustomHash(ctx, id)
  return id
}
