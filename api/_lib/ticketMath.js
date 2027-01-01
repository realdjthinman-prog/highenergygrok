// Money and rule helpers for the ticketing engine (docs/ticketing/API_CONTRACT.md §2-3). Pure functions. The database applies the
// same rules (supabase/deploy/ticketing-engine/04_engine_rpcs.sql); these are for the API's answers and its tests.

// A tier from events.ticket_pricing_tiers -> { price_cents, discount_cents, due_cents }. discount is dollars off, 0 <= discount <= price,
// and applies to Pay now AND Reserve. A tier with no price is free.
export function tierQuote(tier) {
  const dollars = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v)) return Number(v)
    return null
  }
  const p = dollars(tier?.price)
  const price = p == null || p < 0 ? 0 : Math.round(p * 100)
  const d = dollars(tier?.discount)
  const discount = Math.min(price, Math.max(0, d == null ? 0 : Math.round(d * 100)))
  return { price_cents: price, discount_cents: discount, due_cents: price - discount }
}

// "$15" / "$15.50"
export function money(cents) {
  const c = Math.max(0, Math.round(Number(cents) || 0))
  return `$${Math.floor(c / 100)}${c % 100 ? '.' + String(c % 100).padStart(2, '0') : ''}`
}

// A partial refund spread across seats (in seat order, each up to what it still holds). amount null = refund everything.
// seats: [{ seat_id, paid_cents, refunded_cents }] -> [{ seat_id, cents }]
export function splitRefund(seats, amount = null) {
  const out = []
  let left = amount == null ? Infinity : Math.max(0, Math.round(amount))
  for (const s of seats) {
    const room = Math.max(0, (s.paid_cents || 0) - (s.refunded_cents || 0))
    const c = Math.min(room, left)
    if (c > 0) { out.push({ seat_id: s.seat_id, cents: c }); left -= c }
    if (left <= 0) break
  }
  return out
}

// Why a seat cannot be sent (the 409 code of `transfer`), or null when it can. Same order as tkt_transfer_offer.
export function transferBlock(seat, { viewerIsHolder = true } = {}) {
  if (!seat) return 'not_found'
  if (!viewerIsHolder) return 'forbidden'
  // a free pass is a comp seat and can be sent on once; any other comp can't
  if (seat.kind !== 'event' || ['refunded', 'void', 'expired'].includes(seat.status) || (seat.status === 'comp' && !seat.pass)) return 'not_transferable'
  if (seat.status === 'reserved' || seat.status === 'pending') return 'unpaid'
  if ((seat.hops || 0) >= 1) return 'already_sent'
  if (seat.entry && seat.entry.state !== 'never') return 'already_entered'
  if (seat.event?.ended) return 'event_ended'
  return null
}

// ── per-person caps (user, 2026-12-10) ──
// Free tickets: 2 per person. Paid tickets: 30 per account per event, across several checkouts (was 10; user, 2026-12-31).
// Reserve-only events (card sales off, reserve pay-later on, e.g. JEANS & BLAZERS): 2.
// A creator can set "Per person" on a tier (tier.max_per_person, 1 to 10), which wins over all of these. The database stops at
// 30 per account per event (tkt_book); the 2-caps and the overrides are enforced in the `book` action and shown in the picker.
// One checkout is still at most CHECKOUT_MAX tickets (the "1 to 10 tickets" checks in the API and the database).
export const FREE_CAP = 2
export const DOOR_CAP = 2
export const PAID_CAP = 30
export const ACCOUNT_LIMIT = 30
export const CHECKOUT_MAX = 10
export const CREATOR_CAP_MAX = 10   // the creator's "Per person" setting stays 1 to 10 (Edit tickets stepper)

// The creator's own per-person number for a tier, or null (auto).
export function tierOverride(tier) {
  const v = tier?.max_per_person
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= CREATOR_CAP_MAX ? n : null
}

// dueCents: what one ticket costs after its discount (0 = free). sellTickets / reservePayLater: the event's flags.
export function perPersonCap({ tier = null, dueCents = 0, sellTickets = false, reservePayLater = false } = {}) {
  const own = tierOverride(tier)
  if (own !== null) return own
  if (!(Number(dueCents) > 0)) return FREE_CAP
  if (sellTickets !== true && reservePayLater === true) return DOOR_CAP
  return PAID_CAP
}

// The `book` action's check. quote = tkt_quote's answer ({ sell_tickets, reserve_pay_later, tiers:[{id,due_cents}] }), rawTiers = the event's
// ticket_pricing_tiers (for max_per_person), heldByTier = { [tier_id | 'plain']: n } the account already holds, items = [{ tier_id, qty }].
// -> null, or { cap, held, qty } for the first tier over its cap.
export function capProblem({ quote, rawTiers, heldByTier = {}, items }) {
  const raw = Array.isArray(rawTiers) ? rawTiers : []
  const byId = new Map()
  raw.forEach((t, i) => { if (t && typeof t === 'object') byId.set(String(t.id || '').trim() || `i${i + 1}`, t) })
  const due = new Map((quote?.tiers || []).map((t) => [t.id, t.due_cents]))
  for (const it of items || []) {
    if (!(it.qty > 0)) continue
    const key = it.tier_id || 'plain'
    const cap = perPersonCap({ tier: it.tier_id ? byId.get(it.tier_id) : null, dueCents: it.tier_id ? due.get(it.tier_id) : 0, sellTickets: quote?.sell_tickets === true, reservePayLater: quote?.reserve_pay_later === true })
    const held = Number(heldByTier[key]) || 0
    if (held + it.qty > cap) return { cap, held, qty: it.qty }
  }
  return null
}

// Seats that count as held, same as the engine's per-account cap (tkt_live): reserved, paid, free, comp, live pending.
const HELD_STATUS = new Set(['reserved', 'paid', 'free', 'comp', 'pending'])

// mine: the /api/rsvp/mine answer. With the engine it carries `seats` (one per guest, holder view, list_state held|sent_out).
// -> { total, byTier: { [tier_id]: n }, plain } for this event (plain = seats with no tier). Without `seats` (engine SQL not deployed) falls back to the legacy
// reservations (one row per booking, party_size guests).
export function heldCounts(mine, eventId) {
  const byTier = {}
  let total = 0
  let plain = 0
  const add = (tierId, n) => { if (n > 0) { total += n; if (tierId) byTier[tierId] = (byTier[tierId] || 0) + n; else plain += n } }
  if (Array.isArray(mine?.seats)) {
    for (const s of mine.seats) {
      if (s?.kind === 'link' || s?.event?.id !== eventId) continue
      if (s.list_state === 'sent_out' || !HELD_STATUS.has(s.status)) continue
      add(s.tier?.id || null, 1)
    }
  } else if (Array.isArray(mine?.reservations)) {
    for (const r of mine.reservations) {
      if (r?.event?.id !== eventId) continue
      if (!(r.pay_status == null || r.pay_status === 'paid')) continue
      add(r.tier_id || null, Math.max(1, Math.floor(Number(r.party_size) || 1)))
    }
  }
  return { total, byTier, plain }
}

// ── group tickets / per-tier admits (seats per ticket, default 1) ──
export function tierAdmits(tier) {
  const raw = tier?.admits
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return 1
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n < 1) return 1
  return Math.min(20, n)
}

// Split a package total (in cents) evenly across 'admits' seats, putting any remainder on seat 1.
// Guarantees sum(result) === totalCents so Stripe totals, refunds, and seat records always match.
export function splitPackageCents(totalCents, admits = 1) {
  const k = Math.max(1, Math.min(20, Math.floor(Number(admits) || 1)))
  const tot = Math.max(0, Math.round(Number(totalCents) || 0))
  const base = Math.floor(tot / k)
  const rem = tot % k
  return Array.from({ length: k }, (_, i) => base + (i === 0 ? rem : 0))
}

// Capacity check for a booking: returns { ok, seatsNeeded, spotsLeft, reason }.
export function checkGroupCapacity({ capacity = null, taken = 0, items = [], tiers = [] } = {}) {
  const byId = new Map((Array.isArray(tiers) ? tiers : []).map((t) => [String(t?.id ?? ''), t]))
  let seatsNeeded = 0
  let hasGroup = false
  for (const it of Array.isArray(items) ? items : []) {
    const qty = Math.max(0, Math.floor(Number(it?.qty) || 0))
    if (!qty) continue
    const t = it?.tier_id != null ? byId.get(String(it.tier_id)) : null
    const adm = tierAdmits(t)
    if (adm > 1) hasGroup = true
    seatsNeeded += qty * adm
  }
  if (capacity == null) return { ok: true, seatsNeeded, spotsLeft: null, reason: null }
  const cap = Math.max(0, Math.floor(Number(capacity) || 0))
  const used = Math.max(0, Math.floor(Number(taken) || 0))
  const spotsLeft = Math.max(0, cap - used)
  if (used >= cap) return { ok: false, seatsNeeded, spotsLeft, reason: 'full' }
  if (hasGroup && used + seatsNeeded > cap) return { ok: false, seatsNeeded, spotsLeft, reason: 'not_enough_spots' }
  return { ok: true, seatsNeeded, spotsLeft, reason: null }
}
