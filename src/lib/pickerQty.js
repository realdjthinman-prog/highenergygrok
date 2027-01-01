// The guest picker (src/components/tix/TierPickerSheet.jsx): starting quantity and "you already have n" counts.
// Starting quantity (user, 2026-12-09): no tiers (one plain "Guests" stepper) or exactly one tier starts at 1; 2+ tiers all start at 0,
// so nobody gets a tier they didn't pick. Never preselect when nothing more can be added (per-account limit reached, event full).
import { ACCOUNT_LIMIT, CHECKOUT_MAX, heldCounts, perPersonCap } from '../../api/_lib/ticketMath.js'
export { ACCOUNT_LIMIT, heldCounts, perPersonCap }   // the engine: "Up to 30 tickets per event" per account (tkt_book); caps in api/_lib/ticketMath.js

// How many more this account can add in this checkout: the per-account limit (30) minus what they hold, this checkout's own
// maximum (10), and the event's spots left. So someone holding 7 paid tickets can still pick up to 10 more.
export function pickerMax({ spotsLeft = null, heldTotal = 0 } = {}) {
  const perAccount = Math.max(0, ACCOUNT_LIMIT - (Number(heldTotal) || 0))
  const spots = spotsLeft == null ? Infinity : Math.max(0, Number(spotsLeft) || 0)
  return Math.min(CHECKOUT_MAX, perAccount, spots)
}

// keys: the stepper keys ('plain' for the no-tier path, else the tier ids). -> { [key]: 0 | 1 }
export function initialPickerQty(keys, max = ACCOUNT_LIMIT) {
  const list = Array.isArray(keys) ? keys : []
  const out = Object.fromEntries(list.map(k => [k, 0]))
  if (list.length === 1 && max >= 1) out[list[0]] = 1
  return out
}

// The event's raw ticket_pricing_tiers (an array, or JSON text holding one) as a Map by tier id ('i1', 'i2'... for a tier without an id),
// the same addressing the server uses. The tiers' own "Per person" (max_per_person) is read from here: the quote does not carry it.
export function rawTierMap(raw) {
  let list = raw
  if (typeof list === 'string') { try { list = JSON.parse(list) } catch { list = null } }
  const m = new Map()
  ;(Array.isArray(list) ? list : []).forEach((t, i) => { if (t && typeof t === 'object') m.set(String(t.id || '').trim() || `i${i + 1}`, t) })
  return m
}

// "Get more tickets" on a holder's ticket view: can this account still add anything? Some tier (or the plain guest count) under its
// per-person cap and the per-account limit (max = pickerMax), or a package tier (1 per person: not already held) that is not sold out or closed.
// tiers: [{ key, cap, stock }], pkgs: [{ id, soldOut, closed }], held: { total, byTier }.
// -> { can, reason }: reason when can is false: 'closed' (nothing on sale), 'soldout' (every tier sold out), 'limit' (at the caps), '' (nothing to say).
export function moreTicketsState({ plain = false, tiers = [], pkgs = [], held = null, max = 0, plainLeft = 0, salesOpen = true, tierIsSoldOut = () => false } = {}) {
  if (!salesOpen) return { can: false, reason: 'closed' }
  const by = held?.byTier || {}
  const room = plain ? Math.min(max, plainLeft) > 0 : tiers.some(t => !tierIsSoldOut(t) && Math.min(max, Math.max(0, t.cap - (by[t.key] || 0))) > 0)
  const pkg = max > 0 && pkgs.some(p => !p.soldOut && !p.closed && !(by[p.id] > 0))
  if (room || pkg) return { can: true, reason: '' }
  if (tiers.length && tiers.every(t => tierIsSoldOut(t))) return { can: false, reason: 'soldout' }
  if (plain || tiers.length) return { can: false, reason: 'limit' }
  return { can: false, reason: '' }
}
