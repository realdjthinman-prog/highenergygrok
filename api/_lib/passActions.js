// Promoter passes: the /api/rsvp/pass-* actions. They live in the one Vercel function api/rsvp/[action].js (Hobby allows 12 functions; files under
// api/_lib are not functions): that file builds them with makePassActions(h, tix) and merges them into its actions. Every read and write goes through
// the tkt_pass_* SQL functions (supabase/deploy/promoter-passes/promoter_passes.sql) with the service-role key.
//   GET  pass-settings   anyone     { mode, can_create, cap_cents, one_comp } (can_create says whether THIS caller may make passes)
//   POST pass-settings   admin      { mode?: off|admins|owners, cap_cents?, one_comp? }
//   POST pass-create     manager    { event_id, kind: link|bundle|person, label, tier_id, due_cents, qty, hold, slug, expires_at, name, email }
//   GET  pass-event      signed in  ?event_id= the event's passes (a manager sees all of them, a promoter their own)
//   GET  pass-stats      owner / manager / partner   ?id= one deal's numbers (a partner sees counts, revenue and first names only)
//   POST pass-manage     owner / manager   { id, op: pause|resume|close|void_seat|reset_partner|cancel, seat_id }
//   POST pass-partner    signed in  { key } opens a stats key: this account becomes the deal's read-only partner
//   GET  pass-link       anyone     ?key=<link name or token> what a link is (counts an open)
//   POST pass-claim      signed in  { key, name, email } claim it: free -> a ticket now; priced -> the payment to make (express or hosted)
//   POST pass-pay        signed in  { seat_id, key } start / restart the payment of a claimed pass
//   POST pass-confirm    signed in  { seat_id, payment_intent } after the wallet / card confirmed: Stripe is asked, then the seat is paid
//   GET  pass-mine       signed in  the batches the caller holds, each unit held / sent / claimed / kept
//   POST pass-send       the holder { seat_id } one unit -> a link for one guest
//   POST pass-takeback   the holder { seat_id }
//   POST pass-keep       the holder { seat_id, name, email } keep one for yourself
// Money: the claimer pays the locked price at the claim, online (Stripe). Never at the door. No Stripe webhook EVENT is required for this: the page confirms
// with pass-confirm (the server asks Stripe), and checkout.session.completed (the hosted fallback) is handled as before. payment_intent.succeeded is handled
// too when the endpoint is subscribed to it (recommended: it covers a guest who closes the tab after paying).
// Stripe: a LIVE secret key refuses priced passes unless PASSES_PAID_LIVE=on. Express checkout (Apple Pay, Google Pay, saved card) needs STRIPE_PUBLISHABLE_KEY
// of the same mode; without it the guest goes to the hosted Stripe page. The price always comes from the database (locked at creation).
import { slugProblem, passPath } from '../../src/lib/passSlug.js'
import { allow, clientIp } from './rateLimit.js'
import { readShareNames, writeShareName, cleanRecipientName, keyOfUrl } from './shareNames.js'
import { queueTicketEmail } from './ticketEmail.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KEY = /^[0-9A-Za-z-]{2,32}$/
const TIER_ID = /^[A-Za-z0-9_-]{1,64}$/
const PI = /^pi_[A-Za-z0-9_]{6,200}$/
const KINDS = ['link', 'bundle', 'person']
const OPS = ['pause', 'resume', 'close', 'void_seat', 'reset_partner', 'cancel']
const MODES = ['off', 'admins', 'owners']

// What a link's RECIPIENT may see. Only the pass's creator / the link's sender (own), the event's owner or an admin (canManage) see how many are on a
// link: everyone else gets no qty, opens or remaining count, just limited: true while it is open ("Limited spots" on the page). A bundle's holder keeps
// "left" (the passes they were handed to send on). Server-side, so the numbers never reach a recipient's browser.
const PRIVATE_PASS_KEYS = ['qty', 'opens', 'claimed', 'claimed_count', 'remaining', 'left', 'view_token', 'partner_linked']
export function hidePassCounts(pass) {
  if (!pass || typeof pass !== 'object') return pass
  const out = { ...pass }
  for (const k of PRIVATE_PASS_KEYS) delete out[k]
  return out
}
export function publicPassInfo(info, owner = false) {
  if (!info || owner) return info
  const out = { ...info, pass: hidePassCounts(info.pass) }
  if (out.kind !== 'bundle') delete out.left
  if (out.mine?.pass) out.mine = { ...out.mine, pass: hidePassCounts(out.mine.pass) }
  if (out.mine?.seat) out.mine = { ...out.mine, seat: hideSeatCount(out.mine.seat) }
  if (Array.isArray(out.mine?.seats)) out.mine = { ...out.mine, seats: out.mine.seats.map(hideSeatCount) }
  if (out.kind !== 'bundle') out.limited = out.state === 'open'
  return out
}
// a pass seat's "3 of 10" is its place in the batch: dropped for the guest (the ticket just says Pass)
export function hideSeatCount(seat) {
  if (!seat || typeof seat !== 'object' || !(seat.pass || seat.pass_id)) return seat
  const { seat_no, seat_count, seat_label, ...rest } = seat
  return { ...rest, pass: hidePassCounts(rest.pass) }
}
// a claim's answer: never a pass count or batch seat number (the bundle holder's own "count" stays)
const claimView = (out) => (!out || typeof out !== 'object' ? out : { ...out, ...(out.pass ? { pass: hidePassCounts(out.pass) } : {}), ...(out.seat ? { seat: hideSeatCount(out.seat) } : {}), ...(Array.isArray(out.seats) ? { seats: out.seats.map(hideSeatCount) } : {}) })

export function makePassActions(h, tix) {
  const { ApiError, needSvc, needStripe, paymentsOn, stripeMode, siteOrigin, requireSignedIn, requireManager, requireAdmin, optionalUser, isAdmin, readJson } = h
  const { checkoutFor, seatMeta, canManage, maybe } = tix._internal
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const q = (req) => new URL(req.url || '/', 'http://local').searchParams
  const post = (req) => { if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only') }
  const get = (req) => { if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only') }
  const body = async (req) => { const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'Send JSON'); return b }
  // the database functions are missing until promoter_passes.sql is run: say so instead of a bare 502
  const notReady = (e) => (e instanceof ApiError && e.code === 'db_error' ? new ApiError(503, 'not_ready', 'Promoter passes are not switched on yet') : e)
  const svcCall = async (ctx, fn, args) => { try { return await needSvc(ctx)(fn, args) } catch (e) { throw notReady(e) } }
  const int = (v, what) => { const n = Number(v); if (!Number.isInteger(n)) throw new ApiError(400, 'validation', what + ' must be a whole number'); return n }
  const paidAllowed = (ctx) => {
    if (!paymentsOn(ctx.env)) return 'Card payments are not set up on this deployment'
    if (stripeMode(ctx.env) === 'live' && ctx.env.PASSES_PAID_LIVE !== 'on') return 'Paid passes are not open yet. Free passes work now'
    return ''
  }
  // the publishable key, only when it is the same mode as the secret key (a test key against live money would just fail)
  const publishableKey = (env) => {
    const pk = String(env.STRIPE_PUBLISHABLE_KEY || '').trim()
    if (!/^pk_(test|live)_[A-Za-z0-9]{8,}$/.test(pk)) return null
    return (stripeMode(env) === 'live') === pk.startsWith('pk_live_') ? pk : null
  }
  const keyFor = (pass, link) => (link.kind === 'multi' && pass?.slug ? pass.slug : link.token)
  const withUrls = (origin, pass, links) => (Array.isArray(links) ? links : []).map((l) => ({ ...l, key: keyFor(pass, l), url: origin + passPath(keyFor(pass, l)) }))
  const decoratePass = (origin, p) => (p && typeof p === 'object' ? { ...p, links: p.links ? withUrls(origin, p, p.links) : p.links } : p)

  // ── payment: the claimer pays what was locked at creation, online ──
  async function startPay(req, ctx, user, seatId, key) {
    const off = paidAllowed(ctx)
    if (off) throw new ApiError(503, 'payments_off', off)
    const svc = needSvc(ctx)
    const ps = await svcCall(ctx, 'tkt_pass_pay_start', { p_user_id: user.id, p_seat_id: seatId })
    const seatIds = Array.isArray(ps.seat_ids) && ps.seat_ids.length ? ps.seat_ids.filter((x) => UUID.test(String(x))) : [seatId]
    const seatCount = ps.seat_count || seatIds.length || 1
    const due = ps.amount_cents
    const unitCents = ps.unit_cents || Math.round(due / seatCount)
    const meta = seatMeta(seatIds, { kind: 'pass', pass_id: ps.pass_id, order_id: ps.order_id, event_id: ps.event_id })
    const stripe = needStripe(ctx)
    const pk = publishableKey(ctx.env)
    if (pk) {
      let pi = null
      if (ps.payment_intent) {
        pi = await maybe(stripe.paymentIntents.retrieve(ps.payment_intent))
        if (pi?.status === 'succeeded') { await applyIntent(ctx, svc, pi, null); return { done: true, seat_ids: seatIds } }
        if (pi && (!['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(pi.status) || pi.amount !== due)) pi = null
      }
      if (!pi) {
        const epoch = Math.floor(Date.parse(ps.hold_until) / 1000) || 0
        pi = await stripe.paymentIntents.create({ amount: due, currency: 'usd', automatic_payment_methods: { enabled: true }, receipt_email: ps.email || undefined,
          description: [ps.title, ps.label].filter(Boolean).join(' · ').slice(0, 300), metadata: meta }, { idempotencyKey: 'pass-pi-' + seatId + '-' + epoch })
        await svcCall(ctx, 'tkt_pass_attach_pi', { p_user_id: user.id, p_seat_ids: seatIds, p_payment_intent: pi.id })
      }
      return { pay: { mode: 'express', client_secret: pi.client_secret, publishable_key: pk, payment_intent: pi.id, amount_cents: due, seat_id: seatId, seat_ids: seatIds, seat_count: seatCount } }
    }
    const epoch = Math.floor(Date.parse(ps.hold_until) / 1000) || 0
    const c = await checkoutFor(req, ctx, svc, { line_items: [{ name: [ps.label, ps.tier_name].filter(Boolean).join(' · ') || 'Pass', qty: seatCount, unit_cents: unitCents }], title: ps.title, email: ps.email },
      { ids: seatIds, meta, successPath: '/p/' + key + '?paid=1', cancelPath: '/p/' + key, idemKey: 'pass-' + seatId + '-' + epoch, releaseArgs: { p_user_id: user.id } })
    if (c.paid) return { done: true, seat_ids: seatIds }
    return { pay: { mode: 'hosted', checkout_url: c.url, amount_cents: due, seat_id: seatId, seat_ids: seatIds, seat_count: seatCount } }
  }

  // A succeeded PaymentIntent -> the seat is paid (the same call for the page's confirm and for the webhook). Safe to run twice.
  async function applyIntent(ctx, svc, pi, eventId) {
    const ids = String(pi?.metadata?.seat_ids || '').split(',').map((x) => x.trim()).filter((x) => UUID.test(x))
    if (!ids.length || pi?.status !== 'succeeded') return { status: 'ignored' }
    const out = await svc('tkt_stripe_apply', { p_stripe_event: eventId || 'pi:' + pi.id, p_type: 'checkout.session.completed', p_session_id: null, p_payment_intent: pi.id, p_seat_ids: ids, p_paid: true })
    if (out?.status === 'applied' && ctx.stripe()?.paymentIntents?.retrieve) {
      const full = await maybe(ctx.stripe().paymentIntents.retrieve(pi.id, { expand: ['latest_charge'] }))
      const card = full?.latest_charge?.payment_method_details?.card
      if (card?.last4) await maybe(svc('tkt_stripe_apply', { p_stripe_event: null, p_type: 'card', p_session_id: null, p_seat_ids: ids, p_card_brand: card.brand || null, p_card_last4: card.last4 }))
    }
    // paid: the ticket e-mail (once, whoever gets here first: the page's confirm or the webhook)
    if (out?.status === 'applied') queueTicketEmail(ctx, { seatIds: ids })
    return out
  }

  const seatsNow = async (ctx, user, seatIds) => {
    const ids = (Array.isArray(seatIds) ? seatIds : [seatIds]).filter((x) => UUID.test(String(x || '')))
    if (!ids.length) return []
    const rows = await needSvc(ctx)('tkt_seats_json', { p_seat_ids: ids, p_viewer: user.id, p_as_holder: true })
    const list = Array.isArray(rows) ? rows : rows ? [rows] : []
    return list.map(hideSeatCount)   // the guest's own ticket: no batch seat number
  }
  const seatNow = async (ctx, user, seatId) => (await seatsNow(ctx, user, [seatId]))[0] || null

  const actions = {
    async 'pass-settings'(req, ctx) {
      if (req.method === 'POST') {
        await requireAdmin(req, ctx)
        const b = await body(req)
        const args = { p_actor: null }
        if (b.mode != null) { if (!MODES.includes(b.mode)) throw new ApiError(400, 'validation', 'Mode is off, admins or owners'); args.p_mode = b.mode }
        if (b.cap_cents != null) { const n = int(b.cap_cents, 'The limit'); if (n < 0 || n > 100000000) throw new ApiError(400, 'validation', 'That limit is not valid'); args.p_cap_cents = n }
        if (b.one_comp != null) args.p_one_comp = b.one_comp === true
        const user = await requireSignedIn(req, ctx)
        args.p_actor = user.id
        return svcCall(ctx, 'tkt_pass_settings_set', args)
      }
      get(req)
      const s = await svcCall(ctx, 'tkt_pass_settings_get', {})
      const admin = s.mode === 'admins' ? await isAdmin(req, ctx) : false
      return { mode: s.mode, cap_cents: s.cap_cents, one_comp: s.one_comp, can_create: s.mode === 'owners' || admin, paid_ok: paidAllowed(ctx) === '', paid_message: paidAllowed(ctx) || null, express: !!publishableKey(ctx.env) && paidAllowed(ctx) === '' }
    },

    async 'pass-create'(req, ctx) {
      post(req)
      const b = await body(req)
      if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not make it')
      if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
      if (!KINDS.includes(b.kind)) throw new ApiError(400, 'validation', 'Pick a link, a batch or one person')
      if (b.tier_id != null && b.tier_id !== '' && !TIER_ID.test(String(b.tier_id))) throw new ApiError(400, 'validation', 'Pick a ticket')
      // a short link name (highenergy.app/<name>) must not be a page of the site or look official; the database also refuses lookalikes
      if (b.slug) { const bad = slugProblem(text(b.slug, 40)); if (bad) throw new ApiError(400, 'validation', bad) }
      const due = b.due_cents == null || b.due_cents === '' ? 0 : int(b.due_cents, 'The price')
      let linkCounts = null
      if (b.link_counts != null) {
        if (b.kind !== 'person') throw new ApiError(400, 'validation', 'Per-recipient counts are only for one link per person')
        if (!Array.isArray(b.link_counts) || b.link_counts.length < 1 || b.link_counts.length > 50) throw new ApiError(400, 'validation', 'Add between 1 and 50 recipients')
        linkCounts = b.link_counts.map((c) => { const n = int(c, 'Tickets per recipient'); if (n < 1 || n > 10) throw new ApiError(400, 'validation', 'Each recipient can receive between 1 and 10 tickets'); return n })
        const sum = linkCounts.reduce((a, n) => a + n, 0)
        if (sum < 1 || sum > 50) throw new ApiError(400, 'validation', 'Up to 50 total tickets at once')
      }
      const qty = linkCounts ? linkCounts.reduce((a, n) => a + n, 0) : int(b.qty, 'How many')
      const user = await requireManager(req, ctx, b.event_id)
      const admin = await isAdmin(req, ctx)
      if (due > 0) { const off = paidAllowed(ctx); if (off) throw new ApiError(503, 'payments_off', off) }       // 503 before anything is made
      let expires = null
      if (b.expires_at) { const d = new Date(String(b.expires_at)); if (Number.isNaN(d.getTime())) throw new ApiError(400, 'validation', 'That end time is not valid'); expires = d.toISOString() }
      const createArgs = { p_event_id: b.event_id, p_user_id: user.id, p_is_admin: admin, p_kind: b.kind, p_label: text(b.label, 60), p_tier_id: b.tier_id ? String(b.tier_id) : null,
        p_due_cents: due, p_qty: qty, p_hold: b.hold === true, p_slug: text(b.slug, 40) || null, p_expires_at: expires, p_name: text(b.name, 200), p_email: text(b.email, 300), p_livemode: stripeMode(ctx.env) === 'live' }
      if (linkCounts) createArgs.p_link_counts = linkCounts
      const out = await svcCall(ctx, 'tkt_pass_create', createArgs)
      const origin = siteOrigin(req, ctx.env)
      const links = withUrls(origin, out.pass, out.links)
      // optional recipient names: one for the whole deal (recipient_name) or one per link (recipient_names, same order as links)
      const perLink = Array.isArray(b.recipient_names) ? b.recipient_names : null
      const one = cleanRecipientName(b.recipient_name)
      let namesSaved = null
      for (let i = 0; i < links.length; i++) {
        const nm = cleanRecipientName(perLink ? perLink[i] : one)
        if (!nm) continue
        const keys = [links[i].key, links[i].token].filter(Boolean)
        let ok = true
        for (const k of keys) ok = (await writeShareName(ctx, k, nm, user.id)) && ok
        namesSaved = (namesSaved ?? true) && ok
        if (ok) links[i] = { ...links[i], recipient_name: nm }
      }
      return { ok: true, pass: out.pass, links, event: out.event, giveaway: out.giveaway, ...(namesSaved == null ? {} : { recipient_names_saved: namesSaved }) }
    },

    async 'pass-event'(req, ctx) {
      get(req)
      const id = q(req).get('event_id') || ''
      if (!UUID.test(id)) throw new ApiError(400, 'validation', 'event_id required')
      const user = await requireSignedIn(req, ctx)
      const manager = await canManage(req, ctx, id)
      const rep = await svcCall(ctx, 'tkt_pass_report', { p_event_id: id, p_user_id: user.id, p_manager: manager })
      const origin = siteOrigin(req, ctx.env)
      return { ...rep, passes: (rep.passes || []).map((p) => decoratePass(origin, p)) }
    },

    async 'pass-stats'(req, ctx) {
      get(req)
      const id = q(req).get('id') || ''
      if (!UUID.test(id)) throw new ApiError(400, 'validation', 'id required')
      const user = await requireSignedIn(req, ctx)
      const info = await svcCall(ctx, 'tkt_pass_event', { p_pass_id: id })
      if (!info) throw new ApiError(404, 'not_found', 'Link not found')
      const manager = await canManage(req, ctx, info.event_id)
      const out = await svcCall(ctx, 'tkt_pass_stats', { p_pass_id: id, p_user_id: user.id, p_manager: manager })
      const ls = out.links ? withUrls(siteOrigin(req, ctx.env), out.pass, out.links) : null
      const names = ls ? await readShareNames(ctx, ls.flatMap((l) => [l.key, l.token]).filter(Boolean)) : {}
      return { ...out, links: ls ? ls.map((l) => (names[l.key] || names[l.token] ? { ...l, recipient_name: names[l.key] || names[l.token] } : l)) : null }
    },

    async 'pass-manage'(req, ctx) {
      post(req)
      const b = await body(req)
      if (!UUID.test(String(b.id || ''))) throw new ApiError(400, 'validation', 'id required')
      if (!OPS.includes(b.op)) throw new ApiError(400, 'validation', 'Unknown action')
      if (b.seat_id != null && !UUID.test(String(b.seat_id))) throw new ApiError(400, 'validation', 'Bad seat')
      const user = await requireSignedIn(req, ctx)
      const info = await svcCall(ctx, 'tkt_pass_event', { p_pass_id: b.id })
      if (!info) throw new ApiError(404, 'not_found', 'Link not found')
      if (info.created_by !== user.id && !(await canManage(req, ctx, info.event_id))) throw new ApiError(403, 'forbidden', 'This is not your link')
      const pass = await svcCall(ctx, 'tkt_pass_manage', { p_pass_id: b.id, p_actor: user.id, p_op: b.op, p_seat_id: b.seat_id || null })
      return { ok: true, pass }
    },

    async 'pass-partner'(req, ctx) {
      post(req)
      const b = await body(req)
      const user = await requireSignedIn(req, ctx)
      if (!/^[0-9A-Za-z]{32}$/.test(String(b.key || ''))) throw new ApiError(404, 'not_found', 'That stats link is not valid')
      return svcCall(ctx, 'tkt_pass_partner_claim', { p_user_id: user.id, p_view_token: String(b.key) })
    },

    async 'pass-link'(req, ctx) {
      get(req)
      const key = q(req).get('key') || ''
      // link guessing: at most 60 look-ups a minute from one address (per instance)
      const ip = clientIp(req)
      if (ip && !allow('link:' + ip, 60, 60e3, ctx.now?.())) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      if (!KEY.test(key)) throw new ApiError(404, 'not_found', 'That link is not valid')
      const user = await optionalUser(req, ctx)
      const info = await svcCall(ctx, 'tkt_pass_info', { p_key: key, p_user_id: user?.id || null, p_count: true })
      if (!info) throw new ApiError(404, 'not_found', 'That link is not valid')
      // an open link on an event with no spots left shows "full", never a claim button that can only fail
      if (info.state === 'open' && !info.mine && info.event?.id) {
        const qt = await maybe(needSvc(ctx)('tkt_quote', { p_event_id: info.event.id }))
        if (qt && qt.spots_left === 0) info.state = 'full'
      }
      // counts only for the pass's creator / the link's sender, the event's owner or an admin (he_can_manage covers admins)
      const owner = !!info.own || (!!user && !!info.event?.id && (await canManage(req, ctx, info.event.id)))
      const off = paidAllowed(ctx)
      const names = await readShareNames(ctx, [key])
      return { ...publicPassInfo(info, owner), key, ...(names[key] ? { recipient_name: names[key] } : {}), pay: { available: info.pass?.due_cents > 0 ? off === '' : true, express: off === '' && !!publishableKey(ctx.env), publishable_key: off === '' ? publishableKey(ctx.env) || null : null, message: info.pass?.due_cents > 0 && off ? off : null } }
    },

    // POST share-name { key, recipient_name }  the link's sender / the event's manager sets (or clears, with '') the optional recipient name
    // shown in the share message and prefilled on the claim page. saved: false until ticket_share_names exists.
    async 'share-name'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      const key = String(b.key || '')
      if (!KEY.test(key)) throw new ApiError(404, 'not_found', 'That link is not valid')
      const info = await svcCall(ctx, 'tkt_pass_info', { p_key: key, p_user_id: user.id, p_count: false })
      if (!info) throw new ApiError(404, 'not_found', 'That link is not valid')
      const allowed = !!info.own || (!!info.event?.id && (await canManage(req, ctx, info.event.id)))
      if (!allowed) throw new ApiError(403, 'forbidden', 'Only the person who made this link can name it')
      const saved = await writeShareName(ctx, key, b.recipient_name, user.id)
      return { ok: true, saved, recipient_name: cleanRecipientName(b.recipient_name) || null }
    },

    // GET pass-where ?key=<link name>  anyone. Where a named link that can't be claimed any more sends people: { open, event_id }. A full / closed /
    // expired / paused link (or an open one on an event with no spots left) -> open: false, and the visitor goes to the event's own page. Only the
    // event id (public) and a yes/no: no counts, no sender, no token. Opens are NOT counted (the crawler card uses it). Unknown names -> 404.
    async 'pass-where'(req, ctx) {
      get(req)
      const key = q(req).get('key') || ''
      const ip = clientIp(req)
      if (ip && !allow('where:' + ip, 120, 60e3, ctx.now?.())) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      if (!KEY.test(key)) throw new ApiError(404, 'not_found', 'That link is not valid')
      const info = await svcCall(ctx, 'tkt_pass_info', { p_key: key, p_user_id: null, p_count: false })
      if (!info || info.kind !== 'multi' || !UUID.test(String(info.event?.id || ''))) throw new ApiError(404, 'not_found', 'That link is not valid')
      let open = info.state === 'open'
      if (open) { const qt = await maybe(needSvc(ctx)('tkt_quote', { p_event_id: info.event.id })); if (qt && qt.spots_left === 0) open = false }
      // a canceled link is not sent on to the event page: the pass page says "This pass has been canceled"
      return info.state === 'cancelled' ? { open: true, event_id: info.event.id, cancelled: true } : { open, event_id: info.event.id }
    },

    async 'pass-claim'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      // bulk claiming from one address or one account: 20 / 10 tries a minute (per instance); the database allows 6 claims a minute per account
      const ip = clientIp(req)
      if ((ip && !allow('claim-ip:' + ip, 20, 60e3, ctx.now?.())) || !allow('claim-user:' + user.id, 10, 60e3, ctx.now?.())) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      const b = await body(req)
      const key = String(b.key || '')
      if (!KEY.test(key)) throw new ApiError(404, 'not_found', 'That link is not valid')
      const name = text(b.name, 120); const email = text(b.email, 300)
      // a priced pass is never claimed when it could not be paid now (the seat would sit unpaid)
      const info = await svcCall(ctx, 'tkt_pass_info', { p_key: key, p_user_id: user.id, p_count: false })
      if (!info) throw new ApiError(404, 'not_found', 'That link is not valid')
      if (info.pass?.due_cents > 0 && !info.mine) { const off = paidAllowed(ctx); if (off) throw new ApiError(503, 'payments_off', off) }
      const out = await svcCall(ctx, 'tkt_pass_claim', { p_user_id: user.id, p_key: key, p_name: name, p_email: email, p_livemode: stripeMode(ctx.env) === 'live' })
      // a free pass is a ticket now: it is in My Tickets, and the e-mail goes to the account's address (a batch is not a ticket yet)
      const claimedIds = Array.isArray(out.seat_ids) && out.seat_ids.length ? out.seat_ids : (out.seat_id ? [out.seat_id] : [])
      if (out.state === 'claimed' && claimedIds.length) queueTicketEmail(ctx, { seatIds: claimedIds, to: user.email || email, name })
      if (out.state !== 'pay') return { ok: true, ...claimView(out) }
      const p = await startPay(req, ctx, user, out.seat_id, key)
      if (p.done) {
        const fresh = await seatsNow(ctx, user, p.seat_ids || claimedIds)
        return { ok: true, ...claimView(out), state: 'claimed', seat: fresh[0] || null, seats: fresh }
      }
      return { ok: true, ...claimView(out), ...p }
    },

    async 'pass-pay'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'Bad seat')
      const key = KEY.test(String(b.key || '')) ? String(b.key) : 'x'.repeat(2)
      const p = await startPay(req, ctx, user, String(b.seat_id), key)
      if (p.done) {
        const fresh = await seatsNow(ctx, user, p.seat_ids || [String(b.seat_id)])
        return { ok: true, state: 'claimed', seat: fresh[0] || null, seats: fresh }
      }
      return { ok: true, state: 'pay', ...p }
    },

    async 'pass-confirm'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.seat_id || '')) || !PI.test(String(b.payment_intent || ''))) throw new ApiError(400, 'validation', 'Bad payment')
      const stripe = needStripe(ctx)
      const svc = needSvc(ctx)
      const seat = await seatNow(ctx, user, b.seat_id)
      if (!seat || !seat.pass) throw new ApiError(404, 'not_found', 'Pass not found')
      if (seat.status === 'paid') return { ok: true, state: 'claimed', seat, seats: [seat] }
      let pi
      try { pi = await stripe.paymentIntents.retrieve(String(b.payment_intent)) } catch { throw new ApiError(502, 'stripe_error', 'Could not check the payment. Try again.') }
      const ids = String(pi?.metadata?.seat_ids || '').split(',').map((x) => x.trim()).filter((x) => UUID.test(x))
      const allSeats = ids.length > 1 ? await seatsNow(ctx, user, ids) : [seat]
      const expectedDue = allSeats.reduce((sum, s) => sum + (Number(s?.due_cents) || 0), 0)
      if (!ids.includes(b.seat_id) || allSeats.length !== ids.length || allSeats.some((s) => !s?.pass) || pi.metadata?.kind !== 'pass' || pi.amount !== expectedDue) {
        throw new ApiError(409, 'not_paid', 'That payment is not for this pass')
      }
      if (allSeats.every((s) => s.status === 'paid')) return { ok: true, state: 'claimed', seat: allSeats[0], seats: allSeats }
      if (pi.status === 'processing') return { ok: true, state: 'processing', seat: allSeats[0], seats: allSeats }
      if (pi.status !== 'succeeded') throw new ApiError(409, 'not_paid', 'The payment did not go through. Try again')
      await applyIntent(ctx, svc, pi, null)
      const fresh = await seatsNow(ctx, user, ids)
      return { ok: true, state: 'claimed', seat: fresh[0] || null, seats: fresh }
    },

    async 'pass-mine'(req, ctx) {
      get(req)
      const user = await requireSignedIn(req, ctx)
      const list = await svcCall(ctx, 'tkt_pass_mine', { p_user_id: user.id })
      const origin = siteOrigin(req, ctx.env)
      const names = await readShareNames(ctx, (Array.isArray(list) ? list : []).flatMap((b) => (b.units || []).map((u) => u.token)).filter(Boolean))
      return { batches: (Array.isArray(list) ? list : []).map((b) => ({ ...b, units: (b.units || []).map((u) => ({ ...u, url: u.token ? origin + '/p/' + u.token : null, ...(u.token && names[u.token] ? { recipient_name: names[u.token] } : {}) })) })) }
    },

    async 'pass-send'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'Bad seat')
      const out = await svcCall(ctx, 'tkt_pass_send', { p_user_id: user.id, p_seat_id: b.seat_id })
      const url = siteOrigin(req, ctx.env) + '/p/' + out.token
      const title = out.event?.title || 'a High Energy event'
      const nm = cleanRecipientName(b.recipient_name)
      let saved
      if (nm && out.token) saved = await writeShareName(ctx, out.token, nm, user.id)
      return { ok: true, ...out, url, ...(nm && saved ? { recipient_name: nm } : {}), ...(nm ? { recipient_name_saved: !!saved } : {}), share: { title: 'Your pass · ' + title, text: 'Your pass for ' + title, url } }
    },

    async 'pass-takeback'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'Bad seat')
      return { ok: true, ...(await svcCall(ctx, 'tkt_pass_takeback', { p_user_id: user.id, p_seat_id: b.seat_id })) }
    },

    async 'pass-keep'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'Bad seat')
      return { ok: true, ...(await svcCall(ctx, 'tkt_pass_keep', { p_user_id: user.id, p_seat_id: b.seat_id, p_name: text(b.name, 120), p_email: text(b.email, 300) })) }
    },
  }
  return { actions, applyIntent }
}
