// Deal-pill attention animation, on by default (user decision: use both):
//   flip:    the event has BOTH a printed flyer price and an RSVP perk; the pill slides between them.
//   shimmer: the pill shows the deal only (perk, no printed price): a gold light sweep.
//   ''       price-only pill, or icon-only pill: no animation.
// Tests / debugging can switch it off with ?pillAnim=off. Reduced motion: no animation, the deal stays still.
export function pillAnimDisabled(search) {
  return /[?&]pillAnim=off\b/i.test(String(search || ''))
}

// -> 'flip' | 'shimmer' | ''
export function pillAnimFor({ deal, canFlip }, { disabled = false } = {}) {
  if (disabled) return ''
  if (canFlip) return 'flip'
  return deal ? 'shimmer' : ''
}

// The two faces of the pill. price = the printed flyer price (ticketPillLabel: '' when none printed, never an invented
// "Free"); deal = the RSVP perk as typed, only on the in-app RSVP pill (an external ticket link never shows the perk).
export function pillFaces({ rsvp, perk, label }) {
  const price = label || ''
  const deal = rsvp ? (perk || '') : ''
  return { price, deal, canFlip: !!(price && deal && price !== deal) }
}
