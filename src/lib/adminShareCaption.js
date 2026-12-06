// Mock of the backend caption builder (social_build_caption, contract §5). Used only until the RPC is deployed.
// Built ONLY from stored flyer fields: no hook, no call to action, no "link in bio", never an invented "Free".
// Per event, empty lines omitted: title / date + time / venue, city / "With" lineup / printed ticket line / link.
import { formatDay, formatTimeRange } from './eventTime.js'
import { cleanTiers, formatTier, tierPriceText } from './tiers.js'
import { minPriceLabel } from './eventTime.js'

// Printed ticket line: printed tiers as printed (label + price, or just the price), else the printed minimum price.
export function printedTicketLine(card) {
  const tiers = cleanTiers(card?.ticket_pricing_tiers).filter(t => t.price !== null || t.name)
  if (tiers.length) {
    // a label that already prints its price ("FREE BEFORE 10PM", "$10 AFTER") is shown as printed, without a repeat
    const said = (t) => { const name = String(t.name || ''); const p = tierPriceText(t); return name && (p === 'Free' ? /\bfree\b/i.test(name) : name.includes(p)) }
    const shown = tiers.filter(t => t.price !== null).map(t => (said(t) ? t.name : formatTier(t)))
    if (shown.length) return shown.join(' · ')
  }
  return minPriceLabel(card || {})
}

export function eventCaptionLines(card, { origin, now = new Date() } = {}) {
  const when = [formatDay(card?.event_date, now), formatTimeRange(card?.start_time, card?.end_time)].filter(Boolean).join(' at ')
  const where = [card?.venue, card?.city].filter(Boolean).join(', ')
  const names = [...(card?.entertainers || []), ...(card?.promoters || [])].map(p => p?.name).filter(Boolean)
  const lineup = names.length ? `With ${[...new Set(names)].join(', ')}` : ''
  const link = origin && card?.id ? `${origin}/e/${card.id}` : ''
  return [card?.title, when, where, lineup, printedTicketLine(card), link].map(s => String(s || '').trim()).filter(Boolean)
}

export const hashtagOf = (name) => {
  const t = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '')
  return t ? `#${t}` : ''
}

export function buildCaption(cards, { includeHashtags = false, origin, now } = {}) {
  const blocks = (cards || []).map(c => eventCaptionLines(c, { origin, now }).join('\n')).filter(Boolean)
  let text = blocks.join('\n\n')
  if (includeHashtags) {
    const tags = [...new Set((cards || []).flatMap(c => [c?.venue, ...(c?.entertainers || []).map(p => p.name), ...(c?.promoters || []).map(p => p.name)]).map(hashtagOf).filter(Boolean))]
    if (tags.length) text += `\n\n${tags.join(' ')}`
  }
  return text
}
