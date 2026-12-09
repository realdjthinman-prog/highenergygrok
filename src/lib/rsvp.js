import { classifyTicketHref } from './ticketLink.js'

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
  return list.filter(g => `${g.name} ${g.email} ${g.token}`.toLowerCase().includes(s))
}
export function totalsLine(t) {
  const guests = Number(t?.guests) || 0, checked = Number(t?.checked_in) || 0, res = Number(t?.reservations) || 0
  return `${guests} guest${guests === 1 ? '' : 's'} in ${res} reservation${res === 1 ? '' : 's'} · ${checked} checked in`
}
export const capacityLine = (cap, guests) => (cap ? `${guests} of ${cap} spots taken` : '')

// Error -> text for the guest. The API's own message is already plain; the rest are network / server problems.
export function reserveErrorText(code, message) {
  if (['validation', 'conflict', 'closed', 'full', 'not_found', 'unauthorized'].includes(code) && message) return message
  return 'Could not reserve right now. Please try again.'
}

// The reservation perk exactly as the admin typed it ("$5 off at the door"), or '' when none. Never computed, never a price of ours;
// it is paid at the door, the site takes no payments.
export const PERK_MAX = 120
export const perkText = (v) => (typeof v === 'string' ? v.trim().slice(0, PERK_MAX) : '')
export const validatePerk = (v) => (String(v ?? '').trim().length > PERK_MAX ? `Keep it under ${PERK_MAX} characters` : '')

// What to put in the reserve form from the signed-in account: the name only when the account has a real one (full_name / name in
// user_metadata; never the email), and the account email.
export function accountPrefill(user) {
  const meta = user?.user_metadata || {}
  const name = String(meta.full_name || meta.name || '').trim()
  return { name: name.length <= 120 ? name : '', email: String(user?.email || '').trim() }
}

// "Pay Now" / "Pay Later": the guest's choice when reserving. A preference only: the site takes no payment and it never means paid.
export const PAY_PREFS = [['now', 'Pay Now'], ['later', 'Pay Later']]
export const payPrefLabel = (v) => (PAY_PREFS.find(([k]) => k === v) || [])[1] || ''
// Owner / admin totals: "Pay Now 12 · Pay Later 30" (reservations per choice). '' when the database doesn't send them yet.
export function payTotalsLine(t) {
  if (!t || (t.pay_now == null && t.pay_later == null)) return ''
  return `Pay Now ${Number(t.pay_now) || 0} · Pay Later ${Number(t.pay_later) || 0}`
}
