import assert from 'node:assert/strict'
import handler from '../rsvp/[action].js'

const KEY = 'test-service-role'
const VIEW = '7Fq2Lm9xKp0ZaBcDeFgHiJ'
const TOKEN = 'g_AbCdEfGhIjKlMnOpQrStUvWx'
const NOW = Date.parse('2026-12-29T20:45:00Z')
const END = '2027-01-01T09:00:00+00:00'

async function run(opts = {}) {
  const receipt = {
    view_id: VIEW, kind: 'event', status: 'issued', status_label: 'EXPIRED', viewer: 'guest',
    entry: { state: 'never', entries: 0 }, price_cents: 2000, discount_cents: 2000, paid_cents: 0,
    event: { ends_at: END, ended: false, event_tz: 'America/Detroit' },
    ...opts.receipt,
  }
  const seat = { status: receipt.status, hold_until: END, entry_state: 'never', entries: 0, pass_id: 'pass-1', ...opts.seat }
  const pass = { status: 'open', expires_at: END, cancelled_at: null, ...opts.pass }
  const group = { group_token: TOKEN, status: 'paid', status_label: 'PAID', seats: [1, 2, 3, 4].map(n => ({ seat_no: n, status_label: 'PAID' })) }
  const calls = []
  let views = 0
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    calls.push(u.pathname)
    assert.equal(init.headers.Authorization, 'Bearer ' + KEY)
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop()
      if (fn === 'tkt_group_view') return Response.json(group)
      if (fn === 'tkt_view') {
        views++
        return Response.json(structuredClone(views > 1 && opts.changed ? opts.changed : receipt))
      }
      throw new Error('unexpected rpc ' + fn)
    }
    assert.equal(init.method || 'GET', 'GET', 'viewing a ticket must not write')
    if (opts.fail) return Response.json({ message: 'unavailable' }, { status: 503 })
    if (u.pathname === '/rest/v1/ticket_seats') {
      assert.equal(u.searchParams.get('view_id'), 'eq.' + VIEW)
      return Response.json(opts.missing ? [] : [seat])
    }
    if (u.pathname === '/rest/v1/ticket_passes') return Response.json([pass])
    throw new Error('unexpected fetch ' + u.pathname)
  }
  const action = opts.group ? 'group' : 'view'
  const query = opts.group ? '?token=' + TOKEN : '?view_id=' + VIEW
  const req = { method: 'GET', url: '/api/rsvp/' + action + query, query: { action }, headers: { host: 'highenergy.app' } }
  const res = { statusCode: 200, body: '', setHeader() {}, end(b) { this.body = b || '' } }
  await handler(req, res, { env: { SUPABASE_SERVICE_ROLE_KEY: KEY }, fetch, log() {}, now: () => opts.now ?? NOW })
  return { code: res.statusCode, body: JSON.parse(res.body), calls, receipt, group }
}

{
  const r = await run()
  assert.equal(r.code, 200)
  assert.equal(r.body.status_label, 'VALID')
  assert.deepEqual({ ...r.body, status_label: 'EXPIRED' }, r.receipt, 'only the display label changes')
  assert.equal(r.body.seat, undefined)
  assert.equal(r.body.hold_until, undefined)
}
for (const [name, opts, label] of [
  ['during the event', { now: Date.parse(END) - 1 }, 'VALID'],
  ['at event end', { now: Date.parse(END) }, 'EXPIRED'],
  ['event ended flag', { receipt: { event: { ends_at: END, ended: true } } }, 'EXPIRED'],
  ['early pass expiry before sweep', { seat: { hold_until: '2026-12-29T20:00:00Z' }, pass: { expires_at: '2026-12-29T20:00:00Z' } }, 'EXPIRED'],
  ['early pass expiry still future', { seat: { hold_until: '2026-12-30T00:00:00Z' }, pass: { expires_at: '2026-12-30T00:00:00Z' } }, 'VALID'],
  ['missing hold', { seat: { hold_until: null } }, 'EXPIRED'],
  ['closed pass', { pass: { status: 'closed' } }, 'EXPIRED'],
  ['cancelled pass', { pass: { cancelled_at: '2026-12-29T00:00:00Z' } }, 'VOID'],
  ['paused pass', { pass: { status: 'paused' } }, 'PAUSED'],
  ['used ticket', { seat: { entry_state: 'in', entries: 1 } }, 'USED'],
  ['previously used ticket', { seat: { entry_state: 'out', entries: 1 } }, 'USED'],
]) {
  const r = await run(opts)
  assert.equal(r.code, 200, name)
  assert.equal(r.body.status_label, label, name)
  assert.equal(r.body.status, 'issued', name)
}

for (const [status, label] of [['paid','PAID'],['free','FREE'],['comp','COMP'],['reserved','RESERVED'],['pending','CONFIRMING'],['expired','EXPIRED'],['void','VOID'],['refunded','REFUNDED']]) {
  for (const ended of [false, true]) {
    const r = await run({ receipt: { status, status_label: label, entry: { state: 'in', entries: 1 }, event: { ends_at: END, ended } } })
    assert.equal(r.code, 200)
    assert.deepEqual(r.body, r.receipt, status)
    assert.deepEqual(r.calls, ['/rest/v1/rpc/tkt_view'])
  }
}

{
  const changed = { view_id: VIEW, status: 'comp', status_label: 'COMP', viewer: 'guest' }
  const r = await run({ seat: { status: 'comp' }, changed })
  assert.equal(r.code, 200)
  assert.deepEqual(r.body, changed)
}
for (const opts of [{ fail: true }, { missing: true }]) {
  const r = await run(opts)
  assert.equal(r.code, 502, 'a failed lookup must not claim the ticket is valid')
}
{
  const r = await run({ group: true })
  assert.equal(r.code, 200)
  assert.deepEqual(r.body, r.group)
  assert.deepEqual(r.calls, ['/rest/v1/rpc/tkt_group_view'])
}
console.log('issued ticket tests PASSED')
