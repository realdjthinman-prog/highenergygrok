// Social accounts stored on DJ / promoter (public.people) and venue (public.venues) records, and the site pages those
// records have. Pure: no React, no Supabase.
//   people : ig_handle (lowercase, no @) and socials jsonb ({"instagram": "...", optionally "facebook" / "tiktok"})
//            socials.instagram_members: ["member1", "member2"] lists every Instagram account of a crew, in tagging order
//   venues : socials jsonb ({"instagram": "..."})
import { normalizeInstagram, normalizeFacebook, normalizeTikTok, socialUrl } from './socialHandles.js'
import { djPath, promoterPath, venuePath } from './pageUrls.js'
import { isPlaceholderName } from './lineup.js'

const clean = (s) => String(s ?? '').trim()

// -> { instagram, facebook, tiktok } with only the handles that are stored and valid.
export function personSocials(person) {
  const s = person?.socials && typeof person.socials === 'object' ? person.socials : {}
  const out = {}
  const ig = normalizeInstagram(person?.ig_handle || '') || normalizeInstagram(s.instagram || '')
  if (ig) out.instagram = ig
  const fb = normalizeFacebook(s.facebook || '')
  if (fb) out.facebook = fb
  const tt = normalizeTikTok(s.tiktok || '')
  if (tt) out.tiktok = tt
  return out
}

// All Instagram accounts to tag for one person: their own account (if any), then the crew's members, deduped.
export function personInstagramHandles(person) {
  const s = person?.socials && typeof person.socials === 'object' ? person.socials : {}
  const members = Array.isArray(s.instagram_members) ? s.instagram_members.filter(h => typeof h === 'string') : []
  const out = []
  for (const h of [personSocials(person).instagram, ...members]) {
    const ig = normalizeInstagram(h || '')
    if (ig && !out.includes(ig)) out.push(ig)
  }
  return out
}

export function venueSocials(venue) {
  const s = venue?.socials && typeof venue.socials === 'object' ? venue.socials : {}
  const out = {}
  const ig = normalizeInstagram(s.instagram || venue?.instagram || '')
  if (ig) out.instagram = ig
  const fb = normalizeFacebook(s.facebook || '')
  if (fb) out.facebook = fb
  const tt = normalizeTikTok(s.tiktok || '')
  if (tt) out.tiktok = tt
  return out
}

// { instagram, facebook, tiktok } -> [{ key, label, handle, url }] in that order.
const LABELS = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' }
export function socialLinkList(socials) {
  return ['instagram', 'facebook', 'tiktok'].filter(k => socials?.[k]).map(k => ({ key: k, label: LABELS[k], handle: socials[k], url: socialUrl(k, socials[k]) }))
}

// Same rule as lib/landing.js isJunkName (not imported from there: landing.js imports this file).
const JUNK = /^(unnamed\b|sample\b|guest\b|guess\b|various\b|live dj$|tba$|tbd$|dj$|mc$|eventbrite$|hennessy$|d'?usse$|island jon vodka$|el dorado( demerara rum)?$|2food$|general$|british$|chef$|sam$|kai$|tight$|june$|ivy$|diamond$|legend$|upside$|313$)/i
const isJunkName = (n) => { const t = String(n ?? '').trim(); return !t || t.length < 2 || isPlaceholderName(t) || JUNK.test(t) }
const personKey = (n) => clean(n).toLowerCase().replace(/[^a-z0-9]+/g, '')

const STREET = /^\d+\s+\S.*\b(st|street|ave|avenue|rd|road|blvd|drive|dr|ln|lane|way|pkwy|hwy|fwy)\b\.?$/i

// Site page for a person on an event: promoters -> /promoter/<slug>, entertainers / hosts -> /dj/<slug>. '' when the name
// would never get a page (placeholders, generic words).
export function personPagePath(name, role = 'entertainer') {
  const n = clean(name)
  if (!n || isJunkName(n)) return ''
  return role === 'promoter' ? promoterPath(n) : djPath(n)
}

export function venuePagePath(name) {
  const n = clean(name)
  if (!n || isJunkName(n) || STREET.test(n)) return ''
  return venuePath(n)
}

const nameKey = (n) => clean(n).toLowerCase().replace(/[^a-z0-9]+/g, '')

// The stored socials for one promoter in the byline: organizer_people carries them (matched by id or name).
export function promoterSocialsOf(ev, name) {
  const list = Array.isArray(ev?.organizer_people) ? ev.organizer_people : []
  const k = nameKey(name)
  const hit = list.find(p => nameKey(p?.name) === k) || list.find(p => personKey(p?.name || '') === personKey(name))
  return hit?.socials || {}
}

// The stored socials for one entertainer chip.
export function entertainerSocialsOf(e) {
  return e?.socials || {}
}
