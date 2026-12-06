// Pure helpers (no React, no Supabase) for role-gated create, access requests, badges and the verified mark.
// Shaped to docs/roles-badges/CONTRACT.md (feat/role-gated-create @ b24c8fb). Match errors on error.details.

export const ROLES = ['promoter', 'venue']
export const ROLE_LABEL = { promoter: 'Promoter', venue: 'Venue' }
export const STANDARD_BADGES = ['DJ', 'Artist', 'MC', 'Singer', 'Poet', 'Dancer', 'Photographer', 'Host']
export const MAX_BADGES = 10
export const BADGE_MAX_LEN = 24
export const NOTE_MAX = 500
export const VISIBLE_CHIPS = 3
// Mirrors the server's reserved list, so a cosmetic badge can't look like an approved role or staff.
export const RESERVED_WORDS = ['admin', 'administrator', 'moderator', 'staff', 'official', 'verified', 'promoter', 'venue', 'owner', 'support', 'highenergy']

// ---- errors ------------------------------------------------------------------------------------------------
const COPY = {
  sign_in: 'Sign in first, then try again.',
  he_cannot_create: 'Posting events is open to approved promoters and venues. Request access below and we’ll take a look.',
  gate_unavailable: 'We couldn’t check your access just now. Give it a minute and try again.',
  bad_role: 'Pick Promoter or Venue.',
  bad_ig_handle: 'That Instagram handle doesn’t look right. Use @yourname or your instagram.com link.',
  note_too_long: `Keep the note under ${NOTE_MAX} characters.`,
  already_has_role: 'You already have that access. Refresh and you’re good to post.',
  request_pending: 'You already have a request waiting. We’ll review it soon.',
  not_pending: 'That request was already reviewed or withdrawn. Refresh to see the latest.',
  not_found: 'We couldn’t find that request. Refresh and try again.',
  bad_decision: 'Pick Approve or Deny.',
  bad_status: 'That list filter isn’t available.',
  not_admin: 'Admins only.',
  badge_empty: 'Type a badge first.',
  badge_too_long: `Badges can be up to ${BADGE_MAX_LEN} characters.`,
  badge_bad_chars: 'Use letters, numbers, spaces and & \' . + # / ! - only, starting with a letter or number.',
  badge_reserved: 'That word is saved for verified accounts and staff. Try another.',
  badge_blocked: 'That badge isn’t allowed. Try another.',
  badge_not_standard: 'That badge isn’t on the list. Add it as a custom badge.',
  badge_limit: `You can have up to ${MAX_BADGES} badges.`,
  bad_badges: 'Those badges couldn’t be saved. Try again.',
  follow_limit: 'You’re following the most you can right now.',
  network: 'You look offline. Check your connection and try again.',
}

// Stable code from a supabase-js error ({code, message, details}), an API JSON body ({code}) or a thrown Error.
export function errorCode(err) {
  if (!err) return ''
  if (typeof err === 'string') return err
  const d = typeof err.details === 'string' ? err.details.trim() : ''
  if (d && /^[a-z_]+$/.test(d)) return d
  if (typeof err.code === 'string' && /^[a-z][a-z_]+$/.test(err.code)) return err.code // API JSON {code:"he_cannot_create"}
  const m = String(err.message || '')
  if (/admins only/i.test(m)) return 'not_admin'
  if (/failed to fetch|networkerror|load failed/i.test(m)) return 'network'
  const known = Object.keys(COPY).find(k => m.includes(k))
  return known || ''
}

export function roleErrorText(err, fallback = 'Something went wrong. Try again.') {
  const c = errorCode(err)
  return COPY[c] || fallback
}

// ---- Instagram handle (mirror of request_role's parsing) ----------------------------------------------------
// Accepts "@Name", "name" or an instagram.com URL; returns the lowercase handle, or '' when invalid.
export function normalizeIgHandle(input) {
  let s = String(input ?? '').trim()
  if (!s) return ''
  const url = s.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([^/?#\s]+)/i)
  if (url) s = url[1]
  else if (/[/:]/.test(s)) return ''
  s = s.replace(/^@+/, '').toLowerCase()
  return /^[a-z0-9._]{1,30}$/.test(s) ? s : ''
}
export const igUrl = (handle) => `https://instagram.com/${encodeURIComponent(String(handle || '').replace(/^@/, ''))}`

// Client check before request_role; the server is the authority.
export function validateRequest({ role, ig, note }) {
  if (!ROLES.includes(role)) return 'bad_role'
  if (!normalizeIgHandle(ig)) return 'bad_ig_handle'
  if (String(note || '').length > NOTE_MAX) return 'note_too_long'
  return ''
}

// ---- gate state ---------------------------------------------------------------------------------------------
// my_access() -> which screen /create shows.
export function gateView({ user, access }) {
  if (!user) return 'signin'
  if (!access) return 'loading'
  if (access.can_create) return 'create'
  if (access.pending_request || (access.pending_requests || []).length) return 'pending'
  if (access.latest_request?.status === 'denied') return 'denied'
  return 'request'
}

// ---- badges ---------------------------------------------------------------------------------------------------
export const cleanLabel = (s) => String(s ?? '').trim().replace(/\s+/g, ' ')
const standardOf = (label) => STANDARD_BADGES.find(b => b.toLowerCase() === cleanLabel(label).toLowerCase()) || null
// Same letter mapping the server uses before checking reserved words / the blocklist.
const leet = (s) => s.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/@/g, 'a').replace(/\$/g, 's')

// '' when the label is fine as a custom badge, else the error code the server would return.
// (The profanity blocklist is server-only; badge_blocked comes back from set_my_badges.)
export function checkCustomBadge(label, existing = []) {
  const l = cleanLabel(label)
  if (!l) return 'badge_empty'
  if (l.length > BADGE_MAX_LEN) return 'badge_too_long'
  if (!/^[A-Za-z0-9][A-Za-z0-9 &'.+#/!-]*$/.test(l)) return 'badge_bad_chars'
  const words = leet(l).split(/[^a-z]+/).filter(Boolean)
  const squashed = leet(l).replace(/[^a-z]/g, '')
  if (RESERVED_WORDS.some(w => words.includes(w) || squashed === w)) return 'badge_reserved'
  if (existing.some(b => cleanLabel(b.label).toLowerCase() === l.toLowerCase())) return 'duplicate'
  if (existing.length >= MAX_BADGES) return 'badge_limit'
  return ''
}

// Badge objects for set_my_badges: standard names snap to their canonical spelling, repeats dropped, order kept.
export function normalizeBadges(list) {
  const out = []
  const seen = new Set()
  for (const b of list || []) {
    const raw = typeof b === 'string' ? b : b?.label
    const std = standardOf(raw)
    const label = std || cleanLabel(raw)
    const k = label.toLowerCase()
    if (!label || seen.has(k)) continue
    seen.add(k)
    out.push({ label, kind: std ? 'standard' : 'custom' })
  }
  return out
}

// Toggle a standard badge on/off (adds at the end). Returns { badges, error }.
export function toggleStandard(badges, label) {
  const list = normalizeBadges(badges)
  const i = list.findIndex(b => b.label.toLowerCase() === label.toLowerCase())
  if (i >= 0) return { badges: list.filter((_, j) => j !== i), error: '' }
  if (list.length >= MAX_BADGES) return { badges: list, error: 'badge_limit' }
  return { badges: [...list, { label: standardOf(label) || label, kind: 'standard' }], error: '' }
}

export function addCustom(badges, label) {
  const list = normalizeBadges(badges)
  const std = standardOf(label)
  if (std) return toggleStandard(list.filter(b => b.label !== std), std)
  const err = checkCustomBadge(label, list)
  if (err === 'duplicate') return { badges: list, error: '' }
  if (err) return { badges: list, error: err }
  return { badges: [...list, { label: cleanLabel(label), kind: 'custom' }], error: '' }
}

export function moveBadge(badges, from, to) {
  const list = [...badges]
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return list
  const [b] = list.splice(from, 1)
  list.splice(to, 0, b)
  return list
}

// Chip row: roles first (gold, verified), then badges; show `max`, then "+N".
export function chipRow(roles = [], badges = [], max = VISIBLE_CHIPS) {
  const all = [
    ...ROLES.filter(r => roles.includes(r)).map(r => ({ key: `role:${r}`, label: ROLE_LABEL[r], verified: true })),
    ...normalizeBadges(badges).map(b => ({ key: `badge:${b.label.toLowerCase()}`, label: b.label, verified: false })),
  ]
  return { shown: all.slice(0, max), more: Math.max(0, all.length - max), all }
}

// ---- verified mark (public roles) -----------------------------------------------------------------------------
export const ROLES_PAGE = 500
// badges_for_users(uuid[]) -> one row per requested id: {user_id, badges, roles}. For profile pages (already have user ids).
export function rolesByUser(rows) {
  const map = new Map()
  for (const row of rows || []) {
    const roles = (Array.isArray(row?.roles) ? row.roles : []).filter(r => ROLES.includes(r))
    if (row?.user_id && roles.length) map.set(row.user_id, roles)
  }
  return map
}
// public_roles_for_people(uuid[]) (feat/role-gated-create @ 2875d18) -> {person_id, roles, badges}. Event cards use this.
export function rolesByPerson(rows) {
  const map = new Map()
  for (const row of rows || []) {
    const roles = (Array.isArray(row?.roles) ? row.roles : []).filter(r => ROLES.includes(r))
    if (row?.person_id && roles.length) map.set(row.person_id, roles)
  }
  return map
}
// badges_for_user(uuid) -> always {badges:[{label,kind,sort}], roles:[...]}.
export function publicProfile(obj) {
  const badges = (Array.isArray(obj?.badges) ? obj.badges : []).slice().sort((a, b) => (a?.sort ?? 0) - (b?.sort ?? 0))
  const roles = (Array.isArray(obj?.roles) ? obj.roles : []).filter(r => ROLES.includes(r))
  return { badges, roles }
}

// Person ids on a page of cards, for ONE batched public_roles_for_people call (chunk past ROLES_PAGE).
export function idsOnCards(events) {
  const people = new Set()
  for (const ev of events || []) {
    for (const p of Array.isArray(ev?.performers) ? ev.performers : []) if (p && typeof p === 'object' && p.id) people.add(p.id)
    for (const p of Array.isArray(ev?.organizer_people) ? ev.organizer_people : []) if (p?.id) people.add(p.id)
  }
  return { personIds: [...people] }
}

export function chunkIds(ids, size = ROLES_PAGE) {
  const all = [...new Set((ids || []).filter(Boolean))]
  const out = []
  for (let i = 0; i < all.length; i += size) out.push(all.slice(i, i + size))
  return out
}

// "just now", "3h ago", "2d ago", else "Dec 4" (request timestamps).
export function when(iso, now = Date.now()) {
  const t = Date.parse(iso || '')
  if (!Number.isFinite(t)) return ''
  const m = Math.max(0, Math.round((now - t) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  if (d < 7) return `${d}d ago`
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Detroit' })
}
