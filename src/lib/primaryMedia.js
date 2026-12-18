// Cover ("primary") media of an event.
//
// An event's cover is ONE approved picture / video of that event chosen by its owner or an admin
// (events.primary_media_id -> event_media.id, set through set_event_primary_media; see
// supabase/migrations/20261212000000_event_edit.sql). Everything that shows "the flyer" (cards, the viewer, Save, share and
// link previews, the colour accent) reads events.flyer_url / flyer_media_type / flyer_media_url, so a cover is applied by
// overlaying those fields on the event row once, right after it is loaded (withPrimaryMedia). With no cover, or a cover that is
// no longer approved, the row is left exactly as it is (the main flyer).
//
// Pure helpers (no React, no Supabase import): unit-tested in primaryMedia.test.mjs; also used by middleware.js.

const FIELDS = ['flyer_url', 'flyer_media_type', 'flyer_media_url', 'flyer_width', 'flyer_height', 'blur_data_url']

// event_media row (or an event_primary_media() row) -> the event columns that show it, or null when it can't be a cover.
//   picture           -> flyer_url = the picture
//   animated picture  -> flyer_url = its still (poster_url), flyer_media_type 'gif', flyer_media_url = the animated file
//   video             -> flyer_url = its still (poster_url / thumbnail_url), flyer_media_type 'video', flyer_media_url = the video
// Cards always show a still image, so a video without one is not a candidate.
export function coverFields(row) {
  const url = String(row?.url || '').trim()
  if (!url || (row.status && row.status !== 'approved')) return null
  const still = String(row.poster_url || row.thumbnail_url || '').trim()
  const size = { flyer_width: row.width || null, flyer_height: row.height || null, blur_data_url: null }
  if (row.media_type === 'video') return still ? { flyer_url: still, flyer_media_type: 'video', flyer_media_url: url, ...size } : null
  if (row.media_type === 'image') {
    return still && still !== url
      ? { flyer_url: still, flyer_media_type: 'gif', flyer_media_url: url, ...size }
      : { flyer_url: url, flyer_media_type: 'image', flyer_media_url: null, ...size }
  }
  return null
}

// Can this list_event_media row be chosen as the cover? (list_event_media only returns approved rows.)
export const isCoverCandidate = (row) => !!row && coverFields({ ...row, status: row.status || 'approved' }) !== null

// The event with its cover applied. `row` null (or unusable) restores the main flyer. Safe to call again on its own result:
// the main flyer's fields are kept once in ev.flyer_original, so switching or clearing the cover never loses them.
export function withPrimaryMedia(ev, row) {
  if (!ev) return ev
  const base = ev.flyer_original ? { ...ev, ...ev.flyer_original } : ev
  const f = row ? coverFields(row) : null
  if (!f) {
    if (!ev.flyer_original) return ev
    const { flyer_original: _drop, primary_media_applied: _a, ...rest } = base // eslint-disable-line no-unused-vars
    return rest
  }
  const original = {}
  for (const k of FIELDS) original[k] = base[k] ?? null
  return {
    ...base,
    ...f,
    flyer_width: f.flyer_width || base.flyer_width || null,
    flyer_height: f.flyer_height || base.flyer_height || null,
    flyer_original: original,
    primary_media_applied: row.media_id || row.id || true,
  }
}

// Is `row` the cover the event row says it has?
export const isCover = (ev, row) => !!ev?.primary_media_id && !!row && (row.id || row.media_id) === ev.primary_media_id

// events -> events with covers applied. One small RPC, and only when at least one event has a cover (so nothing is called
// before the migration is applied, and a failure just means "no covers": the main flyers show).
export async function applyPrimaryMedia(client, events) {
  const list = Array.isArray(events) ? events : []
  const ids = list.filter(e => e?.primary_media_id).map(e => e.id)
  if (!ids.length || !client) return list
  try {
    const { data, error } = await client.rpc('event_primary_media', { p_event_ids: ids })
    if (error || !Array.isArray(data)) return list
    const byEvent = new Map(data.map(r => [r.event_id, r]))
    return list.map(e => (byEvent.has(e.id) ? withPrimaryMedia(e, byEvent.get(e.id)) : e))
  } catch { return list }
}
