import { stripeCheckoutCustomText } from '../../src/lib/siteConfig.js'
// Free RSVP / reservations: one Vercel function for every /api/rsvp/* action (Hobby allows 12 functions in total, so the actions
// share one file, like api/social/[action].js).
//   POST /api/rsvp/reserve   signed in  { event_id, name, email, party_size?, tier_id? } -> { token, ticket_path, tier_*, ... }. 401 "Sign in first"
//                            without a valid Supabase Bearer token; the account id is stored on the reservation. An account may hold up to 10
//                            reservations per event (5 new ones a minute at most); tier_id picks a ticket tier (the database keeps a snapshot).
//   GET  /api/rsvp/mine      signed in  the caller's own reservations (for /tickets)
//   GET  /api/rsvp/ticket?token=   public  the private ticket (name, party, event facts; never the email)
//   GET  /api/rsvp/guests?event_id=   owner / admin  the guest list + totals
//   POST /api/rsvp/checkin   owner / admin  { token, undo?, event_id? } check a guest in (or undo it); event_id refuses a ticket for another event.
//                            A refunded or unpaid ticket is refused (409 refunded / unpaid).
// Paid tickets (Stripe Checkout, hosted by Stripe: card data never reaches this site). Off unless STRIPE_SECRET_KEY and
// STRIPE_WEBHOOK_SECRET are set (server-only env vars, never VITE_), and per event only when an admin switched "Sell tickets" on.
//   GET  /api/rsvp/config            public  { payments, mode: 'test'|'live'|null }
//   POST /api/rsvp/checkout          signed in  { event_id, name, email, party_size, tier_id } -> { url, token }. The price comes from the
//                                    event's tier in the database; a pending reservation holds the spots while the Stripe page is open.
//   POST /api/rsvp/cancel            signed in  { token } the buyer left the Stripe page: expire it, release the hold
//   GET  /api/rsvp/ticket?token=&sync=1   while pending, also asks Stripe (in case the webhook is still on its way)
//   POST /api/rsvp/webhook           Stripe only (signature checked on the raw body): checkout.session.completed -> paid,
//                                    checkout.session.expired -> hold released, charge.refunded (full) -> refunded (QR void). Each Stripe
//                                    event is applied once (stripe_events).
//   POST /api/rsvp/sell              admin  { event_id, on } switch paid checkout for an event (needs the Stripe keys to switch on)
//   GET  /api/rsvp/orders?event_id=  admin  paid orders with gross amounts (to pay promoters)
//   POST /api/rsvp/refund            admin  { token } full refund through Stripe; the webhook (and this answer) mark the ticket refunded
// Party packages (api/_lib/partyPackages.js): POST party-photo / party-book / party-stage / party-decide / party-label, GET party-mine / party-packages /
// party-photo-url; transfer and claim are wrapped for package entries. Stripe test mode only unless PARTY_PACKAGES_LIVE=on.
// E-mail (api/_lib/emailMarketing.js): POST email-consent, GET email-consent-mine, GET|POST email-unsub, GET email-ics, POST email-webhook, GET email-reminders (cron),
// admin: email-settings / -options / -audience / -preview / -test / -send / -drain / -campaigns. See the header of that file.
// User profiles (api/_lib/profileActions.js): GET profile-city (IP-location suggestion, nothing stored), POST profile-avatar (checks and saves a picture).
// Featured events (api/_lib/featuredActions.js): GET featured, POST featured-start / featured-cancel, GET featured-mine, GET|POST featured-admin;
// the webhook hands sessions with metadata.kind = 'featured' to featured_stripe_apply.
// Owner / admin = a signed-in Supabase user for whom he_can_manage(event) is true (the event's owner, or app_admins). That is
// the same check edit_event uses, and it is made in the database as the caller, never in this file.
// The browser never touches the reservations table (RLS on, no policy): every write and read goes through the rsvp_* functions
// with SUPABASE_SERVICE_ROLE_KEY, a server-only env var (the one the other API routes already use). A confirmed booking gets one "your ticket"
// e-mail (api/_lib/ticketEmail.js: from notify@highenergy.app, after the answer, never blocking it).
import Stripe from 'stripe'
import { tiktokAttrMeta, sendPurchase as sendTikTokPurchase } from '../_lib/tiktokEvents.js'
import { attrMeta, purchaseReturnPath, sendPurchase } from '../_lib/metaCapi.js'
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, readJson, sendJson } from '../_lib/supabaseAdmin.js'
import { makeTicketActions } from '../_lib/ticketActions.js'
import { isDoorReq } from '../_lib/doorLinks.js'
import { makeFeaturedActions } from '../_lib/featuredActions.js'
import { makePartyActions } from '../_lib/partyPackages.js'
import { makePassActions } from '../_lib/passActions.js'
import { makeEmailActions } from '../_lib/emailMarketing.js'
import { makeProfileActions } from '../_lib/profileActions.js'
import { handleDjBatchStart, handleDjBatchGet, handleDjBatchConfirm, DjBatchError } from '../_lib/djFlyerBatch.js'
import { queueTicketEmail } from '../_lib/ticketEmail.js'
import { waitUntil } from '@vercel/functions'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[0-9a-f]{32}$/
const STATUS_FOR = { unauthorized: 401, validation: 400, not_found: 404, conflict: 409, closed: 409, full: 409, rate_limited: 429, refunded: 409, unpaid: 409,
  // the ticketing engine (docs/ticketing/API_CONTRACT.md §6)
  forbidden: 403, hidden: 404, reserve_off: 409, already_paid: 409, not_payable: 409, not_admissible: 409, nothing_to_undo: 409,
  already_sent: 409, already_entered: 409, event_ended: 409, not_transferable: 409, already_claimed: 409, own_ticket: 409, expired: 410, revoked: 410,
  sold_out: 409, over_limit: 409, over_cap: 409, slug_taken: 409, has_payments: 409, not_paid: 409, not_stripe: 409, not_cancelable: 409,
  void: 409, already_used: 409,
  // per-tier quantity (11_tier_quantity.sql)
  tier_sold_out: 409,
  // promoter passes (20270107000000_promoter_passes.sql)
  gone: 410, not_ready: 503,
  // e-mail reminders + marketing (20270108130000_email_marketing.sql)
  no_address: 409, empty: 409 }
const TIER_ID = /^[A-Za-z0-9_-]{1,64}$/

export class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }

// One RPC. `key` is the service-role key (apikey + bearer) or, for a user check, the user's token (apikey = anon key).
async function rpc(fetchImpl, key, fn, body, asUser = false) {
  const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: asUser ? ANON_KEY : key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const text = await r.text()
  let json = null; try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  if (!r.ok) {
    // the SQL raises "<code>: message"
    const m = /^([a-z_]+):\s*(.*)$/s.exec(String(json?.message || ''))
    // "full: Only 3 spots left" (older SQL): never a number to a guest (user, 2026-12-16)
    if (m && m[1] === 'full' && /\d/.test(m[2])) throw new ApiError(409, 'full', 'This event is full')
    if (m && STATUS_FOR[m[1]]) throw new ApiError(STATUS_FOR[m[1]], m[1], m[2])
    // abuse protection (20261222000000): a banned account, and an event that is still waiting for approval (looks like a missing one)
    if (json?.details === 'he_banned') throw new ApiError(403, 'banned', String(json.message || 'This account can’t reserve.'))
    if (json?.details === 'event_not_public') throw new ApiError(404, 'not_found', 'Event not found')
    throw new ApiError(502, 'db_error', `${fn} failed (${r.status})`)
  }
  return json
}

function ctxFor(deps) {
  const env = deps.env || process.env
  const fetchImpl = deps.fetch || fetch
  const log = deps.log || ((o) => console.log(JSON.stringify({ rsvp: true, ...o })))
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  let stripe = deps.stripe || null
  return {
    env, fetch: fetchImpl, log, privateR2: deps.privateR2 || null, r2: deps.r2 || null, grok: deps.grok || null, now: deps.now || (() => Date.now()), waitUntil: deps.waitUntil || waitUntil, svc: key ? (fn, body) => rpc(fetchImpl, key, fn, body) : null,
    // the Stripe client, made on first use (never when the keys are missing)
    stripe() { if (!stripe && env.STRIPE_SECRET_KEY) stripe = new Stripe(env.STRIPE_SECRET_KEY); return stripe },
  }
}
function needSvc(ctx) { if (!ctx.svc) throw new ApiError(500, 'not_configured', 'SUPABASE_SERVICE_ROLE_KEY is not set'); return ctx.svc }

// Payments are on only with BOTH Stripe keys (without the webhook secret a payment could never be confirmed).
export const paymentsOn = (env) => !!(env?.STRIPE_SECRET_KEY && env?.STRIPE_WEBHOOK_SECRET)
const stripeMode = (env) => (!paymentsOn(env) ? null : /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY) ? 'live' : 'test')
function needStripe(ctx) {
  if (!paymentsOn(ctx.env) || !ctx.stripe()) throw new ApiError(503, 'payments_off', 'Card payments are not set up yet')
  return ctx.stripe()
}
// Where Stripe sends the buyer back: this deployment (production or a vercel.app preview, localhost in dev), else the site.
const SITE = 'https://highenergy.app'
export function siteOrigin(req, env = {}) {
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim().toLowerCase()
  const site = String(env.SITE_URL || SITE).replace(/\/+$/, '')
  if (/^(localhost|127\.0\.0\.1)(:\d{2,5})?$/.test(host)) return `http://${host}`
  if (/^[a-z0-9-]+\.vercel\.app$/.test(host) || host === new URL(site).host) return `https://${host}`
  return site
}
// The exact bytes Stripe signed (the signature check fails on re-serialised JSON). Vercel keeps the request stream readable; req.body is
// never touched on this path.
async function readRaw(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody
  const chunks = []
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : Buffer.from(c))
  return Buffer.concat(chunks)
}

// Stripe's view of one checkout -> rsvp_stripe_apply. eventId null = a read-back (no log row).
function applySession(svc, s, type, eventId = null) {
  return svc('rsvp_stripe_apply', {
    p_stripe_event: eventId, p_type: type, p_reservation_id: UUID.test(String(s?.metadata?.reservation_id || '')) ? s.metadata.reservation_id : (UUID.test(String(s?.client_reference_id || '')) ? s.client_reference_id : null),
    p_session_id: s?.id || null, p_payment_intent: typeof s?.payment_intent === 'string' ? s.payment_intent : (s?.payment_intent?.id || null),
    p_amount: Number.isInteger(s?.amount_total) ? s.amount_total : null, p_currency: s?.currency || null, p_paid: s?.payment_status === 'paid',
  })
}

async function requireAdmin(req, ctx) {
  const token = bearer(req)
  const user = await userFromToken(token, ctx.fetch)
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
  const ok = await rpc(ctx.fetch, token, 'he_is_admin', {}, true).catch(() => false)
  if (ok !== true) throw new ApiError(403, 'forbidden', 'Admins only')
  return user
}

// Signed in AND allowed to manage this event.
async function requireManager(req, ctx, eventId) {
  const token = bearer(req)
  const user = await userFromToken(token, ctx.fetch)
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
  const ok = await rpc(ctx.fetch, token, 'he_can_manage', { p_event_id: eventId }, true).catch(() => false)
  if (ok !== true) throw new ApiError(403, 'forbidden', 'Only the event’s owner or an admin can do this')
  return user
}

// The caller when signed in, else null (public pages that show more to the holder).
async function optionalUser(req, ctx) {
  const token = bearer(req)
  return token ? userFromToken(token, ctx.fetch) : null
}
async function isAdmin(req, ctx) {
  const token = bearer(req)
  return !!token && (await rpc(ctx.fetch, token, 'he_is_admin', {}, true).catch(() => false)) === true
}

// Any signed-in account (verified by Supabase with the caller's token). -> { id, token }
async function requireSignedIn(req, ctx) {
  const token = bearer(req)
  const user = await userFromToken(token, ctx.fetch)
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
  return user
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

// The reserve / checkout form, checked before anything reaches the database.
async function bookingBody(req) {
  const b = await readJson(req)
  if (!b) throw new ApiError(400, 'validation', 'Send JSON')
  if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not reserve')   // honeypot: real guests never see this field
  if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
  const party = b.party_size == null || b.party_size === '' ? 1 : Number(b.party_size)
  if (!Number.isInteger(party) || party < 1 || party > 10) throw new ApiError(400, 'validation', 'Party size is 1 to 10')
  const tierId = b.tier_id == null || b.tier_id === '' ? '' : String(b.tier_id)
  if (tierId && !TIER_ID.test(tierId)) throw new ApiError(400, 'validation', 'Pick a ticket')
  return { b, party, tierId }
}

const tix = makeTicketActions({ ApiError, needSvc, needStripe, paymentsOn, stripeMode, siteOrigin, requireSignedIn, requireManager, requireAdmin, optionalUser, isAdmin, readJson })
const { maybe, isDbMissing, applyCompleted, seatIdsOf, piOf, access } = tix._internal
const feat = makeFeaturedActions({ ApiError, needSvc, needStripe, paymentsOn, stripeMode, siteOrigin, requireSignedIn, requireManager, requireAdmin, readJson })
const party = makePartyActions({ ApiError, needSvc, needStripe, paymentsOn, stripeMode, siteOrigin, requireSignedIn, requireManager, readJson }, tix)
const pass = makePassActions({ ApiError, needSvc, needStripe, paymentsOn, stripeMode, siteOrigin, requireSignedIn, requireManager, requireAdmin, optionalUser, isAdmin, readJson }, tix)
const mail = makeEmailActions({ ApiError, needSvc, requireAdmin, requireSignedIn, readJson, readRaw })
const prof = makeProfileActions({ ApiError, needSvc, requireSignedIn, readJson })
const UUIDS = (v) => Array.isArray(v) && v.length >= 1 && v.length <= 10 && v.every((x) => UUID.test(String(x)))

const actions = {
  async reserve(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const user = await requireSignedIn(req, ctx)
    const { b, party, tierId } = await bookingBody(req)
    const svc = needSvc(ctx)
    // p_tier_id only when a tier was picked, so a reservation without a tier is the same 5-argument call as before
    const out = await svc('rsvp_reserve', { p_event_id: b.event_id, p_name: text(b.name, 200), p_email: text(b.email, 300), p_party_size: party, p_user_id: user.id, ...(tierId ? { p_tier_id: tierId } : {}) })
    // the engine (supabase/deploy/ticketing-engine) gives the order one seat per guest; old clients ignore the extra field
    const views = await maybe(svc('tkt_order_view_ids', { p_token: out.token }))
    // the ticket e-mail (the engine's seats for this reservation; nothing is sent when the engine has no seats for it)
    const seatRows = await maybe(svc('tkt_seats_lookup', { p_token: out.token }))
    if (Array.isArray(seatRows) && seatRows.length) queueTicketEmail(ctx, { seatIds: seatRows.map((x) => x.seat_id), to: user.email || text(b.email, 300), name: text(b.name, 200) })
    return {
      ok: true, token: out.token, name: out.name, party_size: out.party_size, event_id: out.event_id, ticket_path: `/ticket/${out.token}`,
      tier_id: out.tier_id ?? null, tier_name: out.tier_name ?? null, tier_price: out.tier_price ?? null, tier_notes: out.tier_notes ?? null,
      ...(Array.isArray(views) ? { seat_view_ids: views } : {}),
    }
  },

  async mine(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const user = await requireSignedIn(req, ctx)
    const svc = needSvc(ctx)
    const when = new URL(req.url, 'http://local').searchParams.get('when')
    // both reads at once (they were one after the other: a whole extra database round trip on every My Tickets / ticket sheet open)
    const [list, mine] = await Promise.all([
      svc('rsvp_mine', { p_user_id: user.id }),
      maybe(svc('tkt_mine', { p_user_id: user.id, p_when: when === 'past' || when === 'upcoming' ? when : null })),
    ])
    const old = { reservations: Array.isArray(list) ? list : [] }
    return mine ? { ...mine, ...old } : old
  },

  async ticket(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const token = String(new URL(req.url, 'http://local').searchParams.get('token') || '').trim().toLowerCase()
    if (!TOKEN.test(token)) throw new ApiError(404, 'not_found', 'Ticket not found')
    const svc = needSvc(ctx)
    let t = await svc('rsvp_ticket', { p_token: token })
    if (!t) throw new ApiError(404, 'not_found', 'Ticket not found')
    // back from Stripe before the webhook: ask Stripe once per poll (idempotent; the webhook still records the event)
    if (t.pay_status === 'pending' && new URL(req.url, 'http://local').searchParams.get('sync') === '1' && paymentsOn(ctx.env) && ctx.stripe()) {
      const p = await svc('rsvp_pay_lookup', { p_token: token })
      if (p?.stripe_session_id) {
        try {
          const s = await ctx.stripe().checkout.sessions.retrieve(p.stripe_session_id)
          if (s?.status === 'complete' && s.payment_status === 'paid') await applySession(svc, s, 'checkout.session.completed')
          else if (s?.status === 'expired') await applySession(svc, s, 'checkout.session.expired')
          t = await svc('rsvp_ticket', { p_token: token })
        } catch (e) { ctx.log({ action: 'ticket_sync', error: String(e?.message || e).slice(0, 200) }) }
      }
    }
    const seats = await maybe(svc('tkt_order_seats', { p_token: token }))
    if (Array.isArray(seats)) return { ...t, seats, view_ids: seats.map((x) => x.view_id) }
    return t
  },

  async config(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    return { payments: paymentsOn(ctx.env), mode: stripeMode(ctx.env) }
  },

  async checkout(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const user = await requireSignedIn(req, ctx)
    const { b, party, tierId } = await bookingBody(req)
    if (!tierId) throw new ApiError(400, 'validation', 'Pick a ticket')
    const stripe = needStripe(ctx)
    const svc = needSvc(ctx)
    // the database books a pending reservation and says what it costs (the tier's price, never one from the browser)
    const o = await svc('rsvp_checkout_start', { p_event_id: b.event_id, p_name: text(b.name, 200), p_email: text(b.email, 300), p_party_size: party, p_user_id: user.id, p_tier_id: tierId })
    const origin = siteOrigin(req, ctx.env)
    const expiresAt = Math.floor(ctx.now() / 1000) + 31 * 60   // Stripe's shortest: 30 minutes
    // Meta Pixel attribution from the browser (only when its Pixel is on): fbp / fbc / InitiateCheckout id + this request's IP and browser
    const meta = { reservation_id: o.reservation_id, event_id: o.event_id, tier_id: o.tier_id || '', ...attrMeta(req, b, o.event_id), ...tiktokAttrMeta(req, b, o.event_id) }
    let session
    try {
      session = await stripe.checkout.sessions.create({
        mode: 'payment',
        allowed_payment_method_types: ['card'],   // cards (and Apple / Google Pay) only: the result is known at once, no delayed methods. (Stripe removed payment_method_types for Checkout in 2026-09-30.endive)
        line_items: [{
          quantity: o.party_size,
          price_data: { currency: o.currency || 'usd', unit_amount: o.unit_amount,
            product_data: { name: [o.event_title, o.tier_name].filter(Boolean).join(' · ').slice(0, 250) || 'Ticket', ...(o.tier_notes ? { description: String(o.tier_notes).slice(0, 500) } : {}) } },
        }],
        customer_email: o.email || undefined,
        client_reference_id: o.reservation_id,
        metadata: meta,
        payment_intent_data: { metadata: meta },
        custom_text: stripeCheckoutCustomText(origin),
        expires_at: expiresAt,
        success_url: `${origin}${purchaseReturnPath(`/ticket/${o.token}?paid=1`, meta, Number(o.unit_amount) * Number(o.party_size), o.currency)}`,
        cancel_url: `${origin}/ticket/${o.token}?checkout=cancel`,
      }, { idempotencyKey: `checkout-${o.reservation_id}` })
    } catch (e) {
      ctx.log({ action: 'checkout', error: String(e?.message || e).slice(0, 300) })
      await svc('rsvp_checkout_release', { p_reservation_id: o.reservation_id, p_user_id: null }).catch(() => {})
      throw new ApiError(502, 'stripe_error', 'Could not open checkout. Try again.')
    }
    await svc('rsvp_checkout_attach', { p_reservation_id: o.reservation_id, p_session_id: session.id, p_expires_at: new Date(expiresAt * 1000).toISOString() })
    const views = await maybe(svc('tkt_order_view_ids', { p_token: o.token }))
    return { ok: true, url: session.url, token: o.token, event_id: o.event_id, ...(Array.isArray(views) ? { seat_view_ids: views } : {}) }
  },

  async cancel(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const ak = access(req)
    const b0 = await readJson(req)
    if (b0 && UUIDS(b0.seat_ids)) return cancelSeats(req, ctx, b0, ak)
    const user = await requireSignedIn(req, ctx)
    const b = b0
    const token = String(b?.token || '').trim().toLowerCase()
    if (!TOKEN.test(token)) throw new ApiError(404, 'not_found', 'Ticket not found')
    const svc = needSvc(ctx)
    const p = await svc('rsvp_pay_lookup', { p_token: token })
    if (!p || p.user_id !== user.id) throw new ApiError(404, 'not_found', 'Ticket not found')
    if (p.pay_status !== 'pending') return { pay_status: p.pay_status, event_id: p.event_id }
    // expire the Stripe page first, so it can no longer be paid; if Stripe says it was paid after all, record that instead
    if (p.stripe_session_id && paymentsOn(ctx.env) && ctx.stripe()) {
      try { await ctx.stripe().checkout.sessions.expire(p.stripe_session_id) } catch {
        const s = await ctx.stripe().checkout.sessions.retrieve(p.stripe_session_id).catch(() => null)
        if (s?.status === 'complete' && s.payment_status === 'paid') { const a = await applySession(svc, s, 'checkout.session.completed'); return { pay_status: a?.pay_status || 'paid', event_id: p.event_id } }
        if (s?.status !== 'expired') throw new ApiError(502, 'stripe_error', 'Could not cancel. Try again.')
      }
    }
    await svc('rsvp_checkout_release', { p_reservation_id: p.reservation_id, p_user_id: user.id })
    const seats = await maybe(svc('tkt_order_seats', { p_token: token }))
    return { pay_status: 'expired', event_id: p.event_id, ...(Array.isArray(seats) ? { seats } : {}) }
  },

  async webhook(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    if (!paymentsOn(ctx.env) || !ctx.stripe()) throw new ApiError(503, 'payments_off', 'Card payments are not set up yet')
    const sig = req.headers?.['stripe-signature']
    if (!sig) throw new ApiError(400, 'bad_signature', 'No signature')
    const raw = await readRaw(req)
    let event
    try { event = ctx.stripe().webhooks.constructEvent(raw, sig, ctx.env.STRIPE_WEBHOOK_SECRET) } catch { throw new ApiError(400, 'bad_signature', 'Bad signature') }
    const svc = needSvc(ctx)
    const o = event?.data?.object || {}
    // a "Feature this event" payment (metadata.kind = 'featured'): its own table, never the ticket path
    const featured = await feat.webhook(ctx, svc, event)
    if (featured) return { received: true, status: featured?.status || 'ignored' }
    let out = { status: 'ignored' }
    // engine sessions (book / pay / link-pay) carry metadata.seat_ids and are applied per seat; older sessions (the legacy checkout) go
    // through rsvp_stripe_apply as before, and the seat-sync trigger copies the result onto their seats
    if (event.type === 'checkout.session.completed' && seatIdsOf(o).length) {
      out = await applyCompleted(ctx, svc, o, event.id)
      if (out?.status === 'no_seats') out = await applySession(svc, o, event.type, event.id)
    } else if (event.type === 'checkout.session.expired' && seatIdsOf(o).length) {
      out = await svc('tkt_stripe_apply', { p_stripe_event: event.id, p_type: event.type, p_session_id: o.id || null })
      if (out?.status === 'no_seats') out = await applySession(svc, o, event.type, event.id)
    } else if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') out = await applySession(svc, o, event.type, event.id)
    else if (event.type === 'payment_intent.succeeded' && o.metadata?.kind === 'pass') out = await pass.applyIntent(ctx, svc, o, event.id)       // a promoter pass paid with a wallet / card on our page
    else if (event.type === 'payment_intent.succeeded' && o.metadata?.kind === 'event' && seatIdsOf(o).length) out = await tix._internal.applyIntent(ctx, svc, o, event.id)  // on-site ticket payment
    else if (event.type === 'charge.refunded') {
      // a refund made here or in the Stripe dashboard: onto the seats paid by that payment (cumulative amount); not ours -> the old path
      out = await svc('tkt_refund_apply', { p_stripe_event: event.id, p_refunds: null, p_payment_intent: piOf(o),
        p_amount_refunded: Number.isInteger(o.amount_refunded) ? o.amount_refunded : null, p_fully: o.refunded === true }).catch((e) => { if (isDbMissing(e)) return { status: 'no_seats' }; throw e })
      if (out?.status === 'no_seats') out = await svc('rsvp_stripe_apply', {
        p_stripe_event: event.id, p_type: 'charge.refunded', p_payment_intent: typeof o.payment_intent === 'string' ? o.payment_intent : (o.payment_intent?.id || null),
        p_amount_refunded: Number.isInteger(o.amount_refunded) ? o.amount_refunded : null, p_fully_refunded: o.refunded === true,
      })
    }
    // a refund made in the Stripe dashboard on a featured payment whose charge carries no metadata: mark that feature refunded (no log row: the event is already logged)
    if (event.type === 'charge.refunded' && (!out || out.status === 'ignored') && piOf(o)) {
      const f = await svc('featured_stripe_apply', { p_stripe_event: null, p_type: 'charge.refunded', p_payment_intent: piOf(o) }).catch(() => null)
      if (f?.status === 'refunded') out = f
    }
    if (out?.late) ctx.log({ action: 'webhook', late_payment: out.reservation_id })
    // Meta Conversions API Purchase (off unless META_PIXEL_ID + META_CAPI_TOKEN are set). Never throws; at most ~3 s; the 2xx below does not depend on it.
    if (((event.type === 'checkout.session.completed' && o.payment_status === 'paid') || (event.type === 'payment_intent.succeeded' && o.metadata?.kind === 'event')) && out?.status !== 'ignored') {
      // Both run side by side, so the webhook waits for the slower one (about 3 s at most), not both.
      const adOpts = { env: ctx.env, fetch: ctx.fetch, log: ctx.log, livemode: event.livemode !== false, origin: 'https://highenergy.app' }
      await Promise.all([
        sendPurchase(o, adOpts),
        // TikTok Events API Purchase (off unless TIKTOK_PIXEL_ID + TIKTOK_EVENTS_API_TOKEN are set). Same rules; never throws.
        sendTikTokPurchase(o, adOpts),
      ])
    }
    return { received: true, status: out?.status || 'ignored' }
  },

  async sell(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    await requireAdmin(req, ctx)
    const b = await readJson(req)
    if (!UUID.test(String(b?.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
    const on = b.on === true
    if (on && !paymentsOn(ctx.env)) throw new ApiError(409, 'payments_off', 'Add the Stripe keys first')
    return needSvc(ctx)('rsvp_set_sell', { p_event_id: b.event_id, p_on: on })
  },

  async orders(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const eventId = new URL(req.url, 'http://local').searchParams.get('event_id') || ''
    if (!UUID.test(eventId)) throw new ApiError(400, 'validation', 'event_id required')
    await requireAdmin(req, ctx)
    const svc = needSvc(ctx)
    const o = await svc('tkt_orders', { p_event_id: eventId }).catch((e) => { if (isDbMissing(e)) return svc('rsvp_orders', { p_event_id: eventId }); throw e })
    if (!o) throw new ApiError(404, 'not_found', 'Event not found')
    return o
  },

  async refund(req, ctx) {
    return tix.refund(req, ctx, legacyRefund)
  },

  async guests(req, ctx) {
    try { return await tix['guests-v2'](req, ctx) } catch (e) {
      if (!isDbMissing(e) || isDoorReq(req)) throw e
      return legacyGuests(req, ctx)     // the engine SQL is not deployed yet
    }
  },

  ...Object.fromEntries(Object.entries(tix).filter(([k]) => !['refund', 'guests-v2', '_internal'].includes(k))),
}

// The old whole-order refund by token (before the engine SQL is deployed).
async function legacyRefund(req, ctx, b) {
  {
    const token = String(b?.token || '').trim().toLowerCase()
    if (!TOKEN.test(token)) throw new ApiError(404, 'not_found', 'Ticket not found')
    const svc = needSvc(ctx)
    const p = await svc('rsvp_pay_lookup', { p_token: token })
    if (!p) throw new ApiError(404, 'not_found', 'Ticket not found')
    if (p.pay_status === 'refunded') return { pay_status: 'refunded' }
    if (p.pay_status !== 'paid' || !p.stripe_payment_intent) throw new ApiError(409, 'not_paid', 'Only a paid ticket can be refunded')
    const stripe = needStripe(ctx)
    let refund
    try { refund = await stripe.refunds.create({ payment_intent: p.stripe_payment_intent, metadata: { reservation_id: p.reservation_id } }, { idempotencyKey: `refund-${p.reservation_id}` }) } catch (e) {
      ctx.log({ action: 'refund', error: String(e?.message || e).slice(0, 300) })
      throw new ApiError(502, 'stripe_error', 'Stripe could not refund it. Try in the Stripe dashboard.')
    }
    if (refund?.status === 'succeeded') {
      const a = await svc('rsvp_stripe_apply', { p_stripe_event: null, p_type: 'charge.refunded', p_payment_intent: p.stripe_payment_intent, p_amount_refunded: Number.isInteger(refund.amount) ? refund.amount : p.amount_total, p_fully_refunded: true })
      return { pay_status: a?.pay_status || 'refunded' }
    }
    return { pay_status: 'paid', refund_status: refund?.status || 'pending' }   // the webhook marks it once Stripe finishes
  }
}

async function legacyGuests(req, ctx) {
  {
    const eventId = new URL(req.url, 'http://local').searchParams.get('event_id') || ''
    if (!UUID.test(eventId)) throw new ApiError(400, 'validation', 'event_id required')
    await requireManager(req, ctx, eventId)
    const g = await needSvc(ctx)('rsvp_guests', { p_event_id: eventId })
    if (!g) throw new ApiError(404, 'not_found', 'Event not found')
    return g
  }
}

Object.assign(actions, feat.actions)
// Party packages (api/_lib/partyPackages.js): the party-* actions, and transfer / claim wrapped so a package entry's invite lasts until the night
Object.assign(actions, party.actions)
for (const [name, wrap] of Object.entries(party.wrappers)) actions[name] = wrap(actions[name])
// Promoter passes (api/_lib/passActions.js): the pass-* actions
Object.assign(actions, pass.actions)
// E-mail reminders, marketing consent, unsubscribe and the admin campaign tool (api/_lib/emailMarketing.js): the email-* actions
Object.assign(actions, Object.fromEntries(Object.entries(mail).filter(([k]) => k !== '_internal')))
Object.assign(actions, prof)
// DJ flyer submissions & bulk past-event upload (api/_lib/djFlyerBatch.js)
Object.assign(actions, {
  'dj-batch-start': handleDjBatchStart,
  'dj-batch': handleDjBatchGet,
  'dj-batch-confirm': handleDjBatchConfirm,
})

Object.assign(actions, {
  async checkin(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const b = await readJson(req)
    const token = String(b?.token || '').trim().toLowerCase()
    if (!TOKEN.test(token)) throw new ApiError(404, 'not_found', 'No reservation with that code')
    const svc = needSvc(ctx)
    const t = await svc('rsvp_ticket', { p_token: token })
    if (!t) throw new ApiError(404, 'not_found', 'No reservation with that code')
    // the code belongs to one event: only that event's owner / an admin may check it in, and the answer says which event it is
    await requireManager(req, ctx, t.event.id)
    // the door screen sends the event it is open on, so a ticket for another night is refused instead of checked in
    if (b?.event_id && String(b.event_id).toLowerCase() !== String(t.event.id).toLowerCase()) throw new ApiError(409, 'wrong_event', `That ticket is for ${t.event.title || 'another event'}`)
    const out = await svc('rsvp_checkin', { p_token: token, p_undo: b?.undo === true })
    return { ...out, event_title: t.event.title, event_id: t.event.id }
  },
})

// cancel by seats (book / pay / link-pay): expire the Stripe page, then the seats go back (reserved) or expire (Pay now)
async function cancelSeats(req, ctx, b, ak) {
  const user = ak && !req.headers?.authorization ? null : await requireSignedIn(req, ctx)
  const svc = needSvc(ctx)
  const ids = [...new Set(b.seat_ids.map((x) => String(x).toLowerCase()))]
  const seats = await svc('tkt_seats_lookup', { p_seat_ids: ids })
  if (!seats?.length || !seats.every((s) => (user && s.holder_id === user.id) || (!user && ak && s.access_key_hash === ak))) throw new ApiError(404, 'not_found', 'Ticket not found')
  for (const sid of [...new Set(seats.filter((s) => s.raw_status === 'pending' && s.session_id).map((s) => s.session_id))]) {
    if (!paymentsOn(ctx.env) || !ctx.stripe()) break
    try { await ctx.stripe().checkout.sessions.expire(sid) } catch {
      const s = await ctx.stripe().checkout.sessions.retrieve(sid).catch(() => null)
      if (s?.status === 'complete' && s.payment_status === 'paid') {
        await applyCompleted(ctx, svc, s, null)
        const js = await svc('tkt_seats_json', { p_seat_ids: ids, p_viewer: user?.id || null, p_as_holder: !user })
        return { pay_status: 'paid', event_id: seats[0].event_id, seats: js }
      }
      if (s?.status !== 'expired') throw new ApiError(502, 'stripe_error', 'Could not cancel. Try again.')
    }
  }
  const r = await svc('tkt_release', { p_seat_ids: ids, p_user_id: user?.id || null, p_access_hash: user ? null : ak })
  const st = r?.seats?.[0]?.status || 'expired'
  return { pay_status: st, event_id: seats[0].event_id, seats: r?.seats || [] }
}

// every action name (the door-link tests prove a door phone is refused on each one it may not call)
export const actionNames = () => Object.keys(actions)

export default async function handler(req, res, deps = {}) {
  const action = String(req.query?.action || new URL(req.url || '/', 'http://local').pathname.split('/').filter(Boolean).pop() || '')
  const fn = Object.hasOwn(actions, action) ? actions[action] : null
  if (!fn) return sendJson(res, 404, { error: 'not_found', message: 'unknown action' })
  const ctx = ctxFor(deps)
  try {
    const out = await fn(req, ctx, res)
    // a public, cacheable answer (GET /api/rsvp/featured): the edge may keep it briefly
    if (out && typeof out === 'object' && typeof out.__cache === 'string') {
      const { __cache, ...body } = out
      res.statusCode = 200; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', __cache); return res.end(JSON.stringify(body))
    }
    // a redirect (the unsubscribe link opened in a browser) or a plain-text file (the .ics download)
    if (out && typeof out === 'object' && typeof out.__redirect === 'string') { res.statusCode = 302; res.setHeader('location', out.__redirect); res.setHeader('cache-control', 'no-store'); return res.end() }
    if (out && typeof out === 'object' && out.__text && typeof out.__text.body === 'string') {
      res.statusCode = 200; res.setHeader('content-type', out.__text.type || 'text/plain; charset=utf-8'); res.setHeader('cache-control', 'public, max-age=300')
      if (out.__text.name) res.setHeader('content-disposition', `attachment; filename="${String(out.__text.name).replace(/[^A-Za-z0-9._-]/g, '')}"`)
      return res.end(out.__text.body)
    }
    return sendJson(res, 200, out)
  } catch (e) {
    if (e instanceof ApiError) return sendJson(res, e.status, { error: e.code, message: e.message, ...(e.extra || {}) })
    if (e instanceof DjBatchError) return sendJson(res, e.status, { error: e.code, code: e.code, message: e.message })
    ctx.log({ action, error: String(e?.message || e).slice(0, 300) })
    return sendJson(res, 500, { error: 'server_error', message: 'Something went wrong' })
  }
}
