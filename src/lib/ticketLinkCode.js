import { classifyTicketHref } from './ticketLink.js'

// "High Energy code": an optional discount code the creator types in the Edit event screen, under the outside ticket link.
// Creator-entered only, never read from the flyer.
//   Eventbrite links (host eventbrite.*): the Tickets button opens the link with discount=CODE added.
//   Other outside links (e.g. Posh, whose own promo link already applies the code): the link opens unchanged and the code is shown as a
//   small copyable chip next to Tickets.
//   No code: exactly as before.
export const TICKET_LINK_CODE_MAX = 40
const CODE_RE = /^[A-Za-z0-9_-]+$/

// Trimmed code, or '' when there is none.
export const cleanTicketLinkCode = (v) => String(v ?? '').trim()

// -> '' when fine (empty is fine: the field is optional), else a short message.
export function ticketLinkCodeProblem(v) {
  const s = cleanTicketLinkCode(v)
  if (!s) return ''
  if (s.length > TICKET_LINK_CODE_MAX) return `The code can be up to ${TICKET_LINK_CODE_MAX} characters`
  if (!CODE_RE.test(s)) return 'Use only letters, numbers, - or _'
  return ''
}

// eventbrite.com, www.eventbrite.com, eventbrite.co.uk, www.eventbrite.ca ... not evb.gg, not eventbrite.example.com
export function isEventbriteHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '')
  return /(^|\.)eventbrite\.[a-z]{2,}(\.[a-z]{2})?$/.test(h)
}

// An outside ticket link (as classifyTicketHref returns it, absolute https) with discount=CODE set. Existing params and #hash are kept;
// an existing discount param is replaced. -> the href unchanged when it can't be parsed.
export function withEventbriteDiscount(href, code) {
  const c = cleanTicketLinkCode(code)
  if (!c) return href
  try {
    const u = new URL(href)
    u.searchParams.set('discount', c)
    return u.href
  } catch { return href }
}

// What the Tickets button / sheet should open and whether to show the code chip, for a classified link ({ kind, href, path }).
// -> { link, codeChip } ; codeChip = the code to show as a copyable chip ('' = none).
export function ticketLinkWithCode(link, rawCode, rawTicketUrl) {
  const code = cleanTicketLinkCode(rawCode)
  if (!code || ticketLinkCodeProblem(code) || !link || link.kind !== 'external' || !link.href) return { link, codeChip: '' }
  let host = ''
  try { host = new URL(link.href).hostname } catch { host = '' }
  if (!isEventbriteHost(host)) return { link, codeChip: code }
  // Apply the discount to the link as typed, so nothing else in it is rewritten (classifyTicketHref adds a trailing "/" to bare domains).
  const typed = String(rawTicketUrl ?? '').trim()
  const base = /^https?:\/\//i.test(typed) ? typed : link.href
  return { link: { ...link, href: withEventbriteDiscount(base, code) }, codeChip: '' }
}
