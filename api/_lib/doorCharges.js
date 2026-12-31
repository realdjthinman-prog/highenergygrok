// Door charges: the door person types an amount, the door screen shows a QR, the guest pays that amount on their own phone.
// SQL: supabase/migrations/20270211000000_door_charges.sql. The amount lives only in door_charges; the guest can never change it.
import { newAccessKey, accessHash } from './ticketCode.js'
import { isDoorReq } from './doorLinks.js'
import { allow, clientIp } from './rateLimit.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CHARGE_TOKEN = /^[0-9A-Za-z]{32}$/

// d: { ApiError, needSvc, readJson, siteOrigin, requireDoor(req, ctx, 'event', id), optionalUser, needStripe, publishableKey, seatMeta }
export function makeDoorChargeActions(d) {
  const { ApiError, needSvc, readJson, siteOrigin, requireDoor, optionalUser, needStripe, publishableKey, seatMeta } = d
  const post = (req) => { if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only') }
  const body = async (req) => (await readJson(req)) || {}
  const q = (req, k) => { try { return new URL(req.url || '/', 'http://local').searchParams.get(k) || '' } catch { return '' } }
  const missing = (e) => e instanceof ApiError && (e.code === 'db_error' || e.status === 404) && /door_charge/.test(String(e.message) + String(e.code))

  // Who runs this door for this event, and may they take payment? A door-link phone only when the host turned payment on.
  async function doorWho(req, ctx, eventId) {
    if (!UUID.test(String(eventId || ''))) throw new ApiError(400, 'validation', 'Unknown event')
    const who = await requireDoor(req, ctx, 'event', eventId)
    if (who.door && who.door.allow_collect !== true) throw new ApiError(403, 'forbidden', 'The host hasn’t turned on payment at the door')
    return who
  }
  // A charge belongs to one event: the caller must run that event's door.
  async function chargeFor(req, ctx, chargeId) {
    if (!UUID.test(String(chargeId || ''))) throw new ApiError(400, 'validation', 'Bad charge')
    const c = await needSvc(ctx)('door_charge_status', { p_id: chargeId })
    if (!c) throw new ApiError(404, 'not_found', 'Charge not found')
    const who = await doorWho(req, ctx, c.event_id)
    return { c, who }
  }
  const withUrl = (req, ctx, c) => ({ ...c, url: `${siteOrigin(req, ctx.env)}/pay/door/${c.token}` })

  return {
    // Door: make a charge. { event_id, amount_cents, people }
    async 'door-charge-create'(req, ctx) {
      post(req)
      const b = await body(req)
      const who = await doorWho(req, ctx, b.event_id)
      const amount = Number(b.amount_cents)
      const people = b.people == null || b.people === '' ? 1 : Number(b.people)
      if (!Number.isInteger(amount) || amount < 50 || amount > 100000) throw new ApiError(400, 'validation', 'Amount is $0.50 to $1,000')
      if (!Number.isInteger(people) || people < 1 || people > 10) throw new ApiError(400, 'validation', '1 to 10 people')
      const ip = clientIp(req)
      if (ip && !allow('door-charge-ip:' + ip, 30, 60e3, ctx.now?.())) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      const c = await needSvc(ctx)('door_charge_create', {
        p_event_id: b.event_id, p_amount_cents: amount, p_people: people, p_created_by: who.id,
        p_kind: who.door ? 'staff' : 'host', p_name: who.door ? (who.door.staff_name || null) : null,
      })
      ctx.log?.({ action: 'door-charge-create', charge_id: c?.charge_id, event_id: b.event_id, amount_cents: amount, people, by: who.id, kind: who.door ? 'staff' : 'host' })
      return withUrl(req, ctx, c)
    },

    // Door: poll. GET ?charge_id=
    async 'door-charge-status'(req, ctx) {
      const { c } = await chargeFor(req, ctx, q(req, 'charge_id'))
      return withUrl(req, ctx, c)
    },

    async 'door-charge-cancel'(req, ctx) {
      post(req)
      const b = await body(req)
      await chargeFor(req, ctx, b.charge_id)
      return withUrl(req, ctx, await needSvc(ctx)('door_charge_cancel', { p_id: b.charge_id }))
    },

    // Door: admit up to { count } paid seats of this charge (default all).
    async 'door-charge-admit'(req, ctx) {
      post(req)
      const b = await body(req)
      const { who } = await chargeFor(req, ctx, b.charge_id)
      const count = b.count == null || b.count === '' ? null : Number(b.count)
      if (count != null && (!Number.isInteger(count) || count < 1 || count > 10)) throw new ApiError(400, 'validation', 'Bad count')
      return withUrl(req, ctx, await needSvc(ctx)('door_charge_admit', { p_id: b.charge_id, p_scanner: who.id, p_count: count }))
    },

    // Guest page: GET ?token=  (public; shows event, amount, people, state)
    async 'charge'(req, ctx) {
      const token = q(req, 'token')
      if (!CHARGE_TOKEN.test(token)) throw new ApiError(404, 'not_found', 'This payment code is not valid')
      const c = await needSvc(ctx)('door_charge_public', { p_token: token })
      if (!c) throw new ApiError(404, 'not_found', 'This payment code is not valid')
      const pk = publishableKey(ctx.env)
      return { ...c, publishable_key: pk, payments: !!pk }
    },

    // Guest page: start paying. { token }. Amount comes from the charge row only.
    async 'charge-intent'(req, ctx) {
      post(req)
      const b = await body(req)
      const token = String(b.token || '')
      if (!CHARGE_TOKEN.test(token)) throw new ApiError(404, 'not_found', 'This payment code is not valid')
      const ip = clientIp(req)
      if (ip && !allow('door-charge-intent-ip:' + ip, 20, 60e3, ctx.now?.())) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      const stripe = needStripe(ctx)
      const pk = publishableKey(ctx.env)
      if (!pk) throw new ApiError(503, 'payments_off', 'Card payment is not enabled yet')
      const svc = needSvc(ctx)
      // a door phone never pays a charge as a guest account; ignore any bearer on a door request
      const user = isDoorReq(req) ? null : await optionalUser(req, ctx)
      const raw = String(req.headers?.['x-ticket-access'] || '').trim()
      let ak = null
      if (!user) ak = /^[A-Za-z0-9_-]{16,128}$/.test(raw) ? raw : newAccessKey()
      const ans = await svc('door_charge_begin', {
        p_token: token, p_user_id: user?.id || null, p_access_hash: user ? null : accessHash(ak),
        p_name: user ? String(user.name || '').slice(0, 120) || null : null, p_email: user?.email || null,
      })
      const ids = ans.pending_seat_ids || []
      if (!ids.length) throw new ApiError(409, 'already_paid', 'Already paid')
      const due = Number(ans.total_due_cents) || 0
      if (due !== Number(ans.amount_cents)) throw new ApiError(409, 'not_paid', 'This charge changed. Ask the door for a new code')
      const meta = seatMeta(ids, { order_id: ans.order_id, event_id: ans.event_id, kind: 'event', door_charge: '1', ...(user ? {} : { guest: '1', short: '1' }), ...(ans.group_token ? { group_token: ans.group_token } : {}) })
      let pi
      try {
        pi = await stripe.paymentIntents.create({
          amount: due, currency: 'usd', automatic_payment_methods: { enabled: true },
          description: String((ans.title || 'High Energy') + ' · Door').slice(0, 300), metadata: meta,
        }, { idempotencyKey: 'door-pi-' + ans.order_id })
      } catch (e) {
        ctx.log?.({ action: 'charge-intent', error: String(e?.message || e).slice(0, 300) })
        throw new ApiError(502, 'stripe_error', 'Could not start payment. Try again.')
      }
      return {
        ok: true, client_secret: pi.client_secret, payment_intent: pi.id, publishable_key: pk, amount_cents: due,
        view_id: ans.first_view_id,
        ...(ans.group_token ? { group_token: ans.group_token, seat_count: ans.seat_count || ids.length } : {}),
        ticket_path: ans.group_token ? `/t/${ans.group_token}` : `/t/${ans.first_view_id}`,
        ...(ak ? { access: ak } : {}),
      }
    },
  }
}
