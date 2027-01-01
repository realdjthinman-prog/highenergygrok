// Door links (api/_lib/doorLinks.js + the door branch of ticketActions.js). No network: Supabase, Resend and Stripe are faked. The SQL rules
// (codes, lockout, expiry, the staff list) are tested on Postgres by supabase/tests/run_door_links.sh.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import handler, { actionNames } from '../rsvp/[action].js'
import { maskEmail, doorCookie, readCookie, staffScan, staffGuests, deviceLabel, codeHash, newDoorToken, newSessionKey, newDoorCode, DOOR_ACTIONS, cleanName } from './doorLinks.js'
import { resetLimits } from './rateLimit.js'

const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex')
const SVC = 'service-role-secret-key-xyz'
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'whsec_test_' + 'y'.repeat(24), RESEND_API_KEY: 're_test_fake' }
const ADMIN = 'admin-jwt', MEMBER = 'member-jwt'
const ID = { [ADMIN]: '00000000-0000-4000-a000-0000000000ad', [MEMBER]: '00000000-0000-4000-a000-000000000001' }
const EV = 'eeeeeeee-0000-4000-8000-000000000001', EV2 = 'eeeeeeee-0000-4000-8000-000000000002'
const S1 = '11111111-0000-4000-8000-000000000001', SCAN = '22222222-0000-4000-8000-000000000001'
const SESSION = '33333333-0000-4000-8000-000000000001', DLINK = '44444444-0000-4000-8000-000000000001'
const KEY = 'k'.repeat(43), TOKEN = 'T'.repeat(22)
const NOW = Date.UTC(2026, 11, 13, 3, 0, 10)
const COOKIE = 'other=1; he_door=' + KEY

// ── units ──
assert.equal(maskEmail('jo.smith@gmail.com'), 'j…@g…')
assert.equal(maskEmail('x'), 'x…@?…')
assert.equal(cleanName('  Jo <b>  Doe\n'), 'Jo b Doe')
assert.equal(cleanName('x'.repeat(60)).length, 40)
assert.match(doorCookie(KEY, 3600), /^he_door=k{43}; Path=\/api\/rsvp; Max-Age=3600; HttpOnly; Secure; SameSite=Strict$/)
assert.equal(readCookie({ headers: { cookie: COOKIE } }, 'he_door'), KEY)
assert.equal(readCookie({ headers: {} }, 'he_door'), '')
assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), 'iPhone · Safari')
assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'), 'Android · Chrome')
assert.match(newDoorToken(), /^[A-Za-z0-9_-]{22}$/); assert.match(newSessionKey(), /^[A-Za-z0-9_-]{43}$/); assert.match(newDoorCode(), /^\d{6}$/)
assert.equal(codeHash('abc', '123456'), sha('abc:123456'))
const codes = new Set(Array.from({ length: 200 }, newDoorCode)); assert.ok(codes.size > 190, 'codes are random')

const fullScan = {
  scan_id: SCAN, result: 'admit', tone: 'green', title: 'Checked in', subtitle: 'Entry #1',
  seat: { seat_id: S1, view_id: 'VIEWIDVIEWIDVIEWIDVIEW', seat_label: '1 of 2', status: 'paid', paid_via: 'stripe', tier: { id: 'ga', name: 'GA' } },
  holder_short: 'Ada L.', holder_photo_url: 'https://x/p.jpg', deal: { kind: 'paid', line: 'Paid $15.00', detail: 'GA $20.00', owes_cents: 0 },
  entry: { state: 'in', entries: 1, first_at: null, last_at: null, minutes_since_last: null }, actions: ['next'],
  counts: { in: 40, paid: 120, reserved: 9, reentries: 3 }, context: { id: EV, kind: 'event', title: 'Best Night' }, legacy_seats: null,
  event: { id: EV2, kind: 'event', title: 'Other', event_date: '2026-12-20', flyer_url: 'https://x/f.jpg' }, offline: false, manual: false,
}
let x = staffScan(fullScan, false)
assert.equal(x.counts, null); assert.equal(x.seat.view_id, undefined); assert.equal(x.seat.paid_via, undefined); assert.equal(x.holder_photo_url, null)
assert.equal(x.deal.line, 'Paid'); assert.equal(x.deal.detail, 'GA'); assert.equal(x.deal.owes_cents, null)
assert.equal(x.event.flyer_url, null); assert.equal(x.event.id, undefined)
assert.doesNotMatch(JSON.stringify(x), /\$|VIEWID|"in":40|stripe/)
x = staffScan({ ...fullScan, result: 'not_paid', seat: { ...fullScan.seat, status: 'reserved' }, deal: { kind: 'reserved_owes', line: 'Owes $20.00', detail: '$5.00 off applied · GA $20.00', owes_cents: 2000 }, actions: ['collect', 'recheck'] }, false)
assert.deepEqual(x.actions, ['recheck']); assert.equal(x.deal.line, 'Not paid yet'); assert.equal(x.deal.owes_cents, null); assert.doesNotMatch(JSON.stringify(x), /\$/)
x = staffScan({ ...fullScan, result: 'not_paid', deal: { kind: 'reserved_owes', line: 'Owes $20.00', detail: '$5.00 off applied · GA $20.00', owes_cents: 2000 }, actions: ['collect', 'recheck'] }, true)
assert.deepEqual(x.actions, ['collect', 'recheck']); assert.equal(x.deal.line, 'Owes $20.00'); assert.equal(x.deal.owes_cents, 2000); assert.equal(x.deal.detail, 'GA', 'no discount / price detail')

const leaky = { event: { id: EV, title: 'Best Night', event_date: '2026-12-13', event_tz: 'America/Detroit', owner_email: 'boss@example.com' },
  counts: { paid: 120 }, by_tier: [{ name: 'GA', paid_cents: 999 }], totals: { gross: 1 },
  guests: [{ seat_id: S1, view_id: 'VIEWIDVIEWIDVIEWIDVIEW', name: 'Ada Lovelace', holder_short: 'Ada L.', email: 'ada@example.com', tier_name: 'GA', seat_label: '1 of 1',
    status: 'reserved', paid_via: null, price_cents: 2000, paid_cents: 0, discount_cents: 0, owes_cents: 2000, token: 'f'.repeat(32), party_size: 2, pay_status: 'reserved',
    entry: { state: 'never', entries: 0, last_at: null } }] }
let g = staffGuests(leaky, false)
assert.doesNotMatch(JSON.stringify(g), /example\.com|Lovelace|VIEWID|price_cents|paid_cents|discount_cents|owes_cents|ffff|party_size|pay_status|gross|999/)
assert.equal(g.guests[0].name, 'Ada L.'); assert.equal(g.counts, null); assert.deepEqual(g.by_tier, [])
g = staffGuests(leaky, true); assert.equal(g.guests[0].owes_cents, 2000); assert.doesNotMatch(JSON.stringify(g), /example\.com|Lovelace|price_cents|paid_cents/)

// ── the handler with a fake Supabase / Resend ──
function world(rpcs = {}, { managers = [ADMIN], session = { allow_collect: false } } = {}) {
  const calls = [], mails = []
  const sess = () => (session ? { session_id: SESSION, link_id: DLINK, ctx_kind: 'event', ctx_id: EV, allow_collect: !!session.allow_collect, staff_name: 'Jo', expires_at: '2026-12-14T15:00:00Z',
    ctx: { kind: 'event', id: EV, title: 'Best Night', event_date: '2026-12-13' } } : null)
  const base = {
    door_session_check: (b) => (b.p_session_hash === sha(KEY) ? sess() : null),
    tkt_scan_ctx: () => ({ ctx_kind: 'event', ctx_id: EV }),
    tkt_scan_lookup: () => ({ seat_id: S1, qr_secret_hex: 'ab'.repeat(32) }),
    tkt_scan_apply: () => ({ scan_id: SCAN, result: 'admit', seat: { seat_id: S1, view_id: 'VIEWIDVIEWIDVIEWIDVIEW', seat_label: '1 of 1', status: 'paid', paid_via: 'stripe', price_cents: 2000, paid_cents: 2000, tier: { id: 'ga', name: 'GA' } },
      holder_short: 'Ada L.', entry: { state: 'in', entries: 1 }, counts: { in: 1, paid: 50, reserved: 2, reentries: 0 }, context: { id: EV, kind: 'event', title: 'Best Night' } }),
    tkt_admit_manual: () => ({ scan_id: SCAN, result: 'admit', offline: true, admitted_at: '2026-12-13T03:00:00Z', seat: { seat_id: S1, status: 'reserved', price_cents: 2000, paid_cents: 0, owes_cents: 2000, tier: { name: 'GA' } }, holder_short: 'Ada L.', entry: { state: 'in', entries: 1 }, counts: { in: 2 } }),
    tkt_collect: () => ({ scan_id: SCAN, result: 'admit_collected', seat: { seat_id: S1, status: 'paid', paid_via: 'in_person', price_cents: 2000, paid_cents: 2000, tier: { name: 'GA' } }, holder_short: 'Ada L.', entry: { state: 'in', entries: 1 }, counts: { in: 3 } }),
    tkt_undo: () => ({ ok: true, seat_id: S1, entry: { state: 'never', entries: 0 } }),
    tkt_refuse: (b) => ({ ok: true, scan_id: b.p_scan_id, result: 'refused' }),
    tkt_guests: () => leaky,
    tkt_guests_staff: () => leaky,     // even a leaky answer is re-whitelisted
    door_can_undo: () => false,
  }
  const all = { ...base, ...rpcs }
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    if (u.host === 'api.resend.com') { mails.push(JSON.parse(init.body)); return Response.json({ id: 'em_1' }) }
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return ID[auth] ? Response.json({ id: ID[auth] }) : new Response('{}', { status: 401 })
    if (u.pathname === '/rest/v1/events') return Response.json([{ ticket_pricing_tiers: [] }])
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.push({ fn, body, auth })
      if (fn === 'he_is_admin') return Response.json(auth === ADMIN)
      if (fn === 'he_can_manage') return Response.json(managers.includes(auth))
      if (auth !== SVC) return Response.json({ message: 'permission denied' }, { status: 401 })
      const h = all[fn]; if (!h) return Response.json({ message: 'no rpc ' + fn }, { status: 404 })
      const out = await h(body)
      return out instanceof Response ? out : Response.json(out)
    }
    if (u.pathname.startsWith('/rest/v1/')) return Response.json([])
    throw new Error('unexpected fetch ' + url)
  }
  return { fetch, calls, mails, did: (fn) => calls.filter((c) => c.fn === fn) }
}
const stripe = { webhooks: { constructEvent: () => { throw new Error('bad sig') } }, checkout: { sessions: { create: async () => ({ id: 'cs', url: 'https://x' }), retrieve: async (id) => ({ id, status: 'expired' }), expire: async () => ({}) } },
  paymentIntents: { retrieve: async (id) => ({ id }) }, refunds: { create: async () => ({ id: 're', status: 'succeeded' }) } }
const mkReq = (method, action, { token, body, query = '', headers = {} } = {}) => ({ method, url: '/api/rsvp/' + action + query, query: { action },
  headers: { host: 'highenergygrok.vercel.app', 'x-forwarded-for': '203.0.113.9', ...headers, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined })
const mkRes = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body || 'null') } })
async function call(w, method, action, opts = {}, env = ENV) { const r = mkRes(); await handler(mkReq(method, action, opts), r, { env, fetch: w.fetch, log: () => {}, stripe, now: () => NOW }); return r }
const DOOR = { cookie: COOKIE, 'x-door': '1' }
const PRIVATE = /example\.com|Lovelace|VIEWID|price_cents|paid_cents|discount_cents|"counts":\{|\$\d|stripe|ffffffff/

// scan: the door phone is the scanner, and sees the stripped answer
let w = world()
let r = await call(w, 'POST', 'scan', { headers: DOOR, body: { event_id: EV, qr: 'https://highenergy.app/t/VIEWIDVIEWIDVIEWIDVIEW' } })
assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('tkt_scan_apply')[0].body.p_scanner, SESSION)
assert.equal(r.json().staff, true); assert.equal(r.json().counts, null); assert.doesNotMatch(r.body, PRIVATE)
assert.equal(w.did('he_can_manage').length, 0, 'no account check for a door phone')
// the owner's own scan is unchanged (counts, view id)
r = await call(w, 'POST', 'scan', { token: ADMIN, body: { event_id: EV, qr: 'https://highenergy.app/t/VIEWIDVIEWIDVIEWIDVIEW' } })
assert.equal(r.statusCode, 200); assert.equal(r.json().counts.paid, 50); assert.equal(r.json().seat.view_id, 'VIEWIDVIEWIDVIEWIDVIEW')
// another event: refused as not staff
r = await call(world(), 'POST', 'scan', { headers: DOOR, body: { event_id: EV2, qr: 'x' } })
assert.equal(r.statusCode, 403); assert.equal(r.json().result, 'not_staff')
// the cookie without the header does nothing (no account) ...
r = await call(world(), 'POST', 'scan', { headers: { cookie: COOKIE }, body: { event_id: EV, qr: 'x' } }); assert.equal(r.statusCode, 401)
// ... and with the header ONLY the door session counts, even beside a manager's bearer
r = await call(world(), 'POST', 'scan', { token: ADMIN, headers: { 'x-door': '1' }, body: { event_id: EV, qr: 'x' } })
assert.equal(r.statusCode, 401); assert.equal(r.json().error, 'door_signed_out'); assert.equal(r.json().door, 'signed_out')
// revoked / expired: signed out (the phone then wipes its offline list)
r = await call(world({}, { session: null }), 'POST', 'scan', { headers: DOOR, body: { event_id: EV, qr: 'x' } })
assert.equal(r.statusCode, 401); assert.equal(r.json().error, 'door_signed_out')
// before the SQL is applied: signed out, not a 502
r = await call(world({ door_session_check: () => new Response('{"message":"x"}', { status: 404 }) }), 'GET', 'door-session', { headers: DOOR })
assert.equal(r.statusCode, 401)

// admit (offline, from the staff list), refuse
w = world()
r = await call(w, 'POST', 'admit', { headers: DOOR, body: { seat_id: S1, offline: true, at: NOW } })
assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('tkt_admit_manual')[0].body.p_scanner, SESSION); assert.doesNotMatch(r.body, PRIVATE); assert.equal(r.json().deal.line, 'Not paid yet')
r = await call(w, 'POST', 'refuse', { headers: DOOR, body: { scan_id: SCAN } }); assert.equal(r.statusCode, 200)
// collect: only when the host turned payment on
w = world()
r = await call(w, 'POST', 'collect', { headers: DOOR, body: { seat_id: S1 } }); assert.equal(r.statusCode, 403); assert.equal(w.did('tkt_collect').length, 0)
w = world({}, { session: { allow_collect: true } })
r = await call(w, 'POST', 'collect', { headers: DOOR, body: { seat_id: S1 } }); assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('tkt_collect')[0].body.p_scanner, SESSION)
assert.doesNotMatch(r.body, /"counts":\{|paid_cents|price_cents/)
// undo: only its own check-in within 10 minutes (the database says)
w = world()
r = await call(w, 'POST', 'undo', { headers: DOOR, body: { seat_id: S1 } }); assert.equal(r.statusCode, 403); assert.equal(w.did('tkt_undo').length, 0)
assert.equal(w.did('door_can_undo')[0].body.p_session_id, SESSION)
w = world({ door_can_undo: () => true })
r = await call(w, 'POST', 'undo', { headers: DOOR, body: { seat_id: S1 } }); assert.equal(r.statusCode, 200); assert.equal(w.did('tkt_undo')[0].body.p_scanner, SESSION)
// the owner's undo never asks door_can_undo
w = world(); r = await call(w, 'POST', 'undo', { token: ADMIN, body: { seat_id: S1 } }); assert.equal(r.statusCode, 200); assert.equal(w.did('door_can_undo').length, 0)

// the guest list: the staff function, stripped again
w = world()
r = await call(w, 'GET', 'guests', { headers: DOOR, query: '?event_id=' + EV })
assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('tkt_guests').length, 0); assert.equal(w.did('tkt_guests_staff')[0].body.p_allow_collect, false)
assert.doesNotMatch(r.body, PRIVATE); assert.doesNotMatch(r.body, /owes_cents|totals/); assert.equal(r.json().guests[0].name, 'Ada L.')
r = await call(w, 'GET', 'guests', { headers: DOOR, query: '?event_id=' + EV2 }); assert.equal(r.statusCode, 403)
w = world({}, { session: { allow_collect: true } })
r = await call(w, 'GET', 'guests', { headers: DOOR, query: '?event_id=' + EV }); assert.equal(r.json().guests[0].owes_cents, 2000); assert.doesNotMatch(r.body, /example\.com|Lovelace|price_cents/)
// pre-SQL: the staff list never falls back to the old (full) list
r = await call(world({ tkt_guests_staff: () => new Response('{"message":"x"}', { status: 404 }) }), 'GET', 'guests', { headers: DOOR, query: '?event_id=' + EV })
assert.notEqual(r.statusCode, 200)

// EVERY other action: a door phone (cookie + x-door) gets exactly what an anonymous caller gets, and never private data
const allowed = new Set([...DOOR_ACTIONS, 'door-public', 'door-redeem'])
const names = actionNames(); assert.ok(names.length > 40, 'found the actions')
for (const name of names.filter((n) => !allowed.has(n))) {
  for (const method of ['GET', 'POST']) {
    const body = { event_id: EV, link_id: null, seat_id: S1, seat_ids: [S1], scan_id: SCAN, door_link_id: DLINK, session_id: SESSION, email: 'jo@example.org', token: 'f'.repeat(32), allow_collect: true }
    const query = '?event_id=' + EV + '&seat_id=' + S1
    resetLimits(); const anon = await call(world(), method, name, { body, query })
    resetLimits(); const door = await call(world(), method, name, { body, query, headers: DOOR })
    if (name.startsWith('door-')) { assert.ok([401, 403, 405].includes(door.statusCode), method + ' ' + name + ' ' + door.statusCode); continue }   // the host's door actions: refused
    assert.equal(door.statusCode, anon.statusCode, method + ' ' + name + ': ' + door.body + ' vs ' + anon.body)
    assert.equal(door.body, anon.body, method + ' ' + name)
    assert.ok(door.statusCode >= 400 || !PRIVATE.test(door.body), method + ' ' + name + ' leaked: ' + door.body)
  }
}
// and the host's door actions refuse a door phone even when its owner's bearer rides along
for (const [m, a] of [['GET', 'door-links'], ['POST', 'door-open'], ['POST', 'door-send-code'], ['POST', 'door-off'], ['POST', 'door-phone-off'], ['POST', 'door-set'], ['GET', 'door-activity']]) {
  r = await call(world(), m, a, { token: ADMIN, headers: DOOR, query: '?event_id=' + EV, body: { event_id: EV, door_link_id: DLINK, session_id: SESSION, email: 'jo@example.org', allow_collect: true } })
  assert.equal(r.statusCode, 403, a)
}

// redeem: link + code -> an httpOnly, Secure, SameSite=Strict cookie; the code is checked as a hash
w = world({ door_redeem: (b) => (b.p_code_hash === sha(TOKEN + ':123456') ? { ok: true, session_id: SESSION, expires_at: new Date(NOW + 3 * 3600e3).toISOString(), staff_name: 'Jo', ctx_kind: 'event', ctx_id: EV, allow_collect: false,
  ctx: { kind: 'event', id: EV, title: 'Best Night', event_date: '2026-12-13' } } : { ok: false, error: 'bad_code' }) })
r = await call(w, 'POST', 'door-redeem', { body: { token: TOKEN, code: '123 456' }, headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Safari/604.1' } })
assert.equal(r.statusCode, 200, r.body)
assert.match(r.headers['set-cookie'], /^he_door=[A-Za-z0-9_-]{43}; Path=\/api\/rsvp; Max-Age=10800; HttpOnly; Secure; SameSite=Strict$/)
const key = r.headers['set-cookie'].split(';')[0].split('=')[1]
assert.equal(w.did('door_redeem')[0].body.p_session_hash, sha(key), 'only the hash reaches the database')
assert.equal(w.did('door_redeem')[0].body.p_device, 'iPhone · Safari')
assert.equal(r.json().ctx.title, 'Best Night'); assert.doesNotMatch(r.body, new RegExp(key))
r = await call(w, 'POST', 'door-redeem', { body: { token: TOKEN, code: '000000' } }); assert.equal(r.statusCode, 400); assert.equal(r.json().error, 'bad_code'); assert.equal(r.headers['set-cookie'], undefined)
r = await call(world({ door_redeem: () => ({ ok: false, error: 'locked', locked_until: '2026-12-13T03:15:00Z' }) }), 'POST', 'door-redeem', { body: { token: TOKEN, code: '123456' } })
assert.equal(r.statusCode, 429); assert.equal(r.json().error, 'locked')
r = await call(world({ door_redeem: () => ({ ok: false, error: 'ended' }) }), 'POST', 'door-redeem', { body: { token: TOKEN, code: '123456' } }); assert.equal(r.statusCode, 409)
r = await call(world(), 'POST', 'door-redeem', { body: { token: 'short', code: '123456' } }); assert.equal(r.statusCode, 404)
r = await call(world({ door_redeem: () => ({ ok: false, error: 'not_found' }) }), 'POST', 'door-redeem', { body: { token: TOKEN, code: '123456' } }); assert.equal(r.statusCode, 404); assert.match(r.json().message, /doesn’t work/)
r = await call(world({ door_redeem: () => ({ ok: false, error: 'off' }) }), 'POST', 'door-redeem', { body: { token: TOKEN, code: '123456' } }); assert.match(r.json().message, /turned off/)
// the in-memory limiter: 30 tries per address in 15 minutes
resetLimits(); w = world({ door_redeem: () => ({ ok: false, error: 'bad_code' }) })
for (let i = 0; i < 30; i++) await call(w, 'POST', 'door-redeem', { body: { token: TOKEN, code: '000000' } })
r = await call(w, 'POST', 'door-redeem', { body: { token: TOKEN, code: '000000' } }); assert.equal(r.statusCode, 429); resetLimits()
// sign out clears the cookie
w = world({ door_session_end: () => null })
r = await call(w, 'POST', 'door-signout', { headers: DOOR }); assert.match(r.headers['set-cookie'], /^he_door=; Path=\/api\/rsvp; Max-Age=0; HttpOnly; Secure; SameSite=Strict$/); assert.equal(w.did('door_session_end')[0].body.p_session_hash, sha(KEY))
// door-session: who am I
r = await call(world(), 'GET', 'door-session', { headers: DOOR }); assert.equal(r.statusCode, 200); assert.equal(r.json().staff_name, 'Jo'); assert.equal(r.json().ctx.id, EV)
// door-public: no code needed to see the event title; signed_in when this phone already has a session of this link
r = await call(world({ door_link_public: () => ({ link_id: DLINK, ctx_kind: 'event', ctx_id: EV, state: 'open', ctx: { title: 'Best Night', event_date: '2026-12-13' } }) }), 'GET', 'door-public', { query: '?token=' + TOKEN, headers: { cookie: COOKIE } })
assert.equal(r.json().state, 'open'); assert.equal(r.json().signed_in, true)

// the host: send a code. It goes only into the e-mail; the screen and the database get the masked address
const state = { ends_at: '2026-12-14T15:00:00Z', link: { id: DLINK, token: TOKEN, allow_collect: false }, phones: [], pending: [] }
w = world({ door_links_state: () => state, door_code_new: (b) => ({ code_id: '55555555-0000-4000-8000-000000000001', expires_at: '2026-12-13T03:10:10Z', token: TOKEN, ctx: { title: 'Best Night' } }) })
r = await call(w, 'POST', 'door-send-code', { token: ADMIN, body: { event_id: EV, door_link_id: DLINK, email: 'Jo.Smith@Example.org', name: 'Jo' } })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().to, 'j…@e…')
assert.equal(w.mails.length, 1); assert.deepEqual(w.mails[0].to, ['jo.smith@example.org'])
const code = /\b(\d{6})\b/.exec(w.mails[0].text)[1]
assert.ok(w.mails[0].text.includes('https://highenergygrok.vercel.app/d/' + TOKEN)); assert.ok(!w.mails[0].subject.includes(code), 'the code is not in the subject (logs)')
assert.equal(w.did('door_code_new')[0].body.p_code_hash, sha(TOKEN + ':' + code)); assert.equal(w.did('door_code_new')[0].body.p_email_masked, 'j…@e…')
assert.equal(r.json().code, code, 'the host sees the code on screen (owner asked, Dec 31)')
r = await call(w, 'POST', 'door-send-code', { token: ADMIN, body: { event_id: EV, door_link_id: DLINK, name: 'Kim' } })
assert.equal(r.statusCode, 200, r.body); assert.match(r.json().code, /^\d{6}$/); assert.equal(r.json().sent, false); assert.equal(w.mails.length, 1, 'no e-mail without an address')
assert.equal(w.did('door_code_new').at(-1).body.p_code_hash, sha(TOKEN + ':' + r.json().code)); assert.equal(w.did('door_code_new').at(-1).body.p_email_masked, 'shown on screen')
assert.ok(!w.calls.some((c) => JSON.stringify(c.body).includes('example.org')), 'no full e-mail reaches the database')
r = await call(w, 'POST', 'door-send-code', { token: MEMBER, body: { event_id: EV, door_link_id: DLINK, email: 'jo@example.org' } }); assert.equal(r.statusCode, 403)
r = await call(w, 'POST', 'door-send-code', { token: ADMIN, body: { event_id: EV, door_link_id: DLINK, email: 'not-an-email' } }); assert.equal(r.statusCode, 400)
// no Resend key on the server: says so, sends nothing
w = world({ door_links_state: () => state, door_code_new: () => ({ code_id: '55555555-0000-4000-8000-000000000002', expires_at: 'x', ctx: { title: 'Best Night' } }) })
r = await call(w, 'POST', 'door-send-code', { token: ADMIN, body: { event_id: EV, door_link_id: DLINK, email: 'jo@example.org' } }, { ...ENV, RESEND_API_KEY: '' })
assert.equal(r.statusCode, 503); assert.equal(r.json().error, 'email_off'); assert.equal(w.mails.length, 0)
// the host sheet before the SQL is applied: "pending", not an error
r = await call(world(), 'GET', 'door-links', { token: ADMIN, query: '?event_id=' + EV }); assert.equal(r.statusCode, 200); assert.equal(r.json().pending, true)
r = await call(world({ door_links_state: () => state }), 'GET', 'door-links', { token: ADMIN, query: '?event_id=' + EV }); assert.equal(r.json().link.url, 'https://highenergygrok.vercel.app/d/' + TOKEN)
r = await call(world(), 'GET', 'door-links', { token: MEMBER, query: '?event_id=' + EV }); assert.equal(r.statusCode, 403)
w = world({ door_link_open: (b) => ({ ...state, link: { ...state.link, token: b.p_token } }) })
r = await call(w, 'POST', 'door-open', { token: ADMIN, body: { event_id: EV } }); assert.equal(r.statusCode, 200); assert.match(w.did('door_link_open')[0].body.p_token, /^[A-Za-z0-9_-]{22}$/); assert.equal(w.did('door_link_open')[0].body.p_by, ID[ADMIN])

// middleware: /d/<token> is the app for everyone (a chat preview crawler too), noindex, no-store, no referrer; nothing fetched
{
  const { default: middleware, isDoorPath } = await import('../../middleware.js')
  assert.ok(isDoorPath('/d/' + TOKEN) && isDoorPath('/d') && !isDoorPath('/door/x') && !isDoorPath('/dj'))
  const realFetch = globalThis.fetch; let fetched = 0; globalThis.fetch = async () => { fetched++; return new Response('{}') }
  for (const ua of ['facebookexternalhit/1.1', 'WhatsApp/2.23', 'Mozilla/5.0 (iPhone) Safari/604.1']) {
    const res = await middleware(new Request('https://highenergy.app/d/' + TOKEN, { headers: { 'user-agent': ua } }))
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow', ua); assert.equal(res.headers.get('referrer-policy'), 'no-referrer'); assert.equal(res.headers.get('cache-control'), 'private, no-store')
    assert.equal(res.headers.get('x-middleware-next'), '1', ua + ': the app, not a card')
  }
  globalThis.fetch = realFetch; assert.equal(fetched, 0)
}

console.log('door links: ok')
