// Link previews for the Birthday Package pages (pure: used by middleware.js, tested in packagePreview.test.mjs).
//   /e/<event id>/<slug>   the package's share page      -> "Birthday Package · AFRO Plus Dancehall", the package line, the date and the cutoff
//   /claim/<token>         one guest invite              -> "You're invited to Keisha's birthday · AFRO Plus Dancehall", the approved flyer (the event flyer before it)
// Only the honoree's FIRST name is ever in a preview, and only for an open invite (the database function package_invite_preview decides).
import { eventTitle } from './text.js'
import { formatDateRange, formatTimeRange } from './eventTime.js'
import { packageOf, tierBySlug, PACKAGE_TYPES, packageCutoff, dayLabel, firstName, possessive, packageOccasion } from './partyPackage.js'

const tiersOf = (ev) => {
  let t = ev?.ticket_pricing_tiers
  if (typeof t === 'string') { try { t = JSON.parse(t) } catch { t = null } }
  return Array.isArray(t) ? t : []
}
const money = (n) => { const v = Number(n); return Number.isFinite(v) && v > 0 ? '$' + (Number.isInteger(v) ? v : v.toFixed(2)) : '' }
const whenOf = (ev, now) => [formatDateRange(ev, now), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' at ')
const whereOf = (ev) => [ev.venue, ev.venue_info?.city].filter(Boolean).join(', ')

// -> { title, description, path, open } | null (the event has no package with this slug)
export function packagePreview(ev, slug, origin = '', now = new Date()) {
  if (!ev?.id) return null
  const tier = tierBySlug(tiersOf(ev), slug)
  const p = packageOf(tier)
  if (!tier || !p) return null
  const label = PACKAGE_TYPES[p.type]?.label || 'Package'
  const cutoff = packageCutoff(ev.event_date)
  const line = [tier.notes || 'Entry for ' + p.seats, money(tier.price), whenOf(ev, now), whereOf(ev), cutoff ? 'Book by ' + dayLabel(cutoff) : ''].filter(Boolean).join(' · ')
  return { title: label + ' · ' + eventTitle(ev), description: line, path: '/e/' + encodeURIComponent(ev.id) + '/' + p.slug, open: '/?focus=' + encodeURIComponent(ev.id) + '&package=' + p.slug + '&app=1' }
}

// info = package_invite_preview(token) -> { ev (the event with the approved flyer swapped in), override }
export function invitePreview(info, ev, token, now = new Date()) {
  const first = firstName(info?.honoree_first)
  const flyer = info?.flyer_url ? { ...ev, flyer_url: info.flyer_url, flyer_width: null, flyer_height: null, flyer_media_type: 'image', flyer_media_url: null } : ev
  const title = (first ? "You're invited to " + possessive(first) + ' ' + packageOccasion(info?.package_type) : "You're invited") + ' · ' + eventTitle(ev)
  const description = [whenOf(ev, now), whereOf(ev), 'claim your entry'].filter(Boolean).join(' · ')
  return { ev: flyer, override: { title, description, path: '/claim/' + token, open: '/claim/' + token + '?app=1' } }
}

// info = package_share_preview(slug) -> personal birthday event link (/<share_slug>, e.g. /miracles-birthday)
export function packageSharePreview(info, ev, slug, now = new Date()) {
  if (!info?.event_id || !ev?.id || !/^[a-z0-9][a-z0-9-]{1,29}$/i.test(String(slug || ''))) return null
  const first = firstName(info?.honoree_first)
  const flyer = info?.flyer_url ? { ...ev, flyer_url: info.flyer_url, flyer_width: null, flyer_height: null, flyer_media_type: 'image', flyer_media_url: null } : ev
  const occ = packageOccasion(info?.package_type)
  const title = (first ? possessive(first) + ' ' + occ : occ === 'celebration' ? 'Celebration' : 'Birthday party') + ' · ' + eventTitle(ev)
  const description = [whenOf(ev, now), whereOf(ev), 'Reserve on High Energy'].filter(Boolean).join(' · ')
  const clean = String(slug).toLowerCase()
  return { ev: flyer, override: { title, description, path: '/' + clean, open: '/' + clean + '?app=1' } }
}

// info = ticket_view_preview(view_id) -> /t/<view_id> link preview (uses birthday flyer when ticket belongs to a live birthday package)
export function ticketViewPreview(info, ev, viewId, now = new Date()) {
  if (!info?.event_id || !ev?.id || !/^[0-9A-Za-z]{22}$/.test(String(viewId || ''))) return null
  const first = firstName(info?.honoree_first)
  const flyer = info?.flyer_url ? { ...ev, flyer_url: info.flyer_url, flyer_width: null, flyer_height: null, flyer_media_type: 'image', flyer_media_url: null } : ev
  const title = (first ? possessive(first) + ' ' + packageOccasion(info?.package_type) + ' ticket' : 'Ticket') + ' · ' + eventTitle(ev)
  const description = [whenOf(ev, now), whereOf(ev)].filter(Boolean).join(' · ')
  return { ev: flyer, override: { title, description, path: '/t/' + viewId, open: '/t/' + viewId + '?app=1' } }
}
