// Local fallback for POST /api/social/caption (contract §0 / §5), used only when that endpoint cannot be reached.
// Same builder and same style as the server: src/lib/socialCaption.js (emojis and flair since 2026-12-18; flyer details
// only, ticket_price_raw verbatim, never an invented Free; "Free w/RSVP" when the event's own text says entry is free with RSVP).
export {
  DEFAULT_SITE_ORIGIN, IG_CAPTION_MAX, buildCaption, ticketLine as printedTicketLine, tierText,
} from './socialCaption.js'

export const hashtagOf = (name) => {
  const t = String(name ?? '').replace(/\s+/g, ' ').trim().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')
  return t && !/^\d+$/.test(t) ? `#${t}` : ''
}
