import { ticketPillLabel } from './eventTime.js'
import { cleanTiers } from './tiers.js'
import { classifyTicketHref } from './ticketLink.js'
import { rsvpOffered, reservePath, perkText } from './rsvp.js'
import { pillFaces } from './dealPill.js'
import { ticketLinkWithCode } from './ticketLinkCode.js'

// What the Tickets pill should do for an event (the caller still hides it on past events).
// Tiers are what the flyer printed or the owner typed (cleanTiers). A sheet is only for 2+ tiers without in-app reservations;
// 0 or 1 tier just shows the cheapest printed price and goes to the link, if any.
export function ticketAction(ev, siteOrigin = '') {
  const label = ticketPillLabel(ev)
  const tiers = cleanTiers(ev?.ticket_pricing_tiers)
  // High Energy code (creator-entered): Eventbrite links get discount=CODE; other outside links stay as typed and the code becomes a chip.
  const coded = ticketLinkWithCode(classifyTicketHref(ev?.ticket_url, siteOrigin), ev?.ticket_link_code, ev?.ticket_url)
  const link = coded.link
  const codeChip = coded.codeChip
  const hasLink = link.kind !== 'none'
  // Free reservations: only when RSVP is on for the event and there is no ticket link. Same pill.
  const rsvp = rsvpOffered(ev, siteOrigin)
  const show = !!(label || tiers.length || hasLink || rsvp)
  // In-app reservations open the reserve sheet straight away; it has its own tier picker (name · price, fine print).
  let mode = 'noop'
  if (rsvp) mode = 'rsvp'
  else if (tiers.length >= 2) mode = 'sheet'
  else if (hasLink) mode = 'link'
  // The words on the pill (minimal: the deal / printed price only, text alone, no "RSVP ·" / "Tickets ·" prefix, no icon).
  // The in-app RSVP pill: the admin's perk as typed (e.g. "$5 Off"), else the printed flyer price, else '' (ticket icon alone).
  // Any other Tickets pill: the printed flyer price, else '' (a ticket link with no printed price: ticket icon alone). The price is only what the flyer printed
  // (ticketPillLabel: never "Free" for a missing price).
  const perk = perkText(ev?.rsvp_perk)
  const pillText = rsvp ? (perk || label) : label
  // Faces for the attention animation: the flip needs both a printed price and a perk (pillFaces).
  const faces = pillFaces({ rsvp, perk, label })
  return { show, label, mode, codeChip, tiers, link, rsvp, rsvpPath: rsvp ? reservePath(ev.id) : '', pillText, priceFace: faces.price, dealFace: faces.deal, canFlip: faces.canFlip }
}

// Events that sell tickets online on High Energy (Sell tickets switched on) and whose pill opens the in-app ticket sheet.
// Their outer button says "Buy tickets" instead of reading as Reserve; Reserve stays inside the sheet as the quieter second choice.
// Reserve-only events (sell_tickets off) and outside ticket links keep their current labels.
export function sellsOnline(ev, act) {
  return ev?.sell_tickets === true && (act ? act.mode === 'rsvp' : true)
}
