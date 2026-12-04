import { formatDay, formatTimeRange } from './eventTime.js'
import { calmTitle } from './text.js'

// Everything needed to share one event: a friendly message plus a link that opens the swiper on it.
//   text:     "Best of the Best 2026\nSat, Dec 12 at 9 PM\nClub Caribbean, Detroit"
//   url:      https://<site>/e/<id>   (clean share path: crawlers get per-event previews from middleware.js,
//             browsers are redirected by the app to /?focus=<id>, which opens the swiper on that event)
//   copyText: text + link, used by the copy fallback so a pasted message is useful on its own
export function eventShareUrl(ev, origin = (typeof window !== 'undefined' ? window.location.origin : '')) {
  return `${origin}/e/${encodeURIComponent(ev.id)}`
}

export function buildEventShare(ev, now = new Date(), origin) {
  const title = calmTitle(ev.title)
  const when = [formatDay(ev.event_date, now), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' at ')
  const where = [ev.venue, ev.city].filter(Boolean).join(', ')
  const text = [title, when, where].filter(Boolean).join('\n')
  const url = eventShareUrl(ev, origin)
  return { title, text, url, copyText: `${text}\n${url}` }
}
