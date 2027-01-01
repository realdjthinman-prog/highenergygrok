import { stripeCheckoutCustomText } from '../../src/lib/siteConfig.js'
// The ticketing engine's actions (docs/ticketing/API_CONTRACT.md §6). They live in the one Vercel function api/rsvp/[action].js (Hobby
// allows 12 functions; files under api/_lib are not functions): that file builds them with makeTicketActions(h) and merges them into its
// `actions`. Every read and write goes through the tkt_* / link_* SQL functions with the service-role key; the browser never touches a
// table. Guests of a pay link have no account: their browser keeps a random access key (sent as X-Ticket-Access), the database only
// its sha256. No answer here carries an email, phone, user id or QR secret except: code-key (the holder's own secrets) and the
// manager / admin lists (guests, link-payments), which show emails to the event's manager / an admin only.
import { verifyCode, parseQr, newAccessKey, accessHash, VIEW_ID, GROUP_TOKEN } from './ticketCode.js'
import { presentScan, scanRefusal, day } from './ticketScan.js'
import { issuedTicketLabel } from '../../src/lib/issuedTicket.js'
import { splitRefund, capProblem, heldCounts } from './ticketMath.js'
import { SUPABASE_URL } from './supabaseAdmin.js'
import { tiktokAttrMeta } from './tiktokEvents.js'
import { attrMeta, purchaseReturnPath } from './metaCapi.js'
import { queueTicketEmail, sendTicketEmail } from './ticketEmail.js'
import { smsConfigured, normalizePhone, sendTicketSms } from './ticketSms.js'
import { allow, clientIp } from './rateLimit.js'
import { readShareNames, writeShareName, cleanRecipientName, keyOfUrl } from './shareNames.js'
import { isDoorReq, doorSession, staffScan, staffGuests, makeDoorActions } from './doorLinks.js'
import { makeDoorChargeActions } from './doorCharges.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TIER_ID = /^[A-Za-z0-9_-]{1,64}$/
const CLAIM = /^[0-9A-Za-z]{32}$/
const SLUG = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/
const IDEM = /^[\x21-\x7e]{8,64}$/
const PI = /^pi_[A-Za-z0-9_]{6,200}$/

export function makeTicketActions(h) {
  const { ApiError, needSvc, needStripe, paymentsOn, stripeMode, siteOrigin, requireSignedIn, requireManager, requireAdmin, optionalUser, isAdmin, readJson } = h
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const q = (req) => new URL(req.url || '/', 'http://local').searchParams
  const post = (req) => { if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only') }
  const get = (req) => { if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only') }
  const body = async (req) => { const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'Send JSON'); return b }
  const idem = (b) => {
    if (b.idempotency_key == null || b.idempotency_key === '') return null
    if (!IDEM.test(String(b.idempotency_key))) throw new ApiError(400, 'validation', 'idempotency_key is 8-64 characters')
    return String(b.idempotency_key)
  }
  const uuids = (v, max, what = 'tickets') => {
    if (!Array.isArray(v) || v.length < 1 || v.length > max || !v.every((x) => UUID.test(String(x)))) throw new ApiError(400, 'validation', `Pick 1 to ${max} ${what}`)
    return [...new Set(v.map((x) => String(x).toLowerCase()))]
  }
  const access = (req) => accessHash(String(req.headers?.['x-ticket-access'] || '').trim())
  // best effort: an optional extra for an old answer (the engine SQL may not be deployed yet)
  const maybe = async (p) => { try { return await p } catch { return undefined } }
  const isDbMissing = (e) => e instanceof ApiError && e.code === 'db_error'
  // the party-request functions are missing until 10_party_requests.sql is run: say so instead of a bare 502
  const notReady = (e) => (e instanceof ApiError && e.code === 'db_error' ? new ApiError(503, 'not_ready', 'Party requests are not switched on yet') : e)
  // The event's raw ticket_pricing_tiers (the tiers' own "Per person" lives there; tkt_quote does not carry it). Service-role read, never sent out.
  async function eventTiers(ctx, eventId) {
    const key = ctx.env?.SUPABASE_SERVICE_ROLE_KEY
    if (!key || !UUID.test(String(eventId))) return null
    const r = await ctx.fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${eventId}&select=ticket_pricing_tiers`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
    if (!r.ok) return null
    const rows = await r.json()
    let t = rows?.[0]?.ticket_pricing_tiers
    if (typeof t === 'string') { try { t = JSON.parse(t) } catch { t = null } }
    return Array.isArray(t) ? t : null
  }

  // The quote's top level as guests see it: no capacity, spots left or any other count, whatever the database sends.
  // 'count' / 'counts' only as a whole word (count, rsvp_count, counts, guest_counts_by_tier): a bare 'count' also matched 'discount' and
  // stripped signup_discount_cents, the member price the picker shows.
  const COUNT_KEY = /capacity|spots|left|taken|remaining|claimed|(?:^|_)counts?(?:$|_)|sold$|quantity/i
  const guestQuote = (out) => Object.fromEntries(Object.entries(out || {}).filter(([k]) => !COUNT_KEY.test(k)))
  // One order's ceiling (ORDER_MAX, or 0 once sold out) and the sold-out flag, for everyone (the picker caps its steppers with max_order).
  const ORDER_MAX = 10
  const quoteCaps = (out, tiers) => {
    // Oversell-to-sold-out (user, 2026-12-16): while anything is left the picker allows a whole order (up to ORDER_MAX); the booking is accepted and the
    // event / tier flips to sold out after it. So the guest never learns a small remaining number: max_order is ORDER_MAX or 0.
    const spots = out?.spots_left == null || out.spots_left === '' ? null : Math.max(0, Math.floor(Number(out.spots_left)) || 0)
    const list = Array.isArray(tiers) ? tiers : []
    const sold = spots === 0 || (list.length > 0 && list.every((t) => t.sold_out === true))
    return { max_order: sold ? 0 : ORDER_MAX, sold_out: sold }
  }
  // A quote tier as guests see it: only these fields (no quantity, count or number left, whatever the database sends).
  const guestTier = (t) => ({ id: t?.id ?? null, name: t?.name ?? null, notes: t?.notes ?? null, price_cents: t?.price_cents ?? null,
    discount_cents: t?.discount_cents ?? null, due_cents: t?.due_cents ?? null, ...(Math.floor(Number(t?.admits) || 1) > 1 ? { admits: Math.min(20, Math.floor(Number(t.admits))) } : {}), sold_out: t?.sold_out === true })
  // The signed-in caller manages this event (its owner) or is an admin. Never throws.
  async function canManage(req, ctx, eventId) {
    try { await requireManager(req, ctx, eventId); return true } catch { return false }
  }

  // Who may run the door / see a list for a context: an event's manager, a pay link's admin, or a door-link phone of THIS event / link
  // (header x-door: 1 + its cookie; with that header only the door session counts). A door phone comes back as { id: session id, door }.
  async function requireDoor(req, ctx, kind, id) {
    if (isDoorReq(req)) {
      const s = await doorSession(req, ctx, { ApiError, needSvc })
      if (s.ctx_kind !== kind || String(s.ctx_id).toLowerCase() !== String(id).toLowerCase()) {
        const x = new ApiError(403, 'forbidden', 'This phone runs the door of another event'); x.extra = { result: 'not_staff', scan: scanRefusal('not_staff') }; throw x
      }
      return { id: s.session_id, door: s }
      }
    try {
      return kind === 'link' ? await requireAdmin(req, ctx) : await requireManager(req, ctx, id)
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) { const x = new ApiError(403, 'forbidden', e.message); x.extra = { result: 'not_staff', scan: scanRefusal('not_staff') }; throw x }
      throw e
      }
  }
  async function doorFor(req, ctx, { scanId = null, seatId = null }) {
    const c = await needSvc(ctx)('tkt_scan_ctx', { p_scan_id: scanId, p_seat_id: seatId })
    if (!c) throw new ApiError(404, 'not_found', scanId ? 'Scan not found' : 'Ticket not found')
    const user = await requireDoor(req, ctx, c.ctx_kind, c.ctx_id)
    return { user, c }
  }
  // a door phone sees the stripped answer (docs: api/_lib/doorLinks.js)
  const forDoor = (user, out) => (user?.door ? staffScan(out, user.door.allow_collect === true) : out)

  // ── Stripe Checkout (hosted by Stripe; card data never reaches this site). All money to the platform account (no Connect). ──
  async function openCheckout(req, ctx, { lines, title, email, meta, successPath, cancelPath, idemKey }) {
    const stripe = needStripe(ctx)
    const origin = siteOrigin(req, ctx.env)
    const expiresAt = Math.floor(ctx.now() / 1000) + 31 * 60
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      allowed_payment_method_types: ['card'],
      line_items: lines.filter((l) => l.qty > 0 && l.unit_cents > 0).map((l) => ({
        quantity: l.qty,
        price_data: { currency: 'usd', unit_amount: l.unit_cents,
          product_data: { name: [title, l.name].filter(Boolean).join(' · ').slice(0, 250) || 'Ticket', ...(l.notes ? { description: String(l.notes).slice(0, 500) } : {}) } },
      })),
      customer_email: email || undefined,
      client_reference_id: meta.order_id || undefined,
      metadata: meta,
      payment_intent_data: { metadata: meta },
      custom_text: stripeCheckoutCustomText(origin),
      expires_at: expiresAt,
      success_url: `${origin}${purchaseReturnPath(successPath, meta, lines.filter((l) => l.qty > 0 && l.unit_cents > 0).reduce((n, l) => n + l.qty * l.unit_cents, 0), 'usd')}`,
      cancel_url: `${origin}${cancelPath}`,
    }, idemKey ? { idempotencyKey: idemKey } : undefined)
    return { session, expiresAt }
  }
  const guestOrderOf = async (req, ctx, viewId) => {
    if (!VIEW_ID.test(String(viewId || ''))) throw new ApiError(404, 'not_found', 'Ticket not found')
    const ak = access(req)
    if (!ak) throw new ApiError(403, 'forbidden', 'Not your ticket')
    const svc = needSvc(ctx)
    const seats = await svc('tkt_seats_lookup', { p_view_id: viewId })
    const seat = Array.isArray(seats) ? seats[0] : null
    if (!seat?.order_id) throw new ApiError(404, 'not_found', 'Ticket not found')
    if (seat.holder_id || seat.access_key_hash !== ak || seat.kind !== 'event') throw new ApiError(403, 'forbidden', 'Not your ticket')
    const rows = await restRows(ctx, `reservations?id=eq.${seat.order_id}&select=id,email,user_id`)
    const o = Array.isArray(rows) ? rows[0] : null
    if (!o || o.user_id) throw new ApiError(403, 'forbidden', 'Not your ticket')
    return { svc, seat, o }
  }

  // Publishable key matching the secret key's mode (same rule as passActions.js)
  const publishableKey = (env) => {
    const pk = String(env?.STRIPE_PUBLISHABLE_KEY || '').trim()
    if (!/^pk_(test|live)_[A-Za-z0-9]{8,}$/.test(pk)) return null
    return (stripeMode(env) === 'live') === pk.startsWith('pk_live_') ? pk : null
  }

  // Caller owns an order's seats either as the signed-in holder or with the guest access key.
  async function orderOwnerOf(req, ctx, viewId) {
    if (!VIEW_ID.test(String(viewId || ''))) throw new ApiError(404, 'not_found', 'Ticket not found')
    const user = await optionalUser(req, ctx)
    const rawAccess = String(req.headers?.['x-ticket-access'] || '').trim()
    const ak = accessHash(rawAccess)
    if (!user && !ak) throw new ApiError(403, 'forbidden', 'Not your ticket')
    const svc = needSvc(ctx)
    const seats = await svc('tkt_seats_lookup', { p_view_id: viewId })
    const seat = Array.isArray(seats) ? seats[0] : null
    if (!seat?.order_id) throw new ApiError(404, 'not_found', 'Ticket not found')
    const ownsAsUser = !!user && seat.holder_id === user.id
    const ownsAsGuest = !seat.holder_id && !!ak && seat.access_key_hash === ak && seat.kind === 'event'
    if (!ownsAsUser && !ownsAsGuest) throw new ApiError(403, 'forbidden', 'Not your ticket')
    return { svc, seat, user, rawAccess, isGuest: ownsAsGuest }
  }

  // Succeeded PaymentIntent for event tickets -> mark seats paid (safe to run from both tkt-confirm and the webhook).
  async function applyTicketIntent(ctx, svc, pi, eventId) {
    const ids = seatIdsOf(pi)
    if (!ids.length || pi?.status !== 'succeeded') return { status: 'ignored' }
    const out = await svc('tkt_stripe_apply', {
      p_stripe_event: eventId || 'pi:' + pi.id,
      p_type: 'checkout.session.completed',
      p_session_id: null,
      p_payment_intent: pi.id,
      p_seat_ids: ids,
      p_paid: true,
    })
    if (out?.status === 'applied' && ctx.stripe()?.paymentIntents?.retrieve) {
      const full = await maybe(ctx.stripe().paymentIntents.retrieve(pi.id, { expand: ['latest_charge'] }))
      const card = full?.latest_charge?.payment_method_details?.card
      if (card?.last4) await maybe(svc('tkt_stripe_apply', { p_stripe_event: null, p_type: 'card', p_session_id: null, p_seat_ids: ids, p_card_brand: card.brand || null, p_card_last4: card.last4 }))
      }
    if (out?.status === 'applied') {
      await saveToCalendar(ctx, svc, ids)
      queueTicketEmail(ctx, { seatIds: ids })
      }
    return out
  }

  const seatMeta = (ids, extra = {}) => ({ seat_ids: ids.join(','), ...extra })

  // ── short guest checkout (user, 2026-12-23): no name / email before Stripe ──
  const PENDING_DOMAIN = 'guest.highenergy.invalid'
  const pendingEmail = () => `pending-${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}@${PENDING_DOMAIN}`
  const isPendingEmail = (e) => String(e || '').toLowerCase().endsWith('@' + PENDING_DOMAIN)
  const EMAIL_OK = /^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]{2,}$/
  async function restRows(ctx, path, init = {}) {
    const key = ctx.env?.SUPABASE_SERVICE_ROLE_KEY
    if (!key || !ctx.fetch) return null
    const r = await ctx.fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, signal: AbortSignal.timeout(4000),
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(init.headers || {}) } })
    if (!r.ok) throw new Error(`rest ${r.status}`)
    if (init.method === 'PATCH') return null
    return r.json()
  }
  // A paid guest session -> the email and name Stripe collected, onto the order (reservations.email / name) and its seats (holder_name),
  // BEFORE the ticket e-mail is queued. Only fills placeholders: an order that already has a real email keeps it. Never throws.
  async function saveGuestContact(ctx, svc, s) {
    try {
      if (s?.metadata?.guest !== '1' || s.payment_status !== 'paid') return
      const ids = seatIdsOf(s)
      if (!ids.length) return
      let email = String(s.customer_details?.email || s.customer_email || '').trim().toLowerCase()
      let name = String(s.customer_details?.name || '').trim()
      const pi = piOf(s)
      if ((!EMAIL_OK.test(email) || !name) && pi && ctx.stripe()?.paymentIntents?.retrieve) {
        const p = await maybe(ctx.stripe().paymentIntents.retrieve(pi, { expand: ['latest_charge'] }))
        const bd = p?.latest_charge?.billing_details
        if (!EMAIL_OK.test(email)) email = String(bd?.email || p?.receipt_email || '').trim().toLowerCase()
        if (!name) name = String(bd?.name || '').trim()
      }
      if (!EMAIL_OK.test(email) || isPendingEmail(email)) email = ''
      name = name.slice(0, 120)
      const seats = await svc('tkt_seats_lookup', { p_seat_ids: ids })
      const orders = [...new Set((Array.isArray(seats) ? seats : []).filter((x) => !x.holder_id && x.kind === 'event').map((x) => x.order_id).filter(Boolean))]
      for (const oid of orders) {
        const rows = await restRows(ctx, `reservations?id=eq.${oid}&select=id,email,name,user_id`)
        const o = Array.isArray(rows) ? rows[0] : null
        if (!o || o.user_id) continue
        const patch = {}
        if (email && isPendingEmail(o.email)) patch.email = email
        // the name only while the order is still untouched (placeholder email, or name still 'Guest' and no email came back)
        if (name && o.name === 'Guest' && (isPendingEmail(o.email) || !email)) patch.name = name
        if (Object.keys(patch).length) await restRows(ctx, `reservations?id=eq.${oid}`, { method: 'PATCH', body: JSON.stringify(patch), headers: { Prefer: 'return=minimal' } })
        if (patch.name) await restRows(ctx, `ticket_seats?order_id=eq.${oid}&holder_name=eq.Guest`, { method: 'PATCH', body: JSON.stringify({ holder_name: patch.name }), headers: { Prefer: 'return=minimal' } })
      }
    } catch (e) {
      try { ctx.log({ action: 'guest_contact', error: String(e?.message || e).slice(0, 200) }) } catch { /* logging must not fail the payment */ }
      }
  }


  // Seats already on an open Stripe page (a retry / double tap): the same page. Paid meanwhile: recorded, and said so.
  async function openSessionFor(ctx, svc, ids) {
    const seats = await svc('tkt_seats_lookup', { p_seat_ids: ids })
    const sids = [...new Set((seats || []).filter((s) => s.status === 'pending' && s.session_id).map((s) => s.session_id))]
    if (sids.length !== 1 || (seats || []).some((s) => s.status !== 'pending') || !paymentsOn(ctx.env) || !ctx.stripe()) return null
    const s = await maybe(ctx.stripe().checkout.sessions.retrieve(sids[0]))
    if (s?.status === 'open' && s.url) return { url: s.url, amount: Number.isInteger(s.amount_total) ? s.amount_total : null }
    if (s?.status === 'complete' && s.payment_status === 'paid') { await applyCompleted(ctx, svc, s, null); return { paid: true } }
    return null
  }
  // Expire the open pages of these seats first, so no seat can be paid twice. -> true when one was paid after all.
  async function closeOldSessions(ctx, svc, seats) {
    let paid = false
    for (const sid of [...new Set(seats.filter((s) => s.raw_status === 'pending' && s.session_id).map((s) => s.session_id))]) {
      try { await ctx.stripe().checkout.sessions.expire(sid) } catch {
        const s = await maybe(ctx.stripe().checkout.sessions.retrieve(sid))
        if (s?.status === 'complete' && s.payment_status === 'paid') { await applyCompleted(ctx, svc, s, null); paid = true }
        else if (s?.status !== 'expired') throw new ApiError(502, 'stripe_error', 'Could not reopen checkout. Try again.')
      }
      }
    return paid
  }
  const piOf = (s) => (typeof s?.payment_intent === 'string' ? s.payment_intent : (s?.payment_intent?.id || null))
  const seatIdsOf = (s) => String(s?.metadata?.seat_ids || '').split(',').map((x) => x.trim()).filter((x) => UUID.test(x))
  // A paid session -> seats paid, then (best effort) the card brand / last 4 for the receipt.
  async function applyCompleted(ctx, svc, s, eventId) {
    const ids = seatIdsOf(s)
    const out = await svc('tkt_stripe_apply', { p_stripe_event: eventId, p_type: 'checkout.session.completed', p_session_id: s.id || null,
      p_payment_intent: piOf(s), p_seat_ids: ids.length ? ids : null, p_paid: s.payment_status === 'paid' })
    const pi = piOf(s)
    if (out?.status === 'applied' && pi && ctx.stripe()?.paymentIntents?.retrieve) {
      const p = await maybe(ctx.stripe().paymentIntents.retrieve(pi, { expand: ['latest_charge'] }))
      const card = p?.latest_charge?.payment_method_details?.card
      if (card?.last4) await maybe(svc('tkt_stripe_apply', { p_stripe_event: null, p_type: 'card', p_session_id: s.id, p_card_brand: card.brand || null, p_card_last4: card.last4 }))
      }
    if (out?.status === 'applied' && s.payment_status === 'paid' && ids.length) await saveToCalendar(ctx, svc, ids)
    // short guest checkout: Stripe's email / name onto the order first, so the ticket e-mail below goes to the address Stripe collected
    if (s.payment_status === 'paid' && ids.length && s.metadata?.guest === '1') await saveGuestContact(ctx, svc, s)
    // paid: the ticket e-mail, to the address on the order (once: the key is the seat, so a webhook retry or the page's sync sends nothing new)
    if (out?.status === 'applied' && s.payment_status === 'paid' && ids.length) queueTicketEmail(ctx, { seatIds: ids })
    // short guest checkout: an earlier try marked the seats paid but could not save Stripe's email (then the ticket e-mail was skipped).
    // A retry (webhook retry, the page's sync) fills the email now and sends the ticket e-mail; the seat key keeps it to one e-mail.
    else if (s.metadata?.short === '1' && s.payment_status === 'paid' && ids.length && ['duplicate', 'unchanged'].includes(out?.status)) {
      const left = await restRows(ctx, `ticket_seats?id=in.(${ids.join(',')})&select=order_id`).catch(() => null)
      const oid = Array.isArray(left) ? left[0]?.order_id : null
      const rows = oid ? await restRows(ctx, `reservations?id=eq.${oid}&select=email`).catch(() => null) : null
      if (Array.isArray(rows) && rows[0] && !isPendingEmail(rows[0].email)) queueTicketEmail(ctx, { seatIds: ids })
      }
    return out
  }
  // A paid event ticket also goes into the signed-in buyer's My Calendar (user_calendar_entries), so it is there even if they never come
  // back to the site. Same row the app's own save writes: (user_id, event_id), a duplicate is ignored, so the app's save and this one
  // can run in either order. Runs only after the seats are marked paid; never throws, never changes the payment result (a failure is logged).
  async function saveToCalendar(ctx, svc, seatIds) {
    try {
      const key = ctx.env?.SUPABASE_SERVICE_ROLE_KEY
      if (!key || !ctx.fetch) return
      const seats = await svc('tkt_seats_lookup', { p_seat_ids: seatIds })
      const rows = new Map()
      for (const t of Array.isArray(seats) ? seats : []) {
        if (t?.raw_status === 'paid' && t.kind === 'event' && UUID.test(String(t.holder_id || '')) && UUID.test(String(t.event_id || ''))) rows.set(`${t.holder_id}|${t.event_id}`, { user_id: t.holder_id, event_id: t.event_id })
      }
      if (!rows.size) return                                    // a guest (no account) or a pay link: nothing to save
      const r = await ctx.fetch(`${SUPABASE_URL}/rest/v1/user_calendar_entries?on_conflict=user_id,event_id`, {
        method: 'POST', signal: AbortSignal.timeout(4000),
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify([...rows.values()]),
      })
      if (!r.ok) ctx.log({ action: 'paid_calendar_save', error: `status ${r.status}` })
    } catch (e) {
      try { ctx.log({ action: 'paid_calendar_save', error: String(e?.message || e).slice(0, 200) }) } catch { /* logging must not fail the payment */ }
      }
  }

  // book / link-pay / pay: the seats are pending -> a Stripe page (or the one already open). Stripe failing releases them.
  async function checkoutFor(req, ctx, svc, ans, { ids, meta, successPath, cancelPath, idemKey, releaseArgs }) {
    const again = await maybe(openSessionFor(ctx, svc, ids))
    if (again?.paid) return { paid: true, url: null }
    if (again?.url) return { url: again.url }
    let opened
    try {
      opened = await openCheckout(req, ctx, { lines: ans.line_items || [], title: ans.title, email: ans.email, meta, successPath, cancelPath, idemKey })
    } catch (e) {
      if (e instanceof ApiError) { await maybe(svc('tkt_release', { p_seat_ids: ids, ...releaseArgs })); throw e }
      ctx.log({ action: 'checkout', error: String(e?.message || e).slice(0, 300) })
      await maybe(svc('tkt_release', { p_seat_ids: ids, ...releaseArgs }))
      throw new ApiError(502, 'stripe_error', 'Could not open checkout. Try again.')
      }
    await svc('tkt_attach_session', { p_seat_ids: ids, p_session_id: opened.session.id, p_expires_at: new Date(opened.expiresAt * 1000).toISOString() })
    return { url: opened.session.url }
  }

  function shareFor(o, origin) {
    const url = `${origin}/claim/${o.claim_token}`
    const title = o.event_title || 'a High Energy event'
    let when = day(o.event_date)
    const t = /^(\d{1,2}):(\d{2})/.exec(String(o.start_time || ''))
    if (t) { const hh = +t[1] % 12 || 12; when += `${when ? ' · ' : ''}${hh}${t[2] === '00' ? '' : ':' + t[2]}${+t[1] < 12 ? 'AM' : 'PM'}` }
    const from = String(o.from_short || 'Someone').split(' ')[0]
    return { claim_url: url, share: { title: `Your ticket · ${title}`, text: `${from} sent you a ticket: ${title}${when ? ', ' + when : ''}`, url } }
  }

  async function admitManual(req, ctx, b) {
    if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'Bad seat_id')
    const key = idem(b)
    let at = null
    // `at` (the UI's name, ms since epoch or ISO) is accepted as an alias of `admitted_at`
    const raw = b.admitted_at != null && b.admitted_at !== '' ? b.admitted_at : b.at
    if (raw != null && raw !== '') {
      const d = typeof raw === 'number' || /^\d{10,16}$/.test(String(raw)) ? new Date(Number(raw) < 1e11 ? Number(raw) * 1000 : Number(raw)) : new Date(String(raw))
      if (Number.isNaN(d.getTime())) throw new ApiError(400, 'validation', 'Bad admitted_at')
      at = d.toISOString()
      }
    const { user, c } = await doorFor(req, ctx, { seatId: b.seat_id })
    // the door the offline guest list was open on (optional): a seat of another event / link is refused
    const ev = b.event_id == null ? null : String(b.event_id), ln = b.link_id == null ? null : String(b.link_id)
    if ((ev && (c.ctx_kind !== 'event' || ev.toLowerCase() !== String(c.ctx_id).toLowerCase())) || (ln && (c.ctx_kind !== 'link' || ln.toLowerCase() !== String(c.ctx_id).toLowerCase()))) {
      throw new ApiError(409, 'wrong_event', 'That ticket is for another event')
      }
    // no key: the door phone's own tap time identifies the queued item (a replay carries the same time)
    const idemKey = key || (at ? `${user.id}:${String(b.seat_id).toLowerCase()}:${at}` : null)
    const facts = await needSvc(ctx)('tkt_admit_manual', { p_scanner: user.id, p_seat_id: b.seat_id, p_admitted_at: at, p_idem: idemKey })
    return forDoor(user, presentScan(facts))
  }

  const door = makeDoorActions({ ApiError, needSvc, readJson, siteOrigin, requireHost: requireDoor })
  const doorCharges = makeDoorChargeActions({ ApiError, needSvc, readJson, siteOrigin, requireDoor, optionalUser, needStripe, publishableKey, seatMeta })

  return {
    ...door,
    ...doorCharges,
    // ── party requests (5+ guests): the guest sends a count and a note; admins see the list and send a custom quote by hand ──
    // The SQL is supabase/deploy/ticketing-engine/10_party_requests.sql; until it is run these answer 503 "not_ready".
    async 'party-request'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not send')
      if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
      const guests = Number(b.guests)
      if (!Number.isInteger(guests) || guests < 5 || guests > 500) throw new ApiError(400, 'validation', 'A party request is for 5 to 500 guests')
      const note = text(b.note, 1000)
      try {
        const out = await needSvc(ctx)('tkt_party_request', { p_event_id: b.event_id, p_user_id: user.id, p_name: text(b.name, 120), p_email: text(b.email, 254), p_guests: guests, p_note: note || null })
        return { ok: true, ...out }
      } catch (e) { throw notReady(e) }
    },
    async 'party-requests'(req, ctx) {
      get(req)
      await requireAdmin(req, ctx)
      const st = q(req).get('status')
      try { return { requests: (await needSvc(ctx)('tkt_party_requests', { p_status: st === 'new' || st === 'quoted' || st === 'closed' ? st : null })) || [] } } catch (e) { throw notReady(e) }
    },
    async 'party-request-set'(req, ctx) {
      post(req)
      await requireAdmin(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.id || ''))) throw new ApiError(400, 'validation', 'Unknown request')
      if (!['new', 'quoted', 'closed'].includes(b.status)) throw new ApiError(400, 'validation', 'Pick a status')
      try { return { ok: true, ...(await needSvc(ctx)('tkt_party_request_set', { p_id: b.id, p_status: b.status, p_admin_note: text(b.admin_note, 2000) || null })) } } catch (e) { throw notReady(e) }
    },

    // Guests get each tier's sold_out (true / false) and never a count. The event's manager (owner) or an admin, signed in, also gets
    // quantity and remaining per tier (null = no limit), from tkt_tier_stock (11_tier_quantity.sql).
    async quote(req, ctx) {
      get(req)
      const id = q(req).get('event_id') || ''
      if (!UUID.test(id)) throw new ApiError(400, 'validation', 'event_id required')
      const svc = needSvc(ctx)
      const out = await svc('tkt_quote', { p_event_id: id })
      const tiers = Array.isArray(out?.tiers) ? out.tiers.map(guestTier) : out?.tiers
      const manager = !!req.headers?.authorization && (await canManage(req, ctx, id))
      // Everyone: max_order (10, or 0 once sold out) and sold_out (yes/no). Guests never get capacity / spots_left or any
      // other count (user, 2026-12-16: "yes hide it"); the database still enforces the real capacity at booking (tkt_book / rsvp_book / pass claims).
      const caps = quoteCaps(out, tiers)
      const pub = manager ? { ...out } : guestQuote(out)
      const stock = manager ? await maybe(svc('tkt_tier_stock', { p_event_id: id })) : null
      if (Array.isArray(stock) && Array.isArray(tiers)) {
        const by = new Map(stock.map((x) => [x.id, x]))
        const pk = paymentsOn(ctx.env) ? publishableKey(ctx.env) : null
        return { ...pub, ...caps, tiers: tiers.map((t) => { const x = by.get(t.id); return x ? { ...t, quantity: x.quantity ?? null, remaining: x.left ?? null } : t }), payments: paymentsOn(ctx.env), express: !!pk, publishable_key: pk, sms_receipts: smsConfigured(ctx.env) }
      }
      const pk = paymentsOn(ctx.env) ? publishableKey(ctx.env) : null
      return { ...pub, ...caps, ...(tiers ? { tiers } : {}), payments: paymentsOn(ctx.env), express: !!pk, publishable_key: pk, sms_receipts: smsConfigured(ctx.env) }
    },

    // Hosts: every tier with its quantity and what is taken (manager / admin). -> { tiers: [{ id, name, quantity, taken, remaining, sold_out }] }
    async 'tier-stock'(req, ctx) {
      get(req)
      const id = q(req).get('event_id') || ''
      if (!UUID.test(id)) throw new ApiError(400, 'validation', 'event_id required')
      await requireManager(req, ctx, id)
      let rows
      try { rows = await needSvc(ctx)('tkt_tier_stock', { p_event_id: id }) } catch (e) { throw isDbMissing(e) ? new ApiError(503, 'not_ready', 'Ticket quantities are not switched on yet') : e }
      // the host's ticket total too (Edit shows it; it is no longer a public column). tkt_quote is service-role only and carries 'capacity'.
      const cq = await maybe(needSvc(ctx)('tkt_quote', { p_event_id: id }))
      return { capacity: cq && cq.capacity != null ? cq.capacity : null, tiers: (rows || []).map((x) => ({ id: x.id, name: x.name, quantity: x.quantity ?? null, taken: x.taken ?? 0, remaining: x.left ?? null, sold_out: x.sold_out === true })) }
    },

    async book(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not reserve')
      if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
      if (b.mode !== 'reserve' && b.mode !== 'pay') throw new ApiError(400, 'validation', 'Pick Pay now or Reserve')
      if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 20) throw new ApiError(400, 'validation', 'Pick a ticket')
      let total = 0
      const items = b.items.map((it) => {
        const qty = Number(it?.qty)
        const tid = it?.tier_id == null || it.tier_id === '' ? null : String(it.tier_id)
        if (!Number.isInteger(qty) || qty < 0 || qty > 10) throw new ApiError(400, 'validation', '1 to 10 tickets')
        if (tid && !TIER_ID.test(tid)) throw new ApiError(400, 'validation', 'Pick a ticket')
        total += qty
        return { tier_id: tid, qty }
      })
      if (total < 1 || total > 10) throw new ApiError(400, 'validation', '1 to 10 tickets')
      const key = idem(b)
      if (b.mode === 'pay') needStripe(ctx)   // 503 before anything is booked
      const svc = needSvc(ctx)
      // per-person caps (free 2, paid 30, reserve-only 2, or the tier's own "Per person"): the database only stops at 30 per account.
      // Best effort: when the quote, the account's tickets or the event row can't be read, the database's own limit still applies.
      const [quote, mineAns, rawTiers] = await Promise.all([maybe(svc('tkt_quote', { p_event_id: b.event_id })), maybe(svc('tkt_mine', { p_user_id: user.id, p_when: null })), maybe(eventTiers(ctx, b.event_id))])
      if (quote) {
        const held = heldCounts(mineAns, b.event_id)
        const over = capProblem({ quote, rawTiers, heldByTier: { ...held.byTier, plain: held.plain }, items })
        if (over) throw new ApiError(409, 'over_limit', over.held ? `Up to ${over.cap} per person (you already have ${over.held})` : `Up to ${over.cap} per person`)
      }
      const ans = await svc('tkt_book', { p_event_id: b.event_id, p_user_id: user.id, p_mode: b.mode, p_items: items,
        p_name: text(b.name, 200), p_email: text(b.email, 300), p_idem: key, p_legacy: false })
      const ids = ans.pending_seat_ids || []
      let checkoutUrl = null
      const targetPath = ans.group_token ? `/t/${ans.group_token}` : `/t/${ans.first_view_id}`
      if (b.mode === 'pay' && ids.length) {
        const c = await checkoutFor(req, ctx, svc, ans, { ids, meta: seatMeta(ids, { order_id: ans.order_id, event_id: b.event_id, kind: 'event', ...(ans.group_token ? { group_token: ans.group_token } : {}), ...attrMeta(req, b, b.event_id), ...tiktokAttrMeta(req, b, b.event_id) }),
          successPath: `${targetPath}?paid=1`, cancelPath: `${targetPath}?checkout=cancel`, idemKey: `book-${ans.order_id}`, releaseArgs: { p_user_id: user.id } })
        checkoutUrl = c.url
      }
      const seats = checkoutUrl ? ans.seats : ((await maybe(svc('tkt_book_answer', { p_order_id: ans.order_id, p_mode: b.mode })))?.seats || ans.seats)
      // booked with nothing left to pay online (an RSVP, a reservation, a no-price ticket): the ticket e-mail now. Pay now waits for the payment.
      if (!checkoutUrl) queueTicketEmail(ctx, { seatIds: (Array.isArray(seats) ? seats : []).map((x) => x?.seat_id), to: user.email || text(b.email, 300), name: text(b.name, 200), groupToken: ans.group_token || '' })
      return { ok: true, order_id: ans.order_id, mode: b.mode, seats, ...(ans.group_token ? { group_token: ans.group_token, seat_count: ans.seat_count || (Array.isArray(seats) ? seats.length : 1) } : {}), total_due_cents: ans.total_due_cents, checkout_url: checkoutUrl, ticket_path: targetPath }
    },

    // guest checkout (user, 2026-12-19: "Users can purchase tickets without signing up"): a signed-out guest buys paid tickets with a name
    // and an email, no account. Same pattern as link-pay: the browser keeps a random access key (only its sha256 is stored), and Stripe sends
    // the guest back to /t/<view>?paid=1#a=<key>, which opens the ticket with its QR. Regular price: the member discount is for accounts.
    async 'guest-book'(req, ctx) {
      post(req)
      const b = await body(req)
      if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not reserve')
      if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
      // Short checkout (user, 2026-12-23): the guest sends no name or email before paying; Stripe Checkout asks for the email (and the
      // billing name) on its own page, and saveGuestContact copies them onto the order when the payment completes. Until then the order
      // holds placeholders that pass the NOT NULL checks: name 'Guest', email pending-<random>@guest.highenergy.invalid (never mailed).
      // An older page that still sends a name + email keeps the earlier behaviour.
      let email = text(b.email, 300).toLowerCase()
      let name = text(b.name, 120)
      const short = !email && !name
      if (!short) {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) throw new ApiError(400, 'validation', 'Enter a valid email')
        if (!name) throw new ApiError(400, 'validation', 'Enter your name')
      } else {
        email = pendingEmail()
        name = 'Guest'
      }
      if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 20) throw new ApiError(400, 'validation', 'Pick a ticket')
      let total = 0
      const items = b.items.map((it) => {
        const qty = Number(it?.qty)
        const tid = it?.tier_id == null || it.tier_id === '' ? null : String(it.tier_id)
        if (!Number.isInteger(qty) || qty < 0 || qty > 10) throw new ApiError(400, 'validation', '1 to 10 tickets')
        if (tid && !TIER_ID.test(tid)) throw new ApiError(400, 'validation', 'Pick a ticket')
        total += qty
        return { tier_id: tid, qty }
      })
      if (total < 1 || total > 10) throw new ApiError(400, 'validation', '1 to 10 tickets')
      const key = idem(b)
      const ip = clientIp(req)
      if ((ip && !allow('guest-book-ip:' + ip, 20, 60e3, ctx.now?.())) || (!short && !allow('guest-book-email:' + email, 6, 60e3, ctx.now?.()))) {
        throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      }
      needStripe(ctx)
      const svc = needSvc(ctx)
      const ak = newAccessKey()
      const ans = await svc('tkt_guest_book', { p_event_id: b.event_id, p_items: items, p_name: name, p_email: email, p_access_hash: accessHash(ak), p_idem: key })
      const ids = ans.pending_seat_ids || []
      if (!ids.length) throw new ApiError(409, 'already_paid', 'Already paid')
      const first = ans.first_view_id
      const frag = `#a=${ak}`
      const targetPath = ans.group_token ? `/t/${ans.group_token}` : `/t/${first}`
      const c = await checkoutFor(req, ctx, svc, short ? { ...ans, email: null } : ans, { ids, meta: seatMeta(ids, { order_id: ans.order_id, event_id: b.event_id, kind: 'event', guest: '1', ...(short ? { short: '1' } : {}), ...(ans.group_token ? { group_token: ans.group_token } : {}), ...attrMeta(req, b, b.event_id), ...tiktokAttrMeta(req, b, b.event_id) }),
        successPath: ans.group_token ? `${targetPath}?paid=1` : `${targetPath}?paid=1${frag}`, cancelPath: ans.group_token ? `${targetPath}?checkout=cancel` : `${targetPath}?checkout=cancel${frag}`, idemKey: null, releaseArgs: { p_access_hash: accessHash(ak) } })
      if (c.paid) throw new ApiError(409, 'already_paid', 'Already paid')
      return { ok: true, order_id: ans.order_id, checkout_url: c.url, amount_cents: ans.total_due_cents, ...(ans.group_token ? { group_token: ans.group_token, seat_count: ans.seat_count || ids.length } : {}), ticket_path: targetPath }
    },

    async pay(req, ctx) {
      post(req)
      const b = await body(req)
      const ids = uuids(b.seat_ids, 10)
      idem(b)
      const ak = access(req)
      const user = ak && !req.headers?.authorization ? null : await requireSignedIn(req, ctx)
      needStripe(ctx)
      const svc = needSvc(ctx)
      const seats = await svc('tkt_seats_lookup', { p_seat_ids: ids })
      if (!seats?.length) throw new ApiError(404, 'not_found', 'Ticket not found')
      const mineAll = seats.every((s) => (user && s.holder_id === user.id) || (ak && !s.holder_id && s.access_key_hash === ak))
      if (!mineAll) throw new ApiError(403, 'forbidden', 'Not your ticket')
      // reserve-only, paid at the door (events.sell_tickets not true): no card payment. Refused before Stripe is touched (no open page is
      // expired, nothing is held); tkt_pay_start makes the same check in the database.
      if (seats.some((s) => s.pay_at_door && (s.status === 'reserved' || s.status === 'pending'))) throw new ApiError(409, 'not_payable', 'Pay at the door')
      const again = await maybe(openSessionFor(ctx, svc, ids))
      if (again?.url) {   // the same Stripe page is still open (a double tap): send the buyer back to it
        const js = await svc('tkt_seats_json', { p_seat_ids: ids, p_viewer: user?.id || null, p_as_holder: !user })
        return { ok: true, checkout_url: again.url, amount_cents: again.amount ?? (js || []).reduce((a, x) => a + (x?.owes_cents || 0), 0), seats: js || [] }
      }
      if (again?.paid) throw new ApiError(409, 'already_paid', 'Already paid')
      if (await closeOldSessions(ctx, svc, seats)) throw new ApiError(409, 'already_paid', 'Already paid')
      const p = await svc('tkt_pay_start', { p_user_id: user?.id || null, p_seat_ids: ids, p_access_hash: user ? null : ak })
      const payIds = p.seat_ids || []
      const first = p.first_view_id
      const c = await checkoutFor(req, ctx, svc, { line_items: p.line_items, title: p.title, email: p.email }, {
        ids: payIds, meta: seatMeta(payIds, { kind: seats[0].kind, ...attrMeta(req, b, seats[0].event_id), ...tiktokAttrMeta(req, b, seats[0].event_id) }), successPath: `/t/${first}?paid=1`, cancelPath: `/t/${first}?checkout=cancel`,
        idemKey: null, releaseArgs: user ? { p_user_id: user.id } : { p_access_hash: ak } })
      return { ok: true, checkout_url: c.url, amount_cents: p.amount_cents, seats: p.seats || [] }
    },

    // The holder gives back unpaid seats (mockup tix-03 "Cancel"): reserved, a pending checkout or free. An open Stripe page is expired
    // first; if it was paid meanwhile, that is recorded and the answer is 409 already_paid.
    async 'cancel-seat'(req, ctx) {
      post(req)
      const b = await body(req)
      const ids = uuids(b.seat_ids, 10)
      const ak = access(req)
      const user = ak && !req.headers?.authorization ? null : await requireSignedIn(req, ctx)
      const svc = needSvc(ctx)
      const seats = await svc('tkt_seats_lookup', { p_seat_ids: ids })
      if (!seats?.length) throw new ApiError(404, 'not_found', 'Ticket not found')
      if (!seats.every((s) => (user && s.holder_id === user.id) || (!user && ak && !s.holder_id && s.access_key_hash === ak))) throw new ApiError(403, 'forbidden', 'Not your ticket')
      if (seats.some((s) => s.raw_status === 'pending' && s.session_id) && paymentsOn(ctx.env) && ctx.stripe()) {
        if (await closeOldSessions(ctx, svc, seats)) throw new ApiError(409, 'already_paid', 'Paid tickets are refunded by an admin')
      }
      return svc('tkt_cancel_seats', { p_seat_ids: ids, p_user_id: user?.id || null, p_access_hash: user ? null : ak })
    },

    async view(req, ctx) {
      get(req)
      const sp = q(req)
      const viewId = sp.get('view_id') || ''
      if (!VIEW_ID.test(viewId)) throw new ApiError(404, 'not_found', 'Ticket not found')
      const svc = needSvc(ctx)
      const user = await optionalUser(req, ctx)
      const ak = access(req)
      const read = async (admin) => svc('tkt_view', { p_view_id: viewId, p_viewer: user?.id || null, p_access_hash: ak, p_is_admin: admin })
      let out
      try { out = await read(false) } catch (e) {
        if (e instanceof ApiError && e.code === 'hidden' && user && await isAdmin(req, ctx)) out = await read(true)
        else throw e
      }
      // back from Stripe before the webhook: ask Stripe once per poll
      if (sp.get('sync') === '1' && out?.session_id && out?.seat?.status === 'pending' && paymentsOn(ctx.env) && ctx.stripe()) {
        try {
          const s = await ctx.stripe().checkout.sessions.retrieve(out.session_id)
          if (s?.status === 'complete' && s.payment_status === 'paid') { await applyCompleted(ctx, svc, s, null); out = await read(false) }
          else if (s?.status === 'expired') { await svc('tkt_stripe_apply', { p_stripe_event: null, p_type: 'checkout.session.expired', p_session_id: s.id }); out = await read(false) }
        } catch (e) { if (!(e instanceof ApiError)) ctx.log({ action: 'view_sync', error: String(e?.message || e).slice(0, 200) }); else throw e }
      }
      if (out) delete out.session_id
      // group check-in (nice to have): tell the holder this ticket shows for N people at the door, when the same order has other
      // unused tickets held by the same person. Read-only; any failure leaves the ticket exactly as before.
      if (out?.seat?.seat_id && out.viewer === 'holder') {
        try {
          const rows = await restRows(ctx, 'ticket_seats?view_id=eq.' + encodeURIComponent(viewId) + '&select=id&limit=1')
          const sid = rows?.[0]?.id
          if (sid) {
            const ids = await svc('tkt_group_open', { p_seat_id: sid })
            if (Array.isArray(ids) && ids.length > 1) out = { ...out, group_shows: ids.length }
          }
        } catch { /* group check-in SQL not applied, or lookup failed: no hint */ }
      }
      // The database receipt has no label for unclaimed passes (status 'issued') and falls back to EXPIRED.
      // Use the seat's own expiry too: a pass can end before its event, and the expiry sweep runs only daily.
      if (out?.status === 'issued') {
        let seat, pass = null
        try {
          const seats = await restRows(ctx, 'ticket_seats?view_id=eq.' + encodeURIComponent(viewId) + '&select=status,hold_until,entry_state,entries,pass_id&limit=1')
          seat = Array.isArray(seats) ? seats[0] : null
          if (!seat) throw new Error('issued ticket lookup returned no row')
          if (seat.status === 'issued' && seat.pass_id) {
            const passes = await restRows(ctx, 'ticket_passes?id=eq.' + encodeURIComponent(seat.pass_id) + '&select=status,expires_at,cancelled_at&limit=1')
            pass = Array.isArray(passes) ? passes[0] : null
            if (!pass) throw new Error('issued ticket pass lookup returned no row')
          }
        } catch (e) {
          ctx.log({ action: 'view_issued', error: String(e?.message || e) })
          throw new ApiError(502, 'db_error', 'Could not load the ticket. Try again.')
        }
        if (seat.status !== 'issued') {
          // Claimed, cancelled or expired between the two reads: return the current receipt.
          out = await read(false).catch(async (e) => {
            if (e instanceof ApiError && e.code === 'hidden' && user && await isAdmin(req, ctx)) return read(true)
            throw e
          })
          if (out) delete out.session_id
          if (out?.status === 'issued') throw new ApiError(502, 'db_error', 'Could not load the ticket. Try again.')
        } else {
          const now = typeof ctx.now === 'function' ? ctx.now() : Date.now()
          out = { ...out, status_label: issuedTicketLabel(out, { ...seat, ticket_passes: pass }, now) }
        }
      }
      return out
    },

    // Public signed-out group ticket link (/t/g_<token>): returns all seats in the group with independent live QR secrets.
    async group(req, ctx) {
      get(req)
      const sp = q(req)
      const token = String(sp.get('token') || '').trim()
      if (!GROUP_TOKEN.test(token)) throw new ApiError(404, 'not_found', 'Group ticket not found')
      const svc = needSvc(ctx)
      let out = await svc('tkt_group_view', { p_group_token: token })
      if (sp.get('sync') === '1' && out?.session_id && out?.status === 'pending' && paymentsOn(ctx.env) && ctx.stripe()) {
        try {
          const s = await ctx.stripe().checkout.sessions.retrieve(out.session_id)
          if (s?.status === 'complete' && s.payment_status === 'paid') { await applyCompleted(ctx, svc, s, null); out = await svc('tkt_group_view', { p_group_token: token }) }
          else if (s?.status === 'expired') { await svc('tkt_stripe_apply', { p_stripe_event: null, p_type: 'checkout.session.expired', p_session_id: s.id }); out = await svc('tkt_group_view', { p_group_token: token }) }
        } catch (e) { if (!(e instanceof ApiError)) ctx.log({ action: 'group_sync', error: String(e?.message || e).slice(0, 200) }); else throw e }
      }
      if (out) delete out.session_id
      return out
    },

    async 'code-key'(req, ctx) {
      post(req)
      const b = (await readJson(req)) || {}
      const ids = b.seat_ids == null ? null : uuids(b.seat_ids, 50)
      const ak = access(req)
      const user = req.headers?.authorization ? await requireSignedIn(req, ctx) : null
      if (!user && !ak) throw new ApiError(401, 'unauthorized', 'Sign in first')
      return needSvc(ctx)('tkt_code_key', { p_user_id: user?.id || null, p_access_hash: user ? null : ak, p_seat_ids: ids })
    },

    async scan(req, ctx) {
      post(req)
      const b = await body(req)
      const qr = text(b.qr, 500)
      const hasEvent = UUID.test(String(b.event_id || '')), hasLink = UUID.test(String(b.link_id || ''))
      if (!qr || hasEvent === hasLink) throw new ApiError(400, 'validation', qr ? 'Open the door for one event or one pay link' : 'Nothing scanned')
      const kind = hasEvent ? 'event' : 'link', id = hasEvent ? b.event_id : b.link_id
      const user = await requireDoor(req, ctx, kind, id)
      const svc = needSvc(ctx)
      const p = parseQr(qr)
      const base = { p_scanner: user.id, p_ctx_kind: kind, p_ctx_id: id }
      // Group check-in: scans go through tkt_scan_group (tkt_scan_apply + the group hold). Until that SQL is applied the wrapper is
      // missing (404 / PGRST202) and the plain tkt_scan_apply runs, exactly as before.
      let groupScanMissing = false
      async function scanApply(svc, args) {
      if (!groupScanMissing) {
        try { return await svc('tkt_scan_group', args) } catch (e) {
          if (!isDbMissing(e) && !/tkt_scan_group/.test(String(e?.message || ''))) throw e
          groupScanMissing = true
        }
      }
      return svc('tkt_scan_apply', args)
      }
      let facts
      if (p.kind === 'legacy') facts = await scanApply(svc, { ...base, p_seat_id: null, p_mode: 'legacy', p_window: null, p_token: p.token })
      else if (p.kind === 'live' || p.kind === 'static') {
        const look = await svc('tkt_scan_lookup', { p_view_id: p.view_id, p_token: null })
        if (!look?.seat_id) facts = await scanApply(svc, { ...base, p_seat_id: null, p_mode: 'none', p_window: null, p_token: null })
        else if (p.kind === 'static') facts = await scanApply(svc, { ...base, p_seat_id: look.seat_id, p_mode: 'static', p_window: null, p_token: null })
        else {
          const v = verifyCode(look.qr_secret_hex, p.view_id, p.code, ctx.now())
          // a code that never belonged to this seat (typed wrong, forged) is no ticket at all
          facts = await scanApply(svc, { ...base, p_seat_id: v.mode === 'none' ? null : look.seat_id, p_mode: v.mode, p_window: v.window ?? null, p_token: null })
        }
      } else facts = await scanApply(svc, { ...base, p_seat_id: null, p_mode: 'none', p_window: null, p_token: null })
      // group check-in: the same scan, but a fresh live code of a seat whose order has other unused tickets held by the same
      // person is NOT checked in yet; it comes back as 'group_ready' with group.left so the door can admit 1..N at once.
      // Until the group check-in SQL is applied the wrapper is missing and the plain scan runs, exactly as before.
      return forDoor(user, presentScan(facts))
    },

    async admit(req, ctx) {
      post(req)
      const b = await body(req)
      // v1.2: offline manual admit from the door's guest list: { seat_id, admitted_at?, offline: true }, no scan_id
      if ((b.scan_id == null || b.scan_id === '') && b.seat_id != null) return admitManual(req, ctx, b)
      if (!UUID.test(String(b.scan_id || ''))) throw new ApiError(400, 'validation', 'scan_id required (or seat_id for an offline manual admit)')
      if (b.seat_id != null && !UUID.test(String(b.seat_id))) throw new ApiError(400, 'validation', 'Bad seat_id')
      idem(b)
      const { user } = await doorFor(req, ctx, { scanId: b.scan_id })
      // group check-in: { scan_id, count } admits the scanned seat plus count-1 other unused seats of the same holder, all or nothing
      if (b.count != null && b.count !== '') {
        const count = Number(b.count)
        if (!Number.isInteger(count) || count < 1 || count > 50) throw new ApiError(400, 'validation', 'Bad count')
        return forDoor(user, presentScan(await needSvc(ctx)('tkt_group_admit', { p_scanner: user.id, p_scan_id: b.scan_id, p_count: count })))
      }
      return forDoor(user, presentScan(await needSvc(ctx)('tkt_admit', { p_scanner: user.id, p_scan_id: b.scan_id, p_seat_id: b.seat_id || null })))
    },

    async refuse(req, ctx) {
      post(req)
      const b = await body(req)
      if (!UUID.test(String(b.scan_id || ''))) throw new ApiError(400, 'validation', 'scan_id required')
      const { user } = await doorFor(req, ctx, { scanId: b.scan_id })
      return needSvc(ctx)('tkt_refuse', { p_scanner: user.id, p_scan_id: b.scan_id })
    },

    async collect(req, ctx) {
      post(req)
      const b = await body(req)
      if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'seat_id required')
      if (b.scan_id != null && !UUID.test(String(b.scan_id))) throw new ApiError(400, 'validation', 'Bad scan_id')
      idem(b)
      const { user } = await doorFor(req, ctx, { seatId: b.seat_id })
      // a door phone takes payment only when the host turned it on for this link
      if (user.door && user.door.allow_collect !== true) throw new ApiError(403, 'forbidden', 'The host hasn’t turned on payment at the door')
      return forDoor(user, presentScan(await needSvc(ctx)('tkt_collect', { p_scanner: user.id, p_seat_id: b.seat_id, p_scan_id: b.scan_id || null })))
    },

    async undo(req, ctx) {
      post(req)
      const b = await body(req)
      // group check-in: { scan_id, group: true } undoes every seat that group admit checked in
      if (b.group === true) {
        if (!UUID.test(String(b.scan_id || ''))) throw new ApiError(400, 'validation', 'scan_id required')
        const { user } = await doorFor(req, ctx, { scanId: b.scan_id })
        if (user.door) {
          const ids = await restRows(ctx, 'ticket_scans?id=eq.' + encodeURIComponent(b.scan_id) + '&select=final&limit=1').catch(() => null)
          if (!Array.isArray(ids)) throw new ApiError(502, 'db_error', 'Could not check this check-in. Try again.')
          const seats = Array.isArray(ids[0]?.final?.group_admitted) ? ids[0].final.group_admitted : []
          for (const sid of seats) {
            if ((await needSvc(ctx)('door_can_undo', { p_session_id: user.id, p_seat_id: sid })) !== true) {
              throw new ApiError(403, 'forbidden', 'You can only undo your own check-in, within 10 minutes')
            }
          }
        }
        return needSvc(ctx)('tkt_group_undo', { p_scanner: user.id, p_scan_id: b.scan_id })
      }
      if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'seat_id required')
      const { user } = await doorFor(req, ctx, { seatId: b.seat_id })
      // a door phone undoes only its own check-in, within 10 minutes, with nothing after it
      if (user.door && (await needSvc(ctx)('door_can_undo', { p_session_id: user.id, p_seat_id: b.seat_id })) !== true) {
        throw new ApiError(403, 'forbidden', 'You can only undo your own check-in, within 10 minutes')
      }
      return needSvc(ctx)('tkt_undo', { p_scanner: user.id, p_seat_id: b.seat_id })
    },

    async transfer(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'seat_id required')
      const o = await needSvc(ctx)('tkt_transfer_offer', { p_user_id: user.id, p_seat_id: b.seat_id, p_from_name: null })
      const s = shareFor(o, siteOrigin(req, ctx.env))
      // optional recipient name on this claim link (saved by the holder; kept when the same open link is shared again)
      const tok = keyOfUrl(s.claim_url)
      const want = cleanRecipientName(b.recipient_name)
      let saved
      if (want && tok) saved = await writeShareName(ctx, tok, want, user.id)
      const names = want && saved ? { [tok]: want } : tok ? await readShareNames(ctx, [tok]) : {}
      const rn = names[tok] || null
      return { ok: true, seat_id: o.seat_id, claim_url: s.claim_url, expires_at: o.expires_at, share: s.share, seat: o.seat, ...(rn ? { recipient_name: rn } : {}), ...(want ? { recipient_name_saved: !!saved } : {}) }
    },

    async revoke(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.seat_id || ''))) throw new ApiError(400, 'validation', 'seat_id required')
      return needSvc(ctx)('tkt_transfer_revoke', { p_user_id: user.id, p_seat_id: b.seat_id })
    },

    async claim(req, ctx) {
      if (req.method === 'GET') {
        const token = q(req).get('token') || ''
        if (!CLAIM.test(token)) throw new ApiError(404, 'not_found', 'Claim link not found')
        const p = await needSvc(ctx)('tkt_claim_preview', { p_token: token })
        if (!p) throw new ApiError(404, 'not_found', 'Claim link not found')
        const names = await readShareNames(ctx, [token])
        return names[token] ? { ...p, recipient_name: names[token] } : p
      }
      post(req)
      const user = await requireSignedIn(req, ctx)
      const ip = clientIp(req)
      if ((ip && !allow('claim-ip:' + ip, 20, 60e3, ctx.now?.())) || !allow('claim-user:' + user.id, 10, 60e3, ctx.now?.())) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      const b = await body(req)
      const token = String(b.token || '')
      if (!CLAIM.test(token)) throw new ApiError(404, 'not_found', 'Claim link not found')
      if (b.agreement_accepted !== true) throw new ApiError(400, 'validation', 'Agree to the ticket terms first')
      const out = await needSvc(ctx)('tkt_claim', { p_user_id: user.id, p_token: token, p_name: text(b.name, 120) || null, p_agreed: true })
      // the ticket is theirs now: their own e-mail (keyed to the seat AND the new holder, so the first holder's e-mail does not swallow it)
      const sid = out?.seat?.seat_id || out?.seat_id
      if (sid) queueTicketEmail(ctx, { seatIds: [sid], to: user.email, name: text(b.name, 120), keySuffix: 'h-' + String(user.id).slice(0, 8) })
      return out
    },

    async refund(req, ctx, legacy) {
      post(req)
      await requireAdmin(req, ctx)
      const b = await body(req)
      const token = String(b.token || '').trim().toLowerCase()
      const hasIds = Array.isArray(b.seat_ids) && b.seat_ids.length > 0
      if (!hasIds && !/^[0-9a-f]{32}$/.test(token)) throw new ApiError(hasIds || b.seat_ids ? 400 : 404, hasIds || b.seat_ids ? 'validation' : 'not_found', 'Ticket not found')
      const ids = hasIds ? uuids(b.seat_ids, 50) : null
      const amount = b.amount_cents == null ? null : Number(b.amount_cents)
      if (amount != null && (!Number.isInteger(amount) || amount < 1)) throw new ApiError(400, 'validation', 'amount_cents is a positive number of cents')
      const key = idem(b)
      const svc = needSvc(ctx)
      let seats
      try { seats = await svc('tkt_seats_lookup', { p_token: ids ? null : token, p_seat_ids: ids }) } catch (e) {
        if (!ids && isDbMissing(e)) return legacy(req, ctx, b)   // the engine SQL is not deployed yet: the old order refund
        throw e
      }
      if (!seats?.length) throw new ApiError(404, 'not_found', 'Ticket not found')
      const live = seats.filter((s) => s.status === 'paid' && s.paid_cents > s.refunded_cents)
      if (!live.length) {
        if (seats.every((s) => s.status === 'refunded')) return { ok: true, refund_status: 'succeeded', seats: [] }
        throw new ApiError(409, 'not_paid', 'Only a paid ticket can be refunded')
      }
      if (live.some((s) => s.paid_via === 'in_person')) throw new ApiError(409, 'not_stripe', 'Collected in person · refund at the venue')
      if (live.some((s) => !s.payment_intent)) throw new ApiError(409, 'not_paid', 'No card payment to refund')
      const stripe = needStripe(ctx)
      let left = amount
      let status = 'succeeded'
      const applied = []
      for (const pi of [...new Set(live.map((s) => s.payment_intent))]) {
        const part = splitRefund(live.filter((s) => s.payment_intent === pi), left)
        const cents = part.reduce((a, x) => a + x.cents, 0)
        if (cents <= 0) continue
        if (left != null) left -= cents
        let refund
        try {
          refund = await stripe.refunds.create({ payment_intent: pi, amount: cents, metadata: { seat_ids: part.map((x) => x.seat_id).join(',') } },
            { idempotencyKey: `refund-${pi}-${key || part.map((x) => `${x.seat_id}:${x.cents}`).join(',')}`.slice(0, 255) })
        } catch (e) {
          ctx.log({ action: 'refund', error: String(e?.message || e).slice(0, 300) })
          throw new ApiError(502, 'stripe_error', 'Stripe could not refund it. Try in the Stripe dashboard.')
        }
        if (refund?.status === 'succeeded') { const a = await svc('tkt_refund_apply', { p_stripe_event: null, p_refunds: part }); applied.push(...(a?.seats || [])) }
        else status = 'pending'    // the charge.refunded webhook records it once Stripe finishes
        if (left != null && left <= 0) break
      }
      return { ok: true, refund_status: status, seats: applied }
    },

    // ── creator stats for /me/events: GET event-stats?ids=a,b,c (up to 25). One small row per event the caller manages (owner or admin);
    // ids they do not manage are left out. Counts only: no names, no e-mails. Anything the database cannot answer yet is simply missing. ──
    async 'event-stats'(req, ctx) {
      get(req)
      const me = await requireSignedIn(req, ctx)
      const ids = [...new Set(String(q(req).get('ids') || '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => UUID.test(x)))].slice(0, 25)
      if (!ids.length) throw new ApiError(400, 'validation', 'ids required')
      const svc = needSvc(ctx)
      const one = async (id) => {
        if (!(await canManage(req, ctx, id))) return null
        const [g, rep, door] = await Promise.all([
          maybe(svc('rsvp_guests', { p_event_id: id })),
          maybe(svc('tkt_pass_report', { p_event_id: id, p_user_id: me.id, p_manager: true })),
          maybe(svc('door_links_state', { p_ctx_kind: 'event', p_ctx_id: id })),
        ])
        const t = g?.totals || {}
        const passes = Array.isArray(rep?.passes) ? rep.passes : null
        return {
          reservations: Number(t.reservations) || 0, guests: Number(t.guests) || 0, checked_in: Number(t.checked_in) || 0, paid: Number(t.paid) || 0,
          passes: passes ? passes.length : null,
          pass_claims: passes ? passes.reduce((n, p) => n + (Number(p?.counts?.claimed) || 0), 0) : null,
          door: door && !door.pending ? !!door.link : null,
        }
      }
      const stats = {}
      for (let i = 0; i < ids.length; i += 5) {
        const part = ids.slice(i, i + 5)
        const rows = await Promise.all(part.map((id) => one(id).catch(() => null)))
        part.forEach((id, k) => { if (rows[k]) stats[id] = rows[k] })
      }
      return { stats }
    },

    async 'guests-v2'(req, ctx) {
      get(req)
      const sp = q(req)
      const ev = sp.get('event_id') || '', ln = sp.get('link_id') || ''
      const kind = UUID.test(ev) ? 'event' : UUID.test(ln) ? 'link' : null
      if (!kind) throw new ApiError(400, 'validation', 'event_id required')
      const id = kind === 'event' ? ev : ln
      const who = await requireDoor(req, ctx, kind, id)
      const svc = needSvc(ctx)
      if (who?.door) {
        const allowCollect = who.door.allow_collect === true
        return staffGuests(await svc('tkt_guests_staff', { p_ctx_kind: kind, p_ctx_id: id, p_q: text(sp.get('q') || '', 80) || null, p_allow_collect: allowCollect }), allowCollect)
      }
      const g = await svc('tkt_guests', { p_ctx_kind: kind, p_ctx_id: id, p_q: text(sp.get('q') || '', 80) || null })
      if (kind === 'event') {
        if (!g?.event) throw new ApiError(404, 'not_found', 'Event not found')
        const old = await maybe(svc('rsvp_guests', { p_event_id: id }))
        if (old?.totals) g.totals = old.totals
      } else if (!g?.link) throw new ApiError(404, 'not_found', 'Pay link not found')
      return g
    },

    // ── pay links (admin-made invoice tickets; anyone pays with an email, no account, no reserve) ──
    async link(req, ctx) {
      get(req)
      const slug = String(q(req).get('slug') || '').trim().toLowerCase()
      if (!SLUG.test(slug)) throw new ApiError(404, 'not_found', 'Pay link not found')
      const out = await needSvc(ctx)('link_public', { p_slug: slug })
      return { link: out.link, payments: paymentsOn(ctx.env), mode: stripeMode(ctx.env) }
    },

    async 'link-pay'(req, ctx) {
      post(req)
      const b = await body(req)
      if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not pay')
      const slug = String(b.slug || '').trim().toLowerCase()
      if (!SLUG.test(slug)) throw new ApiError(404, 'not_found', 'Pay link not found')
      const qty = b.qty == null ? 1 : Number(b.qty)
      if (!Number.isInteger(qty) || qty < 1 || qty > 10) throw new ApiError(400, 'validation', 'Pick how many')
      const email = text(b.email, 300)
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) throw new ApiError(400, 'validation', 'Enter a valid email')
      const key = idem(b)
      needStripe(ctx)
      const user = await optionalUser(req, ctx)
      const svc = needSvc(ctx)
      const ak = newAccessKey()
      let ans
      try {
        ans = await svc('link_book', { p_slug: slug, p_qty: qty, p_email: email, p_name: text(b.name, 120) || null, p_access_hash: accessHash(ak), p_user_id: user?.id || null, p_idem: key })
      } catch (e) {
        if (e instanceof ApiError && e.code === 'expired') throw new ApiError(409, 'expired', e.message)   // a pay link's expiry is 409 (a claim link's is 410)
        throw e
      }
      const ids = ans.pending_seat_ids || []
      if (!ids.length) throw new ApiError(409, 'already_paid', 'Already paid')
      const first = ans.first_view_id
      const frag = user ? '' : `#a=${ak}`
      const c = await checkoutFor(req, ctx, svc, ans, { ids, meta: seatMeta(ids, { order_id: ans.order_id, pay_link_id: ans.pay_link_id, kind: 'link', ...attrMeta(req, b), ...tiktokAttrMeta(req, b) }),
        successPath: `/t/${first}?paid=1${frag}`, cancelPath: `/t/${first}?checkout=cancel${frag}`, idemKey: null, releaseArgs: {} })
      if (c.paid) throw new ApiError(409, 'already_paid', 'Already paid')
      return { ok: true, checkout_url: c.url, order_id: ans.order_id, amount_cents: ans.total_due_cents }
    },

    async 'link-create'(req, ctx) {
      post(req)
      const admin = await requireAdmin(req, ctx)
      const b = await body(req)
      const int = (v, what) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isInteger(n)) throw new ApiError(400, 'validation', `Bad ${what}`); return n }
      const date = b.date == null || b.date === '' ? null : String(b.date)
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, 'validation', 'Bad date')
      const exp = b.expires_at == null || b.expires_at === '' ? null : new Date(String(b.expires_at))
      if (exp && Number.isNaN(exp.getTime())) throw new ApiError(400, 'validation', 'Bad expires_at')
      const slug = b.slug == null || b.slug === '' ? null : String(b.slug).trim().toLowerCase()
      if (slug && !SLUG.test(slug)) throw new ApiError(400, 'validation', 'The link name is 3-60 letters, numbers and dashes')
      return needSvc(ctx)('link_create', { p_creator: admin.id, p_title: text(b.title, 200), p_description: text(b.description, 2000) || null,
        p_price_cents: int(b.price_cents, 'price'), p_quantity_total: int(b.quantity_total, 'quantity'), p_max_per_payer: int(b.max_per_payer, 'max per payer') ?? 2,
        p_date: date, p_expires_at: exp ? exp.toISOString() : null, p_admits_entry: b.admits_entry === true, p_slug: slug })
    },

    async 'link-update'(req, ctx) {
      post(req)
      await requireAdmin(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.link_id || ''))) throw new ApiError(400, 'validation', 'link_id required')
      const fields = {}
      for (const k of ['title', 'description', 'price_cents', 'quantity_total', 'max_per_payer', 'date', 'expires_at', 'admits_entry']) if (k in b) fields[k] = b[k]
      if ('title' in fields && !text(fields.title, 200)) throw new ApiError(400, 'validation', 'Give it a title')
      for (const k of ['price_cents', 'max_per_payer']) if (k in fields && !Number.isInteger(fields[k])) throw new ApiError(400, 'validation', `Bad ${k}`)
      if ('quantity_total' in fields && fields.quantity_total !== null && !Number.isInteger(fields.quantity_total)) throw new ApiError(400, 'validation', 'Bad quantity')
      return needSvc(ctx)('link_update', { p_link_id: b.link_id, p_fields: fields })
    },

    async 'link-close'(req, ctx) {
      post(req)
      await requireAdmin(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.link_id || ''))) throw new ApiError(400, 'validation', 'link_id required')
      return needSvc(ctx)('link_close', { p_link_id: b.link_id, p_reopen: b.reopen === true })
    },

    async 'link-mine'(req, ctx) {
      get(req)
      await requireAdmin(req, ctx)
      return needSvc(ctx)('link_mine', {})
    },

    async 'link-payments'(req, ctx) {
      get(req)
      const id = q(req).get('link_id') || ''
      if (!UUID.test(id)) throw new ApiError(400, 'validation', 'link_id required')
      await requireAdmin(req, ctx)
      return needSvc(ctx)('link_payments', { p_link_id: id })
    },

    // used by the merged legacy actions in [action].js
    async 'guest-after'(req, ctx) {
      get(req)
      const { seat, o } = await guestOrderOf(req, ctx, q(req).get('view_id'))
      return { guest: true, paid: ['paid', 'free', 'comp'].includes(seat.status), needs_email: isPendingEmail(o.email) }
    },

    // Stripe returned no email: the guest adds one on the paid ticket page. Saved only while the order still has its placeholder address,
    // then the ticket e-mail goes out.
    async 'guest-email'(req, ctx) {
      post(req)
      const b = await body(req)
      const email = text(b.email, 254).toLowerCase()
      if (!EMAIL_OK.test(email) || isPendingEmail(email)) throw new ApiError(400, 'validation', 'Enter a valid email')
      const ip = clientIp(req)
      if (ip && !allow('guest-email-ip:' + ip, 10, 60e3, ctx.now?.())) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      const { seat, o } = await guestOrderOf(req, ctx, b.view_id)
      if (!isPendingEmail(o.email)) return { ok: true, saved: false }
      if (!['paid', 'free', 'comp'].includes(seat.status)) throw new ApiError(409, 'not_paid', 'Payment is not confirmed yet')
      await restRows(ctx, `reservations?id=eq.${o.id}`, { method: 'PATCH', body: JSON.stringify({ email }), headers: { Prefer: 'return=minimal' } })
      const all = await restRows(ctx, `ticket_seats?order_id=eq.${o.id}&select=id`)
      queueTicketEmail(ctx, { seatIds: (Array.isArray(all) ? all : []).map((x) => x.id) })
      return { ok: true, saved: true }
    },

    // On-site Stripe Elements PaymentIntent for event tickets (no email or phone required before payment).
    async 'tkt-intent'(req, ctx) {
      post(req)
      const b = await body(req)
      if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not reserve')
      if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
      if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 20) throw new ApiError(400, 'validation', 'Pick a ticket')
      let total = 0
      const items = b.items.map((it) => {
        const qty = Number(it?.qty)
        const tid = it?.tier_id == null || it.tier_id === '' ? null : String(it.tier_id)
        if (!Number.isInteger(qty) || qty < 0 || qty > 10) throw new ApiError(400, 'validation', '1 to 10 tickets')
        if (tid && !TIER_ID.test(tid)) throw new ApiError(400, 'validation', 'Pick a ticket')
        total += qty
        return { tier_id: tid, qty }
      })
      if (total < 1 || total > 10) throw new ApiError(400, 'validation', '1 to 10 tickets')
      const key = idem(b)
      const ip = clientIp(req)
      if (ip && !allow('tkt-intent-ip:' + ip, 20, 60e3, ctx.now?.())) {
        throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      }
      const stripe = needStripe(ctx)
      const pk = publishableKey(ctx.env)
      if (!pk) throw new ApiError(503, 'payments_off', 'On-site card payment is not enabled yet')
      const svc = needSvc(ctx)
      const user = await optionalUser(req, ctx)
      let ans = null
      let ak = null
      if (user) {
        const [quote, mineAns, rawTiers] = await Promise.all([
          maybe(svc('tkt_quote', { p_event_id: b.event_id })),
          maybe(svc('tkt_mine', { p_user_id: user.id, p_when: null })),
          maybe(eventTiers(ctx, b.event_id)),
        ])
        if (quote) {
          const held = heldCounts(mineAns, b.event_id)
          const over = capProblem({ quote, rawTiers, heldByTier: { ...held.byTier, plain: held.plain }, items })
          if (over) throw new ApiError(409, 'over_limit', over.held ? `Up to ${over.cap} per person (you already have ${over.held})` : `Up to ${over.cap} per person`)
        }
        ans = await svc('tkt_book', {
          p_event_id: b.event_id, p_user_id: user.id, p_mode: 'pay', p_items: items,
          p_name: text(user.name || '', 200), p_email: text(user.email || '', 300), p_idem: key, p_legacy: false,
        })
      } else {
        ak = newAccessKey()
        ans = await svc('tkt_guest_book', {
          p_event_id: b.event_id, p_items: items, p_name: 'Guest', p_email: pendingEmail(),
          p_access_hash: accessHash(ak), p_idem: key,
        })
      }
      const ids = ans.pending_seat_ids || []
      if (!ids.length) throw new ApiError(409, 'already_paid', 'Already paid')
      const due = Number(ans.total_due_cents) || 0
      if (due <= 0) throw new ApiError(400, 'validation', 'No payment due for these tickets')
      const meta = seatMeta(ids, {
        order_id: ans.order_id,
        event_id: b.event_id,
        kind: 'event',
        ...(user ? {} : { guest: '1', short: '1' }),
        ...(ans.group_token ? { group_token: ans.group_token } : {}),
        ...attrMeta(req, b, b.event_id),
        ...tiktokAttrMeta(req, b, b.event_id),
      })
      let pi
      try {
        pi = await stripe.paymentIntents.create({
          amount: due,
          currency: 'usd',
          automatic_payment_methods: { enabled: true },
          description: String(ans.title || 'High Energy Tickets').slice(0, 300),
          metadata: meta,
        }, { idempotencyKey: 'tkt-pi-' + ans.order_id })
      } catch (e) {
        ctx.log({ action: 'tkt-intent', error: String(e?.message || e).slice(0, 300) })
        await maybe(svc('tkt_release', { p_seat_ids: ids, ...(user ? { p_user_id: user.id } : { p_access_hash: accessHash(ak) }) }))
        throw new ApiError(502, 'stripe_error', 'Could not start payment. Try again.')
      }
      return {
        ok: true,
        client_secret: pi.client_secret,
        payment_intent: pi.id,
        publishable_key: pk,
        amount_cents: due,
        order_id: ans.order_id,
        seat_ids: ids,
        view_id: ans.first_view_id,
        ...(ans.group_token ? { group_token: ans.group_token, seat_count: ans.seat_count || ids.length } : {}),
        ticket_path: ans.group_token ? `/t/${ans.group_token}` : `/t/${ans.first_view_id}`,
        ...(ak ? { access: ak } : {}),
      }
    },

    // Confirm an on-site PaymentIntent after stripe.confirmPayment succeeds on the browser.
    async 'tkt-confirm'(req, ctx) {
      post(req)
      const b = await body(req)
      if (!VIEW_ID.test(String(b.view_id || '')) || !PI.test(String(b.payment_intent || ''))) {
        throw new ApiError(400, 'validation', 'Bad payment')
      }
      const { svc, seat } = await orderOwnerOf(req, ctx, b.view_id)
      const orderMeta = await maybe(restRows(ctx, `reservations?id=eq.${seat.order_id}&select=group_token,party_size`))
      const ordRow = Array.isArray(orderMeta) ? orderMeta[0] : null
      const grp = ordRow?.group_token && GROUP_TOKEN.test(ordRow.group_token) ? ordRow.group_token : null
      const seatCount = Number(ordRow?.party_size) || 1
      const finalPath = grp ? `/t/${grp}` : `/t/${b.view_id}`
      if (seat.status === 'paid') return { ok: true, state: 'paid', view_id: b.view_id, group_token: grp, seat_count: seatCount, ticket_path: finalPath }
      const stripe = needStripe(ctx)
      let pi
      try { pi = await stripe.paymentIntents.retrieve(String(b.payment_intent)) } catch {
        throw new ApiError(502, 'stripe_error', 'Could not verify the payment. Try again.')
      }
      const ids = seatIdsOf(pi)
      if (!ids.includes(seat.id) || pi.metadata?.kind !== 'event') {
        throw new ApiError(409, 'not_paid', 'That payment is not for these tickets')
      }
      const allSeats = await svc('tkt_seats_lookup', { p_seat_ids: ids })
      const list = Array.isArray(allSeats) ? allSeats : []
      const expectedDue = list.reduce((sum, s) => sum + Math.max(0, (Number(s?.price_cents) || 0) - (Number(s?.discount_cents) || 0)), 0)
      if (list.length !== ids.length || list.some((s) => s.order_id !== seat.order_id) || pi.amount !== expectedDue) {
        throw new ApiError(409, 'not_paid', 'That payment does not match these tickets')
      }
      if (pi.status === 'processing') return { ok: true, state: 'processing', view_id: b.view_id, group_token: grp, seat_count: seatCount, ticket_path: finalPath }
      if (pi.status !== 'succeeded') throw new ApiError(409, 'not_paid', 'The payment did not go through. Try again.')
      await applyTicketIntent(ctx, svc, pi, null)
      return { ok: true, state: 'paid', view_id: b.view_id, group_token: grp, seat_count: Math.max(seatCount, ids.length), ticket_path: finalPath }
    },

    // After payment succeeds: send the buyer's receipt by email (Resend) or phone (Twilio SMS).
    async 'guest-receipt'(req, ctx) {
      post(req)
      const b = await body(req)
      const channel = b.channel === 'phone' ? 'phone' : 'email'
      const ip = clientIp(req)
      if (ip && !allow('guest-receipt-ip:' + ip, 10, 60e3, ctx.now?.())) {
        throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      }
      const { seat, rawAccess, isGuest } = await orderOwnerOf(req, ctx, b.view_id)
      if (!['paid', 'free', 'comp'].includes(seat.status)) throw new ApiError(409, 'not_paid', 'Payment is not confirmed yet')
      const all = await restRows(ctx, `ticket_seats?order_id=eq.${seat.order_id}&select=id`)
      const seatIds = (Array.isArray(all) ? all : []).map((x) => x.id).filter(Boolean)
      const targetIds = seatIds.length ? seatIds : [seat.id]
      const ordRows = await maybe(restRows(ctx, `reservations?id=eq.${seat.order_id}&select=group_token`))
      const groupToken = Array.isArray(ordRows) && ordRows[0]?.group_token && GROUP_TOKEN.test(ordRows[0].group_token) ? ordRows[0].group_token : ''

      if (channel === 'phone') {
        const phone = normalizePhone(b.phone)
        if (!phone) throw new ApiError(400, 'validation', 'Enter a valid phone number')
        const res = await sendTicketSms(ctx, { seatIds: targetIds, to: phone, viewId: b.view_id, access: isGuest ? rawAccess : '', groupToken })
        if (res?.skipped === 'no_twilio_config') {
          throw new ApiError(503, 'sms_off', 'Phone receipts are not connected on the server yet. Choose Email for your receipt.')
        }
        if (!res?.ok) throw new ApiError(502, 'sms_error', 'Could not send the text receipt. Try again or choose Email.')
        return { ok: true, channel: 'phone', sent: true, to: phone }
      }

      const email = text(b.email, 254).toLowerCase()
      if (!EMAIL_OK.test(email) || isPendingEmail(email)) throw new ApiError(400, 'validation', 'Enter a valid email')
      if (isGuest) {
        const rows = await restRows(ctx, `reservations?id=eq.${seat.order_id}&select=id,email`)
        const o = Array.isArray(rows) ? rows[0] : null
        if (o && isPendingEmail(o.email)) {
          await restRows(ctx, `reservations?id=eq.${o.id}`, { method: 'PATCH', body: JSON.stringify({ email }), headers: { Prefer: 'return=minimal' } })
        }
      }
      const res = await sendTicketEmail(ctx, { seatIds: targetIds, to: email, groupToken })
      if (res?.skipped === 'no_resend_key') {
        throw new ApiError(503, 'email_off', 'Email receipts are not set up on the server yet.')
      }
      if (!res?.ok && !res?.skipped) {
        throw new ApiError(502, 'email_error', 'Could not send the email receipt. Try again.')
      }
      return { ok: true, channel: 'email', sent: true, to: email }
    },

    _internal: { applyCompleted, applyIntent: applyTicketIntent, seatIdsOf, piOf, maybe, isDbMissing, access, checkoutFor, seatMeta, canManage, eventTiers, text, UUID },
  }
}
