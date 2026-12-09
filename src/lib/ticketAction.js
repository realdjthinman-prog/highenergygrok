import { ticketPillLabel } from './eventTime.js'
import { cleanTiers } from './tiers.js'
import { classifyTicketHref } from './ticketLink.js'
import { rsvpOffered, reservePath, perkText } from './rsvp.js'
import { pillFaces } from './dealPill.js'

// What the Tickets pill should do for an event (the caller still hides it on past events).
// Tiers are only what the flyer printed (cleanTiers). A sheet is only for 2+ printed tiers;
// 0 or 1 tier just shows the cheapest printed price and goes to the link, if any.
export function ticketAction(ev, siteOrigin = '') {
  const label = ticketPillLabel(ev)
  const tiers = cleanTiers(ev?.ticket_pricing_tiers)
  const link = classifyTicketHref(ev?.ticket_url, siteOrigin)
  const hasLink = link.kind !== 'none'
  // Free reservations: only when RSVP is on for the event and there is no ticket link. Same pill.
  const rsvp = rsvpOffered(ev, siteOrigin)
  const show = !!(label || tiers.length || hasLink || rsvp)
  let mode = 'noop'
  if (tiers.length >= 2) mode = 'sheet'
  else if (hasLink) mode = 'link'
  else if (rsvp) mode = 'rsvp'
  // The words on the pill (minimal: the deal / printed price only, text alone, no "RSVP ·" / "Tickets ·" prefix, no icon).
  // The in-app RSVP pill: the admin's perk as typed (e.g. "$5 Off"), else the printed flyer price, else '' (ticket icon alone).
  // Any other Tickets pill: the printed flyer price, else '' (a ticket link with no printed price: ticket icon alone). The price is only what the flyer printed
  // (ticketPillLabel: never "Free" for a missing price).
  const perk = perkText(ev?.rsvp_perk)
  const pillText = rsvp ? (perk || label) : label
  // Faces for the attention animation: the flip needs both a printed price and a perk (pillFaces).
  const faces = pillFaces({ rsvp, perk, label })
  return { show, label, mode, tiers, link, rsvp, rsvpPath: rsvp ? reservePath(ev.id) : '', pillText, priceFace: faces.price, dealFace: faces.deal, canFlip: faces.canFlip }
}
