// The "your ticket" e-mail (api/_lib/ticketEmail.js + buildTicketEmail), the claim limiter (rateLimit.js), the pass link's "full" state and name
// check (passActions.js) and the root short-link preview card (middleware passPage). No network: fetch, the database and Resend are fakes.
import assert from 'node:assert/strict'
import { buildTicketEmail, ticketDealLine } from './emailTemplates.js'
import { sendTicketEmail, queueTicketEmail, ticketFrom } from './ticketEmail.js'
import { allow, clientIp, resetLimits } from './rateLimit.js'
import { makePassActions } from './passActions.js'
import { makeTicketActions } from './ticketActions.js'
import { passPage } from '../../middleware.js'

const EV = { id: 'eeeeeeee-0000-4000-8000-000000000001', title: 'AFRO Plus Dancehall', event_date: '2027-01-07T00:00:00+00:00', start_time: '21:00', end_time: '02:00',
  venue: 'The Office Ultra Lounge', venue_address: 'Detroit, MI', event_tz: 'America/Detroit', flyer_url: 'https://cdn.test/f.jpg' }
const S1 = 'dddddddd-0000-4000-8000-0000000000d1', S2 = 'dddddddd-0000-4000-8000-0000000000d2', ORDER = 'cccccccc-0000-4000-8000-0000000000c1'
const seat = (o = {}) => ({ seat_id: S1, order_id: ORDER, view_id: 'VIEW123456', view_path: '/t/VIEW123456', status: 'comp', tier: null, pass: null, event: EV, ...o })

// ── the e-mail itself
{
  const m = buildTicketEmail({ ev: EV, seats: [seat({ status: 'free' })], name: 'Kofi Mensah', now: new Date('2026-12-15T12:00:00Z') })
  assert.match(m.subject, /^Your ticket: AFRO Plus Dancehall$/i)
  assert.match(m.html, /Open my ticket \+ QR/)
  assert.match(m.html, /https:\/\/highenergy\.app\/t\/VIEW123456/)
  assert.match(m.html, /https:\/\/highenergy\.app\/tickets/)
  assert.match(m.html, /calendar\.google\.com/)
  assert.match(m.html, /email-ics\?event_id=/)
  assert.match(m.html, /https:\/\/highenergy\.app\/e\/eeeeeeee/)
  assert.match(m.html, /The Office Ultra Lounge/)
  assert.match(m.html, /Verified · highenergy\.app/)
  assert.match(m.html, /Hi Kofi/)
  assert.doesNotMatch(m.html + m.text, /\bFree\b/, 'a no-price ticket never says Free')
  assert.match(m.text, /Open my ticket \+ QR: https:\/\/highenergy\.app\/t\/VIEW123456/)
  assert.doesNotMatch(m.html, /<img[^>]+qr/i, 'the QR is never in the e-mail (it is live in the account)')
}
assert.equal(ticketDealLine(seat({ pass: { due_cents: 0 } })), 'Free pass', 'a free PASS says so (the promoter made it free)')
assert.equal(ticketDealLine(seat({ status: 'paid', paid_cents: 2500, tier: { name: 'GA' } })), 'GA · Paid $25')
assert.equal(ticketDealLine(seat({ status: 'reserved', reserved: true, owes_cents: 1500, tier: { name: 'Early' } })), 'Early · Reserved · $15 to pay')
assert.equal(ticketDealLine(seat({ tier: { name: 'Door' } })), 'Door', 'tier label as printed, no price')
{
  const two = buildTicketEmail({ ev: EV, seats: [seat(), seat({ seat_id: S2 })] })
  assert.match(two.subject, /^Your 2 tickets: AFRO Plus Dancehall$/i)
  const bad = buildTicketEmail({ ev: EV, seats: [seat({ view_path: 'javascript:alert(1)' })] })
  assert.match(bad.html, /highenergy\.app\/tickets/); assert.doesNotMatch(bad.html, /javascript:/)
}

// ── the sender is always on the verified domain
assert.equal(ticketFrom({}), 'High Energy Events <notify@highenergy.app>')
assert.equal(ticketFrom({ RESEND_FROM: 'HE <tickets@highenergy.app>' }), 'HE <tickets@highenergy.app>')
assert.equal(ticketFrom({ RESEND_FROM: 'HE <tickets@high-energy-tix.com>' }), 'High Energy Events <notify@highenergy.app>')
assert.equal(ticketFrom({ RESEND_FROM: 'x@highenergy.app.evil.com' }), 'High Energy Events <notify@highenergy.app>')

// ── sending: one e-mail per booking, keyed to the seat; never throws; skips what is not a confirmed ticket
function ctxWith({ seats = [seat()], order = { email: 'Guest@Example.test', name: 'Ama' }, key = 're_test', fail = false } = {}) {
  const sent = [], logs = [], calls = []
  const fetch = async (url, init) => {
    calls.push(String(url))
    if (String(url).includes('/rest/v1/reservations')) return { ok: true, json: async () => (order ? [order] : []) }
    if (String(url).startsWith('https://api.resend.com/emails')) { if (fail) return { ok: false, status: 500, text: async () => '{"message":"boom"}' }; sent.push({ body: JSON.parse(init.body), headers: init.headers }); return { ok: true, status: 200, text: async () => '{"id":"em_1"}' } }
    throw new Error('unexpected ' + url)
  }
  const ctx = { env: { RESEND_API_KEY: key, SUPABASE_SERVICE_ROLE_KEY: 'svc', RESEND_FROM: 'Spoof <a@other.test>' }, fetch, log: (o) => logs.push(o),
    svc: async (fn, args) => { calls.push(fn); assert.equal(fn, 'tkt_seats_json'); assert.equal(args.p_viewer, null); return seats } }
  return { ctx, sent, logs, calls }
}
{
  const w = ctxWith()
  const r = await sendTicketEmail(w.ctx, { seatIds: [S1], to: 'kofi@example.test', name: 'Kofi' })
  assert.equal(r.ok, true); assert.equal(w.sent.length, 1)
  const b = w.sent[0]
  assert.deepEqual(b.body.to, ['kofi@example.test'])
  assert.equal(b.body.from, 'High Energy Events <notify@highenergy.app>', 'a RESEND_FROM off the verified domain is ignored')
  assert.equal(w.sent[0].headers['Idempotency-Key'] || w.sent[0].headers['idempotency-key'], 'ticket/' + S1)
  assert.ok(!w.calls.some((u) => String(u).includes('/rest/v1/reservations')), 'the account address is used, no order look-up')
}
{
  const w = ctxWith()
  await sendTicketEmail(w.ctx, { seatIds: [S1] })   // the Stripe webhook: no caller address -> the order's
  assert.deepEqual(w.sent[0].body.to, ['guest@example.test'])
}
{
  const w = ctxWith({ seats: [seat({ seat_id: S2 }), seat()] })
  await sendTicketEmail(w.ctx, { seatIds: [S2, S1], to: 'a@b.test' })
  const key = w.sent[0].headers['Idempotency-Key'] || w.sent[0].headers['idempotency-key']
  assert.equal(key, 'ticket/' + S1, 'one key per booking: the lowest seat id, whatever order they came in')
  const t = ctxWith(); await sendTicketEmail(t.ctx, { seatIds: [S1], to: 'new@b.test', keySuffix: 'h-12345678' })
  assert.equal(t.sent[0].headers['Idempotency-Key'] || t.sent[0].headers['idempotency-key'], 'ticket/' + S1 + '/h-12345678', 'a sent ticket: its new holder gets their own')
}
{
  const pend = ctxWith({ seats: [seat({ status: 'pending' })] })
  assert.equal((await sendTicketEmail(pend.ctx, { seatIds: [S1], to: 'a@b.test' })).skipped, 'no_confirmed_seat'); assert.equal(pend.sent.length, 0)
  const noKey = ctxWith({ key: '' })
  const r = await sendTicketEmail(noKey.ctx, { seatIds: [S1], to: 'a@b.test' }); assert.equal(r.skipped, 'no_resend_key')
  const noAddr = ctxWith({ order: null })
  assert.equal((await sendTicketEmail(noAddr.ctx, { seatIds: [S1] })).skipped, 'no_address')
  const boom = ctxWith({ fail: true })
  const f = await sendTicketEmail(boom.ctx, { seatIds: [S1], to: 'a@b.test' }); assert.equal(f.ok, false); assert.ok(boom.logs.some((l) => l.ticket_email))
  const thrower = { env: {}, svc: async () => { throw new Error('db down') }, fetch: async () => { throw new Error('x') }, log: () => {} }
  assert.equal((await sendTicketEmail(thrower, { seatIds: [S1], to: 'a@b.test' })).ok, false, 'never throws')
  const waited = []; const q = queueTicketEmail({ ...ctxWith().ctx, waitUntil: (p) => waited.push(p) }, { seatIds: [S1], to: 'a@b.test' })
  assert.equal(waited.length, 1, 'runs after the answer on Vercel'); await q
  assert.equal((await sendTicketEmail(ctxWith().ctx, { seatIds: ['not-a-uuid'], to: 'a@b.test' })).skipped, 'no_event')
}

// ── the limiter
{
  resetLimits()
  for (let i = 0; i < 3; i++) assert.equal(allow('k', 3, 1000, 1000 + i), true)
  assert.equal(allow('k', 3, 1000, 1500), false)
  assert.equal(allow('k', 3, 1000, 2600), true, 'the window slides')
  assert.equal(allow('', 1, 1000), true)
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } }), '203.0.113.9')
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '<script>' } }), '')
  assert.equal(clientIp({ headers: {} }), '')
}

// ── pass actions: name check, "full" state, claim limits, the claim e-mail
class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }
const U = '00000000-0000-4000-a000-0000000000b1'
function passes(svc, { manager = true, ip = '198.51.100.7' } = {}) {
  const calls = []
  const rpc = async (fn, args) => { calls.push(fn); const f = svc[fn]; if (!f) throw new ApiError(502, 'db_error', 'missing ' + fn); return f(args) }
  const queued = []
  const ctx = { env: {}, svc: rpc, log: () => {}, now: () => Date.now(), waitUntil: (p) => queued.push(p), fetch: async () => ({ ok: false, json: async () => [] }) }
  const h = { ApiError, needSvc: (c) => c.svc, needStripe: () => { throw new ApiError(503, 'payments_off', 'off') }, paymentsOn: () => false, stripeMode: () => null, siteOrigin: () => 'https://highenergy.app',
    requireSignedIn: async () => ({ id: U, email: 'me@example.test' }), requireManager: async () => { if (!manager) throw new ApiError(403, 'forbidden', 'no'); return { id: U } },
    requireAdmin: async () => ({ id: U }), optionalUser: async () => ({ id: U }), isAdmin: async () => false, readJson: async (r) => r.body }
  const tix = { _internal: { checkoutFor: async () => ({}), seatMeta: (ids, m) => m, canManage: async () => true, maybe: async (p) => { try { return await p } catch { return null } } } }
  const p = makePassActions(h, tix)
  const req = (method, body, query = '') => ({ method, url: '/api/rsvp/x' + query, body, headers: { 'x-forwarded-for': ip } })
  return { ...p, ctx, calls, req, queued }
}
const rejects = async (p, status, re) => { try { await p } catch (e) { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return e } assert.fail('expected ' + status) }
{
  resetLimits()
  const w = passes({ tkt_pass_create: async () => { throw new Error('should not be called') } })
  const base = { event_id: EV.id, kind: 'link', label: 'Afro', qty: 30, due_cents: 0 }
  await rejects(w.actions['pass-create'](w.req('POST', { ...base, slug: 'calendar' }), w.ctx), 400, /page of the site/)
  await rejects(w.actions['pass-create'](w.req('POST', { ...base, slug: 'highenergy-afro' }), w.ctx), 400, /looks official/)
  const ok = passes({ tkt_pass_create: async (a) => { assert.equal(a.p_tier_id, null, 'no tier: a free pass with no ticket type'); return { pass: { id: 'p1', slug: 'afro-jan7', kind: 'link' }, links: [{ kind: 'multi', token: 'T'.repeat(32) }], event: EV } } })
  const r = await ok.actions['pass-create'](ok.req('POST', { ...base, slug: 'afro-jan7' }), ok.ctx)
  assert.equal(r.links[0].url, 'https://highenergy.app/afro-jan7', 'the share link is the root short address')
}
{
  resetLimits()
  const info = { kind: 'multi', state: 'open', left: 5, pass: { due_cents: 0, slug: 'afro-jan7' }, event: { id: EV.id } }
  const full = passes({ tkt_pass_info: async () => ({ ...info }), tkt_quote: async () => ({ spots_left: 0 }) })
  assert.equal((await full.actions['pass-link'](full.req('GET', null, '?key=afro-jan7'), full.ctx)).state, 'full', 'no spots left on the event: the page says full')
  const open = passes({ tkt_pass_info: async () => ({ ...info }), tkt_quote: async () => ({ spots_left: 3 }) })
  assert.equal((await open.actions['pass-link'](open.req('GET', null, '?key=afro-jan7'), open.ctx)).state, 'open')
  const noCap = passes({ tkt_pass_info: async () => ({ ...info }), tkt_quote: async () => ({ spots_left: null }) })
  assert.equal((await noCap.actions['pass-link'](noCap.req('GET', null, '?key=afro-jan7'), noCap.ctx)).state, 'open')
  const look = passes({ tkt_pass_info: async () => ({ ...info }), tkt_quote: async () => ({ spots_left: 3 }) }, { ip: '192.0.2.50' })
  for (let i = 0; i < 60; i++) await look.actions['pass-link'](look.req('GET', null, '?key=afro-jan7'), look.ctx)
  await rejects(look.actions['pass-link'](look.req('GET', null, '?key=afro-jan7'), look.ctx), 429)
}
{
  resetLimits()
  const w = passes({ tkt_pass_info: async () => ({ kind: 'multi', state: 'open', pass: { due_cents: 0 }, event: { id: EV.id } }), tkt_pass_claim: async () => ({ state: 'claimed', seat_id: S1, seat: seat() }),
    tkt_seats_json: async () => [seat({ pass: { due_cents: 0 } })] })
  const r = await w.actions['pass-claim'](w.req('POST', { key: 'afro-jan7', name: 'Kofi' }), w.ctx)
  assert.equal(r.state, 'claimed'); assert.equal(w.queued.length, 1, 'the ticket e-mail is queued'); await Promise.all(w.queued)
  assert.ok(w.calls.includes('tkt_seats_json'))
  for (let i = 0; i < 9; i++) await w.actions['pass-claim'](w.req('POST', { key: 'afro-jan7', name: 'Kofi' }), w.ctx)
  await rejects(w.actions['pass-claim'](w.req('POST', { key: 'afro-jan7', name: 'Kofi' }), w.ctx), 429)
}

// ── the root short link's preview card names highenergy.app/<name>
{
  const fake = async (url) => {
    const u = String(url)
    if (u.includes('/rpc/pass_link_preview')) return { ok: true, json: async () => ({ event_id: EV.id, label: 'Afro', due_cents: 0 }) }
    if (u.includes('/rest/v1/events')) return { ok: true, json: async () => [EV] }
    return { ok: false, json: async () => null }
  }
  const res = await passPage('afro-jan7', 'https://highenergy.app', fake, { root: true })
  assert.ok(res, 'a card'); const html = await res.text()
  assert.match(html, /og:url" content="https:\/\/highenergy\.app\/afro-jan7"/)
  assert.doesNotMatch(html, /location\.replace/); assert.match(html, /href="\/afro-jan7\?app=1"/)
  assert.match(html, /AFRO Plus Dancehall/i)
  const old = await passPage('afro-jan7', 'https://highenergy.app', fake)
  assert.match(await old.text(), /og:url" content="https:\/\/highenergy\.app\/p\/afro-jan7"/)
  const none = await passPage('nope', 'https://highenergy.app', async () => ({ ok: false, json: async () => null }), { root: true })
  assert.equal(none, null, 'not a pass: no card (the normal 404 runs)')
}

// ── a forwarded pass ticket: the friend's claim e-mails the FRIEND (their own key), never the sender, and a second hop is refused by the database
{
  resetLimits()
  const w = ctxWith({ seats: [seat({ pass: { due_cents: 0 } })] })
  const queued = []
  const calls = []
  const rpc = async (fn, args) => { calls.push(fn); if (fn === 'tkt_claim') { if (args.p_token === 'B'.repeat(32)) { const e = new Error('already_sent: Already sent once'); e.status = 409; e.code = 'already_sent'; throw e } return { ok: true, seat: { seat_id: S1 }, view_path: '/t/VIEW123456' } } return w.ctx.svc(fn, args) }
  class ApiErr extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }
  const h = { ApiError: ApiErr, needSvc: () => rpc, needStripe: () => { throw new Error('no') }, paymentsOn: () => false, stripeMode: () => null, siteOrigin: () => 'https://highenergy.app',
    requireSignedIn: async () => ({ id: '00000000-0000-4000-a000-0000000000f7', email: 'friend@example.test' }), requireManager: async () => ({}), requireAdmin: async () => ({}), optionalUser: async () => null, isAdmin: async () => false, readJson: async (r) => r.body }
  const t = makeTicketActions(h)
  const ctx = { ...w.ctx, waitUntil: (p) => queued.push(p), now: () => Date.now() }
  const req = (token) => ({ method: 'POST', url: '/api/rsvp/claim', body: { token, agreement_accepted: true, name: 'Friend Seven' }, headers: { 'x-forwarded-for': '198.51.100.9' } })
  const out = await t.claim(req('A'.repeat(32)), ctx)
  assert.equal(out.ok, true); assert.equal(queued.length, 1, "the friend's e-mail is queued"); await Promise.all(queued)
  assert.deepEqual(w.sent[0].body.to, ['friend@example.test'], 'the friend, not the sender')
  const key = w.sent[0].headers['Idempotency-Key'] || w.sent[0].headers['idempotency-key']
  assert.match(key, new RegExp('^ticket/' + S1 + '/h-00000000$'), 'keyed to the seat AND the new holder, so the sender e-mail does not swallow it')
  assert.match(w.sent[0].body.html, /Free pass/)
  queued.length = 0
  await rejects(t.claim(req('B'.repeat(32)), ctx), 409); assert.equal(queued.length, 0, 'a refused second hop sends nothing')
}

console.log('ticket email + claim link tests passed')
