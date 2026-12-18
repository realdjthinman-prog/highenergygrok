import { cleanTiers, priceOf, tierDisplayName, tierZeroIsFree } from './tiers.js'

// Create > Tickets starts on RSVP (a reservation, pay at the door) with this many spots whenever the flyer reading found NO outside ticket link.
// Pure helpers, no React. Prices are only ever what the flyer printed: nothing is invented, nothing is labelled "Free".
export const DEFAULT_SPOTS = '30'
const fmt = (p) => `$${Number.isInteger(p) ? p : p.toFixed(2)}`

// "$5 at the door": when the flyer has ONE priced tier and it says "door". '' otherwise.
export function doorLine(tiers) {
  const list = cleanTiers(tiers)
  if (list.length !== 1) return ''
  const t = list[0]
  const p = priceOf(t)
  if (p === null || p <= 0 || !/\bdoor\b/i.test(`${t.name || ''} ${t.notes || ''}`)) return ''
  return `${fmt(p)} at the door`
}

// The printed prices as listed, for the Sell chip ("$5", or "GA $20 · VIP $40"); '' when none is printed.
export function printedPrices(tiers) {
  return cleanTiers(tiers).map(t => { const p = priceOf(t); return [tierDisplayName(t.name), p === null ? '' : (p === 0 && !tierZeroIsFree(t) ? '' : fmt(p))].filter(Boolean).join(' ') }).filter(Boolean).join(' · ')
}
