// The guest picker (src/components/tix/TierPickerSheet.jsx): starting quantity and "you already have n" counts.
// Starting quantity (user, 2026-12-09): no tiers (one plain "Guests" stepper) or exactly one tier starts at 1; 2+ tiers all start at 0,
// so nobody gets a tier they didn't pick. Never preselect when nothing more can be added (per-account limit reached, event full).
export const ACCOUNT_LIMIT = 10   // the engine: "Up to 10 tickets per event" per account (tkt_book)

// Seats that count as held, same as the engine's per-account cap (tkt_live): reserved, paid, free, comp, live pending.
const HELD_STATUS = new Set(['reserved', 'paid', 'free', 'comp', 'pending'])

// mine: the /api/rsvp/mine answer. With the engine it carries `seats` (one per guest, holder view, list_state held|sent_out).
// -> { total, byTier: { [tier_id]: n } } for this event. Without `seats` (engine SQL not deployed) falls back to the legacy
// reservations (one row per booking, party_size guests).
export function heldCounts(mine, eventId) {
  const byTier = {}
  let total = 0
  const add = (tierId, n) => { if (n > 0) { total += n; if (tierId) byTier[tierId] = (byTier[tierId] || 0) + n } }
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
  return { total, byTier }
}

// How many more this account can add: the per-account limit minus what they hold, and the event's spots left.
export function pickerMax({ spotsLeft = null, heldTotal = 0 } = {}) {
  const perAccount = Math.max(0, ACCOUNT_LIMIT - (Number(heldTotal) || 0))
  const spots = spotsLeft == null ? Infinity : Math.max(0, Number(spotsLeft) || 0)
  return Math.min(perAccount, spots)
}

// keys: the stepper keys ('plain' for the no-tier path, else the tier ids). -> { [key]: 0 | 1 }
export function initialPickerQty(keys, max = ACCOUNT_LIMIT) {
  const list = Array.isArray(keys) ? keys : []
  const out = Object.fromEntries(list.map(k => [k, 0]))
  if (list.length === 1 && max >= 1) out[list[0]] = 1
  return out
}
