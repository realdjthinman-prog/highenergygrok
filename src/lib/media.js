// One media model for the full-screen viewer and Save.
//
//   item = { key, type: 'image' | 'video' | 'audio', role: 'flyer' | 'promo' | 'live' | 'recap',
//            src, poster, width, height, title, label, animated? }
//
// `src` / `poster` are the STORED urls (as in the database). Every url the browser touches goes through
// mediaUrl(): today that means the /api/flyer proxy for highenergy.app files and Supabase public urls as-is; a move to
// a single Cloudflare R2 bucket (or recap / audio hosting) only changes mediaUrl(), not the viewer or Save.
import { flyerSrc, SUPABASE_FLYERS } from './flyer.js'
import { eventMedia } from './flyerMedia.js'

const ROLES = ['promo', 'live', 'recap']
const TYPES = ['image', 'video', 'audio']

function legacyPath(u) {
  if (u.startsWith('/')) return u.startsWith('//') ? null : u
  try {
    const x = new URL(u)
    return x.hostname === 'highenergy.app' || x.hostname === 'www.highenergy.app' ? x.pathname : null
  } catch { return null }
}

// The one source-URL resolver.
//   mediaUrl(item, { w })            image to display (resized WebP), or the poster of a video
//   mediaUrl(item, { file: true })   the original file (video / audio playback; any type for Save)
export function mediaUrl(item, { w, file = false, name } = {}) {
  if (!item) return ''
  const raw = String((!file && item.type !== 'image' ? item.poster : item.src) || '').trim()
  if (!raw) return ''
  if (!file) return flyerSrc(raw, { w }) // images and posters: resized through the proxy where we can
  if (item.type === 'image') {
    const base = flyerSrc(raw)
    return base.startsWith('/api/flyer') ? `${base}&download=1&name=${encodeURIComponent(name || 'flyer')}` : base
  }
  // video / audio: highenergy.app answers CORP same-origin (and 302s to a signed, 1-hour storage url), so a <video>
  // on our origin cannot load it directly. /api/flyer?raw=1 hands back a fresh redirect to that signed url.
  if (raw.startsWith(SUPABASE_FLYERS)) return raw
  const path = legacyPath(raw)
  if (path !== null) return `/api/flyer?u=${encodeURIComponent(path)}&raw=1`
  return raw
}


// Main flyer as an item: still image, animated GIF / WebP (shown as an image, animated file in `animated`) or video.
export function flyerItem(ev) {
  if (!ev?.flyer_url && !ev?.flyer_media_url) return null
  const m = eventMedia(ev)
  const base = { key: 'flyer', role: 'flyer', title: ev.title || '', label: 'Flyer', width: ev.flyer_width || null, height: ev.flyer_height || null }
  if (m.type === 'video') return { ...base, type: 'video', src: m.mediaUrl, poster: m.posterUrl }
  return { ...base, type: 'image', src: ev.flyer_url, poster: ev.flyer_url, ...(m.type === 'gif' ? { animated: m.mediaUrl } : {}) }
}

// list_event_media row -> item (null for anything unusable). The RPC only ever returns APPROVED rows.
export function rowItem(r, ev) {
  if (!r?.url || !TYPES.includes(r.media_type)) return null
  if (r.status && r.status !== 'approved') return null // belt and braces; the RPC / RLS already filter
  if (r.category === 'birthday' || r.source === 'party_flyer') return null // birthday package flyers belong only on package links
  const role = r.is_flyer ? 'flyer' : ROLES.includes(r.category) ? r.category : 'promo'
  const poster = r.media_type === 'image' ? r.url : (r.poster_url || r.thumbnail_url || '')
  return {
    key: r.id, type: r.media_type, role, src: r.url, poster,
    width: r.width || null, height: r.height || null,
    title: r.title || r.caption || ev?.title || '',
    label: role === 'flyer' ? 'Flyer' : role === 'live' ? 'Live' : role === 'recap' ? 'Recap' : 'Promo',
  }
}

// The viewer's list: main flyer first, then extra flyers in the owner's order, then promo / live / recap media in the
// RPC's order. Audio is kept in the model (a stub player) and goes last.
export function eventMediaItems(ev, rows = []) {
  const out = []
  const main = flyerItem(ev)
  if (main) out.push(main)
  // With a cover chosen, `main` is the cover; the event's own main flyer follows it (see lib/primaryMedia.js).
  const o = ev?.flyer_original ? flyerItem({ ...ev, ...ev.flyer_original }) : null
  const original = o ? { ...o, key: 'flyer-main' } : null
  if (original && original.src !== main?.src) out.push(original)
  const list = Array.isArray(rows) ? rows : []
  const items = list.map(r => rowItem(r, ev)).filter(Boolean)
  const byOrder = (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.created_at).localeCompare(String(b.created_at))
  const flyers = list.filter(r => r?.is_flyer).sort(byOrder).map(r => items.find(i => i.key === r.id)).filter(Boolean)
  const seen = new Set([main?.src, main?.animated, original?.src, original?.animated].filter(Boolean))
  for (const i of [...flyers, ...items.filter(i => i.role !== 'flyer' && i.type !== 'audio'), ...items.filter(i => i.role !== 'flyer' && i.type === 'audio')]) {
    if (seen.has(i.src)) continue // the main flyer also stored as a promo row
    seen.add(i.src)
    out.push(i)
  }
  return out
}

// Fetch the approved media for an event (only when it has any). Pending / rejected rows never leave the database:
// anon cannot select event_media at all, and list_event_media() returns status = 'approved' rows only.
export async function loadEventMedia(ev, client) {
  if (!ev?.id || !(ev.media_count > 0) || !client) return []
  try {
    const { data, error } = await client.rpc('list_event_media', { p_event_id: ev.id })
    return !error && Array.isArray(data) ? data : []
  } catch { return [] }
}
