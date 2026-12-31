// Group check-in API: scans go through tkt_scan_group (falling back to tkt_scan_apply until the SQL is applied), admit with a count goes
// to tkt_group_admit, and undo of a group goes to tkt_group_undo. The database rules are tested by supabase/tests/group_check_in_test.sql.
import assert from 'node:assert/strict'
import handler from '../rsvp/[action].js'
import { codeFor, windowAt } from './ticketCode.js'
import { presentScan } from './ticketScan.js'
import { staffScan } from './doorLinks.js'
import { scanView, groupLabel } from '../../src/lib/ticketEngine.js'

const SVC = 'service-role-secret-key-xyz'
const ENV = { SUPABASE_SERVICE_ROLE_KEY: SVC }
const ADMIN = 'admin-jwt'
const ADMIN_ID = '00000000-0000-4000-a000-0000000000ad'
const EV = 'eeeeeeee-0000-4000-8000-000000000001'
const S1 = '11111111-0000-4000-8000-000000000001'
const SCAN = '22222222-0000-4000-8000-000000000001'
const VIEW = '7Fq2Lm9xKp0ZaBcDeFgHiJ'
const SECRET_HEX = 'ab'.repeat(32)
const NOW = Date.UTC(2026, 11, 13, 3, 0, 10)

function world(rpcs) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') return auth === ADMIN ? Response.json({ id: ADMIN_ID }) : new Response('{}', { status: 401 })
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.push({ fn, body })
      if (fn === 'he_is_admin') return Response.json(auth === ADMIN)
      if (fn === 'he_can_manage') return Response.json(auth === ADMIN)
      const h = rpcs[fn]
      if (!h) return Response.json({ code: 'PGRST202', message: `Could not find the function public.${fn}` }, { status: 404 })
      const out = await h(body)
      return out instanceof Response ? out : Response.json(out)
    }
    throw new Error(`unexpected fetch ${url}`)
  }
  return { fetch, calls, did: (fn) => calls.filter((c) => c.fn === fn) }
}
const req = (action, body) => ({ method: 'POST', url: `/api/rsvp/${action}`, query: { action }, headers: { host: 'highenergygrok.vercel.app', authorization: `Bearer ${ADMIN}` }, body: JSON.stringify(body) })
const res = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, end(b) { this.body = b || '' }, json() { return JSON.parse(this.body) } })
async function call(w, action, body) { const r = res(); await handler(req(action, body), r, { env: ENV, fetch: w.fetch, log: () => {}, now: () => NOW }); return r }

const seat = { seat_id: S1, view_id: VIEW, seat_label: '3 of 7', status: 'paid', paid_via: 'stripe', price_cents: 2000, discount_cents: 500, paid_cents: 1500, owes_cents: 0, tier: { id: 'adm', name: 'ADM' } }
const facts = (result, o = {}) => ({ scan_id: SCAN, result, seat, holder_short: 'Party P.', entry: { state: 'never', entries: 0 }, counts: null, context: { kind: 'event', id: EV, title: 'NYE Ball' }, ...o })
const base = {
  tkt_scan_lookup: () => ({ seat_id: S1, qr_secret_hex: SECRET_HEX, last_code_window: null }),
  tkt_scan_ctx: () => ({ ctx_kind: 'event', ctx_id: EV, seat_id: S1 }),
}
const live = codeFor(SECRET_HEX, VIEW, windowAt(NOW))
const qr = `https://highenergy.app/t/${VIEW}#c=${live}`

// 1. group scan: wrapper used, group_ready + group passed through, door view says "Group · admits 7 (7 left)"
let w = world({ ...base, tkt_scan_group: () => facts('group_ready', { group: { left: 7, total: 7, seat_ids: [S1] } }), tkt_scan_apply: () => facts('admit') })
let r = await call(w, 'scan', { qr, event_id: EV })
assert.equal(r.statusCode, 200, r.body)
assert.equal(w.did('tkt_scan_group').length, 1); assert.equal(w.did('tkt_scan_apply').length, 0)
assert.equal(w.did('tkt_scan_group')[0].body.p_mode, 'live')
let j = r.json()
assert.equal(j.result, 'group_ready'); assert.equal(j.tone, 'green'); assert.deepEqual(j.actions, ['admit', 'refuse'])
assert.equal(j.group.left, 7)
let v = scanView(j)
assert.equal(v.group.pending, true); assert.equal(v.group.left, 7); assert.equal(groupLabel(v.group), 'Group · admits 7 (7 left)')
assert.ok(v.actions.includes('admit'))

// 2. SQL not applied yet: wrapper missing -> plain scan, exactly as before
w = world({ ...base, tkt_scan_apply: () => facts('admit', { entry: { state: 'in', entries: 1 } }) })
r = await call(w, 'scan', { qr, event_id: EV })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().result, 'admit'); assert.equal(r.json().group, undefined)
assert.equal(w.did('tkt_scan_apply').length, 1)
assert.equal(scanView(r.json()).group, null, 'single ticket: no group UI')

// 3. a wrapper error that is not "missing" is not swallowed
w = world({ ...base, tkt_scan_group: () => Response.json({ message: 'rate_limited: Too many scans. Wait a moment' }, { status: 400 }), tkt_scan_apply: () => facts('admit') })
r = await call(w, 'scan', { qr, event_id: EV })
assert.equal(w.did('tkt_scan_apply').length, 0, 'no second scan after a real refusal')

// 4. admit with a count -> tkt_group_admit; without a count -> tkt_admit as today
w = world({ ...base, tkt_group_admit: (b) => facts('admit', { entry: { state: 'in', entries: 1 }, group_admitted: [S1, 'b', 'c', 'd', 'e'].slice(0, b.p_count), group: { admitted: b.p_count, left: 7 - b.p_count, seat_ids: [S1] } }),
  tkt_admit: () => facts('admit', { entry: { state: 'in', entries: 1 } }) })
r = await call(w, 'admit', { scan_id: SCAN, count: 5, idempotency_key: 'key-0001' })
assert.equal(r.statusCode, 200, r.body)
assert.deepEqual(w.did('tkt_group_admit')[0].body, { p_scanner: ADMIN_ID, p_scan_id: SCAN, p_count: 5 })
assert.equal(w.did('tkt_admit').length, 0)
j = r.json()
assert.equal(j.group_admitted.length, 5); assert.equal(j.group.left, 2)
assert.ok(j.actions.includes('undo'), 'a group admit offers undo')
v = scanView(j)
assert.equal(v.groupAdmitted, 5); assert.equal(v.group.pending, false); assert.equal(v.group.left, 2)
r = await call(w, 'admit', { scan_id: SCAN, idempotency_key: 'key-0002' })
assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('tkt_admit').length, 1); assert.equal(w.did('tkt_group_admit').length, 1)
assert.ok(!r.json().actions.includes('undo'), 'single admit unchanged: no undo')
for (const bad of [0, -1, 1.5, 'x', 99]) {
  r = await call(w, 'admit', { scan_id: SCAN, count: bad, idempotency_key: 'key-0003' })
  assert.equal(r.statusCode, 400, `bad count ${bad}`)
}

// 5. undo a group -> tkt_group_undo; plain undo unchanged
w = world({ ...base, tkt_group_undo: () => ({ ok: true, scan_id: SCAN, undone: 5 }), tkt_undo: () => ({ ok: true, seat_id: S1 }) })
r = await call(w, 'undo', { scan_id: SCAN, group: true })
assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().undone, 5)
assert.deepEqual(w.did('tkt_group_undo')[0].body, { p_scanner: ADMIN_ID, p_scan_id: SCAN })
r = await call(w, 'undo', { seat_id: S1 })
assert.equal(r.statusCode, 200, r.body); assert.equal(w.did('tkt_undo').length, 1)
r = await call(w, 'undo', { group: true })
assert.equal(r.statusCode, 400)

// 6. door-link staff phones keep the group counts
const st = staffScan(presentScan(facts('group_ready', { group: { left: 7, total: 7, seat_ids: [S1] } })))
assert.equal(st.group.left, 7)
const st2 = staffScan(presentScan(facts('admit', { group_admitted: [S1, 'b'], group: { admitted: 2, left: 5 } })))
assert.deepEqual(st2.group_admitted, [S1, 'b']); assert.equal(st2.group.admitted, 2)

// 7. later scan with 2 left
v = scanView(presentScan(facts('group_ready', { group: { left: 2, total: 7, seat_ids: [S1] } })))
assert.equal(groupLabel(v.group), 'Group · admits 2 (2 left)')
// a group of one is not a group
assert.equal(scanView(presentScan(facts('admit', { group: { left: 1 } }))).group?.pending ?? false, false)

console.log('group check-in API tests passed')
