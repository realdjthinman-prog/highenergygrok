// Party package actions (api/_lib/partyPackages.js), driven directly with fake helpers: no network, no Stripe, no database.
import assert from 'node:assert/strict'
import { makePartyActions } from './partyPackages.js'

class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }
const U = '00000000-0000-4000-a000-0000000000b1', M = '00000000-0000-4000-a000-0000000000b2', EV = 'eeeeeeee-0000-4000-8000-000000000001', PID = 'ffffffff-0000-4000-8000-0000000000aa'
const TOKEN = 'a'.repeat(32)

function build({ env = {}, svc = {}, user = U, manager = false, r2 = true } = {}) {
  const calls = []
  const rpc = async (fn, args) => { calls.push({ fn, args }); const f = svc[fn]; if (!f) throw new ApiError(502, 'db_error', 'missing function ' + fn); return f(args) }
  const puts = []; const gets = []
  const ctx = { env: { STRIPE_SECRET_KEY: 'sk_test_fake', ...env }, svc: rpc, log: () => {}, fetch: async () => ({}),
    privateR2: r2 ? () => ({ presignPut: async (k, o) => { puts.push({ k, o }); return 'https://r2.test/put/' + k }, presignGet: async (k, o) => { gets.push({ k, o }); return 'https://r2.test/get/' + k } }) : () => null }
  const h = { ApiError, needSvc: (c) => c.svc, needStripe: () => {}, paymentsOn: (e) => !!e.STRIPE_SECRET_KEY, stripeMode: (e) => (String(e.STRIPE_SECRET_KEY).startsWith('sk_live') ? 'live' : 'test'),
    siteOrigin: () => 'https://x.test', requireSignedIn: async () => ({ id: user }), requireManager: async () => { if (!manager) throw new ApiError(403, 'forbidden', 'no'); return { id: M } }, readJson: async (r) => r.body }
  const checkouts = []
  const tix = { _internal: { checkoutFor: async (req, c, s, ans, o) => { checkouts.push(o); return { url: 'https://stripe.test/pay' } }, seatMeta: (ids, m) => ({ seat_ids: ids.join(','), ...m }), canManage: async () => manager, maybe: async (p) => { try { return await p } catch { return null } } } }
  const p = makePartyActions(h, tix)
  return { ...p, ctx, calls, puts, gets, checkouts }
}
const req = (method, body, query = '') => ({ method, url: '/api/rsvp/x' + query, body, headers: {} })
const rejects = async (p, status, code) => { try { await p } catch (e) { assert.equal(e.status, status, e.message); if (code) assert.equal(e.code, code); return e } assert.fail('expected a ' + status) }

const BOOK = { event_id: EV, tier_id: 'birthday', honoree_name: ' Keisha Morgan ', honoree_birthday: '1995-01-07', consent: true, names: ['Marcus', '', 'Jasmine'], note: 'Bottle choice', photo: { key: 'party/' + U + '/k-orig.jpg', thumb_key: 'party/' + U + '/k-thumb.jpg', name: 'k.jpg', mime: 'image/jpeg', bytes: 1000, w: 100, h: 100 }, idempotency_key: 'book-key-0001', name: 'Tanya', email: 't@x.test' }
const ANS = { order_id: 'o1', party_id: PID, pending_seat_ids: ['s1', 's2', 's3', 's4'], first_view_id: 'v1', total_due_cents: 15000, cutoff: '2027-01-05' }

// ── party-book: Stripe test mode books and goes to Checkout; the browser's own price is never read
{
  const w = build({ svc: { tkt_party_book: async () => ANS } })
  const out = await w.actions['party-book'](req('POST', { ...BOOK, price_cents: 1 }), w.ctx)
  assert.equal(out.checkout_url, 'https://stripe.test/pay'); assert.equal(out.package_path, '/me/packages/' + PID); assert.equal(out.total_due_cents, 15000)
  const a = w.calls[0].args
  assert.equal(a.p_livemode, false); assert.equal(a.p_user_id, U); assert.equal(a.p_tier_id, 'birthday'); assert.equal(a.p_party.honoree_name, 'Keisha Morgan'); assert.equal(a.p_party.consent, true)
  assert.deepEqual(a.p_party.names, ['Marcus', '', 'Jasmine']); assert.ok(!('price_cents' in a) && !('p_price' in a), 'no price goes to the database')
  assert.equal(w.checkouts[0].successPath, '/me/packages/' + PID + '?paid=1'); assert.deepEqual(w.checkouts[0].ids, ANS.pending_seat_ids)
  assert.equal(w.checkouts[0].meta.party_id, PID)
  assert.equal(a.p_party.note, 'Bottle choice')
}
// ── the guest's note: plain text, trimmed; more than 120 characters is refused before anything is booked
{
  const w = build({ svc: { tkt_party_book: async () => ANS } })
  await w.actions['party-book'](req('POST', { ...BOOK, note: '  Cake at\nmidnight\u0000 ' + 'x'.repeat(5) + '  ' }), w.ctx)
  assert.equal(w.calls[0].args.p_party.note, 'Cake at midnight xxxxx')
  await w.actions['party-book'](req('POST', { ...BOOK, note: 'é'.repeat(120) }), w.ctx)
  assert.equal(w.calls[1].args.p_party.note.length, 120)
  await w.actions['party-book'](req('POST', { ...BOOK, note: 7 }), w.ctx)
  assert.equal(w.calls[2].args.p_party.note, '')
  const e = await rejects(w.actions['party-book'](req('POST', { ...BOOK, note: 'y'.repeat(121) }), w.ctx), 400, 'validation')
  assert.match(e.message, /120 characters/); assert.equal(w.calls.length, 3, 'nothing booked')
}
// ── a live Stripe key refuses package payments (503) before anything is booked, unless PARTY_PACKAGES_LIVE=on
{
  const w = build({ env: { STRIPE_SECRET_KEY: 'sk_live_fake' }, svc: { tkt_party_book: async () => ANS } })
  await rejects(w.actions['party-book'](req('POST', BOOK), w.ctx), 503, 'payments_off')
  assert.equal(w.calls.length, 0, 'nothing booked')
  const on = build({ env: { STRIPE_SECRET_KEY: 'sk_live_fake', PARTY_PACKAGES_LIVE: 'on' }, svc: { tkt_party_book: async () => ANS } })
  await on.actions['party-book'](req('POST', BOOK), on.ctx)
  assert.equal(on.calls[0].args.p_livemode, true, 'the booking remembers it was a live charge')
  // the picker hides package cards in the same situations
  const q = (e) => build({ env: e }).wrappers.quote(async () => ({ tiers: [] }))(req('GET'), build({ env: e }).ctx)
  assert.equal((await q({})).party_packages, true); assert.equal((await q({ STRIPE_SECRET_KEY: 'sk_live_x' })).party_packages, false); assert.equal((await q({ STRIPE_SECRET_KEY: 'sk_live_x', PARTY_PACKAGES_LIVE: 'on' })).party_packages, true)
  assert.equal((await q({ STRIPE_SECRET_KEY: '' })).party_packages, false, 'no Stripe keys, no package cards')
}
// ── bad input and the database not switched on
{
  const w = build({ svc: { tkt_party_book: async () => ANS } })
  await rejects(w.actions['party-book'](req('POST', { ...BOOK, event_id: 'nope' }), w.ctx), 400)
  await rejects(w.actions['party-book'](req('POST', { ...BOOK, tier_id: 'bad id!' }), w.ctx), 400)
  await rejects(w.actions['party-book'](req('POST', { ...BOOK, website: 'spam' }), w.ctx), 400)
  await rejects(w.actions['party-book'](req('POST', { ...BOOK, idempotency_key: 'x' }), w.ctx), 400)
  await rejects(w.actions['party-book'](req('GET', BOOK), w.ctx), 405)
  const none = build({ svc: {} })   // birthday_packages.sql not run
  await rejects(none.actions['party-book'](req('POST', BOOK), none.ctx), 503, 'not_ready')
  await rejects(none.actions['party-mine'](req('GET'), none.ctx), 503, 'not_ready')
  const sold = build({ svc: { tkt_party_book: async () => { throw new ApiError(409, 'tier_sold_out', 'That package just sold out') } } })
  await rejects(sold.actions['party-book'](req('POST', BOOK), sold.ctx), 409, 'tier_sold_out')
}
// ── party-photo: presigned PUTs to the private bucket, validated
{
  const w = build({ svc: { tkt_party_upload_note: async () => true } })
  const out = await w.actions['party-photo'](req('POST', { files: [{ kind: 'orig', contentType: 'image/jpeg', size: 5e6 }, { kind: 'thumb', contentType: 'image/jpeg', size: 4e4 }] }), w.ctx)
  assert.equal(out.files.length, 2); assert.match(out.files[0].key, new RegExp('^party/' + U + '/')); assert.match(out.files[0].key, /-orig\.jpg$/); assert.match(out.files[1].key, /-thumb\.jpg$/)
  assert.equal(w.calls[0].fn, 'tkt_party_upload_note'); assert.equal(w.calls[0].args.p_keys.length, 2)
  await rejects(w.actions['party-photo'](req('POST', { files: [{ kind: 'orig', contentType: 'image/gif', size: 10 }] }), w.ctx), 400)
  await rejects(w.actions['party-photo'](req('POST', { files: [{ kind: 'orig', contentType: 'image/jpeg', size: 16 * 1024 * 1024 }] }), w.ctx), 400)
  await rejects(w.actions['party-photo'](req('POST', { files: [{ kind: 'thumb', contentType: 'image/jpeg', size: 10 }] }), w.ctx), 400)
  await rejects(w.actions['party-photo'](req('POST', { files: [{ kind: 'orig', contentType: 'image/jpeg', size: 0 }] }), w.ctx), 400)
  const off = build({ r2: false })
  await rejects(off.actions['party-photo'](req('POST', { files: [{ kind: 'orig', contentType: 'image/jpeg', size: 10 }] }), off.ctx), 503, 'not_ready')
}
// ── party-photo-url: only the buyer, the event's manager or an admin; a 5 minute link; the original is an attachment
{
  const row = { id: PID, kind: 'package', user_id: U, event_id: EV, honoree_name: 'Keisha Morgan', photo_key: 'party/' + U + '/k-orig.jpg', photo_thumb_key: 'party/' + U + '/k-thumb.jpg' }
  const buyer = build({ svc: { tkt_party_get: async () => row } })
  const o = await buyer.actions['party-photo-url'](req('GET', null, '?id=' + PID), buyer.ctx)
  assert.equal(o.expires_in, 300); assert.equal(buyer.gets[0].o.expires, 300); assert.match(buyer.gets[0].o.filename, /^keisha-morgan-photo\.jpg$/); assert.equal(o.url, 'https://r2.test/get/' + row.photo_key)
  const th = await buyer.actions['party-photo-url'](req('GET', null, '?id=' + PID + '&size=thumb'), buyer.ctx)
  assert.equal(th.url, 'https://r2.test/get/' + row.photo_thumb_key); assert.equal(buyer.gets[1].o.filename, '')
  const stranger = build({ user: '00000000-0000-4000-a000-0000000000c9', svc: { tkt_party_get: async () => row } })
  await rejects(stranger.actions['party-photo-url'](req('GET', null, '?id=' + PID), stranger.ctx), 403, 'forbidden')
  assert.equal(stranger.gets.length, 0, 'no link is made for a stranger')
  const mgr = build({ user: '00000000-0000-4000-a000-0000000000c9', manager: true, svc: { tkt_party_get: async () => row } })
  assert.ok((await mgr.actions['party-photo-url'](req('GET', null, '?id=' + PID), mgr.ctx)).url)
  const gone = build({ svc: { tkt_party_get: async () => ({ ...row, photo_key: null, photo_thumb_key: null }) } })
  await rejects(gone.actions['party-photo-url'](req('GET', null, '?id=' + PID), gone.ctx), 410, 'gone')
  const custom = build({ svc: { tkt_party_get: async () => ({ ...row, kind: 'custom' }) } })
  await rejects(custom.actions['party-photo-url'](req('GET', null, '?id=' + PID), custom.ctx), 404)
  await rejects(buyer.actions['party-photo-url'](req('GET', null, '?id=zzz'), buyer.ctx), 400)
}
// ── party-stage: only managers; the finished flyer must be one of our own uploads
{
  const row = { id: PID, kind: 'package', user_id: U, event_id: EV }
  const ok = 'https://media.test/u/' + M + '/f.jpg'
  const w = build({ manager: true, env: { R2_PUBLIC_BASE: 'https://media.test' }, svc: { tkt_party_get: async () => row, tkt_party_flyer_send: async (a) => ({ id: a.p_id, stage: 'flyer_review', flyer: { url: a.p_url } }), tkt_party_cancel: async (a) => ({ id: a.p_id, stage: 'cancelled' }) } })
  const out = await w.actions['party-stage'](req('POST', { id: PID, op: 'flyer', flyer_url: ok }), w.ctx)
  assert.equal(out.package.stage, 'flyer_review'); assert.equal(out.package.flyer.ref.r, 'u/' + M + '/f.jpg')
  await rejects(w.actions['party-stage'](req('POST', { id: PID, op: 'flyer', flyer_url: 'https://evil.test/x.jpg' }), w.ctx), 400)
  await rejects(w.actions['party-stage'](req('POST', { id: PID, op: 'flyer', flyer_url: 'https://media.test/party/x.jpg' }), w.ctx), 400)
  assert.equal((await w.actions['party-stage'](req('POST', { id: PID, op: 'cancel' }), w.ctx)).package.stage, 'cancelled')
  await rejects(w.actions['party-stage'](req('POST', { id: PID, op: 'zap' }), w.ctx), 400)
  const nope = build({ manager: false, svc: { tkt_party_get: async () => row } })
  await rejects(nope.actions['party-stage'](req('POST', { id: PID, op: 'cancel' }), nope.ctx), 403)
  const list = build({ manager: false })
  await rejects(list.actions['party-packages'](req('GET', null, '?event_id=' + EV), list.ctx), 403)
}
// ── party-decide / party-label go to the database as the signed-in host; seat 1 cannot be named
{
  const w = build({ svc: { tkt_party_host_decide: async (a) => ({ id: a.p_id, stage: a.p_approve ? 'live' : 'processing' }), tkt_party_label: async (a) => ({ id: a.p_id, seats: [a.p_seat_no, a.p_label] }) } })
  assert.equal((await w.actions['party-decide'](req('POST', { id: PID, approve: true }), w.ctx)).package.stage, 'live')
  assert.equal(w.calls[0].args.p_user_id, U)
  assert.equal((await w.actions['party-decide'](req('POST', { id: PID, approve: 'yes' }), w.ctx)).package.stage, 'processing', 'only true approves')
  assert.deepEqual((await w.actions['party-label'](req('POST', { id: PID, seat_no: 3, label: ' For Jasmine ' }), w.ctx)).package.seats, [3, 'For Jasmine'])
  await rejects(w.actions['party-label'](req('POST', { id: PID, seat_no: 1, label: 'x' }), w.ctx), 400)
}
// ── transfer: a package entry's invite runs to the night and reads as a birthday invite; a plain ticket is untouched
{
  const base = async () => ({ seat_id: 's2', claim_url: 'https://x.test/claim/' + TOKEN, share: { title: 'Ticket', text: 'J sent you a ticket: https://x.test/claim/' + TOKEN, url: 'https://x.test/claim/' + TOKEN } })
  const w = build({ svc: { tkt_party_extend_offer: async () => '2027-01-07T20:00:00Z', tkt_party_claim_info: async () => ({ package: true, honoree_first: 'Keisha Morgan' }) } })
  const out = await w.wrappers.transfer(base)(req('POST', { seat_id: 's2' }), w.ctx)
  assert.equal(out.package, true); assert.equal(out.expires_at, '2027-01-07T20:00:00Z'); assert.equal(out.share.title, "You're invited · Keisha's birthday"); assert.match(out.share.text, /invited you to Keisha's birthday:/)
  const plain = build({ svc: { tkt_party_extend_offer: async () => null } })
  const p = await plain.wrappers.transfer(base)(req('POST', { seat_id: 's2' }), plain.ctx)
  assert.equal(p.package, undefined); assert.equal(p.share.title, 'Ticket')
  const old = build({ svc: {} })   // SQL not applied: the plain answer
  assert.equal((await old.wrappers.transfer(base)(req('POST', { seat_id: 's2' }), old.ctx)).share.title, 'Ticket')
}
// ── claim: the preview carries the first name + flyer; claiming needs a name
{
  const info = { package: true, honoree_first: 'Keisha', seat_no: 3, seat_count: 4, flyer_url: 'https://media.test/u/' + M + '/f.jpg' }
  const w = build({ env: { R2_PUBLIC_BASE: 'https://media.test' }, svc: { tkt_party_claim_info: async () => info } })
  const pre = await w.wrappers.claim(async () => ({ state: 'open' }))(req('GET', null, '?token=' + TOKEN), w.ctx)
  assert.equal(pre.package.honoree_first, 'Keisha'); assert.equal(pre.package.seat_no, 3); assert.ok(pre.package.flyer_ref)
  const seen = []
  const orig = async (r) => { seen.push(r.body); return { ok: true } }
  await rejects(w.wrappers.claim(orig)(req('POST', { token: TOKEN, name: ' ' }), w.ctx), 400)
  assert.equal(seen.length, 0)
  await w.wrappers.claim(orig)(req('POST', { token: TOKEN, name: 'Jasmine D.' }), w.ctx)
  assert.equal(seen[0].name, 'Jasmine D.')
  const plain = build({ svc: { tkt_party_claim_info: async () => null } })
  await plain.wrappers.claim(orig)(req('POST', { token: TOKEN }), plain.ctx)   // a plain ticket needs no name
  assert.equal(seen.length, 2)
  assert.deepEqual(await plain.wrappers.claim(async () => ({ state: 'open' }))(req('GET', null, '?token=' + TOKEN), plain.ctx), { state: 'open' })
}
// ── party-share: personal birthday event link lookup (public, counts open, returns flyer_ref)
{
  const info = { share_slug: 'miracles-birthday', honoree_first: 'Miracle', flyer_url: 'https://media.test/u/' + M + '/miracle.jpg', event_id: EV, event: { id: EV, title: 'AFRO Plus Dancehall' } }
  const seen = []
  const w = build({ env: { R2_PUBLIC_BASE: 'https://media.test' }, svc: { tkt_party_share_info: async (a) => { seen.push(a); return a.p_slug === 'miracles-birthday' ? info : null } } })
  const out = await w.actions['party-share'](req('GET', null, '?slug=miracles-birthday'), w.ctx)
  assert.equal(out.share_slug, 'miracles-birthday'); assert.equal(out.honoree_first, 'Miracle'); assert.ok(out.flyer_ref)
  assert.deepEqual(seen[0], { p_slug: 'miracles-birthday', p_count: true })
  await rejects(w.actions['party-share'](req('GET', null, '?slug=unknown-slug'), w.ctx), 404)
  await rejects(w.actions['party-share'](req('GET', null, '?slug=BAD!!'), w.ctx), 404)
}
console.log('party package action tests passed')
