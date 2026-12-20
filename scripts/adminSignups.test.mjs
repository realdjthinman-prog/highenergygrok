// Admin Sign-ups: provider extraction, safe projection, filtering, sorting, admin auth rejection.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import handler from '../api/admin/ideas.js'
import { providersOf, projectUser, filterSignups, sortNewestFirst, providerCounts, fetchAuthUsers } from '../api/_lib/adminSignups.js'

const ADMIN = '11111111-1111-4111-8111-111111111111'
const ok = (body, headers = {}) => ({ ok: true, status: 200, headers: { get: (k) => headers[k] ?? null }, json: async () => body, text: async () => JSON.stringify(body) })
const err = (status) => ({ ok: false, status, headers: { get: () => null }, json: async () => ({}), text: async () => '' })

const U = (o) => ({ id: o.id, aud: 'authenticated', role: 'authenticated', encrypted_password: 'SECRET_HASH', confirmation_token: 'SECRET_TOKEN', recovery_token: 'SECRET_REC',
  user_metadata: {}, app_metadata: {}, identities: [], ...o })
const users = [
  U({ id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'old@example.com', created_at: '2026-12-01T10:00:00Z', email_confirmed_at: '2026-12-01T10:01:00Z', app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: { full_name: 'Old Timer' } }),
  U({ id: 'aaaaaaaa-0000-4000-8000-000000000002', email: 'sfogo3@gmail.com', created_at: '2026-12-20T20:36:00Z', last_sign_in_at: '2026-12-20T20:36:05Z', email_confirmed_at: '2026-12-20T20:36:00Z', app_metadata: { provider: 'google', providers: ['google'] }, identities: [{ provider: 'google', identity_data: { sub: 'x' } }], user_metadata: { full_name: 'Sherrie Fogo' } }),
  U({ id: 'aaaaaaaa-0000-4000-8000-000000000003', phone: '13135550100', created_at: '2026-12-10T10:00:00Z', phone_confirmed_at: '2026-12-10T10:00:00Z', app_metadata: { provider: 'phone', providers: ['phone'] } }),
  U({ id: 'aaaaaaaa-0000-4000-8000-000000000004', email: 'both@example.com', created_at: '2026-12-15T10:00:00Z', app_metadata: { provider: 'email' }, identities: [{ provider: 'email' }, { provider: 'Google' }] }),
  U({ id: 'aaaaaaaa-0000-4000-8000-000000000005', email: 'noname@example.com', created_at: '2026-12-05T10:00:00Z', app_metadata: {} }),
]

// provider extraction
assert.deepEqual(providersOf(users[1]), ['google'])
assert.deepEqual(providersOf(users[3]), ['email', 'google'], 'identities + app_metadata merged, lowercased')
assert.deepEqual(providersOf(users[4]), ['email'], 'no provider info + email -> email')
assert.deepEqual(providersOf({ phone: '1313' }), ['phone'])
assert.deepEqual(providersOf({ app_metadata: { providers: ['Facebook', 'facebook'] } }), ['facebook'])

// safe projection
const p = projectUser({ ...users[1], user_metadata: {} }, new Map([[users[1].id, 'Profile Name']]))
assert.equal(p.name, 'Profile Name', 'profile display name fallback')
assert.equal(projectUser(users[1]).name, 'Sherrie Fogo')
assert.equal(projectUser(users[2]).confirmed, true)
assert.equal(projectUser(users[2]).primary_provider, "phone")
assert.equal(projectUser(users[4]).confirmed, false)
assert.deepEqual(Object.keys(projectUser(users[1])).sort(), ['confirmed', 'created_at', 'email', 'id', 'last_sign_in_at', 'name', 'phone', 'primary_provider', 'providers'])
assert.ok(!JSON.stringify(projectUser(users[1])).includes('SECRET'))

// sorting + counts + filtering
const proj = sortNewestFirst(users.map((u) => projectUser(u)))
assert.deepEqual(proj.map((u) => u.email || u.phone), ['sfogo3@gmail.com', 'both@example.com', '13135550100', 'noname@example.com', 'old@example.com'])
assert.deepEqual(providerCounts(proj), { google: 2, email: 3, phone: 1, facebook: 0, apple: 0 })
assert.deepEqual(filterSignups(proj, { provider: 'google' }).users.map((u) => u.id), [users[1].id, users[3].id])
assert.deepEqual(filterSignups(proj, { q: 'sherrie' }).users.map((u) => u.id), [users[1].id])
assert.deepEqual(filterSignups(proj, { q: 'SFOGO' }).users.map((u) => u.id), [users[1].id])
assert.deepEqual(filterSignups(proj, { q: '(313) 555' }).users.map((u) => u.id), [users[2].id], 'phone search ignores formatting')
assert.equal(filterSignups(proj, { q: 'example.com', provider: 'google' }).counts.google, 1)

// pagination
{
  const pages = []
  const f = async (url) => { const n = Number(new URL(url).searchParams.get('page')); pages.push(n); return ok({ users: n === 1 ? users.slice(0, 3) : n === 2 ? users.slice(3) : [] }) }
  const r = await fetchAuthUsers({ url: 'https://x', key: 'k', fetchImpl: f, perPage: 3 })
  assert.equal(r.users.length, 5); assert.deepEqual(pages, [1, 2]); assert.equal(r.truncated, false)
}

// handler
function mockFetch({ admin = true, svcFail = false } = {}) {
  const calls = []
  const f = async (url, opts = {}) => {
    const u = new URL(url)
    const tok = String(opts.headers?.Authorization || '').replace('Bearer ', '')
    calls.push({ path: u.pathname, auth: tok })
    if (u.pathname === '/auth/v1/user') return tok === 'good' || tok === 'user' ? ok({ id: ADMIN }) : err(401)
    if (u.pathname === '/rest/v1/rpc/he_is_admin') return ok(admin)
    if (u.pathname === '/auth/v1/admin/users') { assert.equal(tok, 'svc', 'admin list uses the service key'); return svcFail ? err(500) : ok({ users }) }
    if (u.pathname === '/rest/v1/profiles') return ok([{ user_id: users[4].id, display_name: 'No Name Yet' }])
    return err(404)
  }
  f.calls = calls
  return f
}
async function call({ token = 'good', admin = true, method = 'GET', query = '', env = { SUPABASE_SERVICE_ROLE_KEY: 'svc' }, svcFail = false } = {}) {
  const fetch = mockFetch({ admin, svcFail })
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(s) { this.body = JSON.parse(s) } }
  const req = { method, url: '/api/admin/ideas?action=signups' + query, headers: token ? { authorization: 'Bearer ' + token } : {} }
  await handler(req, res, { fetch, env, image: async () => { throw new Error('no images') }, r2: null, now: () => 0, log: () => {} })
  return { status: res.statusCode, body: res.body, fetch, headers: res.headers }
}

let r = await call({ token: '' }); assert.equal(r.status, 401)
assert.ok(!r.fetch.calls.some((c) => c.path === '/auth/v1/admin/users'), 'signed-out callers never reach the admin list')
r = await call({ admin: false }); assert.equal(r.status, 403)
assert.ok(!r.fetch.calls.some((c) => c.path === '/auth/v1/admin/users'), 'non-admins never reach the admin list')
r = await call({ method: 'DELETE' }); assert.equal(r.status, 405)
r = await call({ env: {} }); assert.equal(r.status, 503)
r = await call({ svcFail: true }); assert.equal(r.status, 502)

r = await call()
assert.equal(r.status, 200)
assert.equal(r.headers['cache-control'], 'no-store')
assert.equal(r.body.total, 5)
assert.equal(r.body.users.length, 5)
assert.deepEqual(r.body.users.map((u) => u.id), [users[1].id, users[3].id, users[2].id, users[4].id, users[0].id], 'newest first')
assert.equal(r.body.users.find((u) => u.id === users[4].id).name, 'No Name Yet', 'profile display name used')
assert.deepEqual(r.body.provider_counts, { google: 2, email: 3, phone: 1, facebook: 0, apple: 0 })
const dump = JSON.stringify(r.body)
for (const s of ['SECRET', 'encrypted_password', 'confirmation_token', 'identity_data', 'user_metadata', 'app_metadata']) assert.ok(!dump.includes(s), 'no leak: ' + s)

r = await call({ query: '&provider=google' }); assert.deepEqual(r.body.users.map((u) => u.email), ['sfogo3@gmail.com', 'both@example.com'])
r = await call({ method: 'POST', query: '&q=old' }); assert.deepEqual(r.body.users.map((u) => u.email), ['old@example.com'])

// UI wiring
const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
assert.ok(app.includes('path="/admin/signups"'))
assert.ok(readFileSync(new URL('../src/pages/Profile.jsx', import.meta.url), 'utf8').includes('data-testid="admin-signups-link"'))

console.log('adminSignups tests passed')
