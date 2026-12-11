// Create > Review: the one-line Tickets row and the RSVP / Tiers / Sell (or Link / Tiers / Sell) choice in its sheet. Pure, no React.
// The state is Create's own (form.ticket_url, tiers, tix = BLANK_TIX shape from createTickets.js); these helpers only map a tap to the
// same fields the old Tickets editor (CreateTickets / EditTickets) set, so ticketsPlan() / ticketProblems() and publishing are unchanged:
//   link  = an outside ticket link; no booking, no Sell (ticketsPlan ignores booking when there is a link)
//   rsvp  = Reserve, pay at the door (rsvp_enabled + reserve_pay_later), spots = rsvp_capacity (30 by default)
//   tiers = prices shown only, no booking (the old "Price only")
//   sell  = Sell tickets here (admin-only; applied after posting, as before), reservations stay open
// Prices are only what the flyer printed (printedPrices): never invented, never "Free".
import { BLANK_TIX } from './createTickets.js'
import { DEFAULT_SPOTS, printedPrices } from './reserveDefault.js'
import { cleanTiers } from './tiers.js'

const has = (u) => String(u ?? '').trim() !== ''

// The flyer read found no outside link: start on RSVP (pay at the door, 30 spots), the same default the ReserveDefault card seeds.
export function seededTix(ticketUrl, tix = BLANK_TIX) {
  if (has(ticketUrl) || tix?.rsvp_enabled) return { ...BLANK_TIX, ...tix }
  return { ...BLANK_TIX, ...tix, rsvp_enabled: true, reserve_pay_later: true, rsvp_capacity: tix?.rsvp_capacity || DEFAULT_SPOTS }
}

// What is chosen now.
export function ticketChoice({ ticket_url, tix } = {}) {
  if (has(ticket_url)) return 'link'
  if (tix?.rsvp_enabled && tix?.sell) return 'sell'
  if (tix?.rsvp_enabled) return 'rsvp'
  return 'tiers'
}

// The three pills: Link / Tiers / Sell when there is a link, RSVP / Tiers / Sell otherwise.
export const choiceOptions = (choice) => (choice === 'link' ? ['link', 'tiers', 'sell'] : ['rsvp', 'tiers', 'sell'])

// A tap on a pill -> the new { ticket_url, tix, stash }. `stash` keeps the flyer's link while another choice is picked, so Link brings it back.
// Sell is refused (state unchanged) unless canSell (admin with payments set up).
export function applyChoice(choice, { ticket_url = '', tix = BLANK_TIX, stash = '' } = {}, { canSell = false } = {}) {
  const t = { ...BLANK_TIX, ...tix }
  const url = String(ticket_url ?? '')
  const keep = has(url) ? url : stash
  if (choice === 'link') return { ticket_url: has(url) ? url : stash, tix: { ...t, rsvp_enabled: false, sell: false }, stash: '' }
  if (choice === 'rsvp') return { ticket_url: '', tix: { ...t, rsvp_enabled: true, reserve_pay_later: true, rsvp_capacity: t.rsvp_capacity || DEFAULT_SPOTS, sell: false }, stash: keep }
  if (choice === 'tiers') return { ticket_url: '', tix: { ...t, rsvp_enabled: false, sell: false }, stash: keep }
  if (choice === 'sell') {
    if (!canSell) return { ticket_url: url, tix: t, stash }
    return { ticket_url: '', tix: { ...t, rsvp_enabled: true, reserve_pay_later: true, rsvp_capacity: t.rsvp_capacity || DEFAULT_SPOTS, sell: true }, stash: keep }
  }
  return { ticket_url: url, tix: t, stash }
}

// "eventbrite.com/e/sunday-sessions" from "https://www.eventbrite.com/e/sunday-sessions?aff=x"
export function shortLink(url) {
  const s = String(url ?? '').trim()
  if (!s) return ''
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`)
    const path = u.pathname.replace(/\/+$/, '')
    return `${u.hostname.replace(/^www\./, '')}${path}`
  } catch { return s }
}

// The Tickets row: { kind: 'link' | 'rsvp' | 'sell' | 'tiers' | 'empty', main, extra }.
//   empty = no link, no booking and no printed prices: the row shows only a "+" (tap = the sheet).
export function ticketsRowValue({ ticket_url, tiers, tix } = {}) {
  const prices = printedPrices(tiers)
  const n = cleanTiers(tiers).length
  const tierText = n ? [n > 1 ? `${n} tiers` : '', prices].filter(Boolean).join(' · ') : ''
  const choice = ticketChoice({ ticket_url, tix })
  if (choice === 'link') return { kind: 'link', main: shortLink(ticket_url), extra: n ? `${n} tier${n > 1 ? 's' : ''}` : '' }
  if (choice === 'rsvp' || choice === 'sell') {
    const cap = String(tix?.rsvp_capacity ?? '').trim()
    const main = choice === 'sell' ? 'Sell' : `RSVP · ${cap || '∞'}`
    return { kind: choice, main, extra: tierText }
  }
  if (n) return { kind: 'tiers', main: tierText, extra: '' }
  return { kind: 'empty', main: '', extra: '' }
}
