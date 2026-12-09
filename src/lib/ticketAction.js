import { ticketPillLabel } from './eventTime.js'
import { cleanTiers } from './tiers.js'
import { classifyTicketHref } from './ticketLink.js'
import { rsvpOffered, reservePath } from './rsvp.js'

// What the Tickets pill should do for an event (the caller still hides it on past events).
// Tiers are only what the flyer printed (cleanTiers). A sheet is only for 2+ printed tiers;
// 0 or 1 tier just shows the cheapest printed price and goes to the link, if any.
export function ticketAction(ev, siteOrigin = '') {
  const label = ticketPillLabel(ev)
  const tiers = cleanTiers(ev?.ticket_pricing_tiers)
  const link = classifyTicketHref(ev?.ticket_url, siteOrigin)
  const hasLink = link.kind !== 'none'
  // Free reservations: only when RSVP is on for the event and there is no ticket link. Same pill, no price shown, never "Free".
  const rsvp = rsvpOffered(ev, siteOrigin)
  const show = !!(label || tiers.length || hasLink || rsvp)
  let mode = 'noop'
  if (tiers.length >= 2) mode = 'sheet'
  else if (hasLink) mode = 'link'
  else if (rsvp) mode = 'rsvp'
  return { show, label: mode === 'rsvp' ? '' : label, mode, tiers, link, rsvp, rsvpPath: rsvp ? reservePath(ev.id) : '' }
}
