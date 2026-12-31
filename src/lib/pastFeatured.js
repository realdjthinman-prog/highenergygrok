// Featured past events (owner, Dec 31 2026): "Feature the past events that have reviews or recap vids. That means
// users do not have to see all past events when scrolling back. See the ones with most activity first."
//
// User-facing past-event browsing (phone landing "This weekend" row scrolling back, the phone swipe timeline
// scrolling back into the past, the desktop "Past events" grid, the city pages' past section) shows ONLY past
// events that have at least one review or at least one approved recap item (video or photo), ordered by activity.
// Direct links (/e/<id>, /?focus=<id>), search, profile/DJ/venue pages, admin and the SEO archive are unchanged.
//
// Activity (higher = shown first). Reviews and recaps weigh most:
//   activity = 10 * reviews
//            +  8 * approved recap videos
//            +  1 * approved recap photos
//            +  1 * tickets claimed (paid / reserved / free / comp / issued seats)
//            +  1 * calendar saves
//            +  2 * shares (events.share_count + recorded share actions)
// Ties: the more recent event first, then id (stable).
// Counts come from public.list_featured_past_events() (supabase/migrations/20270208000000_featured_past_events.sql).

import { eventStatus } from './eventTime.js'

export const PAST_ACTIVITY_WEIGHTS = Object.freeze({
  review: 10,
  recapVideo: 8,
  recapPhoto: 1,
  claimed: 1,
  save: 1,
  share: 2,
})

const n = (v) => {
  const x = Number(v)
  return Number.isFinite(x) && x > 0 ? x : 0
}

export function pastActivityScore(stat) {
  if (!stat) return 0
  const w = PAST_ACTIVITY_WEIGHTS
  return w.review * n(stat.review_count)
    + w.recapVideo * n(stat.recap_video_count)
    + w.recapPhoto * n(stat.recap_photo_count)
    + w.claimed * n(stat.claimed_count)
    + w.save * n(stat.save_count)
    + w.share * n(stat.share_count)
}

// A past event qualifies when it has at least one review or one approved recap item.
export function qualifiesAsFeaturedPast(stat) {
  return !!stat && (n(stat.review_count) > 0 || n(stat.recap_video_count) > 0 || n(stat.recap_photo_count) > 0)
}

// RPC rows -> Map(event_id -> { ...counts, activity }). Only qualifying rows are kept.
export function featuredPastMap(rows) {
  const map = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row?.event_id || !qualifiesAsFeaturedPast(row)) continue
    map.set(row.event_id, { ...row, activity: pastActivityScore(row) })
  }
  return map
}

const dayOf = (ev) => String(ev?.event_date || '').slice(0, 10)

// Most activity first; ties -> more recent first; then id.
export function compareFeaturedPast(a, b, stats) {
  const sa = stats?.get(a.id)?.activity ?? 0
  const sb = stats?.get(b.id)?.activity ?? 0
  if (sa !== sb) return sb - sa
  const da = dayOf(a), db = dayOf(b)
  if (da !== db) return db.localeCompare(da)
  return String(a.id).localeCompare(String(b.id))
}

// Past events (already past + public) -> only the qualifying ones, most activity first.
// stats null/undefined = not loaded yet or failed -> [] (never fall back to all past events).
export function featuredPastEvents(pastEvents, stats) {
  if (!stats) return []
  return (Array.isArray(pastEvents) ? pastEvents : [])
    .filter(ev => ev?.id && stats.has(ev.id))
    .sort((a, b) => compareFeaturedPast(a, b, stats))
}

// A chronological timeline (oldest -> newest, as the swipe feed orders it): upcoming events and pins stay exactly
// where they are; the past events become only the qualifying ones, ordered so that swiping back from the upcoming
// events reaches the MOST active first (least active furthest back). keepIds: events that must stay reachable
// (the focused event of a direct link); a kept past event that does not qualify is placed right before the
// upcoming events.
export function featurePastInTimeline(events, stats, now = new Date(), { keepIds = [] } = {}) {
  const list = Array.isArray(events) ? events : []
  const keep = new Set((keepIds || []).filter(Boolean))
  const isPast = (ev) => ev && !ev.__pin && eventStatus(ev, now) === 'past'
  // Past events normally sit before the upcoming ones; any past event after an upcoming one is handled the same way.
  const past = list.filter(isPast)
  const rest = list.filter(ev => !isPast(ev))
  const qualifying = featuredPastEvents(past, stats).reverse() // ascending activity: most active last = nearest upcoming
  const keptExtra = past.filter(ev => keep.has(ev.id) && !(stats && stats.has(ev.id)))
  return [...qualifying, ...keptExtra, ...rest]
}
