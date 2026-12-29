// The "your ticket" e-mail, sent right after a booking is confirmed (api/rsvp/[action].js and the ticket / pass actions call sendTicketEmail).
// One e-mail per booking: the Resend idempotency key is ticket/<first seat id> (ticket/r-<token> for an old-style reservation with no seats), so the
// page's own confirm and the Stripe webhook can both call it and the guest still gets one e-mail. It never throws and never slows the booking down:
// the send runs after the answer when the platform allows it (waitUntil), and any failure is only logged (no addresses, no keys).
// The sender is always on the verified domain (notify@highenergy.app): a RESEND_FROM on any other domain is ignored for tickets.
import { DEFAULT_FROM, emailEnv, sendEmail } from './email.js'
import { buildTicketEmail, SITE_ORIGIN } from './emailTemplates.js'
import { SUPABASE_URL } from './supabaseAdmin.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/
const GOOD = ['paid', 'free', 'comp', 'reserved']
export const VERIFIED_DOMAIN = 'highenergy.app'

// The From line for tickets: RESEND_FROM only when it is an address on the verified domain, else the default (notify@highenergy.app).
export function ticketFrom(env = {}) {
  const from = emailEnv(env).from
  const addr = (/<([^>]+)>/.exec(from)?.[1] || from).trim().toLowerCase()
  return addr.endsWith('@' + VERIFIED_DOMAIN) ? from : DEFAULT_FROM
}

// The booking's e-mail on the order (reservations.email), read with the service-role key. Used when the caller is not the guest (the Stripe webhook).
async function orderContact(ctx, orderId) {
  const key = ctx?.env?.SUPABASE_SERVICE_ROLE_KEY
  if (!key || !UUID.test(String(orderId || ''))) return null
  try {
    const r = await ctx.fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + orderId + '&select=email,name,group_token', { headers: { apikey: key, Authorization: 'Bearer ' + key } })
    if (!r.ok) return null
    const rows = await r.json()
    return Array.isArray(rows) && rows[0] ? rows[0] : null
  } catch { return null }
}

// opts: { seatIds: uuid[], to?, name?, token? (old-style reservation), event? (needed with token only), keySuffix? (a new holder of a sent ticket) }
// -> { ok, skipped?, ... } (never throws)
export async function sendTicketEmail(ctx, opts = {}) {
  try {
    const log = ctx?.log || (() => {})
    const ids = [...new Set((opts.seatIds || []).map((x) => String(x).toLowerCase()).filter((x) => UUID.test(x)))].slice(0, 20)
    let seats = []
    if (ids.length && ctx?.svc) {
      const rows = await ctx.svc('tkt_seats_json', { p_seat_ids: ids, p_viewer: null, p_as_holder: true }).catch(() => null)
      seats = (Array.isArray(rows) ? rows : rows ? [rows] : []).filter((s) => s && GOOD.includes(s.status))
      if (!seats.length) return { ok: false, skipped: 'no_confirmed_seat' }
    }
    const ev = seats[0]?.event || opts.event
    if (!ev?.id) return { ok: false, skipped: 'no_event' }
    let to = String(opts.to || '').trim().toLowerCase(), name = String(opts.name || '').trim()
    let groupToken = String(opts.groupToken || '').trim()
    if (!EMAIL_RE.test(to) || (!groupToken && seats.length > 1)) {
      const c = await orderContact(ctx, seats[0]?.order_id)
      if (!EMAIL_RE.test(to)) to = String(c?.email || '').trim().toLowerCase()
      if (!name) name = String(c?.name || '').trim()
      if (!groupToken && c?.group_token) groupToken = String(c.group_token).trim()
    }
    if (!EMAIL_RE.test(to)) return { ok: false, skipped: 'no_address' }
    // short guest checkout: the order still holds its placeholder address (Stripe's email was not saved yet). Never mail it, and do not
    // use up the idempotency key, so a later try can still send the ticket once the real address is on the order.
    if (to.endsWith('@guest.highenergy.invalid')) return { ok: false, skipped: 'no_address' }
    const key = seats.length ? 'ticket/' + (seats.map((s) => s.seat_id).filter(Boolean).sort()[0] || ids[0]) : (opts.token ? 'ticket/r-' + String(opts.token).slice(0, 40) : '')
    if (!key) return { ok: false, skipped: 'no_key' }
    const fullKey = opts.keySuffix && /^[A-Za-z0-9-]{1,20}$/.test(String(opts.keySuffix)) ? key + '/' + opts.keySuffix : key
    const site = String(ctx?.env?.SITE_URL || SITE_ORIGIN).replace(/\/+$/, '')
    const mail = buildTicketEmail({ ev, seats: seats.length ? seats : [{ view_path: '' }], name, siteOrigin: site, groupToken })
    const env = { ...(ctx?.env || {}), RESEND_FROM: ticketFrom(ctx?.env || {}) }
    const res = await sendEmail({ to, ...mail, idempotencyKey: fullKey, tags: [{ name: 'type', value: 'ticket' }] }, { env, fetch: ctx?.fetch, log: (o) => log({ ticket_email: true, ...o }) })
    if (!res.ok && !res.skipped) log({ ticket_email: true, failed: String(res.error || res.status || '').slice(0, 160) })
    return res
  } catch (e) {
    try { ctx?.log?.({ ticket_email: true, error: String(e?.message || e).slice(0, 160) }) } catch { /* nothing */ }
    return { ok: false, error: 'exception' }
  }
}

// Run it after the answer when the platform can (Vercel waitUntil), else in the background; a failure never reaches the booking.
export function queueTicketEmail(ctx, opts) {
  const p = sendTicketEmail(ctx, opts).catch(() => null)
  try { if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(p) } catch { /* not on Vercel */ }
  return p
}
