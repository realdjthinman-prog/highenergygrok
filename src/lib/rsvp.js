import { contactEmailOf, phoneGuestName } from './phoneAuth.js'
import { fullErrorText } from './tierStock.js'
import { classifyTicketHref } from './ticketLink.js'
import { priceOf, TIER_NOTES_MAX, tierDisplayName, tierZeroIsFree, isAppRsvpTierName, rsvpTierIsFreeEntry, freeTierLabel } from './tiers.js'

// Free RSVP, the pure parts (the API is api/rsvp/[action].js, the tables are supabase/deploy/rsvp).

// Reserve is offered only when RSVP is switched on for the event AND the event has no ticket link at all (an external link wins,
// and so does an in-app one). It never depends on a price, and nothing here ever says "Free".
export function rsvpOffered(ev, siteOrigin = '') {
  return ev?.rsvp_enabled === true && classifyTicketHref(ev?.ticket_url, siteOrigin).kind === 'none'
}

export const reservePath = (eventId) => `/reserve/${encodeURIComponent(eventId)}`
export const ticketPath = (token) => `/ticket/${encodeURIComponent(token)}`
export const ticketUrl = (origin, token) => `${String(origin || '').replace(/\/+$/, '')}${ticketPath(token)}`

// A scanned QR (the ticket link) or a typed / pasted code -> the 32-character token, or ''.
export function tokenFromScan(text) {
  const s = String(text ?? '').trim()
  const m = /\/ticket\/([0-9a-f]{32})(?![0-9a-f])/i.exec(s) || /^([0-9a-f]{32})$/i.exec(s)
  return m ? m[1].toLowerCase() : ''
}

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/
// -> { name?, email?, party_size? } messages; {} when the form can be sent. Same limits as rsvp_reserve in the database.
export function validateReserve({ name, email, party_size } = {}) {
  const e = {}
  const n = String(name ?? '').trim()
  if (!n) e.name = 'Enter your name'
  else if (n.length > 120) e.name = 'That name is too long'
  const m = String(email ?? '').trim()
  if (!EMAIL_RE.test(m) || m.length > 254) e.email = 'Enter a valid email'
  const p = Number(party_size ?? 1)
  if (!Number.isInteger(p) || p < 1 || p > 10) e.party_size = 'Choose 1 to 10'
  return e
}

// The admin form: rsvp_capacity is blank (no cap) or a whole number from 1 up.
export function validateCapacity(v) {
  const s = String(v ?? '').trim()
  if (s === '') return ''
  const n = Number(s)
  return Number.isInteger(n) && n >= 1 && n <= 100000 ? '' : 'Use a whole number from 1, or leave it empty for no limit'
}

// Guest list rows for the admin: search by name / email / code, and the "N of M checked in" line.
export function filterGuests(guests, q) {
  const s = String(q ?? '').trim().toLowerCase()
  const list = Array.isArray(guests) ? guests : []
  if (!s) return list
  return list.filter(g => `${g.name} ${g.email} ${g.token} ${g.tier_name || ''}`.toLowerCase().includes(s))
}
export function totalsLine(t) {
  const guests = Number(t?.guests) || 0, checked = Number(t?.checked_in) || 0, res = Number(t?.reservations) || 0
  return `${guests} guest${guests === 1 ? '' : 's'} in ${res} reservation${res === 1 ? '' : 's'} · ${checked} checked in`
}
export const capacityLine = (cap, guests) => (cap ? `${guests} of ${cap} spots taken` : '')

// Error -> text for the guest. The API's own message is already plain; the rest are network / server problems.
export function reserveErrorText(code, message) {
  if (code === 'tier_sold_out') return 'That ticket just sold out. Pick another.'
  // the server's "Only N spots left" / "This event is full": buyers never see a spots count (user, 2026-12-10)
  if (code === 'full') return fullErrorText(message)
  if (['validation', 'conflict', 'closed', 'not_found', 'unauthorized', 'rate_limited', 'payments_off', 'stripe_error'].includes(code) && message) return message
  return 'Could not reserve right now. Please try again.'
}

// The reservation perk exactly as the admin typed it ("$5 off at the door"), or '' when none. Never computed, never a price of ours;
// it is paid at the door, the site takes no payments.
export const PERK_MAX = 120
export const perkText = (v) => (typeof v === 'string' ? v.trim().slice(0, PERK_MAX) : '')
export const validatePerk = (v) => (String(v ?? '').trim().length > PERK_MAX ? `Keep it under ${PERK_MAX} characters` : '')

// What to put in the reserve form from the signed-in account: the name only when the account has a real one (full_name / name in
// user_metadata; never the email), and the account email.
// The name a SIGNED-IN reservation is booked under, with no prompt: the account's own name, else the part of its email before the @.
// (The database needs a non-empty name. accountPrefill stays as it is for the old form, which leaves the field empty.)
export function accountBookingName(user) {
  const own = accountPrefill(user).name
  if (own) return own
  const local = String(user?.email || '').trim().split('@')[0].trim()
  // a phone-only account that skipped the name prompt: "Guest 4567" (the database needs a non-empty name)
  return local ? local.slice(0, 120) : phoneGuestName(user)
}
export function accountPrefill(user) {
  const meta = user?.user_metadata || {}
  const name = String(meta.full_name || meta.name || '').trim()
  // email: the account email, else the one a phone-only account gave us for tickets and receipts (user_metadata.contact_email)
  return { name: name.length <= 120 ? name : '', email: contactEmailOf(user) }
}

// ───────────── ticket tiers on the reserve sheet ─────────────
// The event's tiers as the reserve sheet offers them: [{ key, name, price, notes }]. key = the tier's id, or "i<n>" (its 1-based position
// in the saved list) for a flyer-read tier without one. Same rules as rsvp_tier_pick() in supabase/migrations/20261225000000_ticket_tiers.sql:
// a tier needs a name (or label) or a price; price null = none shown (never "Free"); fine print = notes, up to 200 characters.
export function rsvpTiers(ev) {
  let raw = ev?.ticket_pricing_tiers
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { raw = [] } }
  const out = []
  ;(Array.isArray(raw) ? raw : []).forEach((t, i) => {
    if (!t || typeof t !== 'object') return
    const name = String(tierDisplayName(t.name ?? t.label) ?? '').trim().slice(0, 200)
    const price = sqlPrice(t.price)
    if (!name && price === null) return
    const id = typeof t.id === 'string' && t.id.trim() ? t.id.trim() : ''
    const notes = String(t.notes ?? t.fine_print ?? '').trim().slice(0, TIER_NOTES_MAX)
    out.push({ key: id || `i${i + 1}`, name, price, notes })
  })
  return out
}
// The database only reads a number or a plain digits string ("15", "12.50") as a price.
function sqlPrice(p) {
  if (typeof p === 'number') return Number.isFinite(p) && p >= 0 ? p : null
  if (typeof p === 'string' && /^\d+(\.\d+)?$/.test(p.trim())) return Number(p.trim())
  return null
}
// "$15", "$12.50", "Free" only for a typed / printed 0, '' for no price.
export function tierPrice(p) {
  const n = priceOf({ price: p })
  if (n === null) return ''
  return n === 0 ? 'Free' : `$${Number.isInteger(n) ? n : n.toFixed(2)}`
}
// A tier chip: { name, price } with the price left out when the name already carries it ("$10 AFTER").
// Works for an event tier ({name, price}) and for a reservation snapshot ({tier_name, tier_price}; there `name` is the guest's).
export function tierChip(t, ev = null) {
  const snap = !!t && typeof t === 'object' && ('tier_name' in t || 'tier_id' in t || 'tier_price' in t)
  const name = String(tierDisplayName((snap ? t.tier_name : t?.name)) ?? '').trim()
  let price = tierPrice(snap ? t.tier_price : t?.price)
  // the app's own RSVP tier ($0) shows its name alone: no "Free" and no "$0"
  if (price === 'Free' && (snap ? isAppRsvpTierName(t.tier_name) : !tierZeroIsFree({ ...t, name: t.name ?? t.label }))) price = ''
  // ...unless the event's own text says entry is free (e.g. "Free entry with RSVP."): then the RSVP tier shows Free
  if (price === '' && !snap && ev && rsvpTierIsFreeEntry({ ...t, name: t.name ?? t.label }, ev)) price = freeTierLabel(ev)
  const squash = (s) => s.toLowerCase().replace(/\s+/g, '')
  if (name && price && (squash(name).includes(squash(price)) || (price === 'Free' && /\bfree\b/i.test(name)))) price = ''
  return { name, price }
}
// The tier to preselect: the only one, else the one picked before (if it still exists), else none.
export function initialTier(tiers, prev = '') {
  const list = Array.isArray(tiers) ? tiers : []
  if (list.length === 1) return list[0].key
  return list.some(t => t.key === prev) ? prev : ''
}
// How many of my reservations are for this event (My Tickets list from /api/rsvp/mine). Only tickets that get in: free or paid (not a
// checkout still on the Stripe page, an expired one or a refunded one).
export const ticketValid = (r) => r?.pay_status == null || r.pay_status === 'paid'
export const heldFor = (list, eventId) => (Array.isArray(list) ? list : []).filter(r => r?.event?.id === eventId && ticketValid(r)).length
export const paidFor = (list, eventId) => (Array.isArray(list) ? list : []).some(r => r?.event?.id === eventId && r.pay_status === 'paid')

// ───────────── paid tickets (Stripe Checkout) ─────────────
// A tier is paid by card only when an admin switched "Sell tickets" on for the event AND the tier has a price above 0. Everything else
// (no price, a printed / typed 0, sales off) keeps the free reservation and its Confirm button.
export function payMode(ev, tier) {
  if (ev?.sell_tickets !== true || !tier) return false
  const n = sqlPrice(tier.price)
  return n !== null && n > 0
}
// What the card is charged, in cents: the tier price x guests (the price the guest sees, no fee added; the server recomputes it).
export const payTotalCents = (tier, party = 1) => Math.round((sqlPrice(tier?.price) || 0) * 100) * (Number(party) || 1)
// 3000 -> "$30", 1250 -> "$12.50"
export function money(cents) {
  const n = Number(cents)
  if (!Number.isFinite(n)) return ''
  const d = n / 100
  return `$${Number.isInteger(d) ? d.toLocaleString('en-US') : d.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
// one word for a ticket's payment: 'free' | 'pending' | 'paid' | 'expired' | 'refunded'
export function payState(t) {
  const s = t?.pay_status
  return s === 'pending' || s === 'paid' || s === 'expired' || s === 'refunded' ? s : 'free'
}
export const PER_EVENT_MAX = 10
