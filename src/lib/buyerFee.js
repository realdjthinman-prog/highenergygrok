// Buyer service fee (owner-approved 2026-12-30): 6% + $0.99 per paid ONLINE ticket unit. Reserve / pay at the door: no fee.
// The server (database: tkt_fee_prepare, buyer_fee_settings) decides and stores the fee; this module only mirrors the same arithmetic so the
// picker, the pay pages and the receipts can show it before / after checkout. A $100 VIP that admits 4 is ONE ticket unit.

export const BUYER_FEE_DEFAULT = Object.freeze({ enabled: true, percent_bps: 600, fixed_cents: 99 })
export const BUYER_FEE_OFF = Object.freeze({ enabled: false, percent_bps: 600, fixed_cents: 99 })

// A fee setting from the API (quote.buyer_fee / link.buyer_fee). Missing (older server, or the migration not applied yet) = no fee shown,
// matching a server that charges none.
export function feeConfig(raw) {
  if (!raw || typeof raw !== 'object') return BUYER_FEE_OFF
  const bps = Number(raw.percent_bps), fixed = Number(raw.fixed_cents)
  return {
    enabled: raw.enabled === true,
    percent_bps: Number.isFinite(bps) && bps >= 0 ? bps : BUYER_FEE_DEFAULT.percent_bps,
    fixed_cents: Number.isFinite(fixed) && fixed >= 0 ? fixed : BUYER_FEE_DEFAULT.fixed_cents,
  }
}

// Fee for ONE ticket unit whose price (after any discount) is unitCents. $0 / free units: no fee.
export function unitFeeCents(unitCents, cfg = BUYER_FEE_DEFAULT) {
  const c = feeConfig(cfg)
  const unit = Math.round(Number(unitCents) || 0)
  if (!c.enabled || unit <= 0) return 0
  return Math.round((unit * c.percent_bps) / 10000) + c.fixed_cents
}

// Fee for a cart: lines [{ unit_cents, qty }] (one line per ticket unit price). Each unit is charged its own fee.
export function cartFeeCents(lines, cfg = BUYER_FEE_DEFAULT) {
  return (Array.isArray(lines) ? lines : []).reduce((n, l) => n + unitFeeCents(l?.unit_cents, cfg) * Math.max(0, Math.floor(Number(l?.qty) || 0)), 0)
}

// "6% + $0.99" for fine print.
export function feeLabel(cfg = BUYER_FEE_DEFAULT) {
  const c = feeConfig(cfg)
  const pct = c.percent_bps / 100
  const pctText = Number.isInteger(pct) ? String(pct) : String(Number(pct.toFixed(2)))
  const fixed = c.fixed_cents % 100 === 0 ? '$' + c.fixed_cents / 100 : '$' + (c.fixed_cents / 100).toFixed(2)
  return c.percent_bps > 0 && c.fixed_cents > 0 ? pctText + '% + ' + fixed : c.percent_bps > 0 ? pctText + '%' : fixed
}
