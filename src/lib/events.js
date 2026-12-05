import { supabase } from './supabase'
import { sortChronological, todayKey } from './eventTime'
import { collapseSeries, visibilityFilters } from './feed'
import { resolveEventId } from './eventMerge'
import { calmTitle } from './text'

// People on each event, from event_people (confirmed), joined to people.name, best-billed first. ONE small query for the
// whole feed covers both roles:
//   promoter    -> ev.organizers (the byline, see lib/organizer.js; falls back to events.promoter)
//   entertainer -> ev.performers (the chips; falls back to the events.performers text already on the row)
// The spelling on this flyer (raw_name) wins over the shared people.name, so the card mimics the flyer. If the query
// fails, cards simply use events.promoter / events.performers.
async function peopleMap() {
  const map = new Map()
  try {
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await supabase
        .from('event_people')
        .select('event_id, role, person_id, billing_order, raw_name, people(name)')
        .in('role', ['promoter', 'entertainer']).eq('status', 'confirmed')
        .order('billing_order', { ascending: true, nullsFirst: false })
        .range(from, from + 999)
      if (error) return map
      for (const r of data || []) {
        const name = String(r.raw_name || r.people?.name || '').trim()
        if (!name) continue
        const e = map.get(r.event_id) || { organizers: [], performers: [] }
        if (r.role === 'promoter') e.organizers.push(name)
        else e.performers.push(r.person_id ? { id: r.person_id, name: calmTitle(name) } : { name: calmTitle(name) })
        map.set(r.event_id, e)
      }
      if (!data || data.length < 1000) break
    }
  } catch { /* cards fall back to the events columns */ }
  return map
}
const withPeople = (rows, map) => rows.map(e => {
  const p = map.get(e.id)
  if (!p) return e
  return { ...e, ...(p.organizers.length ? { organizers: p.organizers } : {}), ...(p.performers.length ? { performers: p.performers } : {}) }
})

// Feed = the original site's rules (see src/lib/feed.js): visible events only, each recurring series collapsed to one
// card (next upcoming date, else its latest past date), upcoming = date >= today in America/Detroit.
// ~370 rows in all, so one query is plenty; the cap is only a safety net.
const FEED_LIMIT = 5000

export async function loadEvents({ focusId: askedId } = {}) {
  // an old link to a merged duplicate lands on the event it was merged into
  const focusId = askedId ? await resolveEventId(askedId, (fn, args) => supabase.rpc(fn, args)) : askedId
  const f = visibilityFilters()
  const orgs = peopleMap()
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
  const { upcoming, past } = collapseSeries(withPeople(data || [], await orgs), todayKey('America/Detroit'))
  let rows = [...past, ...upcoming]
  // A shared link always lands on its event, even if that row was collapsed away or hidden.
  if (focusId && !rows.some(e => e.id === focusId)) {
    const { data: one } = await supabase.from('events').select('*').eq('id', focusId).maybeSingle()
    if (one && one.status !== 'removed' && !one.removed_at) rows = [...rows, ...withPeople([one], await orgs)] // removed by its owner: not shown
  }
  return { events: sortChronological(rows), error: '', focusId }
}
