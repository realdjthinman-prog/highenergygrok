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

// The tiers to save / send: those with a printed label or a printed price, in printed order, with no invented fields.
export function cleanTiers(tiers) {
  const out = []
  for (const t of Array.isArray(tiers) ? tiers : []) {
    if (!t || typeof t !== 'object') continue
    const name = String(t.name ?? t.label ?? '').trim()
    const price = priceOf(t)
    if (!name && price === null) continue
    const q = Number(t.quantity)
    out.push({
      name, price,
      ...(t.currency ? { currency: t.currency } : {}),
      ...(t.notes ? { notes: t.notes } : {}),
      ...(t.quantity !== null && t.quantity !== undefined && t.quantity !== '' && Number.isFinite(q) && q > 0 ? { quantity: q } : {}),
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
