// The birthday host's digital flyer: Download (full resolution) and Share, from My Tickets / My events / the package page.
// Download = the same save path as the event card's "Save flyer" (file share sheet on phones so iOS offers Save Image, else a file download).
// Share = the phone's share sheet WITH the flyer file where the browser allows it, else the link to the event (which shows the approved flyer).
import { saveFlyer, supportsFileShare, flyerSaveSrc, flyerFilename } from './shareFlyer.js'
import { shareLink } from './share.js'
import { firstName, possessive, packageOccasionOf } from './partyPackage.js'
import { formatShortDate } from './eventTime.js'
import { cachedShareSlugForEvent, eventNameUrl, loadEventSlugIndex } from './eventSlug.js'
import { supabase } from './supabase.js'
import { SITE_ORIGIN } from './eventSeo.js'

export const flyerLive = (pkg) => pkg?.stage === 'live' && !!pkg?.flyer?.url
// the pieces saveFlyer / flyerSaveSrc read from an event row, named after the birthday
export const birthdayFlyerEv = (pkg) => { const occ = packageOccasionOf(pkg); return { flyer_url: pkg?.flyer?.url || '', title: occ[0].toUpperCase() + occ.slice(1) + ' ' + (pkg?.honoree_name || 'flyer'), event_date: pkg?.event?.event_date } }
export const downloadBirthdayFlyer = (pkg, deps = {}) => (flyerLive(pkg) ? saveFlyer(birthdayFlyerEv(pkg), deps) : Promise.resolve('failed'))

export function birthdayShareText(pkg) {
  const first = firstName(pkg?.honoree_name)
  const ev = pkg?.event || {}
  const when = formatShortDate(ev.event_date)
  const occ = packageOccasionOf(pkg)
  return (first ? 'Come celebrate ' + possessive(first) + ' ' + occ : 'Come celebrate a ' + occ) + (ev.title ? ' at ' + ev.title : '') + (when ? ', ' + when.replace(',', '') : '')
}
// Link only: the short event-name link on the public site, no tracking tags (user, 2026-12-18: "link only, short link").
// Worked out from the event list already loaded; before it loads, from the event's own title.
export const birthdayShareUrl = (pkg) => {
  const slug = String(pkg?.share_slug || '').trim().toLowerCase()
  if (/^[a-z0-9][a-z0-9-]{1,29}$/.test(slug)) return SITE_ORIGIN + '/' + slug
  const ev = pkg?.event
  if (!ev?.id) return SITE_ORIGIN
  return eventNameUrl(ev, SITE_ORIGIN, { slug: cachedShareSlugForEvent(ev) || '' })
}
// Load the event list ahead of the tap, so Share can build the link without waiting.
export const prepareBirthdayShare = () => { try { return loadEventSlugIndex(supabase) } catch { return Promise.resolve([]) } }

// -> 'shared' | 'copied' | 'cancelled' | 'failed' (the same words shareLink uses)
export async function shareBirthdayFlyer(pkg, { origin = '', fetchImpl = typeof fetch === 'function' ? fetch : null, FileImpl = typeof File !== 'undefined' ? File : null, share = null, canShareFiles = supportsFileShare, link = shareLink } = {}) {
  if (!flyerLive(pkg)) return 'failed'
  const ev = birthdayFlyerEv(pkg)
  await prepareBirthdayShare()
  const url = birthdayShareUrl(pkg)   // the message is only this link
  const nav = share || (typeof navigator !== 'undefined' && navigator.share ? navigator.share.bind(navigator) : null)
  if (nav && fetchImpl && FileImpl) {
    try {
      const res = await fetchImpl(flyerSaveSrc(ev))
      if (res.ok) {
        const blob = await res.blob()
        const type = blob.type || 'image/jpeg'
        const file = new FileImpl([blob], flyerFilename(ev, type), { type })
        if (blob.size && canShareFiles(file)) {
          try { await nav({ files: [file], url }); return 'shared' } catch (e) { if (e?.name === 'AbortError') return 'cancelled' }
        }
      }
    } catch { /* fall back to the link */ }
  }
  return link({ url })
}
