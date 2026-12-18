// Admin social posting: the caption for a set, built ONLY from the stored flyer fields of each event card
// (public.he_social_cards). Pure: no React, no Supabase, no network. Used by api/social/[action].js (post, tick, caption)
// and available to the admin UI for a live preview.
// Accuracy rules (user, 2026-12-05, still in force): every detail comes from the stored event; the only inference allowed is
// the year. No invented price, tier label, time, performer or offer, and "Free" only when the event's own text says it is free.
// Style (user, 2026-12-18, replaces the earlier "no emojis, no hook, no call to action" rule): captions use emojis and flair.
// The flair is decoration and generic invitations only ("See you there!", "Details 👇"); it never adds a fact.
// Hashtags are off unless the set turns them on (include_hashtags); when on, a modest set grounded in the occasion, city,
// venue and lineup, never more than Instagram's 30.
import { eventTitle, calmTitle } from './text.js'
import { formatDateRange, formatTimeRange } from './eventTime.js'
import { cleanTiers, priceOf, isAppRsvpTierName, freeWithRsvp, textSaysFreeEntry, flyerSaysFree, FREE_WITH_RSVP_LABEL } from './tiers.js'
import { isPlaceholderName } from './lineup.js'
import { packageOf } from './partyPackage.js'

export const DEFAULT_SITE_ORIGIN = 'https://highenergy.app'
export const IG_CAPTION_MAX = 2200
export const MAX_HASHTAGS = 30

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
// The old app saved a made-up "General Admission / $0 / 100" tier when the flyer printed none. Never show it.
const isLegacyDefaultTier = (t) => /^general admission$/i.test(t.name) && (t.price === 0 || t.price === null)

const money = (p) => `$${Number.isInteger(p) ? p : p.toFixed(2)}`

// The occasion, read from the event's own title / description (and stored occasions when the card carries them).
// Only picks decoration (emojis, a generic invitation, hashtags); never printed as a fact.
export function occasionOf(card) {
  const occ = Array.isArray(card?.occasions) ? card.occasions.join(' ') : ''
  const text = [card?.title, card?.description, card?.special_details, occ].map(clean).join(' ')
  if (/\bnew\s*year'?s?\b|\bnye\b|new-years?-eve/i.test(text)) return 'nye'
  if (/\bchristmas\b|\bx-?mas\b|\bholiday\b/i.test(text)) return 'christmas'
  if (/\bbirthday\b|\bb-?day\b/i.test(text)) return 'birthday'
  if (/\bhalloween\b|\bcostume\b/i.test(text)) return 'halloween'
  if (/\bvalentine/i.test(text)) return 'valentine'
  return ''
}

const OCCASION_EMOJI = { nye: '🥂✨', christmas: '🎄✨', birthday: '🎂✨', halloween: '🎃✨', valentine: '💘✨', '': '✨' }
// Generic invitations: no date, price, performer or offer is claimed.
const OCCASION_CTA = {
  nye: 'Ring in the new year with us! 🎆',
  christmas: 'Celebrate the season with us! 🎄',
  birthday: 'Come celebrate! 🎉',
  halloween: 'Come dressed to impress! 👻',
  valentine: 'Come celebrate! 💘',
  '': 'See you there! 🎉',
}
const OCCASION_TAGS = { nye: ['#NewYearsEve', '#NYE'], christmas: ['#Christmas'], birthday: ['#Birthday'], halloween: ['#Halloween'], valentine: ['#ValentinesDay'] }

// One structured tier as text. The label is copied as stored. A numeric price is shown only when it is > 0 (a printed
// amount). Never append "Free" to a label that does not say it.
// The app's own $0 RSVP tier ("RSVP", or the older "Free RSVP"): "Free w/RSVP" when the event's own text says entry is free
// with RSVP, "Free" when its text says entry is free, otherwise plain "RSVP" (a reservation is not free entry).
function tierEntry(t, card) {
  const stored = clean(t?.name ?? t?.label)
  const p = priceOf(t)
  if (p === 0 && isAppRsvpTierName(stored)) {
    if (freeWithRsvp(card)) return { text: FREE_WITH_RSVP_LABEL, entry: true }
    if (textSaysFreeEntry(card?.description) || flyerSaysFree(card?.ticket_price_raw)) return { text: 'Free', entry: true }
    return { text: 'RSVP', entry: true }
  }
  const price = p !== null && p > 0 ? money(p) : ''
  // The tier's stored notes (e.g. VIP "6 tix + table + no min spend") are part of the printed offer: keep them as stored.
  const notes = clean(t?.notes)
  const head = [stored, price].filter(Boolean).join(' ')
  return { text: head && notes ? `${head} · ${notes}` : head, entry: !packageOf(t) }
}

export function tierText(t, card = null) {
  return tierEntry(t, card).text
}

// Prefer ticket_price_raw: that is the flyer text copied character-for-character (e.g. "FREE BEFORE 10PM").
// Fall back to structured tiers only when no raw text was stored.
// -> { entry: [..entry prices..], packages: [..party packages, which are not an entry price..] }
export function ticketParts(card) {
  const raw = clean(card?.ticket_price_raw)
  if (raw) return { entry: [raw], packages: [] }
  const entry = [], packages = []
  for (const t of cleanTiers(card?.ticket_pricing_tiers).filter(t => !isLegacyDefaultTier(t))) {
    const e = tierEntry(t, card)
    if (!e.text) continue
    const list = e.entry ? entry : packages
    if (!list.includes(e.text)) list.push(e.text)
  }
  return { entry, packages }
}

export function ticketLine(card) {
  const { entry, packages } = ticketParts(card)
  return [...entry, ...packages].join(' · ')
}

const names = (list) => (Array.isArray(list) ? list : []).map(p => clean(p?.name ?? p)).filter(n => n && !isPlaceholderName(n))

export function lineupNames(card) {
  const seen = new Set()
  return names(card?.entertainers).filter(n => { const k = n.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true })
}
export function promoterNames(card) {
  const lineup = new Set(lineupNames(card).map(n => n.toLowerCase()))
  const seen = new Set()
  return names(card?.promoters).filter(n => {
    const k = n.toLowerCase(); if (seen.has(k) || lineup.has(k)) return false; seen.add(k); return true
  })
}

export function lineupLine(card) {
  const seen = new Set()
  const all = [...names(card?.entertainers), ...names(card?.promoters)].filter(n => {
    const k = n.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true
  })
  return all.length ? `With ${all.join(', ')}` : ''
}

const joinNames = (list) => list.length <= 1 ? (list[0] || '') : `${list.slice(0, -1).join(', ')} & ${list[list.length - 1]}`

// "Thu, Dec 31" -> "Thursday, Dec 31" (same stored date, full weekday).
const LONG_DAYS = { Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' }
const longDays = (s) => s.replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\b/g, d => LONG_DAYS[d])

function whenText(card, now) {
  return [formatDateRange(card, now), formatTimeRange(card?.start_time, card?.end_time)].filter(Boolean).join(' at ')
}

function placeText(card) {
  const where = [calmTitle(clean(card?.venue)), clean(card?.city)].filter(Boolean)
  // Do not repeat the city when the venue text already ends with it ("Club Alpha, Detroit").
  if (where.length === 2 && where[0].toLowerCase().endsWith(where[1].toLowerCase())) where.pop()
  return where.join(', ')
}

// The stored description / special details, split into their printed parts ("A | B" -> two lines), casing calmed.
function detailLines(card) {
  const title = clean(eventTitle(card)).toLowerCase()
  const seen = new Set()
  return [card?.description, card?.special_details]
    .flatMap(s => String(s ?? '').split(/\r?\n|\s\|\s|\s•\s/))
    .map(s => clean(s).replace(/\.$/, '')).filter(Boolean)
    .filter(s => { const k = s.toLowerCase(); if (k === title || k.startsWith(title + ' ') || seen.has(k)) return false; seen.add(k); return true })
    .map(s => calmTitle(s))
}
const DETAIL_EMOJI = [[/\bchampagne\b/i, '🍾'], [/\bfood\b|\bbuffet\b/i, '🍽️'], [/\bhookah\b/i, '💨']]
const detailEmoji = (s) => (DETAIL_EMOJI.find(([re]) => re.test(s)) || [null, '✨'])[1]

const linkOf = (card, origin) => card?.id ? `${String(origin).replace(/\/+$/, '')}/e/${encodeURIComponent(card.id)}` : ''

function priceLines(card, { compact = false } = {}) {
  const { entry, packages } = ticketParts(card)
  if (compact) {
    const all = [...entry, ...packages]
    return all.length ? [`🎟️ ${all.join(' · ')}`] : []
  }
  return [
    ...entry.map(t => `${/^free\b/i.test(t) ? '🎉' : /\bvip\b/i.test(t) ? '💎' : '🎟️'} ${t}`),
    ...packages.map(t => `🎁 ${t}`),
  ]
}

// One event, full flair.
export function eventBlock(card, { origin = DEFAULT_SITE_ORIGIN, now = new Date() } = {}) {
  const occ = occasionOf(card)
  const e = OCCASION_EMOJI[occ]
  const title = eventTitle(card)
  const when = whenText(card, now)
  const place = placeText(card)
  const address = clean(card?.venue_address)
  const lineup = lineupNames(card)
  const promoters = promoterNames(card)
  const prices = priceLines(card)
  const details = detailLines(card)
  const body = [
    ...(when ? [`📅 ${longDays(when)}`] : []),
    ...(place ? [`📍 ${place}`] : []),
    ...(address && !place.toLowerCase().includes(address.toLowerCase()) ? [address] : []),
  ]
  const people = [
    ...(lineup.length ? [`🎧 Music by ${joinNames(lineup)}`] : []),
    ...(promoters.length ? [`🎤 Presented by ${joinNames(promoters)}`] : []),
  ]
  const link = linkOf(card, origin)
  const hasPaid = ticketParts(card).entry.some(l => /\$\d/.test(l))
  const tail = [
    OCCASION_CTA[occ],
    link ? (hasPaid ? '🎟️ Tickets & details 👇' : 'Details 👇') : '',
    link,
  ].filter(Boolean)
  const sections = [
    title ? `${e} ${title} ${e}` : '',
    details.map(d => `${detailEmoji(d)} ${d}`).join('\n'),
    body.join('\n'),
    people.join('\n'),
    prices.join('\n'),
    tail.join('\n'),
  ].filter(Boolean)
  return sections.join('\n\n')
}

// One event inside a multi-event (carousel) caption: compact, a little flair, no per-event invitation.
export function compactBlock(card, { origin = DEFAULT_SITE_ORIGIN, now = new Date() } = {}) {
  const e = OCCASION_EMOJI[occasionOf(card)]
  const when = whenText(card, now)
  const place = placeText(card)
  const lineup = lineupNames(card)
  const promoters = promoterNames(card)
  const link = linkOf(card, origin)
  return [
    `${e} ${eventTitle(card)}`,
    when ? `📅 ${when}` : '',
    place ? `📍 ${place}` : '',
    lineup.length ? `🎧 ${joinNames(lineup)}` : '',
    promoters.length ? `🎤 ${joinNames(promoters)}` : '',
    ...priceLines(card, { compact: true }),
    link ? `🔗 ${link}` : '',
  ].filter(Boolean).join('\n')
}

const tagOf = (n) => {
  const tag = clean(n).normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')
  return tag && !/^\d+$/.test(tag) ? `#${tag}` : ''
}

// Modest, grounded hashtags: occasion, city nightlife, then each event's venue and lineup names. At most 30, and at most
// 8 for a single event so the caption stays tidy.
export function hashtagsFor(cards) {
  const list = Array.isArray(cards) ? cards : []
  const seen = new Set(); const out = []
  const add = (t) => { if (!t) return; const k = t.toLowerCase(); if (seen.has(k)) return; seen.add(k); out.push(t) }
  for (const c of list) for (const t of OCCASION_TAGS[occasionOf(c)] || []) add(t)
  for (const c of list) { const city = clean(c?.city); if (city) add(tagOf(`${city} Nightlife`)) }
  for (const c of list) {
    add(tagOf(calmTitle(clean(c?.venue))))
    for (const n of [...lineupNames(c), ...promoterNames(c)]) add(tagOf(calmTitle(n)))
  }
  return out.slice(0, list.length > 1 ? MAX_HASHTAGS : Math.min(8, MAX_HASHTAGS))
}

// cards: he_social_cards rows in set order. Returns the caption text (no trailing whitespace).
export function buildCaption(cards, { includeHashtags = false, origin = DEFAULT_SITE_ORIGIN, now = new Date() } = {}) {
  const list = (Array.isArray(cards) ? cards : []).filter(Boolean)
  const many = list.length > 1
  const blocks = list.map(c => (many ? compactBlock : eventBlock)(c, { origin, now })).filter(Boolean)
  if (many && blocks.length) blocks.push('See you there! 🎉')
  const tags = includeHashtags ? hashtagsFor(list) : []
  return [...blocks, ...(tags.length ? [tags.join(' ')] : [])].join('\n\n').trim()
}

// The caption actually posted: the admin's override when present, else the auto caption.
export function captionForSet(set, cards, opts = {}) {
  const override = typeof set?.caption === 'string' ? set.caption.trim() : ''
  return override || buildCaption(cards, { ...opts, includeHashtags: !!set?.include_hashtags })
}

export function captionProblem(text, platform) {
  if (platform === 'instagram' && String(text).length > IG_CAPTION_MAX) return `validation: the Instagram caption is ${String(text).length} characters (limit ${IG_CAPTION_MAX}); shorten it or post fewer events`
  return null
}
