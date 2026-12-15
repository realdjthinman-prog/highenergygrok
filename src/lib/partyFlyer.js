// The birthday host's digital flyer: Download (full resolution) and Share, from My Tickets / My events / the package page.
// Download = the same save path as the event card's "Save flyer" (file share sheet on phones so iOS offers Save Image, else a file download).
// Share = the phone's share sheet WITH the flyer file where the browser allows it, else the link to the event (which shows the approved flyer).
import { saveFlyer, supportsFileShare, flyerSaveSrc, flyerFilename } from './shareFlyer.js'
import { shareLink } from './share.js'
import { firstName, possessive } from './partyPackage.js'
import { formatShortDate } from './eventTime.js'

export const flyerLive = (pkg) => pkg?.stage === 'live' && !!pkg?.flyer?.url
// the pieces saveFlyer / flyerSaveSrc read from an event row, named after the birthday
export const birthdayFlyerEv = (pkg) => ({ flyer_url: pkg?.flyer?.url || '', title: 'Birthday ' + (pkg?.honoree_name || 'flyer'), event_date: pkg?.event?.event_date })
export const downloadBirthdayFlyer = (pkg, deps = {}) => (flyerLive(pkg) ? saveFlyer(birthdayFlyerEv(pkg), deps) : Promise.resolve('failed'))

export function birthdayShareText(pkg) {
  const first = firstName(pkg?.honoree_name)
  const ev = pkg?.event || {}
  const when = formatShortDate(ev.event_date)
  return (first ? 'Come celebrate ' + possessive(first) + ' birthday' : 'Come celebrate a birthday') + (ev.title ? ' at ' + ev.title : '') + (when ? ', ' + when.replace(',', '') : '')
}
export const birthdayShareUrl = (pkg, origin = '') => origin + '/e/' + (pkg?.event?.id || '') + '?src=share'

// -> 'shared' | 'copied' | 'cancelled' | 'failed' (the same words shareLink uses)
export async function shareBirthdayFlyer(pkg, { origin = '', fetchImpl = typeof fetch === 'function' ? fetch : null, FileImpl = typeof File !== 'undefined' ? File : null, share = null, canShareFiles = supportsFileShare, link = shareLink } = {}) {
  if (!flyerLive(pkg)) return 'failed'
  const ev = birthdayFlyerEv(pkg)
  const text = birthdayShareText(pkg); const url = birthdayShareUrl(pkg, origin); const title = 'Birthday · ' + (pkg.honoree_name || 'flyer')
  const nav = share || (typeof navigator !== 'undefined' && navigator.share ? navigator.share.bind(navigator) : null)
  if (nav && fetchImpl && FileImpl) {
    try {
      const res = await fetchImpl(flyerSaveSrc(ev))
      if (res.ok) {
        const blob = await res.blob()
        const type = blob.type || 'image/jpeg'
        const file = new FileImpl([blob], flyerFilename(ev, type), { type })
        if (blob.size && canShareFiles(file)) {
          try { await nav({ files: [file], title, text, url }); return 'shared' } catch (e) { if (e?.name === 'AbortError') return 'cancelled' }
        }
      }
    } catch { /* fall back to the link */ }
  }
  return link({ title, text, url })
}
