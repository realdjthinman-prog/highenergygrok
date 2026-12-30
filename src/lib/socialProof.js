// Real-count social proof helpers (never fabricated).
// Thresholds prevent awkward "1 ticket sold" labels while keeping every displayed figure 100% real.
export const MIN_SOLD_TO_DISPLAY = 5
export const SELLING_FAST_RATIO = 0.6
export const SELLING_FAST_MIN_SOLD = 5

export function formatFollowerCount(count) {
  const n = Math.floor(Number(count) || 0)
  if (n <= 0) return ''
  return n === 1 ? '1 follower' : `${n.toLocaleString('en-US')} followers`
}

// Computes an honest social-proof badge from real confirmed ticket/seat counts.
// Never exposes raw capacity or per-tier inventory.
export function computeEventSocialProof({ soldCount = 0, capacity = null } = {}) {
  const sold = Math.max(0, Math.floor(Number(soldCount) || 0))
  const cap = capacity === null || capacity === undefined ? null : Math.max(0, Math.floor(Number(capacity) || 0))
  const sellingFast = sold >= SELLING_FAST_MIN_SOLD && cap !== null && cap > 0 && sold / cap >= SELLING_FAST_RATIO
  if (sellingFast) {
    return {
      sellingFast: true,
      soldCount: sold,
      label: `Selling fast · ${sold.toLocaleString('en-US')} claimed`,
    }
  }
  if (sold >= MIN_SOLD_TO_DISPLAY) {
    return {
      sellingFast: false,
      soldCount: sold,
      label: `${sold.toLocaleString('en-US')} tickets claimed`,
    }
  }
  return null
}

// Verified badge explanation copy by role.
export function verifiedExplanation(roles = []) {
  const list = Array.isArray(roles) ? roles : []
  const names = ['promoter', 'venue', 'dj'].filter((r) => list.includes(r)).map((r) => (r === 'dj' ? 'DJ' : r))
  if (names.length === 1) {
    const w = names[0]
    if (w === 'promoter') return 'Verified promoter — identity approved by High Energy Events'
    if (w === 'venue') return 'Verified venue — official venue page approved by High Energy Events'
    return 'Verified DJ — official DJ profile approved by High Energy Events'
  }
  if (names.length > 1) {
    const joined = names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]
    return `Verified ${joined} — approved by High Energy Events`
  }
  return 'Verified by High Energy Events — approved promoter, venue, or DJ'
}
