// The ONE module the share screens talk to. Shaped to docs/social-share/CONTRACT.md (feat/social-share-out @ 29aa925).
// Live: GET /api/social-import/status (the `share` block), POST share-preview and share (user's bearer token), and the
// RPCs my_share_connections / my_shares via supabase-js. Share rides on the import connections, so Connect / Reconnect is
// the existing startConnect() in socialImportApi (the backend adds the publish scopes + auth_type=rerequest by itself).
// ?shareMock=1 answers every call from an in-memory mock (nothing reaches the network or the database); ?shareState=
// picks the scenario (see MOCK_STATES). Use it together with ?rolesMock=1&rolesState=promoter (the access gate) and
// ?importMock=1 (the Connected accounts card on Profile).
import { supabase } from './supabase'
import { eventBlock } from './socialCaption'
import { formatDateRange } from './eventTime'
import { EVENT_SELECT } from './eventColumns'
import { normalizeShareStatus, captionIssue, shareErrorCode, shareOffendingItem, accountState, postKind, platformKey, SHARE_MAX_ITEMS, SHARE_MAX_ACCOUNTS, SHARE_DEFAULT_PER_DAY } from './socialShare'
import { MOCK_USER } from './rolesApi'
import { flyerSrc } from './flyer'

export class ShareError extends Error {
  constructor(code, message, extra) { super(message || code); this.code = code; this.details = code; Object.assign(this, extra || {}) }
}

const search = typeof window !== 'undefined' ? window.location.search : ''
export const SHARE_MOCK = /[?&]shareMock=1\b/.test(search)
export const MOCK_STATES = ['ready', 'reconnect', 'one-account', 'no-accounts', 'disabled', 'share-off-connect-on', 'dry-run', 'slow', 'partial', 'all-failed', 'unknown', 'duplicate', 'rate-limited', 'in-progress', 'not-shareable', 'flaky-network', 'empty-history']
export function shareMockState() {
  const m = search.match(/[?&]shareState=([a-z-]+)/)
  if (m && MOCK_STATES.includes(m[1])) return m[1]
  try { const s = sessionStorage.getItem('he-share-mock'); if (MOCK_STATES.includes(s)) return s } catch { /* private mode */ }
  return 'ready'
}
export function setShareMockState(s) {
  try { sessionStorage.setItem('he-share-mock', s) } catch { /* private mode */ }
  const u = new URL(window.location.href)
  u.searchParams.set('shareMock', '1'); u.searchParams.set('shareState', s)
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
  } catch (e) { throw new ShareError('network', e?.message) }
  const j = await res.json().catch(() => null)
  if (!res.ok) throw new ShareError(shareErrorCode(j) || (res.status === 404 ? 'share_disabled' : 'error'), j?.message, shareOffendingItem(j) || {})
  return j
}
async function rpc(name, args) {
  let res
  try { res = await supabase.rpc(name, args) } catch (e) { throw new ShareError('network', e?.message) }
  if (res.error) {
    if (isMissing(res.error)) throw new ShareError('share_disabled', 'not deployed')
    throw new ShareError(shareErrorCode(res.error) || 'error', res.error.message)
  }
  return res.data
}

// ---- mock store --------------------------------------------------------------------------------------------
const R2 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/'
const U = `${R2}u/1b9fe066-15b8-4239-b19c-ec5830b97ba6/`
const L = `${R2}legacy/objects/uploads/`
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString()
const ahead = (d) => new Date(Date.now() + d * 86400e3).toISOString()
const uuid = () => (globalThis.crypto?.randomUUID?.() || `m-${Math.random().toString(16).slice(2)}-${Date.now()}`)
const IG = 'c0000000-0000-4000-8000-0000000000a1'
const FB = 'c0000000-0000-4000-8000-0000000000b2'
const IG2 = 'c0000000-0000-4000-8000-0000000000a3'

// Sample events: only fields a flyer would print. No invented price: tiers are empty except one sample with printed tiers.
const ev = (n, o) => ({ id: `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`, owner_id: MOCK_USER.id, status: 'live', city: 'Detroit', end_time: null, ticket_pricing_tiers: null, ticket_price_raw: null, entertainers: [], promoters: [], ...o })
export const MOCK_EVENTS = [
  ev(1, { title: 'Bashment Party', event_date: '2026-12-12', start_time: '22:00:00', end_time: '02:00:00', venue: 'The Norwood', flyer_url: `${U}1796521544474-iea1pdvk.png`, entertainers: [{ name: 'High Energy Sound' }, { name: 'Blakito' }] }),
  ev(2, { title: 'Jeans & Blazers', event_date: '2026-12-12', start_time: '21:00:00', venue: '876 Community Center', flyer_url: `${U}1796652446347-heiuius3.jpeg`, promoters: [{ name: 'Snapplez Promotions' }] }),
  ev(3, { title: 'Ugly Sweater Party', event_date: '2026-12-19', start_time: '21:00:00', venue: 'The Village', flyer_url: `${U}1796678065371-fbe8hrgc.jpeg`, ticket_pricing_tiers: [{ name: 'Advance', price: 10 }, { name: 'Door', price: 15 }] }),
  ev(4, { title: 'Best of the Best', event_date: '2026-12-26', start_time: '22:00:00', venue: 'Club Caribbean', flyer_url: `${L}f97ed0f9-4e16-4251-b6fa-bef121770fa5.jpeg` }),
  ev(5, { title: 'Afro + Dancehall Christmas Bash', event_date: '2026-12-25', start_time: '22:00:00', venue: 'The Office Ultra Lounge', flyer_url: `${L}a4412a3c-5c00-4fa0-96f3-c302d55c6012.jpeg` }),
  ev(6, { title: 'Scorpio Sting', event_date: '2026-11-14', start_time: '22:00:00', venue: 'The Village', flyer_url: `${L}b3a85072-0011-4b2e-afe6-1410339f2163.jpeg` }),
  ev(7, { title: 'Good Vybz Only', event_date: '2026-12-31', start_time: '21:00:00', venue: 'Club Caribbean', flyer_url: `${L}275e5a49-4624-47f2-9d2f-9e8027425cde.jpeg`, status: 'cancelled', status_reason: 'Cancelled by the organizer' }),
  ev(8, { title: 'Pure Vibes Saturday', event_date: '2027-01-09', start_time: '22:00:00', venue: 'Club Caribbean', flyer_url: `${L}3c6818ca-606c-4982-bb04-266b0ea62f0e.jpeg` }),
  ev(9, { title: 'Winter Wine Down', event_date: '2027-01-16', start_time: '19:00:00', venue: 'The Village', flyer_url: null }),
  // sample extras so the 10-pick limit can be reached (flyers reused: this is preview data only)
  ev(10, { title: 'Reggae Sundays', event_date: '2027-01-17', start_time: '16:00:00', venue: 'The Norwood', flyer_url: `${L}a4412a3c-5c00-4fa0-96f3-c302d55c6012.jpeg` }),
  ev(11, { title: 'Soca Wine Down', event_date: '2027-01-23', start_time: '22:00:00', venue: 'Club Caribbean', flyer_url: `${L}275e5a49-4624-47f2-9d2f-9e8027425cde.jpeg` }),
  ev(12, { title: 'Throwback Thursday', event_date: '2027-01-28', start_time: '21:00:00', venue: 'The Village', flyer_url: `${L}3c6818ca-606c-4982-bb04-266b0ea62f0e.jpeg` }),
  ev(13, { title: 'Island Brunch', event_date: '2027-02-07', start_time: '12:00:00', venue: '876 Community Center', flyer_url: `${L}f97ed0f9-4e16-4251-b6fa-bef121770fa5.jpeg` }),
]
const evById = (id) => MOCK_EVENTS.find(e => e.id === id)
export const mockEventsFor = () => MOCK_EVENTS.map(e => ({ ...e }))

function seedConns(st) {
  if (st === 'no-accounts') return []
  const base = { auth_kind: 'facebook_login', account_id: '17841', status: 'active', can_publish: true, needs_reconnect: false, missing_scopes: [], last_shared_at: null }
  const needs = st === 'reconnect' ? { can_publish: false, needs_reconnect: true } : {}
  const igMiss = ['instagram_content_publish']; const fbMiss = ['pages_manage_posts']
  const conns = [
    { ...base, ...needs, id: IG, platform: 'instagram', username: 'highenergysound', display_name: 'High Energy Sound', last_shared_at: st === 'reconnect' ? null : ago(26), missing_scopes: st === 'reconnect' ? igMiss : [] },
    { ...base, ...needs, id: FB, platform: 'facebook_page', account_id: '1000', username: 'highenergysound', display_name: 'High Energy Sound', last_shared_at: st === 'reconnect' ? null : ago(26), missing_scopes: st === 'reconnect' ? fbMiss : [] },
    // a third account that was connected before share was on: the "needs reconnect" row beside two working ones
    { ...base, id: IG2, platform: 'instagram', username: 'snapplez_promo', display_name: 'Snapplez Promotions', can_publish: false, needs_reconnect: true, missing_scopes: igMiss },
  ]
  if (st === 'one-account') return conns.slice(0, 1)
  if (st === 'reconnect') return conns.slice(0, 2).concat([]) // both of the user's accounts need it, the first thing existing users see
  return conns
}
const MOCK_LINKS = { instagram: (n) => `https://www.instagram.com/p/DEMO${n}/`, facebook_page: (n) => `https://www.facebook.com/highenergysound/posts/DEMO${n}` }
function seedShares() {
  const row = (o) => ({ id: uuid(), owner_id: 'me', dry_run: false, error_code: null, error: null, finished_at: null, ...o })
  const a = uuid(), b = uuid(), c = uuid(), d = uuid()
  const e = MOCK_EVENTS
  return [
    row({ request_id: a, connection_id: IG, platform: 'instagram', username: 'highenergysound', kind: 'carousel', event_ids: [e[0].id, e[1].id, e[2].id], flyer_keys: [], item_count: 3, caption: 'Bashment Party\nSat, Dec 12 at 10 PM – 2 AM\nThe Norwood, Detroit\nWith High Energy Sound, Blakito\nhttps://highenergy.app/e/' + e[0].id, status: 'posted', permalink: MOCK_LINKS.instagram(1), created_at: ago(26), finished_at: ago(26) }),
    row({ request_id: a, connection_id: FB, platform: 'facebook_page', username: 'High Energy Sound', kind: 'album', event_ids: [e[0].id, e[1].id, e[2].id], flyer_keys: [], item_count: 3, caption: 'Bashment Party\nSat, Dec 12 at 10 PM – 2 AM', status: 'failed', error_code: 'meta_timeout', error: 'timeout', permalink: null, created_at: ago(26), finished_at: ago(26) }),
    row({ request_id: b, connection_id: FB, platform: 'facebook_page', username: 'High Energy Sound', kind: 'single', event_ids: [e[3].id], flyer_keys: [], item_count: 1, caption: 'Best of the Best\nSat, Dec 26 at 10 PM\nClub Caribbean, Detroit', status: 'posted', permalink: MOCK_LINKS.facebook_page(2), created_at: ago(72), finished_at: ago(72) }),
    row({ request_id: c, connection_id: IG, platform: 'instagram', username: 'highenergysound', kind: 'single', event_ids: [e[4].id], flyer_keys: [], item_count: 1, caption: 'Afro + Dancehall Christmas Bash', status: 'unknown', permalink: null, created_at: ago(120) }),
    row({ request_id: d, connection_id: IG, platform: 'instagram', username: 'highenergysound', kind: 'single', event_ids: [e[5].id], flyer_keys: [], item_count: 1, caption: '', status: 'failed', error_code: 'needs_reconnect', error: 'needs reconnect', permalink: null, created_at: ago(300), finished_at: ago(300) }),
  ]
}
let store = null
function mock() {
  if (!store) { const st = shareMockState(); store = { st, conns: seedConns(st), shares: st === 'empty-history' ? [] : seedShares(), tries: 0, keys: new Map() } }
  return store
}

// ---- status / connections ----------------------------------------------------------------------------------
/** GET /status → the `share` block. A missing backend, 503 share_disabled or a 404 all count as "off": hide every entry point. */
export async function shareStatus() {
  if (SHARE_MOCK) {
    const st = mock().st
    return delay(st === 'disabled' ? { enabled: false, dry_run: false, connect_enabled: false } : st === 'share-off-connect-on' ? { enabled: false, dry_run: false, connect_enabled: true } : { enabled: true, dry_run: st === 'dry-run', connect_enabled: true, max_per_day: SHARE_DEFAULT_PER_DAY, max_items: SHARE_MAX_ITEMS, max_accounts: SHARE_MAX_ACCOUNTS }, 80)
  }
  try { return normalizeShareStatus(await http('status', { method: 'GET' })) } catch { return { enabled: false, dry_run: false, connect_enabled: false, unavailable: true } } // unavailable: a failed check, not cached
}
/** rpc my_share_connections → [{ id, platform, auth_kind, account_id, username, display_name, status, can_publish, needs_reconnect, missing_scopes, last_shared_at }] */
export async function myShareConnections() {
  if (SHARE_MOCK) return delay(mock().conns.map(c => ({ ...c })), 220)
  return (await rpc('my_share_connections', {})) || []
}
/** Mock only: the Meta round trip finished and granted the publish permissions (what Reconnect does for real). */
export function mockFinishReconnect() {
  if (!SHARE_MOCK) return
  for (const c of mock().conns) { c.needs_reconnect = false; c.can_publish = true; c.missing_scopes = []; c.status = 'active' }
}

// ---- preview / share ---------------------------------------------------------------------------------------
const cardOf = (it) => { const e = evById(it.event_id); return e ? { ...e, entertainers: e.entertainers, promoters: e.promoters } : null }
// Mock of the backend's default caption (share-out contract, "Caption"): one block per picked event, picked order.
//   one event:      <description verbatim>\n\n<link>
//   several events: <title · date>\n<description>\n<link>   per event, blocks separated by a blank line
//   no description: that event falls back to the built-from-fields block (eventBlock)
// The real caption is always the `default_caption` of share-preview; this only feeds the mock.
const trimText = (s) => String(s ?? '').replace(/\r\n?/g, '\n').trim()
function defaultCaption(items) {
  const now = new Date('2026-12-08T12:00:00-05:00'); const origin = 'https://highenergy.app'
  const cards = items.map(cardOf).filter(Boolean)
  const several = cards.length > 1
  return cards.map(card => {
    const desc = trimText(card.description)
    const link = card.id ? `${origin}/e/${encodeURIComponent(card.id)}` : ''
    if (!desc) return eventBlock(card, { origin, now })
    if (!several) return `${desc}\n\n${link}`
    const head = [trimText(card.title).replace(/\s+/g, ' '), formatDateRange(card, now)].filter(Boolean).join(' \u00b7 ')
    return `${head}\n${desc}\n${link}`
  }).filter(Boolean).join('\n\n').trim()
}

/** POST share-preview → { default_caption, caption, caption_length, caption_issue, items, kind, accounts, used_24h, max_per_day, dry_run } */
export async function sharePreview({ items, connectionIds = [], caption = null }) {
  const body = { items, ...(connectionIds.length ? { connection_ids: connectionIds } : {}), caption }
  if (SHARE_MOCK) {
    const s = mock(); await delay(null, 350)
    const dflt = defaultCaption(items); const text = caption == null ? dflt : caption
    const picked = s.conns.filter(c => connectionIds.includes(c.id))
    return {
      default_caption: dflt, caption: text, caption_length: text.length, caption_issue: captionIssue(text, picked.map(c => c.platform)),
      items, kind: { instagram: postKind(items.length, 'instagram'), facebook_page: postKind(items.length, 'facebook_page') },
      accounts: s.conns.map(c => ({ id: c.id, platform: c.platform, username: c.username, display_name: c.display_name, can_publish: c.can_publish, needs_reconnect: c.needs_reconnect, missing_scopes: c.missing_scopes, selected: connectionIds.includes(c.id) })),
      used_24h: 3, max_per_day: SHARE_DEFAULT_PER_DAY, dry_run: s.st === 'dry-run',
    }
  }
  return http('share-preview', { body })
}

/** POST share → { request_id, replay, caption, posts: [{ id, connection_id, platform, username, kind, status, permalink, error_code?, error? }], dry_run? } */
export async function shareNow({ items, connectionIds, caption = null, idempotencyKey, allowRepeat = false }) {
  const body = { connection_ids: connectionIds, items, ...(caption != null ? { caption } : {}), idempotency_key: idempotencyKey, ...(allowRepeat ? { allow_repeat: true } : {}) }
  if (SHARE_MOCK) {
    const s = mock(); const st = s.st
    // same key → the first answer, never a second post (the contract's replay)
    if (s.keys.has(idempotencyKey)) return delay({ ...s.keys.get(idempotencyKey), replay: true }, 200)
    await delay(null, st === 'slow' ? 60000 : 2600)
    if (st === 'flaky-network' && s.tries++ === 0) throw new ShareError('network')
    if (st === 'duplicate' && !allowRepeat) throw new ShareError('duplicate_share')
    if (st === 'rate-limited') throw new ShareError('rate_limited')
    if (st === 'in-progress') throw new ShareError('share_in_progress')
    if (st === 'not-shareable') throw new ShareError('not_shareable', 'one event', { event_id: items[0]?.event_id })
    const picked = connectionIds.map(id => s.conns.find(c => c.id === id)).filter(Boolean)
    if (picked.some(c => accountState(c) !== 'ready')) throw new ShareError('needs_reconnect')
    const first = s.tries++ === 0
    const posts = picked.map((c, i) => {
      const kind = postKind(items.length, c.platform)
      const fail = st === 'all-failed' || (st === 'partial' && first && c.platform === 'facebook_page')
      const dry = st === 'dry-run'
      const lost = st === 'unknown' && c.platform === 'facebook_page'
      return { id: uuid(), connection_id: c.id, platform: c.platform, username: c.platform === 'instagram' ? c.username : c.display_name, kind, status: fail ? 'failed' : lost ? 'unknown' : 'posted',
        permalink: fail || dry || lost ? null : MOCK_LINKS[platformKey(c.platform)](i + 1), ...(fail ? { error_code: st === 'all-failed' ? (i ? 'meta_rate_limited' : 'meta_timeout') : 'meta_error', error: 'mock' } : {}) }
    })
    const out = { request_id: uuid(), replay: false, caption: caption == null ? defaultCaption(items) : caption, posts, ...(st === 'dry-run' ? { dry_run: true } : {}) }
    s.keys.set(idempotencyKey, out)
    for (const p of posts) s.shares.unshift({ id: p.id, request_id: out.request_id, owner_id: 'me', connection_id: p.connection_id, platform: p.platform, username: p.username, kind: p.kind, event_ids: items.map(i => i.event_id).filter(Boolean), flyer_keys: [], item_count: items.length, caption: out.caption, dry_run: st === 'dry-run', status: p.status, permalink: p.permalink, error_code: p.error_code || null, error: null, created_at: new Date().toISOString(), finished_at: new Date().toISOString() })
    return out
  }
  return http('share', { body })
}

/** rpc my_shares → rows, newest first (admins can pass all). */
export async function myShares({ limit = 50, before = null, all = false } = {}) {
  if (SHARE_MOCK) { await delay(null, 260); return mock().shares.filter(r => !before || r.created_at < before).slice(0, limit).map(r => ({ ...r })) }
  const d = await rpc('my_shares', { p_limit: limit, p_before: before, p_all: all })
  return Array.isArray(d) ? d : []
}

/** Title + flyer for the events on a history row (one batched lookup per page, RLS makes public events readable). */
export async function eventsByIds(ids) {
  const uniq = [...new Set((ids || []).filter(Boolean))]
  if (!uniq.length) return {}
  if (SHARE_MOCK) return Object.fromEntries(uniq.map(id => [id, evById(id)]).filter(([, e]) => e))
  const { data } = await supabase.from('events').select('id, title, event_date, flyer_url, venue').in('id', uniq)
  return Object.fromEntries((data || []).map(e => [e.id, e]))
}
export const shareMockConnections = () => (SHARE_MOCK ? mock().conns : null)

/** A flyer URL as an <img src>. Mock flyers are plain R2 URLs; real ones go through the app's flyer proxy. */
export const shareImg = (url, w) => (!url ? '' : SHARE_MOCK ? url : flyerSrc(url, { w }))

/** Full event rows for the client-only WhatsApp text (description, date/time, venue, lineup, printed tiers). Read-only. */
export async function whatsappEventsByIds(ids) {
  const uniq = [...new Set((ids || []).filter(Boolean))]
  if (!uniq.length) return {}
  if (SHARE_MOCK) return Object.fromEntries(uniq.map(id => [id, evById(id)]).filter(([, e]) => e))
  const { data, error } = await supabase.from('events').select(EVENT_SELECT).in('id', uniq)
  if (error) throw error
  return Object.fromEntries((data || []).map(e => [e.id, e]))
}
