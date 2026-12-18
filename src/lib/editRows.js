// The app-like Edit screen: one row per thing you can edit (icon, short label, a one-line value), each opening a focused sheet.
// Pure (node-tested in editRows.test.mjs); the screen is components/EventEditForm.jsx. Nothing here guesses or fills in a value:
// an empty value is "Not set" / "None listed" / "Off", a tier without a printed price shows no price (never "Free" unless 0 was printed).
import { cleanTiers, priceOf, tierDisplayName, tierZeroIsFree } from './tiers.js'
import { namesFromText } from './myEvents.js'
import { whenSummary, venueSummary, rsvpSummary, statusSummary, titleSummary, namesSummary, NOT_SET } from './formSections.js'

export const ROW_ORDER = ['title', 'when', 'venue', 'promoter', 'lineup', 'tiers', 'link', 'rsvp', 'sell', 'description', 'details', 'status', 'flyers', 'guests']

// which row holds which field (error keys of validateEventForm included)
export const ROW_OF_FIELD = {
  title: 'title',
  event_date: 'when', end_date: 'when', start_time: 'when', end_time: 'when', dates: 'when',
  venue: 'venue', venue_address: 'venue', city: 'venue', state: 'venue',
  entertainers: 'lineup', promoters: 'promoter', promoter: 'promoter', matches: 'lineup',
  tiers: 'tiers', ticket_url: 'link', ticket_link_code: 'link',
  rsvp_enabled: 'rsvp', rsvp_capacity: 'rsvp', rsvp_perk: 'rsvp',
  description: 'description',
  age_restriction: 'details', dress_code: 'details', category: 'details',
  status: 'status', status_reason: 'status',
}

// {field: message} maps -> the Set of row ids that have a problem
export function rowsWithProblems(...maps) {
  const out = new Set()
  for (const m of maps) for (const [k, v] of Object.entries(m || {})) if (v && ROW_OF_FIELD[k]) out.add(ROW_OF_FIELD[k])
  return out
}
export const firstProblemRow = (set) => ROW_ORDER.find(id => set.has(id)) || null

const t = (v) => String(v ?? '').trim()

// 'VIP Table $40 · Door' — the printed label and the printed price; no price printed = no price shown.
export function tierLine(tier) {
  const name = t(tierDisplayName(tier?.name ?? tier?.label))
  const p = priceOf(tier)
  const price = p === null ? '' : p === 0 ? (tierZeroIsFree(tier) ? 'Free' : '') : `$${Number.isInteger(p) ? p : p.toFixed(2)}`
  return [name, price].filter(Boolean).join(' ')
}
export function tiersSummary(form) {
  const list = cleanTiers(form?.tiers)
  if (!list.length) return 'None listed'
  const lines = list.map(tierLine)
  const n = list.length
  return `${n} tier${n === 1 ? '' : 's'} · ${lines.length > 2 ? `${lines.slice(0, 2).join(' · ')} +${lines.length - 2}` : lines.join(' · ')}`
}
export const linkSummary = (form) => { const u = t(form?.ticket_url); return u ? u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '') : NOT_SET }
export const descriptionSummary = (form) => t(form?.description).replace(/\s+/g, ' ') || NOT_SET
export function lineupRowSummary(form) {
  const dj = namesFromText(form?.entertainers), pr = namesFromText(form?.promoters)
  if (!dj.length && !pr.length) return NOT_SET
  return [dj.length ? `${dj.length} on the lineup: ${namesSummary(dj, 2)}` : '', pr.length ? namesSummary(pr, 1) : ''].filter(Boolean).join(' · ')
}
export function rsvpRowSummary(form) {
  if (!form?.rsvp_enabled) return 'Off'
  const out = [rsvpSummary(form).replace(/^On · /, '')]
  if (t(form.rsvp_perk)) out.push(t(form.rsvp_perk))
  return out.join(' · ')
}
export function detailsRowSummary(form) {
  const out = [t(form?.age_restriction), t(form?.dress_code), t(form?.category)].filter(Boolean)
  return out.length ? out.join(' · ') : NOT_SET
}

// the whole overview, in order: [{ id, label, value }] (icons and the admin / extra rows are added by the screen)
export function summaries(form) {
  return {
    title: titleSummary(form), when: whenSummary(form), venue: venueSummary(form), lineup: lineupRowSummary(form), tiers: tiersSummary(form),
    link: linkSummary(form), rsvp: rsvpRowSummary(form), description: descriptionSummary(form), details: detailsRowSummary(form), status: statusSummary(form),
  }
}

// ───────────── how tickets are sold (derived from what is stored; nothing new is saved) ─────────────
// 'sell'   = Sell tickets is on (events.sell_tickets, admin only, saved at once)
// 'link'   = an online ticket link (events.ticket_url)
// 'prices' = just the printed prices / tiers (neither of the above)
// reserve: booking is on here (rsvp_enabled), which is the "Sell or Reserve" mode even without card checkout.
export function ticketMode({ sell = false, ticket_url = '', picked = null, reserve = false } = {}) {
  if (sell) return 'sell'
  if (t(ticket_url) || picked === 'link') return 'link'
  if (picked === 'prices') return 'prices'
  if (picked === 'sell' || reserve) return 'sell'
  return 'prices'
}

// ───────────── the reservation discount: structured chips over the existing free-text rsvp_perk ─────────────
// '$5 off' / '10% off' are built from a number; anything else the owner typed stays as it is ('custom'). Nothing is invented.
export function parsePerk(text) {
  const s = t(text)
  if (!s) return { kind: 'none', amount: '' }
  let m = s.match(/^\$\s?(\d+(?:\.\d{1,2})?)\s+off$/i)
  if (m) return { kind: 'amount', amount: m[1] }
  m = s.match(/^(\d{1,3})\s?%\s+off$/i)
  if (m) return { kind: 'percent', amount: m[1] }
  return { kind: 'custom', amount: '' }
}
export function composePerk(kind, amount) {
  const n = t(amount)
  if (!n || !/^\d+(\.\d{1,2})?$/.test(n)) return ''
  return kind === 'percent' ? `${n}% off` : kind === 'amount' ? `$${n} off` : ''
}

// ───────────── the accordion headers: one line each ─────────────
export function detailsSectionSummary(form) {
  return [whenSummary(form), t(form?.venue)].filter(x => x && x !== NOT_SET).join(' · ') || NOT_SET
}
export function ticketsSectionSummary(form, { mode, sell }) {
  const out = []
  if (mode === 'sell') out.push(sell === false ? 'RSVP' : 'RSVP/Sell')
  else if (mode === 'link') out.push(linkSummary(form))
  const tiers = cleanTiers(form?.tiers)
  if (tiers.length) out.push(`${tiers.length} tier${tiers.length === 1 ? '' : 's'}`)
  if (form?.rsvp_enabled) out.push(t(form.rsvp_perk) || 'Reservations')
  return out.length ? out.join(' · ') : 'None listed'
}
export function entertainmentSummary(form) {
  const dj = namesFromText(form?.entertainers)
  return dj.length ? `${dj.length} · ${namesSummary(dj, 2)}` : NOT_SET
}
export function moreSummary(form) {
  const out = [t(form?.description) ? 'Description' : '', detailsRowSummary(form) !== NOT_SET ? detailsRowSummary(form) : '', form?.status && form.status !== 'active' ? statusSummary(form) : ''].filter(Boolean)
  return out.join(' · ') || 'Nothing added'
}
