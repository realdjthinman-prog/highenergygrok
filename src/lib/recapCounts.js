// Recap badge / recap page counts (2027-01-02).
//
// The badge counts what the recap page shows:
//   * approved recap media AND approved "live" media (older events such as Black Excellence and Victory
//     had their clips uploaded as category 'live'), never pending / rejected rows, flyers or birthday flyers;
//   * media on a duplicate listing of the same event. The Luciano concert is listed twice on Aug 29, 2026 at
//     Marygrove ("CARIBBEAN SUMMER FEST" and "Caribbean Cultural Festival"); the 3 recap videos sit on the
//     Cultural Festival row, so the Summer Fest card showed no badge.
// A duplicate listing = another visible event on the same calendar date, at the same venue (venue_id) and with
// the same start time. Two different events at one venue on one day (e.g. Oct 30, 2026 at 876 Exclusive,
// 18:00 and 21:00) do not match.
//
// Reads only existing public RPCs (list_event_media) and public event columns, so no database change is needed.
import { supabase } from './supabase'

const dayOf = (d) => (d ? String(d).slice(0, 10) : '')
const startOf = (t) => (t ? String(t).slice(0, 5) : '')

export function duplicateKey(ev) {
  if (!ev?.venue_id || !ev?.event_date) return null
  const day = dayOf(ev.event_date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  return `${day}|${ev.venue_id}|${startOf(ev.start_time)}`
}

export function isCountedRecapRow(r) {
  if (!r || r.is_flyer) return false
  if (r.status && r.status !== 'approved') return false
  if (r.category === 'birthday' || r.source === 'party_flyer') return false
  return r.category === 'recap' || r.category === 'live'
}

const visible = (e) => e && e.removed_at == null && e.is_hidden !== true && e.status !== 'removed'

// events: rows with id, event_date, venue_id, start_time (+ visibility columns when selected).
// -> Map key -> [event ids]
export function groupDuplicates(events) {
  const groups = new Map()
  for (const ev of events || []) {
    const k = duplicateKey(ev)
    if (!k || !visible(ev)) continue
    if (!groups.has(k)) groups.set(k, [])
    if (!groups.get(k).includes(ev.id)) groups.get(k).push(ev.id)
  }
  return groups
}

const EVENT_COLS = 'id,event_date,start_time,venue_id,is_hidden,removed_at,status'

// For the given event ids, find every visible duplicate listing (including the event itself).
// -> { events: Map id -> row, members: Map id -> [ids in its duplicate group] }
export async function loadDuplicateGroups(eventIds, client = supabase) {
  const ids = [...new Set((eventIds || []).filter(Boolean))]
  const events = new Map()
  const members = new Map()
  if (!ids.length) return { events, members }
  const { data: own, error } = await client.from('events').select(EVENT_COLS).in('id', ids)
  if (error) throw error
  for (const e of own || []) events.set(e.id, e)
  const venueIds = [...new Set((own || []).filter(e => duplicateKey(e)).map(e => e.venue_id))]
  let pool = own || []
  if (venueIds.length) {
    const { data: same, error: err2 } = await client.from('events').select(EVENT_COLS).in('venue_id', venueIds).is('removed_at', null)
    if (!err2 && Array.isArray(same)) pool = same
  }
  const groups = groupDuplicates(pool)
  for (const id of ids) {
    const ev = events.get(id)
    const k = duplicateKey(ev)
    const g = k ? groups.get(k) : null
    members.set(id, g && g.length ? [...new Set([id, ...g])] : [id])
  }
  return { events, members }
}

const mediaCache = new Map()
// Approved media rows of one event (list_event_media returns approved rows only).
export async function loadApprovedMedia(eventId, client = supabase) {
  if (!eventId) return []
  if (mediaCache.has(eventId)) return mediaCache.get(eventId)
  const p = client.rpc('list_event_media', { p_event_id: eventId }).then(({ data, error }) => {
    if (error) { mediaCache.delete(eventId); return null }
    return Array.isArray(data) ? data : []
  }, () => { mediaCache.delete(eventId); return null })
  mediaCache.set(eventId, p)
  return p
}

// Count distinct counted items across a duplicate group (same url counted once).
export function countGroupMedia(rowsByEvent) {
  const seen = new Set()
  for (const rows of rowsByEvent) {
    for (const r of rows || []) {
      if (!isCountedRecapRow(r)) continue
      seen.add(r.url || r.id)
    }
  }
  return seen.size
}

// stats map from list_event_recap_stats -> same map with recap_media_count = approved recap + live media,
// including duplicate listings. On any lookup failure the original stats are returned unchanged.
export async function withRecapCounts(stats, eventIds, client = supabase) {
  const base = stats && typeof stats === 'object' ? stats : {}
  const ids = [...new Set((eventIds || []).filter(Boolean))]
  if (!ids.length) return base
  try {
    const { members } = await loadDuplicateGroups(ids, client)
    const need = new Set()
    for (const id of ids) for (const m of members.get(id) || [id]) need.add(m)
    const rows = new Map()
    await Promise.all([...need].map(async (m) => { rows.set(m, await loadApprovedMedia(m, client)) }))
    const out = { ...base }
    for (const id of ids) {
      const group = members.get(id) || [id]
      const lists = group.map(m => rows.get(m))
      if (lists.some(l => l == null)) continue // a media lookup failed: keep the server count
      const n = countGroupMedia(lists)
      const prev = out[id]
      if (n > 0) out[id] = { ...(prev || { event_id: id, avg_rating: null, review_count: 0 }), recap_media_count: n }
      else if (prev) out[id] = { ...prev, recap_media_count: 0 }
    }
    return out
  } catch {
    return base
  }
}

// Recap page: approved live media (and recap media on duplicate listings) to show beside the event's own recaps.
// -> rows shaped like list_event_recap_media items.
export async function loadExtraRecapMedia(eventId, ownItems, client = supabase) {
  if (!eventId) return []
  try {
    const { members } = await loadDuplicateGroups([eventId], client)
    const group = members.get(eventId) || [eventId]
    const own = new Set((ownItems || []).map(i => i.url).filter(Boolean))
    const ownIds = new Set((ownItems || []).map(i => i.id))
    const extra = []
    for (const m of group) {
      const rows = await loadApprovedMedia(m, client)
      for (const r of rows || []) {
        if (!isCountedRecapRow(r)) continue
        if (m === eventId && r.category === 'recap') continue // already listed by list_event_recap_media
        if (ownIds.has(r.id) || (r.url && own.has(r.url))) continue
        if (r.url) own.add(r.url)
        extra.push({
          id: r.id,
          event_id: m,
          media_type: r.media_type,
          url: r.url,
          thumbnail_url: r.thumbnail_url,
          poster_url: r.poster_url,
          caption: r.caption || r.title || null,
          width: r.width,
          height: r.height,
          duration: r.duration,
          created_at: r.created_at,
          category: r.category,
          uploader_name: r.category === 'live' ? 'Live' : 'Attendee',
          uploader_avatar: null,
        })
      }
    }
    return extra
  } catch {
    return []
  }
}
