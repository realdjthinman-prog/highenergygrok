import { ticketPillLabel } from './eventTime.js'
import { cleanTiers } from './tiers.js'
import { classifyTicketHref } from './ticketLink.js'

// What the Tickets pill should do for an event (the caller still hides it on past events).
// Tiers are only what the flyer printed (cleanTiers). A single unlabeled price with no link is a no-op.
export function ticketAction(ev, siteOrigin = '') {
  const label = ticketPillLabel(ev)
  const tiers = cleanTiers(ev?.ticket_pricing_tiers)
  const link = classifyTicketHref(ev?.ticket_url, siteOrigin)
  const hasLink = link.kind !== 'none'
  const show = !!(label || tiers.length || hasLink)
  let mode = 'noop'
  if (tiers.length >= 2 || (tiers.length === 1 && hasLink) || (tiers.length === 1 && tiers[0].name)) mode = 'sheet'
  else if (hasLink) mode = 'link'
  return { show, label, mode, tiers, link }
}
