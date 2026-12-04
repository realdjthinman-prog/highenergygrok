// Series (recurring event) helpers: cadence labels and the matcher RPCs from supabase/migrations/*_series_auto_detect.sql.
import { supabase } from './supabase'
import { eventTitle } from './text'

export { cadenceLabel, lineupPreview, seriesStatusNote } from './seriesLabel'

// Ask the matcher which series a not-yet-saved event belongs to. Returns the best candidate or null.
export async function previewSeriesMatch({ title, event_date, start_time, venue_id, venue, venue_address, promoters }) {
  if (!title || !event_date) return null
  const { data, error } = await supabase.rpc('match_event_series_fields', {
    p_title: title,
    p_event_date: String(event_date).slice(0, 10),
    p_start_time: start_time || null,
    p_venue_id: venue_id || null,
    p_venue: venue || null,
    p_venue_address: venue_address || null,
    p_promoters: (promoters || []).filter(Boolean),
    p_limit: 1,
  })
  if (error || !Array.isArray(data) || !data[0]) return null
  const m = data[0]
  return ['auto', 'suggest', 'duplicate'].includes(m.band) ? m : null
}

export async function linkEventSeries(eventId, groupKey) {
  const { data, error } = await supabase.rpc('link_event_series', { p_event_id: eventId, p_group_key: groupKey })
  if (error) throw error
  return data
}

export async function unlinkEventSeries(eventId) {
  const { error } = await supabase.rpc('unlink_event_series', { p_event_id: eventId })
  if (error) throw error
}

// All visible occurrences (id, day, title, flyer, start time, that date's own lineup) of the series an event belongs to, oldest first.
export async function loadOccurrences(eventId) {
  const { data, error } = await supabase.rpc('event_series_occurrences', { p_event_id: eventId })
  if (error || !Array.isArray(data)) return []
  return data
}

// Display name for a series: the matcher's title unless it is an upload file name.
export function seriesName(match, venue) {
  return eventTitle({ title: match?.series_title, venue })
}

// Umbrella facts for an event's series: name, cadence, status (active / quiet / ended), last real date. Read-only.
export async function loadSeriesInfo(eventId) {
  const { data, error } = await supabase.rpc('event_series_info', { p_event_id: eventId })
  if (error || !Array.isArray(data)) return null
  return data[0] || null
}

// Admin: end a series and hide its future dates (reversible with reopenSeries). Needs a signed-in admin, not the anon key.
export async function endSeries(seriesId, { after = null, reason = null } = {}) {
  const { data, error } = await supabase.rpc('end_series', { p_series: seriesId, p_after: after, p_reason: reason })
  if (error) throw error
  return data
}

export async function reopenSeries(seriesId) {
  const { data, error } = await supabase.rpc('reopen_series', { p_series: seriesId })
  if (error) throw error
  return data
}
