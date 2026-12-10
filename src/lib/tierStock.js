// Per-tier stock, buyer side (user, 2026-12-10: "users should not see how many tickets of each category").
// The engine may send, on each tier of the quote (/api/rsvp/quote -> tiers[i]) or inside events.ticket_pricing_tiers[i]:
//   sold_out: true            the tier is full -> buyers see the tier disabled with a small "Sold out" label
//   remaining / quantity_left a count of what is left. NEVER shown. Used to cap the stepper only for the event's host / an admin.
// The tier's own `quantity` (the creator's total, saved by Create / Edit) is never read here: it is not "remaining" and buyers must not see it.
// Everything works when none of these fields exist yet: no flag = not sold out, no remaining = no extra cap.
const num = (v) => {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
}

export function tierSoldOut(t) {
  if (!t || typeof t !== 'object') return false
  if (t.sold_out === true) return true
  const r = tierRemaining(t)
  return r !== null && r <= 0
}

// -> a whole number >= 0 when the server sent one, else null.
export function tierRemaining(t) {
  if (!t || typeof t !== 'object') return null
  const a = num(t.remaining)
  return a !== null ? a : num(t.quantity_left)
}

// The stepper's ceiling for one tier. base = what the per-person cap / account limit / event spots already allow.
// host = the viewer manages this event (owner or admin): only then does a remaining count lower the ceiling.
export function tierStepperMax({ base, tier = null, host = false }) {
  if (tierSoldOut(tier)) return 0
  const r = host ? tierRemaining(tier) : null
  return r === null ? base : Math.min(base, r)
}
