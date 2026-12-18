import { tierOverride } from '../../api/_lib/ticketMath.js'
import { packageOf } from './partyPackage.js'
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
      // a Birthday Package (party packages): seats, link slug and which fields the form asks for. Quantity is then packages per night x seats.
      ...(packageOf(t) ? { package: packageOf(t) } : {}),
    })
  }
  return out
}

// Free RSVP as a $0 tier (user, 2026-12-16): plain RSVP stays the default for regular hosts, but when a host turns Sell ON the tier list starts with a
// $0 "Free RSVP" tier so nobody loses free entry by accident. It goes through the existing free path (tier price 0: no Stripe, free cap 2, counts toward
// the event's spots). The host can remove it (their choice). Editing an event that already sells with no free tier never adds one on its own: the editor
// offers "Add Free RSVP tier". _auto marks the row Sell added (and nothing the host touched), so turning Sell off again takes only that row back.
export const FREE_RSVP_NAME = 'RSVP'
// The name the app gave that tier before 2026-12-18 ("Free RSVP"). Saved tiers keep it in the database (no data change); it is
// shown as plain "RSVP". Only this exact casing is the app's own label: a flyer's printed "FREE RSVP" stays verbatim.
export const LEGACY_FREE_RSVP_NAME = 'Free RSVP'
export const isAppRsvpTierName = (name) => { const n = String(name ?? '').trim(); return n === FREE_RSVP_NAME || n === LEGACY_FREE_RSVP_NAME }
// A tier name as shown: the app's old "Free RSVP" reads "RSVP"; every other name is shown as stored (flyer wording verbatim).
export const tierDisplayName = (name) => String(name ?? '').trim() === LEGACY_FREE_RSVP_NAME ? FREE_RSVP_NAME : name

// Free rule (user, 2026-12-18): an event or ticket price may be marked Free only when the flyer specifically says the event is free
// or has no cost, or the event creator / an admin says it is free. A missing price, a free reservation, or "reserve your spot for
// free and pay at the door" never makes it Free. This reads the flyer's own price text for that.
const RESERVATION_FREE = [
  /\b(?:reserve|reserving|reservation|reservations|rsvp|hold|save)\b[^.•|$]{0,30}?\b(?:for\s+free|free)\b/gi,   // "reserve your spot for free", "RSVP free". A printed "FREE RSVP" (Slow Whine) still says FREE, so it stays Free.
]
const NO_COST = /\bfree\b|\bno\s+(?:cover|cost|charge)\b|\bcomplimentary\b/i
export function flyerSaysFree(text) {
  let s = String(text ?? '')
  if (!s.trim()) return false
  for (const re of RESERVATION_FREE) s = s.replace(re, ' ')
  return NO_COST.test(s)
}
// Free entry stated by the event's own text (its description, written from the flyer), e.g. "Free entry with RSVP." Only an
// explicit "free entry / free admission / free cover / entry is free" counts, and a free reservation alone never does.
const FREE_ENTRY = /\bfree\s+(?:entry|admission|cover)\b|\b(?:entry|admission|cover)\s+(?:is\s+)?free\b/i
export function textSaysFreeEntry(text) {
  const s = String(text ?? '')
  if (!FREE_ENTRY.test(s)) return false
  return flyerSaysFree(s)
}
// The app's own RSVP tier at $0 on an event whose text says entry is free: that tier IS the free entry, so it counts as Free.
export function rsvpTierIsFreeEntry(t, ev) {
  return priceOf(t) === 0 && isAppRsvpTierName(t?.name ?? t?.label) && (textSaysFreeEntry(ev?.description) || flyerSaysFree(ev?.ticket_price_raw))
}

// Free WITH RSVP (user, 2026-12-18: "its free w/RSVP. not free entry"): when the event's own text says entry is free with RSVP
// (e.g. "Free entry with RSVP."), the free label keeps that condition: "Free w/RSVP" instead of plain "Free".
const FREE_WITH_RSVP = /\bfree\s+(?:entry|admission|cover)\b[^.]{0,30}?\b(?:with|w\/|via|w)\s+(?:an?\s+)?rsvp\b|\b(?:entry|admission)\s+(?:is\s+)?free\b[^.]{0,30}?\b(?:with|w\/|via)\s+(?:an?\s+)?rsvp\b/i
export const FREE_WITH_RSVP_LABEL = 'Free w/RSVP'
export function freeWithRsvp(ev) {
  return FREE_WITH_RSVP.test(String(ev?.description ?? '')) || FREE_WITH_RSVP.test(String(ev?.ticket_price_raw ?? ''))
}
// Relabel a price label's "Free" as "Free w/RSVP" when the event's free entry is conditional on RSVP.
export const freeTierLabel = (ev) => withRsvpCondition('Free', ev)
export function withRsvpCondition(label, ev) {
  if (!label || !freeWithRsvp(ev)) return label
  return label.replace(/^Free\b/, FREE_WITH_RSVP_LABEL).replace(/^from Free\b/, 'from ' + FREE_WITH_RSVP_LABEL)
}

// Does a $0 tier count as Free to show? Not the app's own RSVP tier (Sell adds it as a $0 "RSVP" tier; it says nothing about the
// price of entry). Otherwise yes, unless the tier's own wording only says the reservation is free.
export function tierZeroIsFree(t) {
  const name = String(t?.name ?? t?.label ?? '').trim()
  if (isAppRsvpTierName(name)) return false
  const words = [name, t?.notes, t?.fine_print].map(x => String(x ?? '')).join(' ')
  if (/\b(?:rsvp|reserv\w*|spot)\b/i.test(words) && !flyerSaysFree(words)) return false
  return true
}
export const hasFreeTier = (tiers) => cleanTiers(tiers).some(t => t.price === 0)
export function withFreeRsvp(tiers, { auto = false, rand } = {}) {
  const list = Array.isArray(tiers) ? tiers : []
  if (hasFreeTier(list)) return list
  const [row] = withTierIds([{ name: FREE_RSVP_NAME, price: 0, notes: '', quantity: '', ...(auto ? { _auto: true } : {}) }], rand)
  return [row, ...list]
}
const blankQty = (t) => t?.quantity === '' || t?.quantity === null || t?.quantity === undefined
export const isAutoFreeRsvp = (t) => t?._auto === true && isAppRsvpTierName(t.name) && priceOf(t) === 0 && !String(t.notes ?? '').trim() && blankQty(t) && !t.max_per_person
export const dropAutoFreeRsvp = (tiers) => (Array.isArray(tiers) ? tiers.filter(t => !isAutoFreeRsvp(t)) : [])

// A row the owner added ("+ tier", or Sell opening one) and has not filled in: no label, no price, no fine print, no quantity.
export const isBlankNewTier = (t) => !!t?._new && !String(t.name ?? '').trim() && priceOf(t) === null && !String(t.notes ?? '').trim() && (t.quantity === '' || t.quantity === null || t.quantity === undefined)
// Closing the tier editor drops those empty rows (they would only block saving). Real tiers are never touched.
export const pruneBlankTiers = (tiers) => (Array.isArray(tiers) ? tiers.filter(t => !isBlankNewTier(t)) : [])
// Sell tickets needs at least one tier with a printed label or price: a label alone ("Door") counts, and shows no price.
export const hasTier = (tiers) => cleanTiers(tiers).length > 0
export const SELL_NEEDS_TIER = 'Add a tier to sell'
// "Free" only for a price of exactly 0 (printed FREE). A price of null is "not listed", never Free.
export const tierPriceText = (t) => { const p = priceOf(t); return p === null ? 'price not listed' : p === 0 ? (tierZeroIsFree(t) ? 'Free' : '') : `$${Number.isInteger(p) ? p : p.toFixed(2)}` }

// How a tier is shown: the printed label plus the price, or just the price when the flyer printed no label.
// Never invents "Ticket" / "GA" / "General Admission".
export function formatTier(t) {
  const name = String(tierDisplayName(t?.name ?? t?.label) ?? '').trim()
  const price = tierPriceText(t)
  return name ? (price ? `${name} (${price})` : name) : price
}

// Per-tier quantity, before and after privacy step 12 (12_tier_quantity_private.sql). After 12 the numbers live in the private column
// events.ticket_tier_quantities ({ "<tier id>": n }), returned to the owner / admin by my_events() and edit_event's answer; the public
// ticket_pricing_tiers no longer carries `quantity`. Before 12 they are still in ticket_pricing_tiers[i].quantity.
// -> Map(tier id -> n), or null when the event has no private map (before 12, or not the owner).
export function privateTierQuantities(ev) {
  let q = ev?.ticket_tier_quantities
  if (typeof q === 'string') { try { q = JSON.parse(q) } catch { q = null } }
  if (!q || typeof q !== 'object' || Array.isArray(q)) return null
  const m = new Map()
  for (const [k, v] of Object.entries(q)) { const n = Number(v); if (Number.isFinite(n) && n > 0) m.set(k, n) }
  return m
}

// The event's tiers as saved, with each tier's quantity filled from the private map when the event has one (else the tier's own).
export function tiersWithQuantities(ev, tiers) {
  const priv = privateTierQuantities(ev)
  const list = Array.isArray(tiers) ? tiers : []
  if (!priv) return list
  return list.map((t, i) => {
    const id = (typeof t?.id === 'string' && t.id.trim()) || `i${i + 1}`
    return priv.has(id) ? { ...t, quantity: priv.get(id) } : t   // private value wins; otherwise the tier's own quantity (before 12)
  })
}

// What Edit sends for the tiers. Same as cleanTiers, except a tier that HAD a quantity and whose field the owner cleared is sent with
// `quantity: null` (the database clears the limit only for an explicit null; a missing key keeps the old number).
// before = the tiers as they were when the form opened (tiersOf(ev)).
export function tiersForSave(formTiers, before = []) {
  const had = new Map()
  ;(Array.isArray(before) ? before : []).forEach((t, i) => {
    const q = Number(t?.quantity)
    if (t?.quantity !== '' && t?.quantity !== null && t?.quantity !== undefined && Number.isFinite(q) && q > 0) had.set((typeof t.id === 'string' && t.id.trim()) || `i${i + 1}`, true)
  })
  const out = []
  let pos = 0
  for (const t of Array.isArray(formTiers) ? formTiers : []) {
    if (!t || typeof t !== 'object') { pos++; continue }
    const clean = cleanTiers([t])[0]
    const rawPos = pos
    pos++
    if (!clean) continue
    const id = (typeof t.id === 'string' && t.id.trim()) || `i${rawPos + 1}`
    const blank = t.quantity === '' || t.quantity === null || t.quantity === undefined
    if (blank && !('quantity' in clean) && had.has(id)) clean.quantity = null
    out.push(clean)
  }
  return out
}
