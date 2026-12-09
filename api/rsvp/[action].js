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
// Owner / admin = a signed-in Supabase user for whom he_can_manage(event) is true (the event's owner, or app_admins). That is
// the same check edit_event uses, and it is made in the database as the caller, never in this file.
// The browser never touches the reservations table (RLS on, no policy): every write and read goes through the rsvp_* functions
// with SUPABASE_SERVICE_ROLE_KEY, a server-only env var (the one the other API routes already use). No email is sent.
import Stripe from 'stripe'
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, readJson, sendJson } from '../_lib/supabaseAdmin.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[0-9a-f]{32}$/
const STATUS_FOR = { unauthorized: 401, validation: 400, not_found: 404, conflict: 409, closed: 409, full: 409, rate_limited: 429, refunded: 409, unpaid: 409 }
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
    env, fetch: fetchImpl, log, now: deps.now || (() => Date.now()), svc: key ? (fn, body) => rpc(fetchImpl, key, fn, body) : null,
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
const SITE = 'https://highenergygrok.vercel.app'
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

const actions = {
  async reserve(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const user = await requireSignedIn(req, ctx)
    const { b, party, tierId } = await bookingBody(req)
    const svc = needSvc(ctx)
    // p_tier_id only when a tier was picked, so a reservation without a tier is the same 5-argument call as before
    const out = await svc('rsvp_reserve', { p_event_id: b.event_id, p_name: text(b.name, 200), p_email: text(b.email, 300), p_party_size: party, p_user_id: user.id, ...(tierId ? { p_tier_id: tierId } : {}) })
    return {
      ok: true, token: out.token, name: out.name, party_size: out.party_size, event_id: out.event_id, ticket_path: `/ticket/${out.token}`,
      tier_id: out.tier_id ?? null, tier_name: out.tier_name ?? null, tier_price: out.tier_price ?? null, tier_notes: out.tier_notes ?? null,
    }
  },

  async mine(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const user = await requireSignedIn(req, ctx)
    const list = await needSvc(ctx)('rsvp_mine', { p_user_id: user.id })
    return { reservations: Array.isArray(list) ? list : [] }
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
    const meta = { reservation_id: o.reservation_id, event_id: o.event_id, tier_id: o.tier_id || '' }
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
        expires_at: expiresAt,
        success_url: `${origin}/ticket/${o.token}?paid=1`,
        cancel_url: `${origin}/ticket/${o.token}?checkout=cancel`,
      }, { idempotencyKey: `checkout-${o.reservation_id}` })
    } catch (e) {
      ctx.log({ action: 'checkout', error: String(e?.message || e).slice(0, 300) })
      await svc('rsvp_checkout_release', { p_reservation_id: o.reservation_id, p_user_id: null }).catch(() => {})
      throw new ApiError(502, 'stripe_error', 'Could not open checkout. Try again.')
    }
    await svc('rsvp_checkout_attach', { p_reservation_id: o.reservation_id, p_session_id: session.id, p_expires_at: new Date(expiresAt * 1000).toISOString() })
    return { ok: true, url: session.url, token: o.token, event_id: o.event_id }
  },

  async cancel(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const user = await requireSignedIn(req, ctx)
    const b = await readJson(req)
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
    return { pay_status: 'expired', event_id: p.event_id }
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
    let out = { status: 'ignored' }
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') out = await applySession(svc, o, event.type, event.id)
    else if (event.type === 'charge.refunded') {
      out = await svc('rsvp_stripe_apply', {
        p_stripe_event: event.id, p_type: 'charge.refunded', p_payment_intent: typeof o.payment_intent === 'string' ? o.payment_intent : (o.payment_intent?.id || null),
        p_amount_refunded: Number.isInteger(o.amount_refunded) ? o.amount_refunded : null, p_fully_refunded: o.refunded === true,
      })
    }
    if (out?.late) ctx.log({ action: 'webhook', late_payment: out.reservation_id })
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
    const o = await needSvc(ctx)('rsvp_orders', { p_event_id: eventId })
    if (!o) throw new ApiError(404, 'not_found', 'Event not found')
    return o
  },

  async refund(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    await requireAdmin(req, ctx)
    const b = await readJson(req)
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
  },

  async guests(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const eventId = new URL(req.url, 'http://local').searchParams.get('event_id') || ''
    if (!UUID.test(eventId)) throw new ApiError(400, 'validation', 'event_id required')
    await requireManager(req, ctx, eventId)
    const g = await needSvc(ctx)('rsvp_guests', { p_event_id: eventId })
    if (!g) throw new ApiError(404, 'not_found', 'Event not found')
    return g
  },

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
}

export default async function handler(req, res, deps = {}) {
  const action = String(req.query?.action || new URL(req.url || '/', 'http://local').pathname.split('/').filter(Boolean).pop() || '')
  const fn = Object.hasOwn(actions, action) ? actions[action] : null
  if (!fn) return sendJson(res, 404, { error: 'not_found', message: 'unknown action' })
  const ctx = ctxFor(deps)
  try {
    const out = await fn(req, ctx)
    return sendJson(res, 200, out)
  } catch (e) {
    if (e instanceof ApiError) return sendJson(res, e.status, { error: e.code, message: e.message })
    ctx.log({ action, error: String(e?.message || e).slice(0, 300) })
    return sendJson(res, 500, { error: 'server_error', message: 'Something went wrong' })
  }
}
