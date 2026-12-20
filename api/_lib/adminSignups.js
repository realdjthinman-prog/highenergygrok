// Admin "Sign-ups": recent Supabase Auth users with the sign-in provider(s) they used (Google, email, phone, ...).
// Reads GET {SUPABASE_URL}/auth/v1/admin/users (GoTrue admin API) with the server-only service role key, and returns ONLY a
// safe projection: id, email, phone, name, providers, primary_provider, created_at, last_sign_in_at, confirmed.
// No tokens, password hashes, identities' raw data, or metadata blobs leave this module.

export const PER_PAGE = 200
export const MAX_USERS = 1000
// Always offered as filter pills in the admin UI, even when their count is 0.
export const BASE_PROVIDERS = ['google', 'email', 'phone', 'facebook', 'apple']

const clean = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const iso = (v) => (typeof v === 'string' && v && !Number.isNaN(Date.parse(v)) ? v : null)

export function providersOf(u) {
  const out = []
  const add = (p) => { const s = clean(p, 40).toLowerCase(); if (s && !out.includes(s)) out.push(s) }
  const am = u?.app_metadata && typeof u.app_metadata === 'object' ? u.app_metadata : {}
  if (Array.isArray(am.providers)) am.providers.forEach(add)
  if (Array.isArray(u?.identities)) u.identities.forEach((i) => add(i?.provider))
  add(am.provider)
  if (!out.length) { if (clean(u?.email)) add('email'); else if (clean(u?.phone)) add('phone') }
  return out
}

export function projectUser(u, profiles = null) {
  const meta = u?.user_metadata && typeof u.user_metadata === 'object' ? u.user_metadata : {}
  const id = clean(u?.id, 64)
  const profileName = profiles && id ? clean(profiles.get ? profiles.get(id) : profiles[id], 120) : ''
  const providers = providersOf(u)
  const am = u?.app_metadata && typeof u.app_metadata === 'object' ? u.app_metadata : {}
  const primary = clean(am.provider, 40).toLowerCase() || providers[0] || ''
  return {
    id,
    email: clean(u?.email, 254),
    phone: clean(u?.phone, 32),
    name: clean(meta.full_name, 120) || clean(meta.name, 120) || profileName,
    providers,
    primary_provider: primary,
    created_at: iso(u?.created_at),
    last_sign_in_at: iso(u?.last_sign_in_at),
    confirmed: !!(iso(u?.email_confirmed_at) || iso(u?.phone_confirmed_at) || iso(u?.confirmed_at)),
  }
}

const ts = (v) => (v ? Date.parse(v) : 0) || 0
export const sortNewestFirst = (users) => [...users].sort((a, b) => ts(b.created_at) - ts(a.created_at))

const digits = (s) => String(s || '').replace(/\D/g, '')
export function matchesQuery(u, q) {
  const t = clean(q, 100).toLowerCase()
  if (!t) return true
  if ([u.name, u.email, u.phone].some((v) => String(v || '').toLowerCase().includes(t))) return true
  const d = digits(t)
  return d.length >= 3 && digits(u.phone).includes(d)
}

export function providerCounts(users) {
  const counts = {}
  for (const p of BASE_PROVIDERS) counts[p] = 0
  for (const u of users) for (const p of u.providers) counts[p] = (counts[p] || 0) + 1
  return counts
}

// Filter (provider + search) over already-projected users. Counts are over the search-filtered set, so pills stay meaningful while searching.
export function filterSignups(users, { provider = '', q = '' } = {}) {
  const searched = users.filter((u) => matchesQuery(u, q))
  const p = clean(provider, 40).toLowerCase()
  const list = p && p !== 'all' ? searched.filter((u) => u.providers.includes(p)) : searched
  return { users: list, counts: providerCounts(searched), searched: searched.length }
}

// Page through GoTrue's admin list. Returns raw users (caller projects). Throws Error with .status on failure.
export async function fetchAuthUsers({ url, key, fetchImpl = fetch, max = MAX_USERS, perPage = PER_PAGE }) {
  const users = []
  let total = null
  let truncated = false
  for (let page = 1; users.length < max; page++) {
    const r = await fetchImpl(`${url}/auth/v1/admin/users?page=${page}&per_page=${perPage}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
    if (!r.ok) { const e = new Error(`auth admin users failed (${r.status})`); e.status = r.status; throw e }
    const j = await r.json().catch(() => null)
    const batch = Array.isArray(j?.users) ? j.users : Array.isArray(j) ? j : []
    const hdr = Number(r.headers?.get?.('x-total-count'))
    if (Number.isFinite(hdr) && hdr > 0) total = hdr
    users.push(...batch)
    if (batch.length < perPage) break
    if (users.length >= max && (total == null || total > users.length)) truncated = true
    if (page > 50) { truncated = true; break }
  }
  return { users: users.slice(0, max), total: total ?? Math.min(users.length, max), truncated: truncated || users.length > max }
}

// Optional: profile display names (service role REST read). Any failure -> no names, never an error.
export async function fetchProfileNames({ url, key, fetchImpl = fetch, ids }) {
  const map = new Map()
  const list = (ids || []).filter((x) => /^[0-9a-f-]{36}$/i.test(x))
  for (let i = 0; i < list.length; i += 150) {
    const chunk = list.slice(i, i + 150)
    try {
      const r = await fetchImpl(`${url}/rest/v1/profiles?select=user_id,display_name&user_id=in.(${chunk.join(',')})`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
      if (!r.ok) return map
      const rows = await r.json().catch(() => [])
      for (const row of Array.isArray(rows) ? rows : []) if (row?.user_id && clean(row.display_name)) map.set(row.user_id, row.display_name)
    } catch { return map }
  }
  return map
}

export async function listSignups({ url, key, fetchImpl = fetch, provider = '', q = '', withProfiles = true }) {
  const raw = await fetchAuthUsers({ url, key, fetchImpl })
  const profiles = withProfiles ? await fetchProfileNames({ url, key, fetchImpl, ids: raw.users.map((u) => u?.id) }) : null
  const all = sortNewestFirst(raw.users.map((u) => projectUser(u, profiles)).filter((u) => u.id))
  const f = filterSignups(all, { provider, q })
  return {
    total: raw.total,
    loaded: all.length,
    truncated: raw.truncated,
    provider_counts: providerCounts(all),
    matched: f.users.length,
    users: f.users,
    generated_at: new Date().toISOString(),
  }
}
