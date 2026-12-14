// Featured events: the /api/rsvp/featured* actions (merged into api/rsvp/[action].js, so no new Vercel function) and the webhook branch.
//   GET  /api/rsvp/featured            public  { ids: [event ids featured right now], price_per_day_cents, currency }. Cached 60 s at the
//                                      edge (?fresh=1: not cached, for the feature sheet). Before the featured SQL is applied: { ids: [] }.
//   POST /api/rsvp/featured-start      owner / admin  { event_id, start_day, end_day } (YYYY-MM-DD, America/Detroit, whole days).
//                                      Price 0 -> live at once: { free: true, purchase }. Price > 0 -> a Stripe Checkout page: { url }.
//   POST /api/rsvp/featured-cancel     the buyer  { id } left the Stripe page: expire it so the days are free again
//   GET  /api/rsvp/featured-mine       signed in  the caller's features
//   GET  /api/rsvp/featured-admin      admin  { price, purchases }
//   POST /api/rsvp/featured-admin      admin  { op: 'price', cents } | { op: 'stop', id }   (stop = ends it now; no refund, owner decision)
// The database (featured_start) re-checks everything: owner or admin, not restricted / banned / suspended, the event approved, public and
// not over, the days. The price always comes from the database, never from the browser.
// Stripe: test mode until the owner says otherwise. A LIVE secret key refuses paid featuring unless FEATURED_LIVE_PAYMENTS=on is set
// (so merging this can never start real charges by itself). Test-mode purchases (livemode false) are shown only on Vercel previews.
import { featureDays } from '../../src/lib/featured.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/

export const isFeaturedSession = (o) => o?.metadata?.kind === 'featured'
// Test-mode rows count on previews / local dev, never in production.
export const includeTest = (env = {}) => env.VERCEL_ENV !== 'production'

export function makeFeaturedActions({ ApiError, needSvc, needStripe, paymentsOn, stripeMode, siteOrigin, requireSignedIn, requireManager, requireAdmin, readJson }) {
  const missing = (e) => e instanceof ApiError && e.code === 'db_error'
  const notReady = (e) => (missing(e) ? new ApiError(503, 'not_ready', 'Featured events are not switched on yet') : e)

  function paidAllowed(ctx) {
    if (!paymentsOn(ctx.env)) return 'Card payments are not set up on this deployment'
    if (stripeMode(ctx.env) === 'live' && ctx.env.FEATURED_LIVE_PAYMENTS !== 'on') return 'Paid featuring is not switched on yet'
    return ''
  }

  // featured_stripe_apply for one Checkout Session
  function applyFeatured(svc, s, type, stripeEventId, livemode) {
    return svc('featured_stripe_apply', {
      p_stripe_event: stripeEventId, p_type: type,
      p_featured_id: UUID.test(String(s?.metadata?.featured_id || '')) ? s.metadata.featured_id : (UUID.test(String(s?.client_reference_id || '')) ? s.client_reference_id : null),
      p_session_id: s?.id || null, p_payment_intent: typeof s?.payment_intent === 'string' ? s.payment_intent : (s?.payment_intent?.id || null),
      p_amount: Number.isInteger(s?.amount_total) ? s.amount_total : null, p_paid: s?.payment_status === 'paid',
      p_livemode: typeof livemode === 'boolean' ? livemode : (typeof s?.livemode === 'boolean' ? s.livemode : null),
    })
  }

  const actions = {
    async featured(req, ctx, res) {
      if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
      const fresh = new URL(req.url || '/', 'http://local').searchParams.get('fresh') === '1'
      let out = { ids: [], price_per_day_cents: 0, currency: 'usd' }
      if (ctx.svc) {
        try {
          const [rows, price] = await Promise.all([ctx.svc('featured_active', { p_include_test: includeTest(ctx.env) }), ctx.svc('featured_price', {})])
          out = { ids: (Array.isArray(rows) ? rows : []).map(r => r?.event_id).filter(id => UUID.test(String(id || ''))),
            price_per_day_cents: Number.isInteger(price?.price_per_day_cents) ? price.price_per_day_cents : 0, currency: price?.currency || 'usd' }
        } catch (e) {
          if (!missing(e)) ctx.log({ action: 'featured', error: String(e?.message || e).slice(0, 200) })   // not deployed yet: nothing is featured
        }
      }
      if (res && !fresh) out.__cache = 'public, max-age=0, s-maxage=60, stale-while-revalidate=120'
      return out
    },

    async 'featured-start'(req, ctx) {
      if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
      const b = await readJson(req)
      if (!b) throw new ApiError(400, 'validation', 'Send JSON')
      if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
      const first = String(b.start_day || ''), last = String(b.end_day || '')
      if (!DAY.test(first) || !DAY.test(last) || !featureDays(first, last)) throw new ApiError(400, 'validation', 'Pick a first and last day')
      const user = await requireManager(req, ctx, b.event_id)
      const svc = needSvc(ctx)
      const p = await svc('featured_start', { p_event_id: b.event_id, p_user_id: user.id, p_start_day: first, p_end_day: last }).catch((e) => { throw notReady(e) })
      if (p?.status === 'active') return { ok: true, free: true, purchase: p }
      // a price above 0: Stripe Checkout (test mode on previews)
      const why = paidAllowed(ctx)
      if (why) { await svc('featured_release', { p_id: p.id }).catch(() => {}); throw new ApiError(503, 'payments_off', why) }
      const stripe = needStripe(ctx)
      const origin = siteOrigin(req, ctx.env)
      const expiresAt = Math.floor(ctx.now() / 1000) + 31 * 60
      const meta = { kind: 'featured', featured_id: p.id, event_id: p.event_id, days: String(p.days) }
      let session
      try {
        session = await stripe.checkout.sessions.create({
          mode: 'payment',
          allowed_payment_method_types: ['card'],
          line_items: [{ quantity: p.days, price_data: { currency: p.currency || 'usd', unit_amount: p.price_per_day_cents,
            product_data: { name: `Featured: ${String(p.event_title || 'Event').slice(0, 200)}`, description: `${p.start_day} to ${p.end_day} (${p.days} day${p.days === 1 ? '' : 's'}, America/Detroit). Swiper pin + calendar highlight.` } } }],
          client_reference_id: p.id,
          metadata: meta,
          payment_intent_data: { metadata: meta },
          expires_at: expiresAt,
          success_url: `${origin}/me/events?featured=paid&fid=${p.id}`,
          cancel_url: `${origin}/me/events?featured=cancel&fid=${p.id}`,
        }, { idempotencyKey: `featured-${p.id}` })
      } catch (e) {
        ctx.log({ action: 'featured-start', error: String(e?.message || e).slice(0, 300) })
        await svc('featured_release', { p_id: p.id }).catch(() => {})
        throw new ApiError(502, 'stripe_error', 'Could not open checkout. Try again.')
      }
      await svc('featured_attach', { p_id: p.id, p_session_id: session.id })
      return { ok: true, free: false, url: session.url, id: p.id, amount_cents: p.amount_cents, days: p.days }
    },

    async 'featured-cancel'(req, ctx) {
      if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
      const user = await requireSignedIn(req, ctx)
      const b = await readJson(req)
      if (!UUID.test(String(b?.id || ''))) throw new ApiError(404, 'not_found', 'Not found')
      const svc = needSvc(ctx)
      const p = await svc('featured_pending_lookup', { p_id: b.id, p_user_id: user.id }).catch((e) => { throw notReady(e) })
      if (!p) throw new ApiError(404, 'not_found', 'Not found')
      if (p.status !== 'pending') return { status: p.status }
      if (p.stripe_session_id && paymentsOn(ctx.env) && ctx.stripe()) {
        try { await ctx.stripe().checkout.sessions.expire(p.stripe_session_id) } catch {
          const s = await ctx.stripe().checkout.sessions.retrieve(p.stripe_session_id).catch(() => null)
          if (s?.status === 'complete' && s.payment_status === 'paid') { const a = await applyFeatured(svc, s, 'checkout.session.completed', null); return { status: a?.status || 'active' } }
          if (s?.status !== 'expired') throw new ApiError(502, 'stripe_error', 'Could not cancel. Try again.')
        }
      }
      await svc('featured_release', { p_id: p.id })
      return { status: 'expired' }
    },

    async 'featured-mine'(req, ctx) {
      if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
      const user = await requireSignedIn(req, ctx)
      const list = await needSvc(ctx)('featured_mine', { p_user_id: user.id }).catch((e) => { if (missing(e)) return []; throw e })
      return { purchases: Array.isArray(list) ? list : [] }
    },

    async 'featured-admin'(req, ctx) {
      const user = await requireAdmin(req, ctx)
      const svc = needSvc(ctx)
      if (req.method === 'GET') {
        const o = await svc('featured_admin_list', { p_limit: 200 }).catch((e) => { throw notReady(e) })
        return { price: o?.price || { price_per_day_cents: 0, currency: 'usd' }, purchases: Array.isArray(o?.purchases) ? o.purchases : [],
          payments: paymentsOn(ctx.env), mode: stripeMode(ctx.env), paid_ok: !paidAllowed(ctx) }
      }
      if (req.method !== 'POST') throw new ApiError(405, 'method', 'GET or POST')
      const b = await readJson(req)
      if (b?.op === 'price') {
        const cents = Number(b.cents)
        if (!Number.isInteger(cents) || cents < 0 || cents > 100000) throw new ApiError(400, 'validation', 'Price per day is 0 to 1000.00')
        return { price: await svc('featured_admin_set_price', { p_cents: cents, p_admin: user.id }).catch((e) => { throw notReady(e) }) }
      }
      if (b?.op === 'stop') {
        if (!UUID.test(String(b.id || ''))) throw new ApiError(400, 'validation', 'Unknown feature')
        return svc('featured_admin_stop', { p_id: b.id, p_admin: user.id }).catch((e) => { throw notReady(e) })
      }
      throw new ApiError(400, 'validation', 'Unknown op')
    },
  }

  // The webhook branch: a session made by featured-start (metadata.kind = 'featured'). -> the result, or null when it is not ours.
  async function webhook(ctx, svc, event) {
    const o = event?.data?.object || {}
    if (!isFeaturedSession(o)) return null
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') {
      return applyFeatured(svc, o, event.type, event.id, typeof event.livemode === 'boolean' ? event.livemode : null)
    }
    if (event.type === 'charge.refunded') {
      return svc('featured_stripe_apply', { p_stripe_event: event.id, p_type: 'charge.refunded', p_payment_intent: typeof o.payment_intent === 'string' ? o.payment_intent : (o.payment_intent?.id || null) })
    }
    return { status: 'ignored' }
  }

  return { actions, webhook }
}
