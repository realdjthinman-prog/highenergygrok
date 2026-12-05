import { supabase } from './supabase'
import { sortChronological, todayKey } from './eventTime'
import { collapseSeries, visibilityFilters } from './feed'
import { resolveEventId } from './eventMerge'

// Feed = the original site's rules (see src/lib/feed.js): visible events only, each recurring series collapsed to one
// card (next upcoming date, else its latest past date), upcoming = date >= today in America/Detroit.
// ~370 rows in all, so one query is plenty; the cap is only a safety net.
const FEED_LIMIT = 5000

export async function loadEvents({ focusId: askedId } = {}) {
  // an old link to a merged duplicate lands on the event it was merged into
  const focusId = askedId ? await resolveEventId(askedId, (fn, args) => supabase.rpc(fn, args)) : askedId
  const f = visibilityFilters()
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .or(f.hidden)
    .or(f.discontinued)
    .or(f.status)
    .or(f.mainPage)
    .order('event_date', { ascending: true })
    .limit(FEED_LIMIT)
  if (error) return { events: [], error: error.message || 'Could not load events' }
  const { upcoming, past } = collapseSeries(data || [], todayKey('America/Detroit'))
  let rows = [...past, ...upcoming]
  // A shared link always lands on its event, even if that row was collapsed away or hidden.
  if (focusId && !rows.some(e => e.id === focusId)) {
    const { data: one } = await supabase.from('events').select('*').eq('id', focusId).maybeSingle()
    if (one && one.status !== 'removed' && !one.removed_at) rows = [...rows, one] // removed by its owner: not shown
  }
  return { events: sortChronological(rows), error: '', focusId }
}
