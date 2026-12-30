// Ad-click UTM / fbclid persistence + checkout conversion funnel math.
export const AD_UTM_KEY = 'he_ad_utm_v1'
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid']
const CLEAN = (v, max = 80) => String(v || '').trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, max)

export function captureAdParams(
  search = typeof location !== 'undefined' ? location.search : '',
  storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
) {
  try {
    const sp = new URLSearchParams(String(search || ''))
    const found = {}
    for (const k of UTM_KEYS) {
      const val = CLEAN(sp.get(k), k === 'fbclid' ? 160 : 80)
      if (val) found[k] = val
    }
    if (!Object.keys(found).length) return readAdParams(storage)
    const merged = { ...readAdParams(storage), ...found, captured_at: Date.now() }
    try { storage?.setItem(AD_UTM_KEY, JSON.stringify(merged)) } catch { /* private mode */ }
    return merged
  } catch {
    return {}
  }
}

export function readAdParams(storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
  try {
    const raw = storage?.getItem(AD_UTM_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function conversionPct(numerator, denominator) {
  const num = Number(numerator) || 0
  const den = Number(denominator) || 0
  if (num <= 0 || den <= 0) return null
  return Math.round((num / den) * 1000) / 10
}

export function buildConversionRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).map((r) => {
    const landingViews = Math.max(0, Number(r.landing_views) || 0)
    const pickerViews = Math.max(0, Number(r.picker_views) || 0)
    const paidOrders = Math.max(0, Number(r.paid_orders) || 0)
    const paidTickets = Math.max(0, Number(r.paid_tickets) || 0)
    const paidCents = Math.max(0, Number(r.paid_cents) || 0)
    return {
      event_id: r.event_id,
      title: r.title || 'Untitled event',
      event_date: r.event_date || null,
      landingViews,
      pickerViews,
      paidOrders,
      paidTickets,
      paidCents,
      pickerToPaidPct: conversionPct(paidOrders, pickerViews),
      landingToPaidPct: conversionPct(paidOrders, landingViews),
    }
  })
}
