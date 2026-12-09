import assert from 'node:assert/strict'
import handler from '../rsvp/[action].js'

const SVC = 'service-role-secret-key-xyz'
const ADMIN = 'admin-jwt', OWNER = 'owner-jwt', OTHER = 'other-jwt', MEMBER = 'member-jwt'
const ID = { [ADMIN]: '00000000-0000-4000-a000-000000000013', [OWNER]: '00000000-0000-4000-a000-000000000011', [OTHER]: '00000000-0000-4000-a000-000000000012', [MEMBER]: '00000000-0000-4000-a000-000000000014' }
const EV = 'eeeeeeee-0000-4000-8000-000000000001', EV2 = 'eeeeeeee-0000-4000-8000-000000000002'
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
// who may manage which event (he_can_manage): the admin everything, the owner only EV, the other nobody
const manages = (jwt, ev) => jwt === ADMIN || (jwt === OWNER && ev === EV)

function world(rpcs = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return ID[auth] ? Response.json({ id: ID[auth] }) : new Response('{}', { status: 401 })
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.push({ fn, body, auth, apikey: init.headers?.apikey })
      if (fn === 'he_can_manage') return Response.json(manages(auth, body.p_event_id))
      if (auth !== SVC) return Response.json({ message: 'permission denied' }, { status: 401 })   // rsvp_* is service-role only
      const h = rpcs[fn]; if (!h) return Response.json({ message: `no rpc ${fn}` }, { status: 404 })
      const out = await h(body)
      return out instanceof Response ? out : Response.json(out)
    }
    throw new Error(`unexpected fetch ${url}`)
  }
  return { fetch, calls }
}
const req = (method, action, { token, body, query = '' } = {}) => ({ method, url: `/api/rsvp/${action}${query}`, query: { action }, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body ? JSON.stringify(body) : undefined })
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } })
const logs = []
async function call(w, method, action, opts, env = { SUPABASE_SERVICE_ROLE_KEY: SVC }) { const r = res(); await handler(req(method, action, opts), r, { env, fetch: w.fetch, log: (o) => logs.push(o) }); return r }
const sqlError = (code, msg) => Response.json({ message: `${code}: ${msg}` }, { status: 400 })
const ticket = { token: TOKEN, name: 'Ada', party_size: 2, checked_in_at: null, event: { id: EV, title: 'Night', rsvp_perk: '$5 off at the door' } }

// --- reserve ---
let w = world({ rsvp_reserve: (b) => ({ token: TOKEN, name: b.p_name, party_size: b.p_party_size, event_id: b.p_event_id }) })
let r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: ' Ada ', email: 'ada@example.com', party_size: '2' } })
assert.equal(r.statusCode, 200)
assert.deepEqual(r.json(), { ok: true, token: TOKEN, name: 'Ada', party_size: 2, event_id: EV, ticket_path: `/ticket/${TOKEN}` })
assert.equal(r.headers['cache-control'], 'no-store')
assert.deepEqual(w.calls.map(c => c.fn), ['rsvp_reserve'])
assert.equal(w.calls[0].auth, SVC, 'writes use the service role key')
assert.equal(w.calls[0].body.p_name, 'Ada')
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com' } })
assert.equal(w.calls.at(-1).body.p_party_size, 1, 'party defaults to 1')

for (const [body, why] of [
  [{ event_id: 'nope', name: 'A', email: 'a@b.co' }, 'bad event id'],
  [{ event_id: EV, name: 'A', email: 'a@b.co', party_size: 11 }, 'party 11'],
  [{ event_id: EV, name: 'A', email: 'a@b.co', party_size: 0 }, 'party 0'],
  [{ event_id: EV, name: 'A', email: 'a@b.co', party_size: 1.5 }, 'party 1.5'],
  [{ event_id: EV, name: 'A', email: 'a@b.co', website: 'http://spam.test' }, 'honeypot'],
]) { const n = w.calls.length; r = await call(w, 'POST', 'reserve', { token: MEMBER, body }); assert.equal(r.statusCode, 400, why); assert.equal(w.calls.length, n, `${why}: nothing reaches the database`) }
r = await call(w, 'GET', 'reserve'); assert.equal(r.statusCode, 405)

// the database's refusals map to statuses, with its plain message
for (const [code, status] of [['validation', 400], ['not_found', 404], ['conflict', 409], ['closed', 409], ['full', 409]]) {
  w = world({ rsvp_reserve: () => sqlError(code, `msg for ${code}`) })
  r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'A', email: 'a@b.co' } })
  assert.equal(r.statusCode, status, code); assert.deepEqual(r.json(), { error: code, message: `msg for ${code}` })
}
// abuse protection: a banned account is refused (403), an event waiting for approval looks like a missing one (404)
w = world({ rsvp_reserve: () => Response.json({ message: 'This account has been banned from posting and reserving. If you think that is a mistake, contact an admin.', details: 'he_banned' }, { status: 403 }) })
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'A', email: 'a@b.co' } })
assert.equal(r.statusCode, 403); assert.equal(r.json().error, 'banned'); assert.match(r.json().message, /banned/)
w = world({ rsvp_reserve: () => Response.json({ message: 'This event is not open for reservations', details: 'event_not_public' }, { status: 400 }) })
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'A', email: 'a@b.co' } })
assert.equal(r.statusCode, 404); assert.equal(r.json().error, 'not_found')
w = world({ rsvp_reserve: () => Response.json({ message: 'relation "x" blew up with secret internals' }, { status: 500 }) })
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'A', email: 'a@b.co' } })
assert.equal(r.statusCode, 502); assert.ok(!r.body.includes('secret internals'), 'database internals are not returned')
r = await call(world(), 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'A', email: 'a@b.co' } }, {})
assert.equal(r.statusCode, 500); assert.equal(r.json().error, 'not_configured')

// --- reserve needs a signed-in account ---
w = world({ rsvp_reserve: (b) => ({ token: TOKEN, name: b.p_name, party_size: b.p_party_size, event_id: b.p_event_id }) })
for (const opts of [{}, { token: 'bad-jwt' }]) {
  r = await call(w, 'POST', 'reserve', { ...opts, body: { event_id: EV, name: 'Ada', email: 'ada@example.com' } })
  assert.equal(r.statusCode, 401, 'no / bad token'); assert.deepEqual(r.json(), { error: 'unauthorized', message: 'Sign in first' })
}
assert.ok(!w.calls.some(c => c.fn === 'rsvp_reserve'), 'an unsigned caller never reaches the database')
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com' } })
assert.equal(r.statusCode, 200)
assert.equal(w.calls.find(c => c.fn === 'rsvp_reserve').body.p_user_id, ID[MEMBER], 'the verified account id is stored, not anything from the body')
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com', user_id: ID[ADMIN] } })
assert.equal(w.calls.at(-1).body.p_user_id, ID[MEMBER], 'a user_id in the body is ignored')
w = world({ rsvp_reserve: () => sqlError('unauthorized', 'Sign in first') })
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com' } })
assert.equal(r.statusCode, 401, 'the database also refuses a missing account')

// --- my reservations ---
w = world({ rsvp_mine: (b) => [{ token: TOKEN, name: 'Ada', party_size: 2, event: { id: EV, title: 'Night' }, who: b.p_user_id }] })
r = await call(w, 'GET', 'mine'); assert.equal(r.statusCode, 401)
r = await call(w, 'GET', 'mine', { token: 'bad-jwt' }); assert.equal(r.statusCode, 401)
assert.ok(!w.calls.some(c => c.fn === 'rsvp_mine'))
r = await call(w, 'GET', 'mine', { token: MEMBER })
assert.equal(r.statusCode, 200); assert.equal(r.json().reservations.length, 1); assert.equal(r.json().reservations[0].who, ID[MEMBER], 'only the caller')
r = await call(w, 'POST', 'mine', { token: MEMBER }); assert.equal(r.statusCode, 405)
w = world({ rsvp_mine: () => null })
r = await call(w, 'GET', 'mine', { token: MEMBER }); assert.deepEqual(r.json(), { reservations: [] })

// --- ticket ---
w = world({ rsvp_ticket: (b) => (b.p_token === TOKEN ? ticket : null) })
r = await call(w, 'GET', 'ticket', { query: `?token=${TOKEN}` })
assert.equal(r.statusCode, 200); assert.equal(r.json().event.rsvp_perk, '$5 off at the door'); assert.ok(!('email' in r.json()))
r = await call(w, 'GET', 'ticket', { query: `?token=${TOKEN.toUpperCase()}` }); assert.equal(r.statusCode, 200, 'case-insensitive')
const n0 = w.calls.length
for (const q of ['', '?token=abc', `?token=${TOKEN}0`, '?token=%27%20or%201%3D1']) { r = await call(w, 'GET', 'ticket', { query: q }); assert.equal(r.statusCode, 404, q) }
assert.equal(w.calls.length, n0, 'a malformed token never reaches the database')
r = await call(w, 'GET', 'ticket', { query: `?token=${'0'.repeat(32)}` }); assert.equal(r.statusCode, 404, 'unknown token')

// --- guests: owner of that event or admin only ---
w = world({ rsvp_guests: (b) => ({ event: { id: b.p_event_id, rsvp_perk: '$5 off at the door' }, totals: { reservations: 1, guests: 2, checked_in: 0 }, guests: [] }) })
r = await call(w, 'GET', 'guests', { query: `?event_id=${EV}` }); assert.equal(r.statusCode, 401, 'anonymous')
r = await call(w, 'GET', 'guests', { token: 'bad-jwt', query: `?event_id=${EV}` }); assert.equal(r.statusCode, 401, 'bad token')
r = await call(w, 'GET', 'guests', { token: OTHER, query: `?event_id=${EV}` }); assert.equal(r.statusCode, 403, 'a stranger')
assert.ok(!w.calls.some(c => c.fn === 'rsvp_guests'), 'a refused caller never reads guests')
r = await call(w, 'GET', 'guests', { token: OWNER, query: `?event_id=${EV2}` }); assert.equal(r.statusCode, 403, 'owner of another event')
r = await call(w, 'GET', 'guests', { token: OWNER, query: `?event_id=${EV}` }); assert.equal(r.statusCode, 200)
r = await call(w, 'GET', 'guests', { token: ADMIN, query: `?event_id=${EV2}` }); assert.equal(r.statusCode, 200, 'admin')
r = await call(w, 'GET', 'guests', { token: ADMIN, query: '?event_id=zzz' }); assert.equal(r.statusCode, 400)
const check = w.calls.find(c => c.fn === 'he_can_manage')
assert.equal(check.apikey.startsWith('eyJ'), true, 'the manage check runs as the caller (anon apikey + their token)')

// --- check-in / undo ---
let state = null
w = world({
  rsvp_ticket: (b) => (b.p_token === TOKEN ? ticket : null),
  rsvp_checkin: (b) => { const was = state; state = b.p_undo ? null : (state || 'now'); return { token: b.p_token, event_id: EV, name: 'Ada', party_size: 2, rsvp_perk: '$5 off at the door', checked_in_at: state, status: b.p_undo ? 'undone' : was ? 'already_checked_in' : 'checked_in' } },
})
r = await call(w, 'POST', 'checkin', { body: { token: TOKEN } }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'checkin', { token: OTHER, body: { token: TOKEN } }); assert.equal(r.statusCode, 403)
assert.ok(!w.calls.some(c => c.fn === 'rsvp_checkin'), 'a refused caller never checks anyone in')
r = await call(w, 'POST', 'checkin', { token: OWNER, body: { token: TOKEN } })
assert.equal(r.statusCode, 200); assert.equal(r.json().status, 'checked_in'); assert.equal(r.json().rsvp_perk, '$5 off at the door'); assert.equal(r.json().event_title, 'Night')
r = await call(w, 'POST', 'checkin', { token: ADMIN, body: { token: TOKEN } }); assert.equal(r.json().status, 'already_checked_in')
r = await call(w, 'POST', 'checkin', { token: ADMIN, body: { token: TOKEN, undo: true } }); assert.equal(r.json().status, 'undone'); assert.equal(r.json().checked_in_at, null)
r = await call(w, 'POST', 'checkin', { token: ADMIN, body: { token: TOKEN, event_id: EV } }); assert.equal(r.statusCode, 200, 'matching event_id')
r = await call(w, 'POST', 'checkin', { token: ADMIN, body: { token: TOKEN, event_id: EV2 } }); assert.equal(r.statusCode, 409); assert.equal(r.json().error, 'wrong_event')
r = await call(w, 'POST', 'checkin', { token: ADMIN, body: { token: '0'.repeat(32) } }); assert.equal(r.statusCode, 404)
r = await call(w, 'POST', 'checkin', { token: ADMIN, body: { token: 'short' } }); assert.equal(r.statusCode, 404)
r = await call(w, 'GET', 'checkin', { token: ADMIN }); assert.equal(r.statusCode, 405)

// --- unknown action; no secret in any response or log ---
r = await call(w, 'GET', 'nope'); assert.equal(r.statusCode, 404)
r = await call(w, 'GET', 'constructor'); assert.equal(r.statusCode, 404)
assert.ok(!JSON.stringify(logs).includes(SVC))

console.log('rsvp api tests passed')

// --- Pay Now / Pay Later ---
w = world({ rsvp_reserve: (b) => ({ token: TOKEN, name: b.p_name, party_size: b.p_party_size, event_id: b.p_event_id, ...(b.p_pay_pref ? { pay_pref: b.p_pay_pref } : {}) }) })
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com', pay_pref: 'now' } })
assert.equal(r.statusCode, 200); assert.equal(r.json().pay_pref, 'now'); assert.equal(w.calls.at(-1).body.p_pay_pref, 'now')
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com', pay_pref: 'Later' } })
assert.equal(w.calls.at(-1).body.p_pay_pref, 'later', 'case-insensitive')
r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com' } })
assert.equal(r.statusCode, 200); assert.equal(r.json().pay_pref, undefined); assert.ok(!('p_pay_pref' in w.calls.at(-1).body), 'no choice: the old 5-argument call')
{ const n = w.calls.length; r = await call(w, 'POST', 'reserve', { token: MEMBER, body: { event_id: EV, name: 'Ada', email: 'ada@example.com', pay_pref: 'card' } })
  assert.equal(r.statusCode, 400); assert.equal(w.calls.length, n, 'bad choice never reaches the database') }

w = world({ rsvp_set_pay_pref: (b) => ({ token: b.p_token, pay_pref: b.p_pay_pref }) })
r = await call(w, 'POST', 'paypref', { body: { token: TOKEN, pay_pref: 'later' } }); assert.equal(r.statusCode, 401)
r = await call(w, 'POST', 'paypref', { token: MEMBER, body: { token: TOKEN, pay_pref: 'later' } })
assert.equal(r.statusCode, 200); assert.deepEqual(r.json(), { ok: true, token: TOKEN, pay_pref: 'later' })
assert.deepEqual(w.calls.at(-1), { fn: 'rsvp_set_pay_pref', body: { p_token: TOKEN, p_user_id: ID[MEMBER], p_pay_pref: 'later' }, auth: SVC, apikey: SVC })
r = await call(w, 'POST', 'paypref', { token: MEMBER, body: { token: TOKEN, pay_pref: '' } }); assert.equal(r.statusCode, 400)
r = await call(w, 'POST', 'paypref', { token: MEMBER, body: { token: 'short', pay_pref: 'now' } }); assert.equal(r.statusCode, 404)
r = await call(w, 'GET', 'paypref', { token: MEMBER }); assert.equal(r.statusCode, 405)
w = world({ rsvp_set_pay_pref: () => sqlError('not_found', 'Reservation not found') })
r = await call(w, 'POST', 'paypref', { token: MEMBER, body: { token: TOKEN, pay_pref: 'now' } }); assert.equal(r.statusCode, 404)
console.log('rsvp pay pref api tests passed')
