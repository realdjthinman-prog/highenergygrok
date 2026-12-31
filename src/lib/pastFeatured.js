// Featured past events (owner, Dec 31 2026): past events with reviews or recap media appear first when a user
// scrolls back into the past. Every other past event follows in the order it had before; nothing is hidden.
//
// Applies to the phone landing "This weekend" row, the phone swipe timeline, the desktop "Past events" grid and the
// city pages' past section. While the featured list is loading or if it fails, each surface keeps its previous full
// order. Direct links, search, profile/DJ/venue pages, admin, calendar and the SEO archive are unchanged.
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
// stats null/undefined = not loaded yet or failed -> no featured group.
export function featuredPastEvents(pastEvents, stats) {
  if (!stats) return []
  return (Array.isArray(pastEvents) ? pastEvents : [])
    .filter(ev => ev?.id && stats.has(ev.id))
    .sort((a, b) => compareFeaturedPast(a, b, stats))
}

// Forward list (desktop grid, city pages): featured past events first, most activity first; then every other past
// event in its original order. stats null/undefined (loading or failed) -> the original list unchanged.
export function orderPastWithFeatured(pastEvents, stats) {
  const list = Array.isArray(pastEvents) ? pastEvents : []
  if (!stats || stats.size === 0) return list
  const featured = featuredPastEvents(list, stats)
  if (!featured.length) return list
  return [...featured, ...list.filter(ev => !(ev?.id && stats.has(ev.id)))]
}

// Backward timeline (oldest -> newest): the user scrolls back from the upcoming events. The featured past events
// sit nearest the upcoming events, most active nearest; before them (further back) every other past event keeps its
// original order. Only the positions of past events are rearranged; upcoming events and pins do not move.
export function featurePastInTimeline(events, stats, now = new Date()) {
  if (!Array.isArray(events)) return []
  if (!stats || stats.size === 0) return events
  const isPast = (ev) => ev && !ev.__pin && eventStatus(ev, now) === 'past'
  const past = events.filter(isPast)
  const featured = featuredPastEvents(past, stats)
  if (!featured.length) return events
  const remaining = past.filter(ev => !(stats.has(ev.id)))
  const ordered = [...remaining, ...featured.reverse()] // most active last = nearest upcoming
  let k = 0
  return events.map(ev => (isPast(ev) ? ordered[k++] : ev))
}
