import assert from 'node:assert/strict'
import handler from '../social/[action].js'
const now = Date.parse('2026-12-30T15:00:00Z')
const env = { SUPABASE_SERVICE_ROLE_KEY: 'svc', RESEND_API_KEY: 're_x', IG_DISCOVERY_SECRET: 'igs', ADMIN_NOTIFY_EMAILS: 'owner@example.com' }
const sent = []
const fetch = async (url, init = {}) => {
  const u = new URL(url)
  if (u.hostname === 'api.resend.com') { sent.push(JSON.parse(init.body)); return Response.json({ id: 'r1' }) }
  if (u.pathname.includes('/events') && u.searchParams.get('created_at')) return Response.json([{ id: 'e1', title: 'Sweep Party', event_date: '2027-01-02T00:00:00+00:00', created_at: '2026-12-30T13:00:00Z', source: 'sweep', inserted_via: 'sweep', status: 'active', venues: { city: 'Detroit' } }])
  if (u.pathname.includes('/ticket_seats')) return Response.json([{ id: 's1', order_id: 'o1', event_id: 'e2', status: 'comp', paid_cents: 0, created_at: '2026-12-30T12:00:00Z', pass_id: 'p', from_reserve: false }])
  if (u.pathname.includes('/events')) return Response.json([{ id: 'e2', title: 'NYE Ball', event_date: '2026-12-31T00:00:00+00:00', status: 'active' }])
  return Response.json([])
}
const res = () => ({ statusCode: 200, body: '', setHeader() {}, end(b) { this.body = b || '' } })
let r = res()
await handler({ method: 'POST', url: '/api/social/daily-report?test_email=1', query: { action: 'daily-report' }, headers: { authorization: 'Bearer igs' } }, r, { env, fetch, now: () => now, log: console.log })
console.log(r.statusCode, r.body)
assert.equal(r.statusCode, 200)
assert.match(sent[0].subject, /^TEST - High Energy daily: Wed, Dec 30, 2026$/)
assert.match(sent[0].text, /Sweep Party · Detroit/)
assert.match(sent[0].text, /NYE Ball · Thu, Dec 31: 0 paid, 0 reserved, 1 comps/)
r = res()
await handler({ method: 'GET', url: '/api/social/daily-report', query: { action: 'daily-report' }, headers: {} }, r, { env, fetch, now: () => now })
assert.equal(r.statusCode, 401)
console.log('ok')
