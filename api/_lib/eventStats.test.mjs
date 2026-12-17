// GET /api/rsvp/event-stats: counts for the events the caller manages (creator stats on /me/events). No names, no e-mails; ids they do not manage are left out.
import assert from 'node:assert/strict'
import { makeTicketActions } from './ticketActions.js'

class ApiErr extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }
const A = '00000000-0000-4000-a000-00000000000a', B = '00000000-0000-4000-a000-00000000000b', C = '00000000-0000-4000-a000-00000000000c'
const calls = []
const rpc = async (fn, args) => {
  calls.push(fn)
  if (fn === 'rsvp_guests') return { totals: { reservations: 3, guests: 5, checked_in: 2, paid: 1, free: 4 }, guests: [{ email: 'x@y.z' }] }
  if (fn === 'tkt_pass_report') return { passes: [{ counts: { claimed: 2 } }, { counts: { claimed: 1 } }] }
  if (fn === 'door_links_state') return args.p_ctx_id === A ? { link: { id: 'd1', token: 'secret' } } : { link: null }
  throw new Error('unexpected ' + fn)
}
const h = { ApiError: ApiErr, needSvc: () => rpc, needStripe: () => { throw new Error('no') }, paymentsOn: () => false, stripeMode: () => null, siteOrigin: () => 'https://highenergy.app',
  requireSignedIn: async (req) => { if (!req.headers?.authorization) throw new ApiErr(401, 'unauthorized', 'Sign in first'); return { id: '00000000-0000-4000-a000-0000000000f7' } },
  requireManager: async (req, ctx, id) => { if (id === C) throw new ApiErr(403, 'forbidden', 'no'); return {} },
  requireAdmin: async () => ({}), optionalUser: async () => null, isAdmin: async () => false, readJson: async () => ({}) }
const t = makeTicketActions(h)
const ctx = { env: {}, now: () => Date.now(), log: () => {} }
const req = (ids, auth = true, method = 'GET') => ({ method, url: '/api/rsvp/event-stats?ids=' + ids, headers: auth ? { authorization: 'Bearer t' } : {} })

let out = await t['event-stats'](req([A, B, C].join(',')), ctx)
assert.deepEqual(Object.keys(out.stats).sort(), [A, B], 'an event the caller does not manage is left out')
assert.deepEqual(out.stats[A], { reservations: 3, guests: 5, checked_in: 2, paid: 1, passes: 2, pass_claims: 3, door: true })
assert.equal(out.stats[B].door, false)
assert.ok(!JSON.stringify(out).includes('x@y.z') && !JSON.stringify(out).includes('secret'), 'counts only: no e-mails, no door token')

await assert.rejects(t['event-stats'](req(A, false), ctx), (e) => e.status === 401)
await assert.rejects(t['event-stats'](req('nope'), ctx), (e) => e.status === 400)
await assert.rejects(t['event-stats'](req(A, true, 'POST'), ctx), (e) => e.status === 405)

// a part the database cannot answer yet comes back missing (null), not as an error
const failing = makeTicketActions({ ...h, needSvc: () => async (fn) => { if (fn === 'rsvp_guests') return { totals: { guests: 1 } }; throw new Error('missing function') } })
out = await failing['event-stats'](req(A), ctx)
assert.equal(out.stats[A].guests, 1); assert.equal(out.stats[A].passes, null); assert.equal(out.stats[A].pass_claims, null); assert.equal(out.stats[A].door, null)

console.log('event stats tests passed')
