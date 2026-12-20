// Promoter pass actions (api/_lib/passActions.js), driven directly with fake helpers: no network, no Stripe, no database.
import assert from 'node:assert/strict'
import { makePassActions } from './passActions.js'

class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }
const U = '00000000-0000-4000-a000-0000000000b1', M = '00000000-0000-4000-a000-0000000000b2', EV = 'eeeeeeee-0000-4000-8000-000000000001'
const PID = 'ffffffff-0000-4000-8000-0000000000aa', SEAT = 'dddddddd-0000-4000-8000-0000000000d1'
const TOKEN = 'a'.repeat(32)

function build({ env = {}, svc = {}, user = U, manager = false, admin = false, stripe = null, signedIn = true, publishable = true } = {}) {
  const calls = []
  const rpc = async (fn, args) => { calls.push({ fn, args }); const f = svc[fn]; if (!f) throw new ApiError(502, 'db_error', 'missing function ' + fn); return f(args) }
  const ctx = { env: { STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'whsec_x', ...(publishable ? { STRIPE_PUBLISHABLE_KEY: 'pk_test_abcdefgh12345' } : {}), ...env }, svc: rpc, log: () => {}, fetch: async () => ({}), stripe: () => stripe }
  const h = { ApiError, needSvc: (c) => c.svc, needStripe: () => { if (!stripe) throw new ApiError(503, 'payments_off', 'off'); return stripe },
    paymentsOn: (e) => !!(e.STRIPE_SECRET_KEY && e.STRIPE_WEBHOOK_SECRET), stripeMode: (e) => (String(e.STRIPE_SECRET_KEY).startsWith('sk_live') ? 'live' : 'test'), siteOrigin: () => 'https://x.test',
    requireSignedIn: async () => { if (!signedIn) throw new ApiError(401, 'unauthorized', 'Sign in first'); return { id: user } },
    requireManager: async () => { if (!manager) throw new ApiError(403, 'forbidden', 'no'); return { id: user } },
    requireAdmin: async () => { if (!admin) throw new ApiError(403, 'forbidden', 'Admins only'); return { id: user } },
    optionalUser: async () => (signedIn ? { id: user } : null), isAdmin: async () => admin,
    readJson: async (req) => req.body }
  const checkouts = []
  const tix = { _internal: { checkoutFor: async (req, c, s, ans, o) => { checkouts.push({ ans, o }); return { url: 'https://stripe.test/pay' } }, seatMeta: (ids, m) => ({ seat_ids: ids.join(','), ...m }), canManage: async () => manager, maybe: async (p) => { try { return await p } catch { return undefined } } } }
  const p = makePassActions(h, tix)
  return { ...p, ctx, calls, checkouts }
}
const req = (method, body, query = '') => ({ method, url: '/api/rsvp/x' + query, body, headers: {} })
const rejects = async (p, status, code) => { try { await p } catch (e) { assert.equal(e.status, status, e.message); if (code) assert.equal(e.code, code); return e } assert.fail('expected a ' + status) }
const PASS = { id: PID, label: 'Benga', slug: 'benga', kind: 'link', face_cents: 2000, due_cents: 1600, pct_off: 20, qty: 50, view_token: 'v'.repeat(32) }
const CREATE = { event_id: EV, kind: 'link', label: ' Benga ', tier_id: 'ga', due_cents: 1600, qty: 50, hold: false, slug: 'benga', name: 'Promoter', email: 'p@example.test' }

// ── settings: who may make passes, and only an admin changes them
{
  const w = build({ svc: { tkt_pass_settings_get: async () => ({ mode: 'admins', cap_cents: 40000, one_comp: true }) } })
  assert.equal((await w.actions['pass-settings'](req('GET'), w.ctx)).can_create, false, 'admins mode: a non-admin cannot')
  const a = build({ admin: true, svc: { tkt_pass_settings_get: async () => ({ mode: 'admins', cap_cents: 40000, one_comp: true }) } })
  assert.equal((await a.actions['pass-settings'](req('GET'), a.ctx)).can_create, true)
  const o = build({ svc: { tkt_pass_settings_get: async () => ({ mode: 'owners', cap_cents: 40000, one_comp: true }) } })
  const s = await o.actions['pass-settings'](req('GET'), o.ctx); assert.equal(s.can_create, true); assert.equal(s.express, true)
  await rejects(o.actions['pass-settings'](req('POST', { mode: 'owners' }), o.ctx), 403)
  const off = build({ svc: { tkt_pass_settings_get: async () => ({ mode: 'off', cap_cents: 40000, one_comp: true }) } })
  assert.equal((await off.actions['pass-settings'](req('GET'), off.ctx)).can_create, false)
  const set = build({ admin: true, svc: { tkt_pass_settings_set: async (x) => ({ mode: x.p_mode || 'off', cap_cents: x.p_cap_cents ?? 40000, one_comp: x.p_one_comp ?? true }) } })
  await rejects(set.actions['pass-settings'](req('POST', { mode: 'everyone' }), set.ctx), 400, 'validation')
  await rejects(set.actions['pass-settings'](req('POST', { cap_cents: -5 }), set.ctx), 400)
  const done = await set.actions['pass-settings'](req('POST', { mode: 'owners', cap_cents: 60000, one_comp: false }), set.ctx)
  assert.deepEqual(set.calls[0].args, { p_actor: U, p_mode: 'owners', p_cap_cents: 60000, p_one_comp: false }); assert.equal(done.cap_cents, 60000)
  const missing = build({}); const e = await rejects(missing.actions['pass-settings'](req('GET'), missing.ctx), 503, 'not_ready'); assert.match(e.message, /not switched on/)
}
// ── create: a manager makes it; the price is the promoter's, validated by the database; the answer carries share links
{
  const out = { pass: PASS, links: [{ token: TOKEN, kind: 'multi' }], event: { id: EV }, giveaway: { used_cents: 20000, cap_cents: 40000 } }
  const w = build({ manager: true, svc: { tkt_pass_create: async () => out } })
  const r = await w.actions['pass-create'](req('POST', CREATE), w.ctx)
  assert.equal(r.links[0].url, 'https://x.test/benga', 'a named link is the short root address'); assert.equal(r.links[0].key, 'benga')
  const a = w.calls[0].args
  assert.equal(a.p_label, 'Benga'); assert.equal(a.p_due_cents, 1600); assert.equal(a.p_qty, 50); assert.equal(a.p_slug, 'benga'); assert.equal(a.p_kind, 'link'); assert.equal(a.p_livemode, false); assert.equal(a.p_is_admin, false)
  const noName = build({ manager: true, svc: { tkt_pass_create: async () => ({ ...out, pass: { ...PASS, slug: null } }) } })
  assert.equal((await noName.actions['pass-create'](req('POST', { ...CREATE, slug: '' }), noName.ctx)).links[0].url, 'https://x.test/p/' + TOKEN, 'no name: the token')
  await rejects(build({ manager: false }).actions['pass-create'](req('POST', CREATE), build({ manager: false }).ctx), 403)
  for (const bad of [{ kind: 'x' }, { event_id: 'nope' }, { qty: 'many' }, { qty: 1.5 }, { due_cents: 'free' }, { tier_id: 'a b' }, { expires_at: 'tomorrow-ish' }, { website: 'spam.example' }]) {
    const x = build({ manager: true, svc: { tkt_pass_create: async () => out } }); await rejects(x.actions['pass-create'](req('POST', { ...CREATE, ...bad }), x.ctx), 400); assert.equal(x.calls.length, 0, 'nothing reaches the database: ' + JSON.stringify(bad))
  }
  await rejects(w.actions['pass-create'](req('GET'), w.ctx), 405)
  // a priced pass on a LIVE key is refused (503) before anything is made; a free one is not
  const live = build({ manager: true, env: { STRIPE_SECRET_KEY: 'sk_live_fake', STRIPE_PUBLISHABLE_KEY: 'pk_live_abcdefgh12345' }, svc: { tkt_pass_create: async () => out } })
  const e = await rejects(live.actions['pass-create'](req('POST', CREATE), live.ctx), 503, 'payments_off'); assert.match(e.message, /Free passes work now/); assert.equal(live.calls.length, 0)
  await live.actions['pass-create'](req('POST', { ...CREATE, due_cents: 0 }), live.ctx)
  const ok = build({ manager: true, env: { STRIPE_SECRET_KEY: 'sk_live_fake', PASSES_PAID_LIVE: 'on' }, svc: { tkt_pass_create: async () => out } })
  await ok.actions['pass-create'](req('POST', CREATE), ok.ctx); assert.equal(ok.calls[0].args.p_livemode, true)
  const off = build({ manager: true, env: { STRIPE_WEBHOOK_SECRET: '' }, svc: { tkt_pass_create: async () => out } })
  await rejects(off.actions['pass-create'](req('POST', CREATE), off.ctx), 503, 'payments_off'); await off.actions['pass-create'](req('POST', { ...CREATE, due_cents: 0 }), off.ctx)
  const dbErr = build({ manager: true, svc: { tkt_pass_create: async () => { throw new ApiError(409, 'over_cap', 'That would give away $420') } } })
  await rejects(dbErr.actions['pass-create'](req('POST', CREATE), dbErr.ctx), 409, 'over_cap')
}
// ── the link page: counts an open, tells whether paying works
{
  const info = { kind: 'multi', state: 'open', pass: PASS, left: 20, event: { id: EV }, from_short: 'Benga', own: false, mine: null }
  const w = build({ signedIn: false, svc: { tkt_pass_info: async () => info } })
  const r = await w.actions['pass-link'](req('GET', null, '?key=benga'), w.ctx)
  assert.equal(r.pay.available, true); assert.equal(r.pay.express, true); assert.equal(w.calls[0].args.p_count, true); assert.equal(w.calls[0].args.p_user_id, null)
  await rejects(w.actions['pass-link'](req('GET', null, '?key=a'), w.ctx), 404); await rejects(w.actions['pass-link'](req('GET', null, '?key=bad%20key'), w.ctx), 404)
  const none = build({ svc: { tkt_pass_info: async () => null } }); await rejects(none.actions['pass-link'](req('GET', null, '?key=benga'), none.ctx), 404)
  const live = build({ env: { STRIPE_SECRET_KEY: 'sk_live_fake' }, svc: { tkt_pass_info: async () => info } })
  const l = await live.actions['pass-link'](req('GET', null, '?key=benga'), live.ctx); assert.equal(l.pay.available, false); assert.equal(l.pay.express, false); assert.match(l.pay.message, /not open yet/)
  const fl = build({ env: { STRIPE_SECRET_KEY: 'sk_live_fake' }, svc: { tkt_pass_info: async () => ({ ...info, pass: { ...PASS, due_cents: 0 } }) } })
  const free = await fl.actions['pass-link'](req('GET', null, '?key=benga'), fl.ctx)
  assert.equal(free.pay.available, true, 'a free pass needs no card')
  // a recipient never gets a count: no qty / opens / left, just limited: true while open
  assert.equal(r.pass.qty, undefined); assert.equal(r.pass.opens, undefined); assert.equal(r.left, undefined); assert.equal(r.limited, true)
  assert.doesNotMatch(JSON.stringify(r), /"(qty|left|opens|remaining|claimed_count)"/)
  const signed = build({ svc: { tkt_pass_info: async () => ({ ...info, pass: { ...PASS, opens: 5 } }), tkt_quote: async () => ({ spots_left: 9 }) } })
  const sg = await signed.actions['pass-link'](req('GET', null, '?key=benga'), signed.ctx); assert.equal(sg.left, undefined); assert.equal(sg.pass.opens, undefined)
  const shut = build({ signedIn: false, svc: { tkt_pass_info: async () => ({ ...info, state: 'sold_out', left: 0 }) } })
  const sh = await shut.actions['pass-link'](req('GET', null, '?key=benga'), shut.ctx); assert.equal(sh.state, 'sold_out'); assert.equal(sh.limited, false); assert.equal(sh.left, undefined)
  const seatMine = build({ svc: { tkt_pass_info: async () => ({ ...info, mine: { state: 'claimed', seat: { seat_no: 3, seat_count: 10, seat_label: '3 of 10', pass: { id: PID, qty: 50 } } } }), tkt_quote: async () => ({ spots_left: 9 }) } })
  const sm = await seatMine.actions['pass-link'](req('GET', null, '?key=benga'), seatMine.ctx); assert.equal(sm.mine.seat.seat_label, undefined); assert.equal(sm.mine.seat.pass.qty, undefined)
  // the link's sender, the event's owner or an admin keep the numbers
  const own = build({ svc: { tkt_pass_info: async () => ({ ...info, own: true }) } })
  const o = await own.actions['pass-link'](req('GET', null, '?key=benga'), own.ctx); assert.equal(o.left, 20); assert.equal(o.pass.qty, 50)
  const mgr = build({ manager: true, svc: { tkt_pass_info: async () => info, tkt_quote: async () => ({ spots_left: 9 }) } })
  const m = await mgr.actions['pass-link'](req('GET', null, '?key=benga'), mgr.ctx); assert.equal(m.left, 20); assert.equal(m.pass.qty, 50)
  // a bundle's holder keeps how many they were handed
  const bun = build({ svc: { tkt_pass_info: async () => ({ ...info, kind: 'bundle', left: 4 }) } })
  const bb = await bun.actions['pass-link'](req('GET', null, '?key=' + TOKEN), bun.ctx); assert.equal(bb.left, 4); assert.equal(bb.pass.qty, undefined)
}
// ── claim: free -> a ticket; priced -> the payment (express with a publishable key, hosted without); the price is the database's
const FREE_INFO = { kind: 'seat', state: 'open', pass: { ...PASS, due_cents: 0 }, mine: null }
const PRICED_INFO = { kind: 'multi', state: 'open', pass: PASS, mine: null }
const CLAIMED = { state: 'pay', seat_id: SEAT, amount_cents: 1600, seat: { status: 'pending' }, pass: PASS, event: { id: EV } }
const PAYSTART = { seat_id: SEAT, order_id: 'o1', amount_cents: 1600, event_id: EV, pass_id: PID, title: 'Pass Night', label: 'Benga', tier_name: 'GA', email: 'g@example.test', hold_until: '2027-01-01T00:00:00Z', payment_intent: null }
{
  const w = build({ svc: { tkt_pass_info: async () => FREE_INFO, tkt_pass_claim: async () => ({ state: 'claimed', seat_id: SEAT, amount_cents: 0, seat: { status: 'comp' } }) } })
  const r = await w.actions['pass-claim'](req('POST', { key: TOKEN, name: 'Guest One', email: 'g@example.test' }), w.ctx)
  assert.equal(r.state, 'claimed'); assert.deepEqual(Object.keys(w.calls.map((c) => c.fn).reduce((o, f) => ({ ...o, [f]: 1 }), {})), ['tkt_pass_info', 'tkt_pass_claim', 'tkt_seats_json'], 'a free pass never touches Stripe (the last read is the ticket e-mail)')
  assert.equal(w.calls[1].args.p_name, 'Guest One'); assert.equal(w.calls[1].args.p_user_id, U)
  await rejects(build({ signedIn: false }).actions['pass-claim'](req('POST', { key: TOKEN }), build({ signedIn: false }).ctx), 401)
  await rejects(w.actions['pass-claim'](req('POST', { key: 'x' }), w.ctx), 404)
}
{ // express: a PaymentIntent for exactly the locked price
  const made = []; const stripe = { paymentIntents: { create: async (p, o) => { made.push({ p, o }); return { id: 'pi_test_abc123', client_secret: 'pi_test_abc123_secret_x', status: 'requires_payment_method', amount: p.amount } }, retrieve: async () => { throw new Error('no') } } }
  const w = build({ stripe, svc: { tkt_pass_info: async () => PRICED_INFO, tkt_pass_claim: async () => CLAIMED, tkt_pass_pay_start: async () => PAYSTART, tkt_pass_attach_pi: async () => 1 } })
  const r = await w.actions['pass-claim'](req('POST', { key: 'benga', name: 'Guest One', email: 'g@example.test', price_cents: 1 }), w.ctx)
  assert.equal(r.state, 'pay'); assert.equal(r.pay.mode, 'express'); assert.equal(r.pay.client_secret, 'pi_test_abc123_secret_x'); assert.equal(r.pay.publishable_key, 'pk_test_abcdefgh12345'); assert.equal(r.pay.amount_cents, 1600)
  assert.equal(made[0].p.amount, 1600, 'the amount is the database price, never the browser'); assert.equal(made[0].p.currency, 'usd'); assert.equal(made[0].p.metadata.kind, 'pass'); assert.equal(made[0].p.metadata.seat_ids, SEAT)
  assert.equal(made[0].p.receipt_email, 'g@example.test'); assert.match(made[0].o.idempotencyKey, /^pass-pi-/); assert.deepEqual(w.calls.at(-1).args, { p_user_id: U, p_seat_ids: [SEAT], p_payment_intent: 'pi_test_abc123' })
  // an open PaymentIntent of the right amount is reused, a wrong one is replaced
  const reuse = build({ stripe: { paymentIntents: { create: async () => assert.fail('no new intent'), retrieve: async () => ({ id: 'pi_test_old111', client_secret: 'sec', status: 'requires_payment_method', amount: 1600 }) } },
    svc: { tkt_pass_info: async () => PRICED_INFO, tkt_pass_claim: async () => CLAIMED, tkt_pass_pay_start: async () => ({ ...PAYSTART, payment_intent: 'pi_test_old111' }) } })
  assert.equal((await reuse.actions['pass-claim'](req('POST', { key: 'benga', name: 'G', email: 'g@example.test' }), reuse.ctx)).pay.payment_intent, 'pi_test_old111')
  // paid already (the tab was closed after paying): the seat is applied and the answer is the ticket
  const paidTwice = build({ stripe: { paymentIntents: { create: async () => assert.fail('no'), retrieve: async () => ({ id: 'pi_test_done11', status: 'succeeded', amount: 1600, metadata: { seat_ids: SEAT, kind: 'pass' } }) } },
    svc: { tkt_pass_info: async () => PRICED_INFO, tkt_pass_claim: async () => CLAIMED, tkt_pass_pay_start: async () => ({ ...PAYSTART, payment_intent: 'pi_test_done11' }), tkt_stripe_apply: async () => ({ status: 'applied' }), tkt_seats_json: async () => [{ seat_id: SEAT, status: 'paid' }] } })
  const pd = await paidTwice.actions['pass-claim'](req('POST', { key: 'benga', name: 'G', email: 'g@example.test' }), paidTwice.ctx)
  assert.equal(pd.state, 'claimed'); assert.equal(pd.seat.status, 'paid')
}
{ // hosted Checkout when there is no publishable key (or one of the other mode)
  for (const env of [{}, { STRIPE_PUBLISHABLE_KEY: 'pk_live_abcdefgh12345' }]) {
    const w = build({ publishable: false, env, stripe: {}, svc: { tkt_pass_info: async () => PRICED_INFO, tkt_pass_claim: async () => CLAIMED, tkt_pass_pay_start: async () => PAYSTART } })
    const r = await w.actions['pass-claim'](req('POST', { key: 'benga', name: 'G', email: 'g@example.test' }), w.ctx)
    assert.equal(r.pay.mode, 'hosted'); assert.equal(r.pay.checkout_url, 'https://stripe.test/pay')
    assert.equal(w.checkouts[0].ans.line_items[0].unit_cents, 1600); assert.equal(w.checkouts[0].o.successPath, '/p/benga?paid=1'); assert.equal(w.checkouts[0].o.meta.kind, 'pass'); assert.deepEqual(w.checkouts[0].o.ids, [SEAT])
  }
}
{ // a priced pass that cannot be paid now is not claimed at all
  const w = build({ env: { STRIPE_SECRET_KEY: 'sk_live_fake' }, svc: { tkt_pass_info: async () => PRICED_INFO, tkt_pass_claim: async () => assert.fail('claimed') } })
  const e = await rejects(w.actions['pass-claim'](req('POST', { key: 'benga', name: 'G', email: 'g@example.test' }), w.ctx), 503, 'payments_off'); assert.match(e.message, /not open yet/)
  // a guest who already has it (already paid / pending) is shown it, even with payments off
  const mine = build({ env: { STRIPE_SECRET_KEY: 'sk_live_fake' }, svc: { tkt_pass_info: async () => ({ ...PRICED_INFO, mine: { seat_id: SEAT } }), tkt_pass_claim: async () => ({ state: 'already', seat_id: SEAT, seat: { status: 'paid' } }) } })
  assert.equal((await mine.actions['pass-claim'](req('POST', { key: 'benga', name: 'G', email: 'g@example.test' }), mine.ctx)).state, 'already')
}
// ── confirm: Stripe is asked, never the browser
{
  const pi = (o = {}) => ({ id: 'pi_test_abc123', status: 'succeeded', amount: 1600, metadata: { kind: 'pass', seat_ids: SEAT }, ...o })
  const mk = (p, extra = {}) => build({ stripe: { paymentIntents: { retrieve: async () => p } }, svc: { tkt_seats_json: async () => [{ seat_id: SEAT, status: 'pending', due_cents: 1600, pass: { label: 'Benga' } }], tkt_stripe_apply: async () => ({ status: 'applied' }), ...extra } })
  const w = mk(pi())
  const r = await w.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_test_abc123' }), w.ctx)
  assert.equal(r.state, 'claimed'); const ap = w.calls.find((c) => c.fn === 'tkt_stripe_apply').args
  assert.equal(ap.p_paid, true); assert.deepEqual(ap.p_seat_ids, [SEAT]); assert.equal(ap.p_payment_intent, 'pi_test_abc123'); assert.equal(ap.p_stripe_event, 'pi:pi_test_abc123')
  await rejects(mk(pi({ amount: 1000 })).actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_test_abc123' }), mk(pi()).ctx), 409, 'not_paid')
  const wrongSeat = mk(pi({ metadata: { kind: 'pass', seat_ids: 'dddddddd-0000-4000-8000-0000000000d2' } })); await rejects(wrongSeat.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_test_abc123' }), wrongSeat.ctx), 409, 'not_paid')
  const notPass = mk(pi({ metadata: { seat_ids: SEAT } })); await rejects(notPass.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_test_abc123' }), notPass.ctx), 409, 'not_paid')
  const failed = mk(pi({ status: 'requires_payment_method' })); await rejects(failed.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_test_abc123' }), failed.ctx), 409, 'not_paid')
  assert.equal(failed.calls.some((c) => c.fn === 'tkt_stripe_apply'), false, 'nothing is paid when Stripe says no')
  const proc = mk(pi({ status: 'processing' })); assert.equal((await proc.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_test_abc123' }), proc.ctx)).state, 'processing')
  await rejects(w.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'nope' }), w.ctx), 400)
  const already = build({ stripe: { paymentIntents: { retrieve: async () => assert.fail('no call') } }, svc: { tkt_seats_json: async () => [{ seat_id: SEAT, status: 'paid', due_cents: 1600, pass: { label: 'x' } }] } })
  assert.equal((await already.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_test_abc123' }), already.ctx)).state, 'claimed')
  const notPassSeat = build({ stripe: {}, svc: { tkt_seats_json: async () => [{ seat_id: SEAT, status: 'pending', due_cents: 1600, pass: null }] } }); await rejects(notPassSeat.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_test_abc123' }), notPassSeat.ctx), 404)
  // the webhook's side of the same thing: only a pass intent, only a succeeded one
  const hook = build({ svc: { tkt_stripe_apply: async () => ({ status: 'applied' }) } })
  assert.equal((await hook.applyIntent(hook.ctx, hook.ctx.svc, pi(), 'evt_1')).status, 'applied'); assert.equal(hook.calls[0].args.p_stripe_event, 'evt_1')
  assert.equal((await hook.applyIntent(hook.ctx, hook.ctx.svc, pi({ status: 'processing' }), 'evt_2')).status, 'ignored'); assert.equal((await hook.applyIntent(hook.ctx, hook.ctx.svc, { id: 'pi_x', status: 'succeeded', metadata: {} }, 'evt_3')).status, 'ignored')
}
// ── holder: send / take back / keep, stats and manage
{
  const w = build({ svc: { tkt_pass_mine: async () => [{ pass: PASS, units: [{ seat_id: SEAT, state: 'sent', token: TOKEN }, { seat_id: 'x', state: 'held', token: null }] }], tkt_pass_send: async () => ({ state: 'sent', token: TOKEN, event: { title: 'Pass Night' } }),
    tkt_pass_takeback: async () => ({ state: 'held' }), tkt_pass_keep: async () => ({ state: 'claimed', seat_id: SEAT }) } })
  const m = await w.actions['pass-mine'](req('GET'), w.ctx); assert.equal(m.batches[0].units[0].url, 'https://x.test/p/' + TOKEN); assert.equal(m.batches[0].units[1].url, null)
  const s = await w.actions['pass-send'](req('POST', { seat_id: SEAT }), w.ctx); assert.equal(s.url, 'https://x.test/p/' + TOKEN); assert.match(s.share.title, /Pass Night/)
  assert.equal((await w.actions['pass-takeback'](req('POST', { seat_id: SEAT }), w.ctx)).state, 'held')
  assert.equal((await w.actions['pass-keep'](req('POST', { seat_id: SEAT, name: 'DJ', email: 'd@example.test' }), w.ctx)).state, 'claimed')
  for (const a of ['pass-send', 'pass-takeback', 'pass-keep']) await rejects(w.actions[a](req('POST', { seat_id: 'bad' }), w.ctx), 400)
  await rejects(w.actions['pass-send'](req('GET'), w.ctx), 405)
  const st = build({ manager: true, svc: { tkt_pass_event: async () => ({ event_id: EV, created_by: M }), tkt_pass_stats: async (a) => ({ role: a.p_manager ? 'owner' : 'partner', pass: PASS, links: a.p_manager ? [{ token: TOKEN, kind: 'multi' }] : null }) } })
  const sr = await st.actions['pass-stats'](req('GET', null, '?id=' + PID), st.ctx); assert.equal(sr.role, 'owner'); assert.equal(sr.links[0].url, 'https://x.test/benga'); assert.equal(st.calls[1].args.p_manager, true)
  const part = build({ manager: false, svc: { tkt_pass_event: async () => ({ event_id: EV, created_by: M }), tkt_pass_stats: async (a) => ({ role: 'partner', pass: PASS, links: null }) } })
  assert.equal((await part.actions['pass-stats'](req('GET', null, '?id=' + PID), part.ctx)).links, null)
  await rejects(part.actions['pass-stats'](req('GET', null, '?id=nope'), part.ctx), 400)
  const mg = build({ manager: false, svc: { tkt_pass_event: async () => ({ event_id: EV, created_by: M }), tkt_pass_manage: async () => PASS } })
  await rejects(mg.actions['pass-manage'](req('POST', { id: PID, op: 'close' }), mg.ctx), 403, 'forbidden'); assert.equal(mg.calls.some((c) => c.fn === 'tkt_pass_manage'), false)
  const own = build({ user: M, manager: false, svc: { tkt_pass_event: async () => ({ event_id: EV, created_by: M }), tkt_pass_manage: async () => PASS } })
  assert.equal((await own.actions['pass-manage'](req('POST', { id: PID, op: 'pause' }), own.ctx)).ok, true)
  await rejects(own.actions['pass-manage'](req('POST', { id: PID, op: 'explode' }), own.ctx), 400)
  const pr = build({ svc: { tkt_pass_partner_claim: async () => ({ pass_id: PID }) } })
  assert.equal((await pr.actions['pass-partner'](req('POST', { key: 'v'.repeat(32) }), pr.ctx)).pass_id, PID); await rejects(pr.actions['pass-partner'](req('POST', { key: 'short' }), pr.ctx), 404)
  const ev = build({ manager: true, svc: { tkt_pass_report: async (a) => ({ role: 'manager', passes: [{ ...PASS, links: [{ token: TOKEN, kind: 'multi' }] }], asked: a }) } })
  const er = await ev.actions['pass-event'](req('GET', null, '?event_id=' + EV), ev.ctx); assert.equal(er.passes[0].links[0].url, 'https://x.test/benga'); assert.equal(ev.calls[0].args.p_manager, true)
  await rejects(ev.actions['pass-event'](req('GET', null, '?event_id=x'), ev.ctx), 400)
}
console.log('pass action tests passed')

// ── pass-where: where a link that can't be claimed any more sends people (event id + yes/no only; opens never counted)
{
  const base = { kind: 'multi', state: 'open', pass: PASS, left: 20, event: { id: EV }, from_short: 'Benga', own: false, mine: null }
  const w = build({ signedIn: false, svc: { tkt_pass_info: async () => base, tkt_quote: async () => ({ spots_left: 5 }) } })
  const o = await w.actions['pass-where'](req('GET', null, '?key=afro-jan7'), w.ctx)
  assert.deepEqual(o, { open: true, event_id: EV }); assert.equal(w.calls[0].args.p_count, false, 'a lookup never counts an open')
  for (const st of ['sold_out', 'closed', 'expired', 'paused']) {
    const c = build({ svc: { tkt_pass_info: async () => ({ ...base, state: st }) } })
    assert.deepEqual(await c.actions['pass-where'](req('GET', null, '?key=afro-jan7'), c.ctx), { open: false, event_id: EV }, st)
  }
  const full = build({ svc: { tkt_pass_info: async () => base, tkt_quote: async () => ({ spots_left: 0 }) } })
  assert.equal((await full.actions['pass-where'](req('GET', null, '?key=afro-jan7'), full.ctx)).open, false, 'no spots left on the event')
  const seat = build({ svc: { tkt_pass_info: async () => ({ ...base, kind: 'seat' }) } }); await rejects(seat.actions['pass-where'](req('GET', null, '?key=' + TOKEN), seat.ctx), 404)
  const none = build({ svc: { tkt_pass_info: async () => null } }); await rejects(none.actions['pass-where'](req('GET', null, '?key=nope-nope'), none.ctx), 404)
  await rejects(w.actions['pass-where'](req('GET', null, '?key=a%20b'), w.ctx), 404)
  assert.doesNotMatch(JSON.stringify(o), /left|qty|Benga|token/)
}
console.log('pass-where tests passed')

// ── multi-ticket 'person' links: pass-create link_counts + multi-seat paid claim / confirm
{
  const SEAT2 = '33333333-3333-4333-8333-333333333334'
  const TOKEN2 = 'b'.repeat(32)
  const w = build({
    manager: true,
    svc: {
      tkt_pass_create: async (a) => ({
        pass: { ...PASS, kind: 'person', qty: a.p_qty, slug: null },
        links: [
          { token: TOKEN, kind: 'seat', seat_count: 2 },
          { token: TOKEN2, kind: 'seat', seat_count: 3 },
        ],
        event: { id: EV, title: 'NYE Ball' },
        giveaway: { used_cents: 0, cap_cents: 40000 },
      }),
    },
  })
  const created = await w.actions['pass-create'](req('POST', {
    event_id: EV, kind: 'person', label: 'VIP', due_cents: 0, qty: 1,
    link_counts: [2, 3], recipient_names: ['Jordan', 'Sam'], name: 'Host', email: 'h@example.test',
  }), w.ctx)
  assert.equal(created.ok, true)
  const createCall = w.calls.find((c) => c.fn === 'tkt_pass_create')
  assert.equal(createCall.args.p_qty, 5, 'qty is summed from link_counts')
  assert.deepEqual(createCall.args.p_link_counts, [2, 3])
  assert.equal(created.links.length, 2)
  assert.equal(created.links[0].seat_count, 2)
  assert.equal(created.links[1].seat_count, 3)

  // rejects invalid link_counts
  await rejects(w.actions['pass-create'](req('POST', { event_id: EV, kind: 'bundle', label: 'B', due_cents: 0, qty: 2, link_counts: [2] }), w.ctx), 400)
  await rejects(w.actions['pass-create'](req('POST', { event_id: EV, kind: 'person', label: 'P', due_cents: 0, qty: 11, link_counts: [11] }), w.ctx), 400)
  await rejects(w.actions['pass-create'](req('POST', { event_id: EV, kind: 'person', label: 'P', due_cents: 0, qty: 60, link_counts: [10, 10, 10, 10, 10, 10] }), w.ctx), 400)

  // paid multi-seat claim + confirm: charges 2 * 1600 = 3200 in one PaymentIntent & attaches to both seats
  let createdPiArgs = null
  const paidMulti = build({
    env: { STRIPE_PUBLISHABLE_KEY: 'pk_test_1234567890' },
    stripe: {
      paymentIntents: {
        create: async (args) => { createdPiArgs = args; return { id: 'pi_multi_123', client_secret: 'cs_multi_123', status: 'requires_payment_method', amount: args.amount } },
        retrieve: async () => ({ id: 'pi_multi_123', status: 'succeeded', amount: 3200, metadata: { kind: 'pass', seat_ids: SEAT + ',' + SEAT2 } }),
      },
    },
    svc: {
      tkt_pass_info: async () => ({ kind: 'seat', state: 'open', seat_count: 2, pass: { ...PASS, kind: 'person', due_cents: 1600 }, event: { id: EV }, mine: null }),
      tkt_pass_claim: async () => ({ state: 'pay', seat_id: SEAT, seat_ids: [SEAT, SEAT2], seat_count: 2, amount_cents: 3200, pass: PASS }),
      tkt_pass_pay_start: async () => ({ seat_id: SEAT, seat_ids: [SEAT, SEAT2], seat_count: 2, unit_cents: 1600, amount_cents: 3200, order_id: 'o1', event_id: EV, title: 'NYE Ball', label: 'VIP', tier_name: 'GA', email: 'g@example.test', hold_until: '2026-12-31T23:00:00Z', pass_id: PID }),
      tkt_pass_attach_pi: async () => 2,
      tkt_seats_json: async (a) => a.p_seat_ids.map((id) => ({ seat_id: id, status: 'pending', due_cents: 1600, pass: { id: PID, label: 'VIP' } })),
      tkt_stripe_apply: async () => ({ status: 'applied' }),
    },
  })
  const claimed = await paidMulti.actions['pass-claim'](req('POST', { key: TOKEN, name: 'Jordan', email: 'j@example.test' }), paidMulti.ctx)
  assert.equal(claimed.state, 'pay')
  assert.equal(createdPiArgs.amount, 3200)
  assert.equal(createdPiArgs.metadata.seat_ids, SEAT + ',' + SEAT2)
  const attachCall = paidMulti.calls.find((c) => c.fn === 'tkt_pass_attach_pi')
  assert.deepEqual(attachCall.args.p_seat_ids, [SEAT, SEAT2])
  const confirmed = await paidMulti.actions['pass-confirm'](req('POST', { seat_id: SEAT, payment_intent: 'pi_multi_123' }), paidMulti.ctx)
  assert.equal(confirmed.state, 'claimed')
  assert.equal(confirmed.seats.length, 2)
}
console.log('multi-ticket pass action tests passed')
