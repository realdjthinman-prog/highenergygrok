import { SITE_ORIGIN } from './eventSeo.js'
import { attributedEventUrl, isAttribution } from './shareAttribution.js'

// Where a visit came from, carried as ?src= on share links so it can be counted later (no analytics is built here).
//   story: the Instagram Story share card      qr: a printed / downloaded QR code
//   wa: the WhatsApp message   copy: the Copy link button   share: the phone's share sheet (or its copy fallback)
// The visit is counted as a 'share_open' action in App.jsx (ShareRedirect). The canonical URL never carries it (it is built from the path).
export const SHARE_SOURCES = ['story', 'qr', 'wa', 'copy', 'share']

// The event's clean share link, always on the public site (never a preview host), with an optional ?src=.
// `src` is a legacy tag ('story' ...) or an attribution object from shareAttribution.js (utm_source / utm_medium / utm_campaign / ref).
export function eventLink(id, src = '') {
  if (isAttribution(src)) return attributedEventUrl(id, src, SITE_ORIGIN)
  const base = `${SITE_ORIGIN}/e/${encodeURIComponent(id)}`
  return SHARE_SOURCES.includes(src) ? `${base}?src=${encodeURIComponent(src)}` : base
}

// The same link as printed text: "highenergy.app/e/<id>".
export function eventLinkLabel(id) {
  return `highenergy.app/e/${id}`
}

// /e/<id>?<query> -> /?focus=<id>&<query>: keeps ?src= (and anything else) through the redirect into the swiper.
export function focusTarget(id, search = '') {
  const q = new URLSearchParams(search)
  q.delete('focus')
  const rest = q.toString()
  return `/?focus=${encodeURIComponent(id)}${rest ? `&${rest}` : ''}`
}

// The "QR code" flyer option is hidden for everyone for now (Dec 10 2026). To turn it back on, set QR_OPTION_ENABLED to true:
// it then shows only on events the signed-in user owns, plus on every event for admins.
export const QR_OPTION_ENABLED = false

// Who gets the "QR code" option on an event: nobody while QR_OPTION_ENABLED is false; then its owner or an admin.
// `owned` = the Set of the signed-in user's event ids from my_event_ids() (events.owner_id is private after the data
// lockdown, so feed rows don't carry it). A row that still carries owner_id is judged by it.
export function canGetEventQr(ev, { userId = null, isAdmin = false, owned = null, enabled = QR_OPTION_ENABLED } = {}) {
  if (enabled !== true) return false
  if (!ev || ev.removed_at || ev.status === 'removed') return false
  if (isAdmin === true) return true
  if (userId && ev.owner_id && ev.owner_id === userId) return true
  return !!(userId && owned && ev.id && owned.has(ev.id))
}

// The signed-in user's own event ids, from my_event_ids() (signed-in only; empty when signed out or unavailable).
// Once per user per page load. After the data lockdown (PR #89) this can switch to useOwnedIds() from ownedEvents.js.
const ownedCache = new Map()
export function fetchOwnedEventIds(supabase, userId) {
  if (!supabase || !userId) return Promise.resolve(new Set())
  if (!ownedCache.has(userId)) {
    ownedCache.set(userId, Promise.resolve(supabase.rpc('my_event_ids')).then(({ data, error }) => {
      if (error || !Array.isArray(data)) return new Set()
      return new Set(data.map((x) => (typeof x === 'string' ? x : x?.my_event_ids)).filter(Boolean))
    }, () => new Set()))
  }
  return ownedCache.get(userId)
}
