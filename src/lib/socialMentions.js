// Instagram / Facebook posts from the site: tag the event's DJs, hosts, promoters and venue by their stored Instagram handles.
// Pure: no React, no Supabase, no network. The handles come from the stored records (people.ig_handle / people.socials,
// venues.socials), loaded by api/social/[action].js and attached to the cards as card.social_handles.
import { normalizeInstagram } from './socialHandles.js'

export const IG_MENTION_MAX = 20   // Instagram allows at most 20 @mentions in a caption
export const IG_USER_TAG_MAX = 20  // and at most 20 user tags on one image

const HANDLE = /^[a-z0-9._]{1,30}$/

export function cleanHandle(h) {
  const s = normalizeInstagram(String(h ?? ''))
  return s && HANDLE.test(s) ? s : ''
}

// Stored handles of one card, in tagging order: DJs / entertainers, then hosts, then promoters, then the venue. Deduped.
export function handlesOfCard(card) {
  const src = card?.social_handles
  const list = Array.isArray(src) ? src : src && typeof src === 'object' ? [...(src.entertainers || []), ...(src.hosts || []), ...(src.promoters || []), ...(src.venue ? [src.venue] : [])] : []
  const out = []
  for (const h of list) { const c = cleanHandle(h?.handle ?? h); if (c && !out.includes(c)) out.push(c) }
  return out
}

// All handles across the cards of a post, deduped, capped.
export function handlesForCards(cards, max = IG_MENTION_MAX) {
  const out = []
  for (const c of Array.isArray(cards) ? cards : []) for (const h of handlesOfCard(c)) if (!out.includes(h)) out.push(h)
  return out.slice(0, max)
}

const mentioned = (text) => new Set([...String(text ?? '').matchAll(/@([A-Za-z0-9._]{1,30})/g)].map(m => m[1].toLowerCase().replace(/\.+$/, '')))

// Append "@a @b" for every stored handle not already mentioned in the caption. Keeps the caption within maxLen by
// dropping handles from the end. An empty caption stays empty. -> { caption, added: [handles] }
export function withMentions(caption, handles, { maxLen = 2200, max = IG_MENTION_MAX } = {}) {
  const text = String(caption ?? '').replace(/\s+$/, '')
  if (!text) return { caption: text, added: [] }
  const have = mentioned(text)
  const room = Math.max(0, max - have.size)
  const todo = []
  for (const h of handles || []) { const c = cleanHandle(h); if (c && !have.has(c) && !todo.includes(c)) todo.push(c) }
  const added = []
  for (const h of todo.slice(0, room)) {
    const next = [...added, h]
    if ((text + '\n\n' + next.map(x => '@' + x).join(' ')).length > maxLen) break
    added.push(h)
  }
  return { caption: added.length ? text + '\n\n' + added.map(x => '@' + x).join(' ') : text, added }
}

// user_tags for a single-image Instagram post: [{ username, x, y }]. Meta wants the username and a position on the image
// (0..1). Tags sit in a row near the bottom edge so they don't cover the flyer. Only handles confirmed as professional
// accounts (taggable) are passed in.
export function userTagsFor(handles, max = IG_USER_TAG_MAX) {
  const list = []
  for (const h of handles || []) { const c = cleanHandle(h); if (c && !list.includes(c)) list.push(c) }
  const use = list.slice(0, max)
  return use.map((username, i) => ({ username, x: Number(((i + 1) / (use.length + 1)).toFixed(3)), y: 0.95 }))
}
