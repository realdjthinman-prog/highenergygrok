// The ONE module the roles / access / badges screens talk to. Shaped to docs/roles-badges/CONTRACT.md
// (feat/role-gated-create @ 2875d18). Until those migrations are live, each RPC falls back to an in-memory MOCK:
// the fallback only triggers on "not deployed" (PostgREST PGRST202 / 42883 / 404). Real errors are thrown as RoleError
// with the stable code from error.details (see roles.js errorCode / roleErrorText).
// ?rolesMock=1 forces mock mode for every call, with a state picker (signed-out, no-access, pending, denied, promoter,
// admin) in the corner. Nothing in mock mode reaches the database.
import { supabase } from './supabase'
import { errorCode, normalizeIgHandle, normalizeBadges, STANDARD_BADGES, rolesByPerson, publicProfile, idsOnCards, chunkIds, ROLES_PAGE } from './roles'

export class RoleError extends Error {
  constructor(code, message) { super(message || code); this.code = code; this.details = code }
}

const search = typeof window !== 'undefined' ? window.location.search : ''
export const FORCE_MOCK = /[?&]rolesMock=1\b/.test(search)
export const MOCK_STATES = ['signed-out', 'no-access', 'pending', 'denied', 'promoter', 'admin']
export function mockState() {
  const m = search.match(/[?&]rolesState=([a-z-]+)/)
  if (m && MOCK_STATES.includes(m[1])) return m[1]
  try { const s = sessionStorage.getItem('he-roles-mock'); if (MOCK_STATES.includes(s)) return s } catch { /* private mode */ }
  return 'no-access'
}
export function setMockState(s) {
  try { sessionStorage.setItem('he-roles-mock', s) } catch { /* private mode */ }
  const u = new URL(window.location.href)
  u.searchParams.set('rolesMock', '1'); u.searchParams.set('rolesState', s)
  window.location.assign(u.toString())
}
export const MOCK_USER = { id: '00000000-0000-4000-8000-00000000a11c', email: 'you@example.com', user_metadata: { name: 'Preview user' } }

const notDeployed = new Set()
let usedMock = false
/** true once any call answered from the mock (forced, or an RPC that isn't deployed yet). */
export const isMockMode = () => FORCE_MOCK || usedMock

const isMissing = (error) => error && (error.code === 'PGRST202' || error.code === '42883' || error.status === 404 || /could not find the function/i.test(error.message || ''))

async function rpc(name, args, mock) {
  if (FORCE_MOCK || notDeployed.has(name)) { usedMock = true; return mock() }
  let res
  try { res = await supabase.rpc(name, args) } catch (e) { throw new RoleError('network', e?.message) }
  const { data, error } = res
  if (error) {
    if (isMissing(error)) { notDeployed.add(name); usedMock = true; return mock() }
    throw new RoleError(errorCode(error) || 'error', error.message)
  }
  return data
}
// RPCs return jsonb objects or table rows; normalise "one row" answers.
const one = (d) => (Array.isArray(d) ? d[0] ?? null : d)

// ---- mock store --------------------------------------------------------------------------------------------
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString()
const uuid = () => (globalThis.crypto?.randomUUID?.() || `m-${Math.random().toString(16).slice(2)}-${Date.now()}`)
function seed() {
  const st = FORCE_MOCK ? mockState() : 'no-access'
  const roles = st === 'promoter' ? ['promoter'] : []
  const mine = []
  if (st === 'pending') mine.push({ id: uuid(), role: 'promoter', ig_handle: 'highenergysound', note: 'We throw the Sunday day party at Spot Lite.', status: 'pending', created_at: ago(20), reviewed_at: null, review_note: null })
  if (st === 'denied') mine.push({ id: uuid(), role: 'venue', ig_handle: 'thelounge313', note: '', status: 'denied', created_at: ago(80), reviewed_at: ago(50), review_note: 'Couldn’t match the IG account to the venue. Send the venue’s own page.' })
  const reqs = [
    { id: uuid(), user_id: uuid(), email: 'kayla@soundsystem.co', name: 'Kayla Brooks', role: 'promoter', ig_handle: 'kaylabrooksevents', note: 'I run Soul Sundays at Spot Lite, monthly since 2022. Flyers are on my IG.', status: 'pending', created_at: ago(30), current_roles: [], events_posted: 3, earlier_requests: 0 },
    { id: uuid(), user_id: uuid(), email: 'bookings@thelasttrumpet.com', name: null, role: 'venue', ig_handle: 'lasttrumpetdetroit', note: 'Venue manager. We host 4–5 nights a week.', status: 'pending', created_at: ago(14), current_roles: [], events_posted: 0, earlier_requests: 1 },
    { id: uuid(), user_id: uuid(), email: 'dre@highvibes.net', name: 'DJ Dre Vibes', role: 'promoter', ig_handle: 'drevibes', note: '', status: 'pending', created_at: ago(3), current_roles: ['venue'], events_posted: 12, earlier_requests: 0 },
    { id: uuid(), user_id: uuid(), email: 'marcus@detroitcarnival.org', name: 'Marcus Joseph', role: 'promoter', ig_handle: 'detroitcarnival', note: 'Carnival band leader and fete organiser.', status: 'approved', created_at: ago(200), reviewed_at: ago(190), reviewer_email: 'admin@highenergy.app', review_note: 'Known organiser.', current_roles: ['promoter'], events_posted: 21, earlier_requests: 0 },
    { id: uuid(), user_id: uuid(), email: 'info@cliffbells.com', name: 'Cliff Bell’s', role: 'venue', ig_handle: 'cliffbells', note: '', status: 'approved', created_at: ago(400), reviewed_at: ago(380), reviewer_email: 'admin@highenergy.app', review_note: null, current_roles: ['venue'], events_posted: 8, earlier_requests: 0 },
    { id: uuid(), user_id: uuid(), email: 'promo@example.net', name: null, role: 'promoter', ig_handle: 'ticketsnow', note: 'We sell tickets for all events', status: 'denied', created_at: ago(120), reviewed_at: ago(110), reviewer_email: 'admin@highenergy.app', review_note: 'Reseller, not an organiser.', current_roles: [], events_posted: 0, earlier_requests: 2 },
  ]
  // user profiles phase 2 screenshots (?profilesMock=1): two venue claims for the Venues tab
  if (/[?&]profilesMock=1\b/.test(search)) reqs.push(
    { id: uuid(), user_id: uuid(), email: 'gm@spotlounge.com', name: 'Tasha Reid', role: 'venue', ig_handle: 'spotlounge', note: 'General manager since 2021.', status: 'pending', created_at: ago(5), current_roles: [], events_posted: 0, earlier_requests: 0, venue_id: 'v-1', venue_name: 'Spot Lounge', venue_address: '100 Woodward Ave, Detroit', venue_managers: 1, new_venue: null },
    { id: uuid(), user_id: uuid(), email: 'owner@thevault313.com', name: 'Andre Mensah', role: 'venue', ig_handle: 'thevault313', note: '', status: 'pending', created_at: ago(9), current_roles: [], events_posted: 0, earlier_requests: 0, venue_id: null, venue_name: null, venue_address: null, venue_managers: null, new_venue: { name: 'The Vault', address: '1500 Michigan Ave', city: 'Detroit', state: 'MI', zip: '48216', phone: null, website: 'https://thevault313.com', instagram: 'thevault313', bio: null } })
  const badges = st === 'signed-out' ? [] : [{ label: 'DJ', kind: 'standard' }, { label: 'Selector', kind: 'custom' }, { label: 'Host', kind: 'standard' }]
  return { st, roles, mine, reqs, badges }
}
let M = null
const mock = () => (M ||= seed())
const pub = (r) => ({ id: r.id, role: r.role, ig_handle: r.ig_handle, note: r.note || null, status: r.status, created_at: r.created_at, reviewed_at: r.reviewed_at || null, review_note: r.review_note || null })
function mockAccess() {
  const m = mock()
  const admin = m.st === 'admin'
  const pending = m.mine.filter(r => r.status === 'pending')
  return { can_create: admin || m.roles.length > 0, is_admin: admin, roles: [...m.roles], pending_request: pending[0] ? pub(pending[0]) : null, pending_requests: pending.map(pub), latest_request: m.mine[0] ? pub(m.mine[0]) : null }
}
const delay = (v, ms = 250) => new Promise(r => setTimeout(() => r(v), ms))

// ---- access -------------------------------------------------------------------------------------------------
/** my_access() -> {can_create, is_admin, roles[], pending_request|null, pending_requests[], latest_request|null}.
 *  Before the migration is live (and not forced to mock): null, so the app keeps its old rule (admins only). */
export async function myAccess() {
  if (!FORCE_MOCK && notDeployed.has('my_access')) return null
  if (FORCE_MOCK) return delay(mockAccess(), 120)
  const { data, error } = await supabase.rpc('my_access')
  if (error) {
    if (isMissing(error)) { notDeployed.add('my_access'); return null }
    throw new RoleError(errorCode(error) || 'gate_unavailable', error.message)
  }
  return data
}

export const requestRole = (role, ig, note) => rpc('request_role', { p_role: role, p_ig_handle: ig, p_note: note || null }, () => {
  const m = mock()
  const handle = normalizeIgHandle(ig)
  if (!handle) throw new RoleError('bad_ig_handle')
  if (m.roles.includes(role)) throw new RoleError('already_has_role')
  if (m.mine.some(r => r.role === role && r.status === 'pending')) throw new RoleError('request_pending')
  const r = { id: uuid(), role, ig_handle: handle, note: note || null, status: 'pending', created_at: new Date().toISOString(), reviewed_at: null, review_note: null }
  m.mine.unshift(r)
  return delay(pub(r), 500)
}).then(one)

export const cancelRoleRequest = (id) => rpc('cancel_role_request', { p_request_id: id }, () => {
  const r = mock().mine.find(x => x.id === id && x.status === 'pending')
  if (!r) throw new RoleError('not_pending')
  r.status = 'cancelled'
  return delay(pub(r))
}).then(one)

// ---- admin --------------------------------------------------------------------------------------------------
export const listRoleRequests = (status = 'pending', limit = 100, offset = 0) => rpc('admin_list_role_requests', { p_status: status, p_limit: limit, p_offset: offset }, () => {
  const m = mock()
  if (m.st !== 'admin' && FORCE_MOCK) throw new RoleError('not_admin')
  const rows = m.reqs.filter(r => status === 'all' || r.status === status)
  rows.sort((a, b) => (status === 'pending' ? 1 : -1) * (Date.parse(a.created_at) - Date.parse(b.created_at)))
  return delay(rows.slice(offset, offset + limit).map(r => ({ ...r, current_roles: [...r.current_roles] })))
}).then(d => d || [])

export const reviewRoleRequest = (id, decision, note) => rpc('admin_review_role_request', { p_request_id: id, p_decision: decision, p_review_note: note || null }, () => {
  const r = mock().reqs.find(x => x.id === id)
  if (!r) throw new RoleError('not_found')
  if (r.status !== 'pending') throw new RoleError('not_pending')
  r.status = decision; r.reviewed_at = new Date().toISOString(); r.review_note = note || null; r.reviewer_email = 'you@example.com'
  const granted = decision === 'approved' && !r.current_roles.includes(r.role)
  if (decision === 'approved' && granted) r.current_roles.push(r.role)
  return delay({ request: pub(r), user_id: r.user_id, granted, roles: [...r.current_roles] })
}).then(one)

export const setUserRole = (userId, role, grant, reason) => rpc('admin_set_user_role', { p_user_id: userId, p_role: role, p_grant: grant, p_reason: reason || null }, () => {
  const rows = mock().reqs.filter(x => x.user_id === userId)
  if (!rows.length) throw new RoleError('not_found')
  const had = rows[0].current_roles.includes(role)
  for (const r of rows) {
    r.current_roles = grant ? [...new Set([...r.current_roles, role])] : r.current_roles.filter(x => x !== role)
    if (grant && r.role === role && r.status === 'pending') { r.status = 'approved'; r.reviewed_at = new Date().toISOString(); r.review_note = reason || null }
  }
  return delay({ user_id: userId, role, granted: grant, changed: had !== grant, roles: [...rows[0].current_roles] })
}).then(one)

// ---- badges -------------------------------------------------------------------------------------------------
export const standardBadges = () => rpc('he_badge_standard', {}, () => [...STANDARD_BADGES]).then(d => (Array.isArray(d) && d.length ? d : [...STANDARD_BADGES]))
export const myBadges = () => rpc('my_badges', {}, () => delay(mock().badges.map((b, i) => ({ id: `${i}`, ...b, sort: i })), 100)).then(d => d || [])
/** set_my_badges: replaces ALL badges, in order; all-or-nothing on the server. */
export const setMyBadges = (list) => {
  const clean = normalizeBadges(list)
  return rpc('set_my_badges', { p_badges: clean }, () => {
    if (clean.length > 10) throw new RoleError('badge_limit')
    if (clean.some(b => /\b(ass|shit|fuck)\b/i.test(b.label))) throw new RoleError('badge_blocked')
    mock().badges = clean
    return delay(clean.map((b, i) => ({ id: `${i}`, ...b, sort: i })))
  }).then(d => d || [])
}

// ---- verified mark ------------------------------------------------------------------------------------------
/** badges_for_user(uuid) -> {badges, roles} (a public profile; roles drive the verified mark). */
export const badgesForUser = (userId) => rpc('badges_for_user', { p_user_id: userId }, () => ({ badges: [], roles: [] })).then(publicProfile)

// One batched public_roles_for_people call per page of cards (never per card; chunk past 500).
// Returns { people: Set(person_id) } of verified promoters / venues. Mock mode keys off the same person ids.
const MOCK_VERIFIED_NAMES = /high energy|sound\b|productions/i
export async function verifiedForCards(events) {
  const { personIds } = idsOnCards(events)
  const out = { people: new Set() }
  if (FORCE_MOCK) {
    for (const ev of events || []) {
      const ppl = [...(ev.organizer_people || []), ...(Array.isArray(ev.performers) ? ev.performers : [])]
      for (const p of ppl) if (p?.id && MOCK_VERIFIED_NAMES.test(p.name || '')) out.people.add(p.id)
    }
    return out
  }
  const chunks = chunkIds(personIds, ROLES_PAGE)
  if (!chunks.length || notDeployed.has('public_roles_for_people')) return out
  try {
    for (const ids of chunks) {
      const { data, error } = await supabase.rpc('public_roles_for_people', { p_person_ids: ids })
      if (error) { if (isMissing(error)) notDeployed.add('public_roles_for_people'); return out }
      for (const id of rolesByPerson(data || []).keys()) out.people.add(id)
    }
  } catch { /* no mark is the safe default */ }
  return out
}
