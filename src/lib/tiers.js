import { tierOverride } from '../../api/_lib/ticketMath.js'
// Ticket tiers: ONLY what the flyer prints. Pure helpers (no React, no Supabase).
// Rules (user, 2026-12-05): the event mimics the flyer exactly; the only inference allowed is the year. So:
//   - no tiers on the flyer -> no tiers saved (never a made-up "General Admission, free, 100 tickets")
//   - a tier with no printed price keeps price = null; null is NOT zero and is never shown as "Free"
//   - 0 means the flyer printed FREE (the analysis returns 0 only for "FREE")
//   - no quantity is invented; one is kept only if somebody typed it
//   - a price with no printed label keeps name "" and is shown as just the price (never "Ticket", "GA", or "General Admission")

// A tier's price as a number, or null when it has none (null / '' / undefined / not a number / negative).
export function priceOf(t) {
  const p = t?.price
  if (p === null || p === undefined || p === '' || typeof p === 'boolean') return null
  const n = Number(p)
  return Number.isFinite(n) && n >= 0 ? n : null
}

// Owner-made tiers carry a short id (the reservation stores it); flyer-read tiers have none and are addressed by position (rsvp.js).
export const TIER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
export const TIER_NOTES_MAX = 200   // the editor's "fine print" (saved as the tier's notes)
export const TIER_MAX = 20          // edit_event keeps at most 20 tiers

// Give every tier that has none an id, unique within the list. rand() -> a short random string (tests pass their own).
export function withTierIds(tiers, rand = () => Math.random().toString(36).slice(2, 8)) {
  const list = Array.isArray(tiers) ? tiers : []
  const used = new Set(list.map(t => t?.id).filter(Boolean))
  return list.map(t => {
    if (t?.id) return t
    let id = `t${rand()}`
    for (let n = 2; used.has(id); n++) id = `t${rand()}${n}`
    used.add(id)
    return { id, ...t }
  })
}

// A tier's discount (dollars off, typed by the host) when it is valid: > 0 and not more than the price. Otherwise 0 (none).
export function discountOf(t, price = priceOf(t)) {
  const d = t?.discount
  if (d === null || d === undefined || d === '' || typeof d === 'boolean' || price === null) return 0
  const n = Number(d)
  return Number.isFinite(n) && n > 0 && n <= price ? n : 0
}

// The tiers to save / send: those with a printed label or a printed price, in printed order, with no invented fields.
export function cleanTiers(tiers) {
  const out = []
  for (const t of Array.isArray(tiers) ? tiers : []) {
    if (!t || typeof t !== 'object') continue
    const name = String(t.name ?? t.label ?? '').trim()
    const price = priceOf(t)
    if (!name && price === null) continue
    const q = Number(t.quantity)
    const id = typeof t.id === 'string' && TIER_ID_RE.test(t.id.trim()) ? t.id.trim() : ''
    out.push({
      ...(id ? { id } : {}),
      name, price,
      ...(t.currency ? { currency: t.currency } : {}),
      ...(typeof t.notes === 'string' && t.notes.trim() ? { notes: t.notes.trim() } : {}),
      ...(t.quantity !== null && t.quantity !== undefined && t.quantity !== '' && Number.isFinite(q) && q > 0 ? { quantity: q } : {}),
      // the reserve / pay-now discount in dollars (API_CONTRACT §3.1): kept only when it is a real amount above 0 and within the price
      ...(discountOf(t, price) ? { discount: discountOf(t, price) } : {}),
      // the creator's own per-person cap for this tier (1 to 10); absent = automatic (free 2, paid 10, reserve-only 2)
      ...(tierOverride(t) !== null ? { max_per_person: tierOverride(t) } : {}),
    })
  }
  return out
}

// "Free" only for a price of exactly 0 (printed FREE). A price of null is "not listed", never Free.
export const tierPriceText = (t) => { const p = priceOf(t); return p === null ? 'price not listed' : p === 0 ? 'Free' : `$${Number.isInteger(p) ? p : p.toFixed(2)}` }

// How a tier is shown: the printed label plus the price, or just the price when the flyer printed no label.
// Never invents "Ticket" / "GA" / "General Admission".
export function formatTier(t) {
  const name = String(t?.name ?? t?.label ?? '').trim()
  const price = tierPriceText(t)
  return name ? `${name} (${price})` : price
}
