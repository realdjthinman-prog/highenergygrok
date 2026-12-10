// The ONE module the import screens talk to. Shaped to docs/social-import/CONTRACT.md (feat/social-flyer-import @ 404a5a9).
// Live: the RPCs (my_social_connections, list_import_items, dismiss_import_item, restore_import_item, link_import_item_event)
// via supabase-js, and the HTTP endpoints under /api/social-import/* with the user's bearer token.
// ?importMock=1 answers every call from an in-memory mock (nothing reaches the network or the database); ?importState=
// picks the scenario (see MOCK_STATES). Use it together with ?rolesMock=1&rolesState=promoter (the access gate).
import { supabase } from './supabase'
import { importErrorCode, cooldownLeftMs, SYNC_COOLDOWN_MS } from './socialImport'

export class ImportError extends Error {
  constructor(code, message) { super(message || code); this.code = code; this.details = code }
}

const search = typeof window !== 'undefined' ? window.location.search : ''
export const IMPORT_MOCK = /[?&]importMock=1\b/.test(search)
export const MOCK_STATES = ['items', 'empty', 'no-accounts', 'loading', 'reauth', 'cooldown', 'load-error', 'disabled', 'draft-slow', 'draft-error', 'fp-unchecked', 'draft-no-access']
export function importMockState() {
  const m = search.match(/[?&]importState=([a-z-]+)/)
  if (m && MOCK_STATES.includes(m[1])) return m[1]
  try { const s = sessionStorage.getItem('he-import-mock'); if (MOCK_STATES.includes(s)) return s } catch { /* private mode */ }
  return 'items'
}
export function setImportMockState(s) {
  try { sessionStorage.setItem('he-import-mock', s) } catch { /* private mode */ }
  const u = new URL(window.location.href)
  u.searchParams.set('importMock', '1'); u.searchParams.set('importState', s)
  window.location.assign(u.toString())
}

const isMissing = (error) => error && (error.code === 'PGRST202' || error.code === '42883' || error.status === 404 || /could not find the function/i.test(error.message || ''))
const delay = (v, ms = 250) => new Promise(r => setTimeout(() => r(v), ms))

async function token() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || ''
}
async function http(action, { method = 'POST', body } = {}) {
  let res
  try {
    res = await fetch(`/api/social-import/${action}`, {
      method, credentials: 'same-origin',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await token()}` },
      ...(method === 'POST' ? { body: JSON.stringify(body || {}) } : {}),
    })
  } catch (e) { throw new ImportError('network', e?.message) }
  const j = await res.json().catch(() => null)
  if (!res.ok) throw new ImportError(importErrorCode(j) || (res.status === 404 ? 'import_disabled' : 'error'), j?.message)
  return j
}
async function rpc(name, args) {
  let res
  try { res = await supabase.rpc(name, args) } catch (e) { throw new ImportError('network', e?.message) }
  if (res.error) {
    if (isMissing(res.error)) throw new ImportError('import_disabled', 'not deployed')
    throw new ImportError(importErrorCode(res.error) || 'error', res.error.message)
  }
  return res.data
}
const one = (d) => (Array.isArray(d) ? d[0] ?? null : d)

// ---- mock store --------------------------------------------------------------------------------------------
const R2 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/'
const U = `${R2}u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/`
const L = `${R2}legacy/objects/uploads/`
const M = (url, w, h) => ({ key: url.replace(R2, ''), url, mime: 'image/jpeg', width: w, height: h, sha256: 'mock', child_id: null, media_type: 'IMAGE' })
const FLY = {
  bashment: M(`${U}1796521544474-iea1pdvk.png`, 1206, 1509),
  jeans: M(`${U}1796652446347-heiuius3.jpeg`, 1333, 1600),
  ugly: M(`${U}1796678065371-fbe8hrgc.jpeg`, 1199, 1312),
  best: M(`${L}f97ed0f9-4e16-4251-b6fa-bef121770fa5.jpeg`, 1200, 1500),
  afro: M(`${L}a4412a3c-5c00-4fa0-96f3-c302d55c6012.jpeg`, 1200, 1500),
  scorpio: M(`${L}b3a85072-0011-4b2e-afe6-1410339f2163.jpeg`, 1200, 1800),
  vybz: M(`${L}275e5a49-4624-47f2-9d2f-9e8027425cde.jpeg`, 1200, 1500),
  pure: M(`${L}3c6818ca-606c-4982-bb04-266b0ea62f0e.jpeg`, 1284, 1643),
}
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString()
const ahead = (d) => new Date(Date.now() + d * 86400e3).toISOString()
const uuid = () => (globalThis.crypto?.randomUUID?.() || `m-${Math.random().toString(16).slice(2)}-${Date.now()}`)
const IG = 'c0000000-0000-4000-8000-0000000000a1'
const FB = 'c0000000-0000-4000-8000-0000000000b2'

export const MOCK_CAPTION = 'BASHMENT PARTY this Saturday 🔥🇯🇲 Free entry before 11 with RSVP, link in bio. Pull up early, the sound system is loud. Tickets on Posh. #detroit #dancehall #bashment #highenergy'

function seedItems() {
  const post = (o) => ({ connection_id: IG, owner_id: 'me', platform: 'instagram', source: 'post', media_type: 'IMAGE', cover_index: 0, flyer_score: 0.93, is_flyer: true, classify_method: 'vision', classify_reason: 'looks like an event flyer', status: 'new', event_id: null, has_analysis: false, drafted_at: null, published_at: null, account_username: 'highenergysound', permalink: 'https://www.instagram.com/p/DEMO/', ...o })
  return [
    post({ id: 'i1', media_id: 'm1', media: [FLY.bashment], caption: MOCK_CAPTION, posted_at: ago(46) }),
    post({ id: 'i2', media_id: 'm2', connection_id: FB, platform: 'facebook_page', media: [FLY.jeans], caption: 'Saturday Dec 12th. Snapplez Promotions presents JEANS & BLAZERS at 876 Community Center. Dress to impress! 💙', posted_at: ago(71), permalink: 'https://www.facebook.com/highenergysound/posts/DEMO', account_username: 'High Energy Sound' }),
    post({ id: 'i3', media_id: 'm3', media: [FLY.ugly, FLY.afro, FLY.scorpio], media_type: 'CAROUSEL_ALBUM', caption: 'Ugly sweater season is HERE 🎄 Swipe for the flyer and the rest of December →', posted_at: ago(100), flyer_score: 0.88 }),
    post({ id: 'i4', media_id: 'm4', media: [FLY.best], source: 'story', caption: '', posted_at: ago(19), permalink: 'https://www.instagram.com/stories/highenergysound/DEMO/' }),
    post({ id: 'i5', media_id: 'm5', media: [FLY.pure], status: 'drafted', has_analysis: true, drafted_at: ago(30), caption: 'Pure Vibes Saturday at Club Caribbean. Doors open late, vibes open early.', posted_at: ago(240) }),
    post({ id: 'i6', media_id: 'm6', media: [FLY.vybz], status: 'dismissed', caption: 'Good Vybz Only: old skool vs new skool at Club Caribbean.', posted_at: ago(400) }),
    post({ id: 'i7', media_id: 'm7', media: [FLY.afro], status: 'dismissed', connection_id: FB, platform: 'facebook_page', caption: 'Afro + Dancehall Christmas Bash at The Office Ultra Lounge.', posted_at: ago(520), account_username: 'High Energy Sound' }),
    post({ id: 'i8', media_id: 'm8', media: [FLY.scorpio], status: 'published', event_id: 'ev-1', has_analysis: true, published_at: ago(300), caption: 'SCORPIO STING at The Village. Scorpio season, we do it big.', posted_at: ago(330) }),
    post({ id: 'i9', media_id: 'm9', media: [FLY.vybz], status: 'published', event_id: 'ev-2', connection_id: FB, platform: 'facebook_page', has_analysis: true, published_at: ago(700), caption: 'Old skool vs new skool, Saturday at Club Caribbean.', posted_at: ago(720), account_username: 'High Energy Sound' }),
  ]
}
function seedConnections(st) {
  if (st === 'no-accounts') return []
  const counts = (items, cid) => {
    const c = { new: 0, new_other: 0, dismissed: 0, drafted: 0, published: 0 }
    for (const it of items) if (it.connection_id === cid) c[it.status] = (c[it.status] || 0) + 1
    return c
  }
  const items = st === 'empty' ? [] : seedItems()
  const base = { auth_kind: 'facebook_login', page_id: '1000', last_sync_error: null, sync_requested_at: null, created_at: ago(24 * 20), token_expires_at: ahead(55) }
  return [
    { ...base, id: IG, platform: 'instagram', account_id: '17841', username: 'highenergysound', display_name: 'High Energy Sound', status: 'active', data_access_expires_at: ahead(62), last_synced_at: st === 'cooldown' ? new Date(Date.now() - 38e3).toISOString() : ago(3), counts: counts(items, IG) },
    { ...base, id: FB, platform: 'facebook_page', account_id: '1000', username: 'highenergysound', display_name: 'High Energy Sound', status: st === 'reauth' ? 'reauth_needed' : 'active', data_access_expires_at: st === 'reauth' ? ahead(-3) : ahead(62), last_synced_at: st === 'cooldown' ? new Date(Date.now() - 38e3).toISOString() : ago(3), counts: counts(items, FB) },
  ]
}
let store = null
function mock() {
  if (!store) {
    const st = importMockState()
    store = { st, items: st === 'empty' || st === 'no-accounts' ? [] : seedItems(), conns: seedConnections(st) }
  }
  return store
}
const recount = (s) => { for (const c of s.conns) { const k = { new: 0, new_other: 0, dismissed: 0, drafted: 0, published: 0 }; for (const it of s.items) if (it.connection_id === c.id) k[it.status]++; c.counts = k } }

// The analyse-flyer answer for the Bashment flyer, as it would come back from /draft: only what the flyer prints.
// The year is inferred (the flyer says "DEC 12"), and no price is printed, so no tier. The caption says "free before 11":
// it is shown for reference and never reaches a field.
const MOCK_ANALYSIS = {
  title: 'BASHMENT PARTY', event_date: '2026-12-12', start_time: '22:00', end_time: '02:00', end_date: '', event_dates: null,
  venue: 'The Norwood', venue_address: '6531 Woodward', city: 'Detroit', state: 'MI',
  description: 'A night of dancehall', ticket_url: '', age_restriction: '', dress_code: '', category: 'party',
  promoters: [], hosts: [], entertainers: ['High Energy Sound', 'Blakito', 'Juju'], sponsors: [], ig_tags: [], genre_tags: ['dancehall'],
  ticket_pricing_tiers: [], raw_date_text: 'DEC 12 · 10-2AM', year_inferred: true, needs_review: false, tz: 'America/Detroit', tz_source: 'geocoded',
  confidence: { title: 0.98, event_date: 0.9, venue: 0.95 }, warnings: [],
  // venue + people as match_entities would answer, so the preview needs no database call
  matches: {
    venue: { decision: 'link', venue_id: 'v-norwood', score: 0.97, reason: 'name', candidates: [{ id: 'v-norwood', name: 'The Norwood', address: '6531 Woodward Ave', city: 'Detroit', score: 0.97, reason: 'name' }] },
    people: [
      { index: 0, name: 'High Energy Sound', role: 'entertainer', decision: 'link', person_id: 'p-hes', score: 1, reason: 'name', candidates: [{ id: 'p-hes', name: 'High Energy Sound', score: 1 }] },
      { index: 1, name: 'Blakito', role: 'entertainer', decision: 'new', person_id: null, score: 0, candidates: [] },
      { index: 2, name: 'Juju', role: 'entertainer', decision: 'new', person_id: null, score: 0, candidates: [] },
    ],
  },
}

// ---- status / connections / items ---------------------------------------------------------------------------
/** GET /status -> { enabled, dry_run, ... }. A missing backend counts as "off": hide the entry points. */
export async function importStatus() {
  if (IMPORT_MOCK) return delay({ enabled: mock().st !== 'disabled', dry_run: true, configured: true, providers: ['facebook'] }, 80)
  try { return await http('status', { method: 'GET' }) } catch (e) { return { enabled: false, unavailable: true, code: e?.code || 'error' } }
}
export async function myConnections() {
  if (IMPORT_MOCK) {
    if (mock().st === 'load-error') throw new ImportError('network')
    return delay(mock().conns.map(c => ({ ...c, counts: { ...c.counts } })), 220)
  }
  const d = await rpc('my_social_connections', {})
  if (d == null) return []
  if (Array.isArray(d)) return d
  if (Array.isArray(d.connections)) return d.connections
  return typeof d === 'object' && d.id ? [d] : []
}
export async function listItems(status = 'new', { includeOther = false } = {}) {
  if (IMPORT_MOCK) {
    const s = mock()
    if (s.st === 'load-error') throw new ImportError('network')
    return delay(s.items.filter(i => (status === 'all' || i.status === status) && (includeOther || i.is_flyer)).map(i => ({ ...i })), s.st === 'loading' ? 60 * 1000 : 300)
  }
  const d = await rpc('list_import_items', { p_status: status, p_include_other: includeOther, p_limit: 50 })
  return Array.isArray(d) ? d : []
}
export async function dismissItem(id) {
  if (IMPORT_MOCK) { const s = mock(); const it = s.items.find(i => i.id === id); if (it) it.status = 'dismissed'; recount(s); return delay({ id, status: 'dismissed' }, 200) }
  return one(await rpc('dismiss_import_item', { p_item_id: id }))
}
export async function restoreItem(id) {
  if (IMPORT_MOCK) { const s = mock(); const it = s.items.find(i => i.id === id); if (it) it.status = it.has_analysis ? 'drafted' : 'new'; recount(s); return delay({ id, status: it?.status || 'new' }, 200) }
  return one(await rpc('restore_import_item', { p_item_id: id }))
}
export async function linkItemEvent(itemId, eventId) {
  if (IMPORT_MOCK) { const s = mock(); const it = s.items.find(i => i.id === itemId); if (it) { it.status = 'published'; it.event_id = eventId; it.published_at = new Date().toISOString() } recount(s); return delay({ id: itemId, status: 'published', event_id: eventId, source_link_set: true }, 150) }
  return one(await rpc('link_import_item_event', { p_item_id: itemId, p_event_id: eventId }))
}

// ---- HTTP actions -------------------------------------------------------------------------------------------
/** POST /connect, then go to Meta. Same-origin fetch first so the CSRF cookie is stored (contract). */
// returnTo (optional): where Meta's callback sends the user back, e.g. '/me/events?share=1' (share-out contract, return_to).
// The backend allow-lists it; without it the callback goes to the default /import.
export async function startConnect(provider = 'facebook', { returnTo = null } = {}) {
  if (IMPORT_MOCK) { await delay(null, 900); return { url: null, mock: true } }
  const r = await http('connect', { body: { provider, ...(returnTo ? { return_to: returnTo } : {}) } })
  if (r?.url) window.location.assign(r.url)
  return r
}
export async function syncNow(connectionId) {
  if (IMPORT_MOCK) {
    const s = mock()
    if (s.st === 'cooldown' || cooldownLeftMs(s.conns[0]?.last_synced_at) > 0) throw new ImportError('too_soon')
    await delay(null, 2200)
    s.conns.forEach(c => { c.last_synced_at = new Date().toISOString() })
    return { results: s.conns.map(c => ({ id: c.id, platform: c.platform, status: 'ok', fetched: 12, new: 1, flyers: c.platform === 'instagram' ? 1 : 0, skipped: 0, more: false })), dry_run: true }
  }
  return http('sync', { body: connectionId ? { connection_id: connectionId } : {} })
}
export async function disconnect(connectionId) {
  if (IMPORT_MOCK) {
    const s = mock(); const n = s.items.filter(i => i.connection_id === connectionId && i.status !== 'published').length
    s.items = s.items.filter(i => i.connection_id !== connectionId || i.status === 'published')
    s.conns = s.conns.filter(c => c.id !== connectionId); recount(s)
    return delay({ id: connectionId, status: 'revoked', items_deleted: n, images_deleted: n, meta_revoked: true, meta_note: '' }, 500)
  }
  return http('disconnect', { body: { connection_id: connectionId } })
}
/** POST /draft -> { item_id, status, cached, media_index, analysis, flyer: {key,url,mime,width,height,sha256}, source: {platform, permalink, caption, posted_at, source_column} } */
export async function draftItem(itemId, mediaIndex, { refresh = false } = {}) {
  if (IMPORT_MOCK) {
    const s = mock(); const it = s.items.find(i => i.id === itemId) || s.items[0]
    await delay(null, importMockState() === 'draft-slow' ? 60000 : 1600)
    if (importMockState() === 'draft-error') throw new ImportError('analysis_failed')
    if (importMockState() === 'draft-no-access') throw new ImportError('he_cannot_create')
    const fly = it?.media?.[mediaIndex ?? it.cover_index ?? 0] || FLY.bashment
    return { item_id: itemId, status: 'drafted', cached: false, media_index: mediaIndex ?? 0, analysis: MOCK_ANALYSIS, flyer: fly, source: { platform: it?.platform || 'instagram', permalink: it?.permalink || 'https://www.instagram.com/p/DEMO/', caption: it?.caption || MOCK_CAPTION, posted_at: it?.posted_at || ago(46), source_column: it?.platform === 'facebook_page' ? 'facebook_post_url' : 'instagram_post_url' } }
  }
  return http('draft', { body: { item_id: itemId, ...(Number.isInteger(mediaIndex) ? { media_index: mediaIndex } : {}), ...(refresh ? { refresh: true } : {}) } })
}
export { SYNC_COOLDOWN_MS }
