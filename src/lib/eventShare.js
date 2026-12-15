import { dateLines, formatDateRange, formatDay, formatTimeRange, isMultiDate } from './eventTime.js'
import { eventTitle } from './text.js'
import { SHARE_SOURCES } from './shareSource.js'
import { attributedEventUrl, isAttribution } from './shareAttribution.js'

// Everything needed to share one event: a friendly message plus a link that opens the swiper on it.
//   text:     "Best of the Best 2026\nSat, Dec 12 at 9 PM\nClub Caribbean, Detroit"
//   url:      https://<site>/e/<id>   (clean share path: crawlers get per-event previews from middleware.js,
//             browsers are redirected by the app to /?focus=<id>, which opens the swiper on that event)
//   copyText: text + link, used by the copy fallback so a pasted message is useful on its own
export function eventShareUrl(ev, origin = (typeof window !== 'undefined' ? window.location.origin : ''), src = '') {
  if (isAttribution(src)) return attributedEventUrl(ev.id, src, origin)   // utm_source / utm_medium / utm_campaign (+ ref): see shareAttribution.js
  const base = `${origin}/e/${encodeURIComponent(ev.id)}`
  return SHARE_SOURCES.includes(src) ? `${base}?src=${encodeURIComponent(src)}` : base   // ?src= says which button made the link (counted on open)
}

export function buildEventShare(ev, now = new Date(), origin, src = '') {
  const title = eventTitle(ev)
  // a multi-date event shares its range, then each printed date with its label and time
  const lines = isMultiDate(ev) ? dateLines(ev, now).map(l => l.text) : []
  const when = isMultiDate(ev)
    ? [formatDateRange(ev, now), ...(lines.length ? [] : [formatTimeRange(ev.start_time, ev.end_time)])].filter(Boolean).join(' at ')
    : [formatDay(ev.event_date, now), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' at ')
  const where = [ev.venue, ev.city].filter(Boolean).join(', ')
  const text = [title, when, ...lines, where].filter(Boolean).join('\n')
  const url = eventShareUrl(ev, origin, src)
  return { title, text, url, copyText: `${text}\n${url}` }
}
