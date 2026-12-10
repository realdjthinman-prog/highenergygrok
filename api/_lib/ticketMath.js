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
  if (seat.kind !== 'event' || ['comp', 'refunded', 'void', 'expired'].includes(seat.status)) return 'not_transferable'
  if (seat.status === 'reserved' || seat.status === 'pending') return 'unpaid'
  if ((seat.hops || 0) >= 1) return 'already_sent'
  if (seat.entry && seat.entry.state !== 'never') return 'already_entered'
  if (seat.event?.ended) return 'event_ended'
  return null
}
