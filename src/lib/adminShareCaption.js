// Local fallback for POST /api/social/caption (contract §0 / §5), used only until that endpoint is deployed.
// Matches src/lib/socialCaption.js on feat/admin-social-posting: flyer fields only, ticket_price_raw verbatim,
// never an appended "(Free)", never an invented Free. When socialCaption.js lands on main, the API module can
// import it for an instant preview; until then the screen calls the endpoint and falls back here.
import { eventTitle } from './text.js'
import { formatDay, formatTimeRange } from './eventTime.js'
import { cleanTiers, priceOf } from './tiers.js'
import { isPlaceholderName } from './lineup.js'

export const DEFAULT_SITE_ORIGIN = 'https://highenergygrok.vercel.app'
export const IG_CAPTION_MAX = 2200
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const isLegacyDefaultTier = (t) => /^general admission$/i.test(t.name) && (t.price === 0 || t.price === null)
const money = (p) => `$${Number.isInteger(p) ? p : p.toFixed(2)}`

// Label as stored, plus a $ price only when the stored price is > 0. Never append "Free" or "(Free)".
export function tierText(t) {
  const name = clean(t?.name ?? t?.label)
  const p = priceOf(t)
  const price = p !== null && p > 0 ? money(p) : ''
  return [name, price].filter(Boolean).join(' ')
}

// Prefer ticket_price_raw (exact flyer wording, e.g. "FREE BEFORE 10PM"). Else structured tiers.
export function printedTicketLine(card) {
  const raw = clean(card?.ticket_price_raw)
  if (raw) return raw
  const parts = cleanTiers(card?.ticket_pricing_tiers).filter(t => !isLegacyDefaultTier(t)).map(tierText).filter(Boolean)
  return [...new Set(parts)].join(' · ')
}

const namesOf = (list) => (Array.isArray(list) ? list : []).map(p => clean(p?.name ?? p)).filter(n => n && !isPlaceholderName(n))

export function eventCaptionLines(card, { origin = DEFAULT_SITE_ORIGIN, now = new Date() } = {}) {
  const when = [formatDay(card?.event_date, now), formatTimeRange(card?.start_time, card?.end_time)].filter(Boolean).join(' at ')
  const where = [clean(card?.venue), clean(card?.city)].filter(Boolean)
  if (where.length === 2 && where[0].toLowerCase().endsWith(where[1].toLowerCase())) where.pop()
  const seen = new Set()
  const lineup = [...namesOf(card?.entertainers), ...namesOf(card?.promoters)].filter(n => { const k = n.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true })
  const link = card?.id ? `${String(origin).replace(/\/+$/, '')}/e/${encodeURIComponent(card.id)}` : ''
  return [eventTitle(card), when, where.join(', '), lineup.length ? `With ${lineup.join(', ')}` : '', printedTicketLine(card), link].filter(Boolean)
}

export const hashtagOf = (name) => {
  const t = clean(name).normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')
  return t && !/^\d+$/.test(t) ? `#${t}` : ''
}

export function buildCaption(cards, { includeHashtags = false, origin = DEFAULT_SITE_ORIGIN, now } = {}) {
  const blocks = (cards || []).map(c => eventCaptionLines(c, { origin, now }).join('\n')).filter(Boolean)
  const tags = includeHashtags ? [...new Set((cards || []).flatMap(c => [c?.venue, ...(c?.entertainers || []).map(p => p?.name), ...(c?.promoters || []).map(p => p?.name)]).map(hashtagOf).filter(Boolean))] : []
  return [...blocks, ...(tags.length ? [tags.join(' ')] : [])].join('\n\n').trim()
}
