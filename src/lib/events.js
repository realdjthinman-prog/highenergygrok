import { supabase } from './supabase'
import { sortChronological, todayKey } from './eventTime'
import { collapseSeries, visibilityFilters } from './feed'

// Organizers: event_people rows with role 'promoter' (joined to people.name), best-billed first. One small query for
// the whole feed; if it fails the byline simply falls back to events.promoter (see lib/organizer.js).
async function organizerMap() {
  const map = new Map()
  try {
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await supabase
        .from('event_people')
        .select('event_id, billing_order, raw_name, people(name)')
        .eq('role', 'promoter').eq('status', 'confirmed')
        .order('billing_order', { ascending: true, nullsFirst: false })
        .range(from, from + 999)
      if (error) return map
      for (const r of data || []) {
        const name = r.people?.name || r.raw_name
        if (name) map.set(r.event_id, [...(map.get(r.event_id) || []), name])
      }
      if (!data || data.length < 1000) break
    }
  } catch { /* byline falls back to events.promoter */ }
  return map
}
const withOrganizers = (rows, map) => rows.map(e => (map.has(e.id) ? { ...e, organizers: map.get(e.id) } : e))

// Feed = the original site's rules (see src/lib/feed.js): visible events only, each recurring series collapsed to one
// card (next upcoming date, else its latest past date), upcoming = date >= today in America/Detroit.
// ~370 rows in all, so one query is plenty; the cap is only a safety net.
const FEED_LIMIT = 5000

export async function loadEvents({ focusId } = {}) {
  const f = visibilityFilters()
  const orgs = organizerMap()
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
  const { upcoming, past } = collapseSeries(withOrganizers(data || [], await orgs), todayKey('America/Detroit'))
  let rows = [...past, ...upcoming]
  // A shared link always lands on its event, even if that row was collapsed away or hidden.
  if (focusId && !rows.some(e => e.id === focusId)) {
    const { data: one } = await supabase.from('events').select('*').eq('id', focusId).maybeSingle()
    if (one) rows = [...rows, ...withOrganizers([one], await orgs)]
  }
  return { events: sortChronological(rows), error: '' }
}
