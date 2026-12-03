import { supabase } from './supabase'
import { sortChronological, todayKey, addDays } from './eventTime'

const PAST_LIMIT = 60
const UPCOMING_LIMIT = 150

// Past + upcoming events in one chronological list. If `focusId` (a shared link) is older than the window we
// load, fetch that one event too so the link always lands on the right slide.
export async function loadEvents({ focusId } = {}) {
  // Pivot one day back so an event that started last night and runs past midnight is still fetched.
  const pivot = addDays(todayKey('America/Detroit'), -1)
  const [recent, past] = await Promise.all([
    supabase.from('events').select('*').gte('event_date', pivot).order('event_date', { ascending: true }).limit(UPCOMING_LIMIT),
    supabase.from('events').select('*').lt('event_date', pivot).order('event_date', { ascending: false }).limit(PAST_LIMIT),
  ])
  const err = recent.error || past.error
  if (err) return { events: [], error: err.message || 'Could not load events' }
  let rows = [...(past.data || []), ...(recent.data || [])]
  if (focusId && !rows.some(e => e.id === focusId)) {
    const { data } = await supabase.from('events').select('*').eq('id', focusId).maybeSingle()
    if (data) rows = [...rows, data]
  }
  return { events: sortChronological(rows), error: '' }
}
