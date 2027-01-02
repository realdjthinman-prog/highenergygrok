// The ONE module the admin share screen talks to. Shaped to Code Guardian's contract
// (docs/admin-social/API.md section 0 on feat/admin-social-posting @ edccbb4):
//   Supabase RPCs: social_filter_options, social_search_events, social_create_set, social_update_set (incl. p_caption_auto),
//     social_reorder_set, social_get_set, social_list_sets, social_schedule, social_cancel_schedule,
//     social_roundup_get, social_roundup_approve. There is no social_build_caption RPC.
//   Vercel (Authorization: Bearer <Supabase access token>): GET /api/social/meta-status, POST /api/social/caption,
//     POST /api/social/preview, POST /api/social/post, GET /api/social/status.
//     /api/social/slide needs the admin token, so it is never used as an <img src>; use preview's public R2 URLs.
// The backend is live (PR #39), so every call goes to it and failures are thrown as ApiError with a clear message
// (not_admin, validation, conflict, needs_review, no_flyer, …). The local MOCK (real public events, in-memory sets,
// nothing posted) only runs when the page is opened with ?socialMock=1, for screenshots and demos.
import { supabase } from './supabase'
import { cityStore } from './selectedCityStore.js'
import { pickerDefaultCities, resolveDefaultCities } from './adminShareDefaultCity.js'
import { currentAccessToken } from './auth'
import { loadEvents } from './events'
import { eventTitle, cityFromAddress } from './text'
import { entertainersOf, normalizeName } from './entertainers'
import { organizersOf } from './organizer'
import { todayKey, dateKey } from './eventTime'
import { applyFilter, facetOptions, normalizeFilter, MAX_SET, postKind, roundupWeekend } from './adminShareFilters'
import { cityResolver } from './categoryLanding'
import { slugifyCity } from './cityPages'
export { roundupWeekend }
import { buildCaption as mockCaption, IG_CAPTION_MAX } from './adminShareCaption'
import { explainError, parseErrorCode } from './adminShareErrors'
export { explainError, publicSlideUrl } from './adminShareErrors'

export class ApiError extends Error {
  constructor(code, message, status = 0) { super(message || code); this.code = code; this.status = status }
}

const FORCE_MOCK = typeof window !== 'undefined' && /[?&]socialMock=1\b/.test(window.location.search)
const notDeployed = new Set() // always empty now: kept so the helpers below stay unchanged
let lastMode = 'unknown'
const modes = new Map()
/** 'live' when every call so far reached the backend, 'mock' when any fell back, 'unknown' before the first call. */
export function apiMode() { return lastMode }
function mark(name, mode) { modes.set(name, mode); lastMode = [...modes.values()].includes('mock') ? 'mock' : 'live' }

async function rpc(name, args, mock) {
  if (FORCE_MOCK || notDeployed.has(name)) { mark(name, 'mock'); return mock() }
  const { data, error } = await supabase.rpc(name, args)
  if (error) {
    if (error.code === '42501') throw fail('not_admin', 'Admins only', 403)
    throw fail(parseErrorCode(error.message), error.message)
  }
  mark(name, 'live')
  return data
}
const fail = (code, message, status) => new ApiError(code || 'error', explainError(code, message, status), status || 0)

async function http(name, path, { method = 'GET', body } = {}, mock) {
  if (FORCE_MOCK || notDeployed.has(name)) { mark(name, 'mock'); return mock() }
  const token = await currentAccessToken()
  let res
  try {
    res = await fetch(path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  } catch { throw fail('network', 'Couldn’t reach the server. Check your connection and try again.', 0) }
  const json = (res.headers.get('content-type') || '').includes('application/json') ? await res.json().catch(() => null) : null
  if (!json && res.ok) throw fail('error', 'Unexpected answer from the server.', res.status)
  if (!res.ok) {
    const code = json?.error || parseErrorCode(json?.message, res.status)
    throw fail(code, json?.message || res.statusText, res.status)
  }
  mark(name, 'live')
  return json
}

// ---------------------------------------------------------------------------------------------------------------
// Public interface (one function per contract call). Filters: { venue_ids, promoter_ids, dj_ids, cities, date_from, date_to }.
// cities = metro slugs grouped like the site's city picker (["detroit"]); empty / missing = every city.
// Cards (search / set items): { id, title, event_date, start_time, end_time, venue, city, venue_id, flyer_url, status,
//   entertainers: [{id,name}], promoters: [{id,name}] }. Sets: the social_get_set object. Platforms: 'facebook' | 'instagram'.
// ---------------------------------------------------------------------------------------------------------------

/** Build a post's starting cities: the public city picker's saved choice, else the signed-in admin's profile. */
export const pickerDefault = () => pickerDefaultCities(cityStore.savedChoice())
export const defaultBuildCities = () => resolveDefaultCities({
  choice: cityStore.savedChoice(),
  loadProfile: async () => {
    const { data, error } = await supabase.rpc('my_profile')
    if (error) throw error
    return data
  },
})

/** GET /api/social/meta-status -> { configured, graph_version, page:{id,name,connected}, instagram:{id,username,connected}, token:{present,valid} } */
export const getMetaStatus = () => http('meta-status', '/api/social/meta-status', {}, () => mockMetaStatus())

/** social_filter_options(p_filter) -> { venues:[{id,name,count}], promoters:[...], djs:[...], cities:[{id: slug, name, count}] } */
export const filterOptions = (filter) => rpc('social_filter_options', { p_filter: wire(filter) }, async () => facetOptions(await mockCards(), filter, today()))

/** social_search_events(p_filter) -> card[] (shareable, with a flyer, day then start time then title, max 100) */
export const searchEvents = (filter) => rpc('social_search_events', { p_filter: wire(filter) }, async () => applyFilter(await mockCards(), filter, today()).slice(0, 100))

/** POST /api/social/caption { event_ids, include_hashtags } -> { caption, length, instagram_ok }. No RPC. */
export const buildCaption = (eventIds, includeHashtags = false) => http('caption', '/api/social/caption', { method: 'POST', body: { event_ids: eventIds, include_hashtags: includeHashtags } },
  async () => { const caption = mockCaption(await cardsFor(eventIds), { includeHashtags, origin: siteOrigin() }); return { caption, length: caption.length, instagram_ok: caption.length <= IG_CAPTION_MAX } })

/** social_create_set(..., p_caption default null) -> { id }. Auto captions are stored as null. */
export const createSet = ({ name, eventIds, filter = {}, includeHashtags = false, caption = null }) => rpc('social_create_set',
  { p_name: name, p_event_ids: eventIds, p_filter: wire(filter), p_include_hashtags: includeHashtags, p_caption: caption },
  () => mockCreate({ name, eventIds, filter, includeHashtags, caption }))

/** social_update_set(..., p_caption_auto). A non-empty caption is an override; captionAuto clears it. */
export const updateSet = (id, { name = null, caption = null, includeHashtags = null, eventIds = null, filter = null, captionAuto = false } = {}) => rpc('social_update_set',
  { p_id: id, p_name: name, p_caption: caption, p_include_hashtags: includeHashtags, p_event_ids: eventIds, p_filter: filter ? wire(filter) : null, p_caption_auto: captionAuto },
  () => mockUpdate(id, { name, caption, includeHashtags, eventIds, filter, captionAuto }))

/** social_reorder_set(p_id, p_event_ids) -> set. If caption_edited is false, caption stays null (UI should refresh the box). */
export const reorderSet = (id, eventIds) => rpc('social_reorder_set', { p_id: id, p_event_ids: eventIds }, () => mockReorder(id, eventIds))

/** social_get_set(p_id) -> set (with items[].event and posts[]) */
export const getSet = (id) => rpc('social_get_set', { p_id: id }, () => mockGet(id))

/** social_list_sets(p_kind, p_limit, p_offset) -> { total, sets } */
export const listSets = ({ kind = null, limit = 20, offset = 0 } = {}) => rpc('social_list_sets', { p_kind: kind, p_limit: limit, p_offset: offset },
  () => { const all = [...mock.sets.values()].filter(s => !kind || s.kind === kind).reverse(); return { total: all.length, sets: all.slice(offset, offset + limit).map(({ items, posts, ...s }) => s) } })

/** POST /api/social/preview { event_ids, sizes } -> { slides:[{ event_id, feed:{url,width,height}, story:{...} }] }.
 *  Use these public R2 URLs for <img> and the ZIP, never /api/social/slide. Mock URLs are null (letterbox the flyer). */
export const previewSlides = (eventIds, sizes = ['feed', 'story']) => http('preview', '/api/social/preview', { method: 'POST', body: { event_ids: eventIds, sizes } },
  async () => ({ slides: (await cardsFor(eventIds)).map(c => ({ event_id: c.id, flyer_url: c.flyer_url, ...Object.fromEntries(sizes.map(s => [s, { url: null, width: 1080, height: s === 'story' ? 1920 : 1350 }])) })) }))

/** POST /api/social/post { set_id, platforms? } -> { set_id, set_status, posts, results, dry_run? }. HTTP 200 even when a platform failed — check results[].status. */
export const postNow = (setId, platforms) => http('post', '/api/social/post', { method: 'POST', body: { set_id: setId, ...(platforms ? { platforms } : {}) } }, () => mockPost(setId, platforms))

/** social_schedule(p_id, p_platforms, p_scheduled_for ISO with offset/Z) -> { set, posts } */
export const scheduleSet = (id, platforms, scheduledForIso) => rpc('social_schedule', { p_id: id, p_platforms: platforms, p_scheduled_for: scheduledForIso }, () => mockSchedule(id, platforms, scheduledForIso))

/** social_cancel_schedule(p_id) -> { id, status:'cancelled' } */
export const cancelSchedule = (id) => rpc('social_cancel_schedule', { p_id: id }, () => mockCancel(id))

const PLACEMENTS = ['feed', 'stories', 'both']
export const placementOfFilter = (filter) => (PLACEMENTS.includes(filter?._he_placement) ? filter._he_placement : 'feed')

/** POST /api/social/placement { set_id, placement } -> { set_id, placement }. Feed (default) | Stories | Both. */
export const setPlacement = (setId, placement) => http('placement', '/api/social/placement', { method: 'POST', body: { set_id: setId, placement } },
  () => { const s = mock.sets.get(setId); if (s) s.filter = { ...(s.filter || {}), _he_placement: placement }; return { set_id: setId, placement, mock: true } })

/** GET /api/social/placement?set_id= -> { set_id, placement, stories } */
export const getPlacement = (setId) => http('placement-get', `/api/social/placement?set_id=${encodeURIComponent(setId)}`, {},
  () => { const s = mock.sets.get(setId); return { set_id: setId, placement: placementOfFilter(s?.filter), stories: [], mock: true } })

/** POST /api/social/stories { set_id, platforms? } -> { set_id, stories, results }. Stories only; never posts the feed. */
export const postStories = (setId, platforms) => http('stories', '/api/social/stories', { method: 'POST', body: { set_id: setId, ...(platforms ? { platforms } : {}) } },
  () => { const s = mock.sets.get(setId); const pls = platforms || (s?.platforms?.length ? s.platforms : ['facebook', 'instagram'])
    return { set_id: setId, mock: true, stories: pls.map(platform => ({ platform, placement: 'story', status: 'posted', posted: s?.items?.length || 0, total: s?.items?.length || 0, accounts: [] })) } })

/** GET /api/social/status?set_id= | ?post_id= -> { set_id, set_status, posts } */
export const getStatus = ({ setId, postId }) => http('status', `/api/social/status?${setId ? `set_id=${encodeURIComponent(setId)}` : `post_id=${encodeURIComponent(postId)}`}`, {},
  () => { const s = mock.sets.get(setId); return { set_id: setId, set_status: s?.status || 'draft', posts: s?.posts || [] } })

/** social_roundup_get() -> set (+ weekend_end) or null */
export const getRoundup = () => rpc('social_roundup_get', {}, () => mockRoundup())

/** social_roundup_approve(p_id, p_platforms, p_when 'now' | ISO) -> { set, posts }. For 'now', follow with postNow(set_id). */
export const approveRoundup = (id, platforms, when) => rpc('social_roundup_approve', { p_id: id, p_platforms: platforms, p_when: when }, () => mockApprove(id, platforms, when))

// ---- helpers ---------------------------------------------------------------------------------------------------
const today = () => todayKey('America/Detroit')
export const listCustomPosts = () => http('custom-list', '/api/social/custom-list', {}, async () => ({ sets: [] }))
export const createCustomPost = (body) => http('custom-create', '/api/social/custom-create', { method: 'POST', body }, async () => ({ id: null }))
export const updateCustomPost = (body) => http('custom-update', '/api/social/custom-update', { method: 'POST', body }, async () => ({ id: body.id }))

// Upload images / a video for a custom post through the existing presigned R2 upload. Images are converted to JPEG in the
// browser (Instagram only accepts JPEG); videos go up as they are.
async function toJpeg(file) {
  if (file.type === 'image/jpeg') return file
  const bmp = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bmp.width; canvas.height = bmp.height
  const g = canvas.getContext('2d')
  g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(bmp, 0, 0)
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.92))
  if (!blob) throw new Error(`Could not read ${file.name}`)
  return blob
}
export async function uploadCustomMedia(files, userId, { video = false } = {}) {
  const token = await currentAccessToken()
  if (!token) throw new ApiError('unauthorized', 'Sign in first', 401)
  const out = []
  for (let i = 0; i < files.length; i++) {
    const blob = video ? files[i] : await toJpeg(files[i])
    const ext = video ? (/quicktime/.test(files[i].type) ? 'mov' : 'mp4') : 'jpg'
    const contentType = video ? (files[i].type || 'video/mp4') : 'image/jpeg'
    const path = `u/${userId}/${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    const body = { files: [{ path, contentType, size: blob.size }], ...(video ? {} : { kind: 'dj_flyer' }) }
    const pre = await fetch('/api/media-upload', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const json = await pre.json().catch(() => ({}))
    if (!pre.ok) throw new ApiError(json.code || 'upload_failed', json.error || 'Could not upload the file', pre.status)
    const slot = json.files[0]
    const put = await fetch(slot.uploadUrl, { method: 'PUT', headers: slot.headers || { 'content-type': contentType }, body: blob })
    if (!put.ok) throw new ApiError('upload_failed', `Upload failed (${put.status})`, put.status)
    out.push(slot.publicUrl)
  }
  return out
}

export const siteOrigin = () => (typeof window !== 'undefined' ? window.location.origin : 'https://highenergy.app')
function wire(filter) {
  const f = normalizeFilter(filter)
  const out = { venue_ids: f.venue_ids, promoter_ids: f.promoter_ids, dj_ids: f.dj_ids, cities: f.cities }
  if (f.date_from) out.date_from = f.date_from
  if (f.date_to) out.date_to = f.date_to
  return out
}

// ---- MOCK ------------------------------------------------------------------------------------------------------
const mock = { cards: null, sets: new Map(), n: 0 }
const uid = (p) => `${p}-mock-${Date.now().toString(36)}-${(mock.n++).toString(36)}`

function mockMetaStatus() {
  return { configured: false, graph_version: 'v24.0', page: { id: null, name: null, connected: false }, instagram: { id: null, username: null, connected: false }, token: { present: false, valid: false }, mock: true }
}

// Real public events (the feed's own loader), shaped like social_search_events rows. Only shareable ones with a flyer.
async function mockCards() {
  if (mock.cards) return mock.cards
  const { events } = await loadEvents()
  const pool = (events || []).filter(e => e.flyer_url && !e.removed_at && !e.is_hidden && !e.is_discontinued && !['cancelled', 'postponed', 'removed'].includes(e.status))
  const resolve = cityResolver(events || []) // metro grouping over the whole list, like the city picker
  mock.cards = pool.map(e => {
    const b = resolve(e)
    const base = slugifyCity(b.city)
    const metro_slug = (base === 'washington' && (!b.state || b.state === 'DC')) || base === 'washington-dc' || base === 'dc' ? 'washington-dc' : base
    return { metro_slug, metro_name: b.city,
    id: e.id, title: eventTitle(e), event_date: dateKey(e.event_date), start_time: e.start_time || null, end_time: e.end_time || null,
    venue: e.venue || '', city: cityFromAddress(e.venue_address), venue_id: e.venue_id || (e.venue ? `mock-venue:${normalizeName(e.venue)}` : null),
    flyer_url: e.flyer_url, status: e.status,
    entertainers: entertainersOf(e).map(p => ({ id: p.id || `mock-dj:${p.key}`, name: p.name })),
    promoters: organizersOf(e).map(n => ({ id: `mock-promoter:${normalizeName(n)}`, name: n })),
    ticket_pricing_tiers: e.ticket_pricing_tiers, ticket_price: e.ticket_price, ticket_price_raw: e.ticket_price_raw, // mock caption only
  }})
  return mock.cards
}
async function cardsFor(ids) { const all = await mockCards(); return ids.map(id => all.find(c => c.id === id)).filter(Boolean) }

function check(eventIds) {
  if (!Array.isArray(eventIds) || !eventIds.length) throw new ApiError('validation', 'Pick at least one flyer.', 400)
  if (eventIds.length > MAX_SET) throw new ApiError('validation', `A set holds up to ${MAX_SET} flyers.`, 400)
}
async function mockCreate({ name, eventIds, filter, includeHashtags, caption = null, kind = 'manual', extra = {} }) {
  check(eventIds)
  const id = uid(kind === 'roundup' ? 'r' : 's')
  const cards = await cardsFor(eventIds)
  const now = new Date().toISOString()
  const override = (extra.caption !== undefined ? extra.caption : caption) || null
  mock.sets.set(id, { id, kind, name, status: 'draft', filter: wire(filter), caption: override, caption_edited: Boolean(override), caption_is_auto: !override, include_hashtags: includeHashtags,
    platforms: [], scheduled_for: null, weekend_start: null, needs_review: false, approved_at: null, item_count: cards.length, created_at: now, updated_at: now,
    items: cards.map((c, i) => ({ event_id: c.id, sort_order: i + 1, event: c })), posts: [], mock: true, ...extra })
  return { id }
}
function need(id) { const s = mock.sets.get(id); if (!s) throw new ApiError('not_found', 'That set no longer exists.', 404); return s }
const editable = (s) => { if (s.status === 'posting' || s.status === 'posted') throw new ApiError('conflict', 'This set already went out and can no longer be edited.', 409) }
async function mockUpdate(id, { name, caption, includeHashtags, eventIds, filter, captionAuto = false }) {
  const s = need(id); editable(s)
  if (name !== null) s.name = name
  if (filter) s.filter = wire(filter)
  if (includeHashtags !== null) s.include_hashtags = includeHashtags
  if (eventIds) { check(eventIds); const cards = await cardsFor(eventIds); s.items = cards.map((c, i) => ({ event_id: c.id, sort_order: i + 1, event: c })); s.item_count = cards.length }
  if (captionAuto || caption === '') { s.caption = null; s.caption_edited = false; s.caption_is_auto = true }
  else if (caption != null) { s.caption = caption; s.caption_edited = true; s.caption_is_auto = false }
  s.needs_review = false
  s.updated_at = new Date().toISOString()
  return structuredClone(s)
}
function mockReorder(id, eventIds) {
  const s = need(id); editable(s)
  const cur = s.items.map(i => i.event_id)
  if (eventIds.length !== cur.length || !eventIds.every(e => cur.includes(e))) throw new ApiError('validation', 'Reorder must keep the same flyers.', 400)
  s.items = eventIds.map((e, i) => ({ ...s.items.find(x => x.event_id === e), sort_order: i + 1 }))
  if (!s.caption_edited) { s.caption = null; s.caption_is_auto = true }
  return structuredClone(s)
}
const mockGet = (id) => structuredClone(need(id))
function postsFor(s, platforms, scheduledFor, status) {
  return platforms.map(p => ({ id: uid('p'), platform: p, kind: postKind(p, s.items.length), status, scheduled_for: scheduledFor, permalink: null, external_id: null, error: null, mock: true }))
}
function mockPost(setId, platforms) {
  const s = need(setId)
  const ps = platforms || s.platforms
  if (!ps?.length) throw new ApiError('validation', 'Pick Facebook, Instagram or both.', 400)
  if (s.kind === 'roundup' && !s.approved_at) throw new ApiError('not_ready', 'Approve the roundup first.', 409)
  if (s.status === 'posted') throw new ApiError('conflict', 'This set was already posted.', 409)
  s.platforms = ps
  s.posts = postsFor(s, ps, null, 'posted')
  s.status = 'posted'
  const results = s.posts.map(p => ({ id: p.id, platform: p.platform, status: p.status, external_id: p.external_id, permalink: p.permalink, error: p.error }))
  return { set_id: s.id, set_status: s.status, posts: s.posts, results, mock: true }
}
function mockSchedule(id, platforms, iso) {
  const s = need(id)
  if (!platforms?.length) throw new ApiError('validation', 'Pick Facebook, Instagram or both.', 400)
  if (!iso || new Date(iso).getTime() <= Date.now()) throw new ApiError('validation', 'Pick a time in the future.', 400)
  if (s.kind === 'roundup' && !s.approved_at) throw new ApiError('not_ready', 'Approve the roundup first.', 409)
  s.platforms = platforms; s.scheduled_for = iso; s.status = 'scheduled'
  s.posts = postsFor(s, platforms, iso, 'scheduled')
  return { set: { id: s.id, status: s.status, scheduled_for: iso, platforms }, posts: s.posts, mock: true }
}
function mockCancel(id) {
  const s = need(id)
  s.posts = s.posts.map(p => (p.status === 'scheduled' ? { ...p, status: 'cancelled' } : p)); s.status = 'cancelled'; s.scheduled_for = null
  return { id, status: 'cancelled' }
}
// Mock only: Thu–Sun (weekend_end = weekend_start + 3), named after the Thursday, matching the live contract.
async function mockRoundup() {
  const w = roundupWeekend(today())
  const existing = [...mock.sets.values()].find(s => s.kind === 'roundup' && s.weekend_start === w.weekend_start)
  if (existing) return structuredClone(existing)
  const cards = applyFilter(await mockCards(), { date_from: w.weekend_start, date_to: w.weekend_end, cities: ['detroit'] }, w.weekend_start).slice(0, MAX_SET)
  if (!cards.length) return null
  const label = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${w.weekend_start}T00:00:00Z`))
  const { id } = await mockCreate({ name: `This weekend, ${label}`, eventIds: cards.map(c => c.id), filter: { date_from: w.weekend_start, date_to: w.weekend_end, cities: ['detroit'] }, includeHashtags: false, kind: 'roundup',
    extra: { weekend_start: w.weekend_start, weekend_end: w.weekend_end, created_at: `${w.tuesday}T14:00:00.000Z` } })
  return structuredClone(mock.sets.get(id))
}
function mockApprove(id, platforms, when) {
  const s = need(id)
  if (s.kind !== 'roundup' || s.status !== 'draft') throw new ApiError('not_approvable', 'Only a roundup draft can be approved.', 409)
  if (!platforms?.length) throw new ApiError('validation', 'Pick Facebook, Instagram or both.', 400)
  s.approved_at = new Date().toISOString(); s.needs_review = false
  if (when === 'now') { s.platforms = platforms; s.status = 'scheduled'; s.posts = postsFor(s, platforms, new Date().toISOString(), 'scheduled'); return { set: { id, kind: 'roundup', status: s.status, approved_at: s.approved_at, platforms }, posts: s.posts, mock: true } }
  return mockSchedule(id, platforms, when)
}
