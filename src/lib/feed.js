// The events feed, exactly as the original site built it (High-Energy-Sound server/storage.ts getScopedEvents):
//   * "upcoming" = event date >= today's calendar date in America/Detroit; "past" = before it.
//   * the date is the stored calendar date (first 10 characters), never converted through a time zone.
//   * every recurring series is ONE card: SELECT DISTINCT ON (COALESCE(recurring_group_id, id)) keeping the NEXT
//     upcoming row of the series, or else its MOST RECENT past row. Upcoming and past are collapsed separately,
//     so a series that is still running shows once ahead and once (its latest show) in the past.
// No year inference and no roll-forward: what is stored is what is shown.

import { isMultiDate, lastDay, nextDay } from './eventTime.js'

export const dayOf = (eventDate) => (eventDate ? String(eventDate).slice(0, 10) : '')

export const seriesKey = (ev) => ev.recurring_group_id || ev.id

// Rows -> one representative per series. `want` picks which side of "today" the rows come from.
// The day a row counts at: an ordinary event is its date. A multi-date event (one event, earliest to latest date) is upcoming until
// its LAST date has passed, and counts at the earliest date that has not passed yet; once over it counts at its last date.
function countDay(ev, today, want) {
  if (!isMultiDate(ev)) return dayOf(ev.event_date)
  return want === 'upcoming' ? nextDay(ev, today) : lastDay(ev)
}

function collapse(rows, today, want) {
  const best = new Map()
  for (const ev of rows) {
    const d = countDay(ev, today, want)
    if (!d) continue
    if (want === 'upcoming' ? d < today : d >= today) continue
    const k = seriesKey(ev)
    const cur = best.get(k)
    // upcoming: earliest date wins; past: latest date wins. Ties keep the first row seen (stable).
    if (!cur || (want === 'upcoming' ? d < countDay(cur, today, want) : d > countDay(cur, today, want))) best.set(k, ev)
  }
  return [...best.values()]
}

// -> { upcoming, past } (each unsorted); `today` is a YYYY-MM-DD Detroit calendar date.
export function collapseSeries(rows, today) {
  return { upcoming: collapse(rows, today, 'upcoming'), past: collapse(rows, today, 'past') }
}

// PostgREST filters for the original visibility rules (isHidden=false, isDiscontinued=false, mainPageStatus='approved',
// status active/NULL, cancelled/postponed stay for 48 hours after the change). Each .or() is ANDed.
export function visibilityFilters(now = new Date()) {
  const since = new Date(now.getTime() - 48 * 3600 * 1000).toISOString()
  return {
    hidden: 'is_hidden.is.null,is_hidden.eq.false',
    discontinued: 'is_discontinued.is.null,is_discontinued.eq.false',
    status: `status.is.null,status.eq.active,and(status.in.(cancelled,postponed),status_changed_at.gte.${since})`,
    mainPage: 'main_page_status.eq.approved',
    // New accounts' first events wait for an admin (events.moderation_status, 20261223000000_abuse_protection.sql). The database already
    // hides them from everyone but their owner and the admins; this keeps THEIR OWN waiting events out of THEIR feed too.
    moderation: 'moderation_status.eq.approved',
  }
}
