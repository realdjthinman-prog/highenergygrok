import { supabase } from './supabase'
import { sortChronological } from './eventTime'

// Legacy events carry is_hidden (migration 20261203000000); hidden ones stay out of the feed. A shared link still opens.
const VISIBLE = 'is_hidden.is.null,is_hidden.eq.false'
// Load the whole visible catalog. A tight "60 past + 150 upcoming" window hid most of the ~370 legacy events,
// because nearly all of them are in the past and the swiper opens on "now". 370 rows is a small payload.
const FEED_LIMIT = 2000

// Past + upcoming events in one chronological list. If `focusId` (a shared link) is a hidden event, fetch that
// one too so the link always lands on the right slide.
export async function loadEvents({ focusId } = {}) {
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .or(VISIBLE)
    .order('event_date', { ascending: true })
    .limit(FEED_LIMIT)
  if (error) return { events: [], error: error.message || 'Could not load events' }
  let rows = data || []
  if (focusId && !rows.some(e => e.id === focusId)) {
    const { data: one } = await supabase.from('events').select('*').eq('id', focusId).maybeSingle()
    if (one) rows = [...rows, one]
  }
  return { events: sortChronological(rows), error: '' }
}

