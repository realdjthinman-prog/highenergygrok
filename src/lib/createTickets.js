// Tickets chosen in Create. publish_event (the flyer publish) only takes ticket_url / ticket_pricing_tiers / ticketing_mode, so the
// booking choices (rsvp_enabled, reserve_pay_later, rsvp_capacity, ticket_link_code) and Sell tickets are applied right AFTER the event
// exists, with the same edit_event call and the same admin-only Sell call the Edit event screen uses. Pure helpers, no React.
// Nothing chosen (the default) -> an empty plan -> no extra call at all: Create publishes exactly as it always did.
import { cleanTicketLinkCode, ticketLinkCodeProblem } from './ticketLinkCode.js'
import { validateCapacity } from './rsvp.js'
import { validateDiscount } from './ticketEngine.js'
import { SELL_NEEDS_TIER, hasTier } from './tiers.js'

export const BLANK_TIX = { rsvp_enabled: false, reserve_pay_later: false, rsvp_capacity: '', ticket_link_code: '', sell: false }

const hasUrl = (u) => String(u ?? '').trim() !== ''

// -> { patch, sell }: patch = the edit_event fields to set once the event exists ({} = none), sell = switch Sell tickets on (admins).
// An outside ticket link means Link mode: no booking, no Sell (same rule as the Edit screen); only the High Energy code applies.
export function ticketsPlan({ ticket_url, tix } = {}) {
  const t = { ...BLANK_TIX, ...(tix || {}) }
  const patch = {}
  if (hasUrl(ticket_url)) {
    const code = cleanTicketLinkCode(t.ticket_link_code)
    if (code) patch.ticket_link_code = code
    return { patch, sell: false }
  }
  if (t.rsvp_enabled === true) {
    patch.rsvp_enabled = true
    if (t.reserve_pay_later === true) patch.reserve_pay_later = true
    const cap = String(t.rsvp_capacity ?? '').trim()
    if (cap !== '') patch.rsvp_capacity = Number(cap)
  }
  return { patch, sell: t.rsvp_enabled === true && t.sell === true }
}

export const planIsEmpty = (plan) => !plan || (!Object.keys(plan.patch || {}).length && !plan.sell)

// -> { rsvp_capacity?, ticket_link_code?, tiers? } messages for what the person typed in the Tickets section; {} when fine.
export function ticketProblems({ ticket_url, tiers, tix } = {}) {
  const t = { ...BLANK_TIX, ...(tix || {}) }
  const e = {}
  // per-tier quantity (ticket_pricing_tiers[i].quantity): optional; when typed it must be a whole number above 0 (same rule as Edit)
  for (const x of Array.isArray(tiers) ? tiers : []) {
    const q = x?.quantity
    if (q !== '' && q !== null && q !== undefined && !(Number.isInteger(Number(q)) && Number(q) > 0)) { e.tiers = 'A ticket quantity must be a whole number above 0'; break }
  }
  if (hasUrl(ticket_url)) {
    const c = ticketLinkCodeProblem(t.ticket_link_code)
    if (c) e.ticket_link_code = c
    return e
  }
  if (t.rsvp_enabled === true) {
    const c = validateCapacity(t.rsvp_capacity)
    if (c) e.rsvp_capacity = c
    for (const x of Array.isArray(tiers) ? tiers : []) {
      const d = validateDiscount(x?.price, x?.discount)
      if (d) { e.tiers = d; break }
    }
    // Sell tickets needs at least one tier (a label alone counts); publishing without one is blocked.
    if (t.sell === true && !hasTier(tiers)) e.tiers = SELL_NEEDS_TIER
  }
  return e
}

// One short line for the review step, or '' when no booking was chosen.
export function ticketsReviewLine({ ticket_url, tix } = {}) {
  const { patch, sell } = ticketsPlan({ ticket_url, tix })
  if (!patch.rsvp_enabled) return patch.ticket_link_code ? `Code ${patch.ticket_link_code}` : ''
  const how = sell ? 'Reserve or pay here' : patch.reserve_pay_later ? 'Reserve only, pay at the door' : 'Reserve'
  return patch.rsvp_capacity ? `${how} · limit ${patch.rsvp_capacity}` : how
}

// Apply a plan to the new event. Never throws: a failed step is listed so the page can say "set it in Edit" (the event is posted either way).
export async function applyTicketsPlan({ rpc, setSell }, eventId, plan) {
  const failed = []
  if (!eventId || planIsEmpty(plan)) return { failed }
  if (Object.keys(plan.patch).length) {
    try { const { error } = await rpc('edit_event', { p_event_id: eventId, p_patch: plan.patch, p_lineup: null }); if (error) throw error } catch { failed.push('booking') }
  }
  if (plan.sell) { try { await setSell(eventId, true) } catch { failed.push('sell') } }
  return { failed }
}

