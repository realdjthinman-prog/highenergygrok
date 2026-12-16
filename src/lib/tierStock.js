// Per-tier stock, buyer side (user, 2026-12-10: "users should not see how many tickets of each category").
// The quote (/api/rsvp/quote -> tiers[i]) carries, per the engine's v1.5 shape (feat/tier-quantity):
//   sold_out: true            the tier is full -> buyers see the tier disabled with a small "Sold out" label (everyone gets it)
//   remaining                 a count of what is left, sent ONLY to the event's owner / an admin (buyers never get it). NEVER shown;
//                             used to cap the stepper. sold_out is not in events.ticket_pricing_tiers.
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
  return num(t.remaining)
}

// The stepper's ceiling for one tier. base = what the per-person cap / account limit / event spots already allow.
// A remaining count is only in the quote when the server decided the caller manages the event, so its presence is the permission.
export function tierStepperMax({ base, tier = null }) {
  if (tierSoldOut(tier)) return 0
  const r = tierRemaining(tier)
  return r === null ? base : Math.min(base, r)
}

// Event-wide "full" errors: only "This event is full" now (a booking that starts while anything is left is accepted whole). An older message
// with a number in it is never shown; the buyer gets "This event is sold out".
// "This event is full" (no number) is kept as is.
export function fullErrorText(message) {
  const m = String(message || '')
  return /full/i.test(m) && !/\d/.test(m) ? m : 'This event is sold out'
}

// The whole event is sold out: no spots left (RSVP cap / capacity), or every ticket tier is sold out. Only a yes/no reaches the page, never a count.
export function eventSoldOut(q) {
  if (!q || typeof q !== 'object') return false
  if (q.sold_out === true || q.max_order === 0 || q.spots_left === 0) return true
  const tiers = Array.isArray(q.tiers) ? q.tiers : []
  return tiers.length > 0 && tiers.every(tierSoldOut)
}
