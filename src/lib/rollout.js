// Event sheet: the main flyer first, then the promo flyers in the owner's order (upload order by default), then other
// approved media (live / recap). Gated items (video / audio for signed-in users) come with url null for guests.

// -> [{ key, kind: 'primary' | 'flyer' | 'media', ev, gated, downloadUrl, label }]
export function rolloutItems(ev, media = [], { signedIn = false } = {}) {
  if (!ev) return []
  const out = [{ key: 'primary', kind: 'primary', ev, gated: false, downloadUrl: null, label: 'Main flyer' }]
  const asEv = (m) => ({
    id: ev.id, title: ev.title,
    flyer_url: m.poster_url || (m.media_type === 'image' ? m.url : m.thumbnail_url) || ev.flyer_url,
    flyer_media_type: m.media_type === 'video' ? 'video' : 'image',
    flyer_media_url: m.media_type === 'video' ? m.url : null,
  })
  const flyers = media.filter(m => m.is_flyer).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.created_at).localeCompare(String(b.created_at)))
  flyers.forEach((m, i) => out.push({ key: m.id, kind: 'flyer', ev: asEv(m), gated: false, downloadUrl: null, label: `Flyer ${i + 2}` }))
  for (const m of media.filter(x => !x.is_flyer)) {
    if (m.media_type === 'audio') continue // audio has its own player later; listed for download only
    out.push({ key: m.id, kind: 'media', ev: asEv(m), gated: !!m.gated && !m.url, label: m.category === 'live' ? 'Live' : m.category === 'recap' ? 'Recap' : 'Media',
               downloadUrl: signedIn && m.url && (m.media_type === 'video' || m.media_type === 'audio') ? m.url : null })
  }
  return out
}

export const downloads = (media = [], signedIn = false) =>
  signedIn ? media.filter(m => !m.is_flyer && m.url && (m.media_type === 'video' || m.media_type === 'audio')).map(m => ({ id: m.id, url: m.url, type: m.media_type, label: m.title || m.caption || m.category || m.media_type })) : []

// Owner reorder: move ids[i] one step (dir -1 up / +1 down). Returns a new array; out-of-range moves are no-ops.
export function moveItem(ids, i, dir) {
  const j = i + dir
  if (!Array.isArray(ids) || i < 0 || i >= ids.length || j < 0 || j >= ids.length) return ids
  const out = ids.slice(); [out[i], out[j]] = [out[j], out[i]]
  return out
}
