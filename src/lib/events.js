import { supabase } from './supabase'
import { sortChronological } from './eventTime'

// The Events timeline reads public.events_feed (supabase/migrations/20261204120000_series_visibility.sql): visible events
// only (not hidden / discontinued / unapproved), one row per series (recurring_group_id), picking the next date that has not
// ended, else the most recent past date. Every occurrence is still its own row in public.events; this is display only.
const FEED = 'events_feed'
const PAGE = 1000 // PostgREST returns at most 1000 rows per request, so page with .range()
export const PAST_PAGE = 30

// Fetch every row of a query in pages of PAGE. `build(from, to)` returns a ranged query.
async function fetchAll(build) {
  let rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) return { rows, error }
    rows = rows.concat(data || [])
    if (!data || data.length < PAGE) return { rows, error: null }
  }
}

const upcomingQuery = (from, to) =>
  supabase.from(FEED).select('*').eq('is_upcoming', true)
    .order('event_day', { ascending: true }).order('id', { ascending: true }).range(from, to)

const pastQuery = (from, to) =>
  supabase.from(FEED).select('*').eq('is_upcoming', false)
    .order('event_day', { ascending: false }).order('id', { ascending: true }).range(from, to)

// The view is missing until the migration is applied: PostgREST answers 42P01 / PGRST205 (or 404).
const feedMissing = (err) => !!err && (['42P01', 'PGRST205', 'PGRST200'].includes(err.code) || /events_feed/.test(err.message || ''))

const seriesKey = (ev) => (ev.recurring_group_id && String(ev.recurring_group_id).trim()) || ev.id

// All upcoming series (nearest first) plus the PAST_PAGE most recent past series, oldest -> newest for the swiper.
// If `focusId` (a shared link) is a specific date not on the timeline, that date replaces its series' card (or is added),
// so the link always lands on the event that was shared.
export async function loadEvents({ focusId } = {}) {
  const [up, past] = await Promise.all([fetchAll(upcomingQuery), pastQuery(0, PAST_PAGE - 1)])
  const err = up.error || past.error
  if (feedMissing(err)) return loadEventsUncollapsed()
  if (err) return { events: [], pastLoaded: 0, hasMorePast: false, error: err.message || 'Could not load events' }

  const pastRows = past.data || []
  let rows = [...pastRows, ...up.rows]
  if (focusId && !rows.some(e => e.id === focusId)) {
    const { data } = await supabase.from('events').select('*').eq('id', focusId).maybeSingle()
    if (data) {
      const i = rows.findIndex(e => e.series_key === seriesKey(data))
      if (i >= 0) {
        const rep = rows[i]
        rows = rows.filter((_, j) => j !== i)
        data.series_count = rep.series_count
        data.series_key = rep.series_key
      }
      rows = [...rows, data]
    }
  }
  return { events: sortChronological(rows), pastLoaded: pastRows.length, hasMorePast: pastRows.length === PAST_PAGE, error: '' }
}

// The next `count` past series older than the `offset` already loaded (for "Load older").
export async function loadOlderEvents(offset, count = PAST_PAGE) {
  const { data, error } = await pastQuery(offset, offset + count - 1)
  if (error) return { events: [], hasMore: false, error: error.message || 'Could not load older events' }
  const rows = data || []
  return { events: rows, hasMore: rows.length === count, error: '' }
}

// Merge older past series into the current list without duplicates; returns the new chronological list.
export function mergeEvents(current, older) {
  const seen = new Set(current.map(e => e.id))
  return sortChronological([...older.filter(e => !seen.has(e.id)), ...current])
}

// Fallback while events_feed does not exist yet (frontend deployed before the migration): every row, no collapse.
async function loadEventsUncollapsed() {
  const { rows, error } = await fetchAll((from, to) =>
    supabase.from('events').select('*').order('event_date', { ascending: true }).order('id', { ascending: true }).range(from, to))
  if (error) return { events: [], pastLoaded: 0, hasMorePast: false, error: error.message || 'Could not load events' }
  return { events: sortChronological(rows), pastLoaded: rows.length, hasMorePast: false, error: '' }
}
