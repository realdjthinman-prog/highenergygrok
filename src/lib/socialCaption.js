// Admin social posting: the caption for a set, built ONLY from the stored flyer fields of each event card
// (public.he_social_cards). Pure: no React, no Supabase, no network. Used by api/social/[action].js (post, tick, caption)
// and available to the admin UI for a live preview.
// Rules (user, 2026-12-05): the post mimics the flyer exactly; the only inference allowed is the year. No hook, vibe,
// call to action, "link in bio", genre tag, invented price, invented tier label, or "Free" unless the flyer printed it.
// Hashtags are off unless the set turns them on, and then come only from printed venue and lineup names.
import { eventTitle } from './text.js'
import { formatDateRange, formatTimeRange } from './eventTime.js'
import { cleanTiers, priceOf } from './tiers.js'
import { isPlaceholderName } from './lineup.js'

export const DEFAULT_SITE_ORIGIN = 'https://highenergygrok.vercel.app'
export const IG_CAPTION_MAX = 2200
export const MAX_HASHTAGS = 30

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
// The old app saved a made-up "General Admission / $0 / 100" tier when the flyer printed none. Never show it.
const isLegacyDefaultTier = (t) => /^general admission$/i.test(t.name) && (t.price === 0 || t.price === null)

const money = (p) => `$${Number.isInteger(p) ? p : p.toFixed(2)}`

// One structured tier as text. The label is copied as stored. A numeric price is shown only when it is > 0 (a printed
// amount). Never append "Free", "(Free)", or any other derived word — a 0 or null is not a printed price.
export function tierText(t) {
  const name = clean(t?.name ?? t?.label)
  const p = priceOf(t)
  const price = p !== null && p > 0 ? money(p) : ''
  return [name, price].filter(Boolean).join(' ')
}

// Prefer ticket_price_raw: that is the flyer text copied character-for-character (e.g. "FREE BEFORE 10PM").
// Fall back to structured tiers only when no raw text was stored.
export function ticketLine(card) {
  const raw = clean(card?.ticket_price_raw)
  if (raw) return raw
  const parts = cleanTiers(card?.ticket_pricing_tiers)
    .filter(t => !isLegacyDefaultTier(t))
    .map(t => tierText(t))
    .filter(Boolean)
  return [...new Set(parts)].join(' · ')
}

const names = (list) => (Array.isArray(list) ? list : []).map(p => clean(p?.name ?? p)).filter(n => n && !isPlaceholderName(n))

export function lineupLine(card) {
  const seen = new Set()
  const all = [...names(card?.entertainers), ...names(card?.promoters)].filter(n => {
    const k = n.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true
  })
  return all.length ? `With ${all.join(', ')}` : ''
}

export function eventBlock(card, { origin = DEFAULT_SITE_ORIGIN, now = new Date() } = {}) {
  const when = [formatDateRange(card, now), formatTimeRange(card?.start_time, card?.end_time)].filter(Boolean).join(' at ')
  const where = [clean(card?.venue), clean(card?.city)].filter(Boolean)
  // Do not repeat the city when the venue text already ends with it ("Club Alpha, Detroit").
  if (where.length === 2 && where[0].toLowerCase().endsWith(where[1].toLowerCase())) where.pop()
  const lines = [
    eventTitle(card),
    when,
    where.join(', '),
    lineupLine(card),
    ticketLine(card),
    card?.id ? `${String(origin).replace(/\/+$/, '')}/e/${encodeURIComponent(card.id)}` : '',
  ]
  return lines.filter(Boolean).join('\n')
}

export function hashtagsFor(cards) {
  const seen = new Set(); const out = []
  for (const c of Array.isArray(cards) ? cards : []) {
    for (const n of [clean(c?.venue), ...names(c?.entertainers), ...names(c?.promoters)]) {
      const tag = n.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')
      if (!tag || /^\d+$/.test(tag)) continue
      const k = tag.toLowerCase(); if (seen.has(k)) continue
      seen.add(k); out.push(`#${tag}`)
      if (out.length >= MAX_HASHTAGS) return out
    }
  }
  return out
}

// cards: he_social_cards rows in set order. Returns the caption text (no trailing whitespace).
export function buildCaption(cards, { includeHashtags = false, origin = DEFAULT_SITE_ORIGIN, now = new Date() } = {}) {
  const blocks = (Array.isArray(cards) ? cards : []).map(c => eventBlock(c, { origin, now })).filter(Boolean)
  const tags = includeHashtags ? hashtagsFor(cards) : []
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
