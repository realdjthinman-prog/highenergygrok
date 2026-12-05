// Run: node src/lib/media.test.mjs
import assert from 'node:assert/strict'
import { eventMediaItems, flyerItem, rowItem, mediaUrl, loadEventMedia } from './media.js'

const SB = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/'
const ev = { id: 'e1', title: 'Night', flyer_url: '/storage/flyers/main.jpeg', media_count: 3 }

// main flyer
assert.deepEqual(flyerItem(ev), { key: 'flyer', role: 'flyer', title: 'Night', label: 'Flyer', width: null, height: null, type: 'image', src: '/storage/flyers/main.jpeg', poster: '/storage/flyers/main.jpeg' })
const vf = flyerItem({ ...ev, flyer_url: SB + 'me/v-poster.jpg', flyer_media_type: 'video', flyer_media_url: SB + 'me/v.mp4' })
assert.equal(vf.type, 'video'); assert.equal(vf.src, SB + 'me/v.mp4'); assert.equal(vf.poster, SB + 'me/v-poster.jpg')
assert.equal(flyerItem({ ...ev, flyer_media_type: 'gif', flyer_media_url: SB + 'me/a.gif' }).animated, SB + 'me/a.gif')
assert.equal(flyerItem({ id: 'x' }), null)

// rows -> items (live shapes from list_event_media)
const rows = [
  { id: 'au', media_type: 'audio', category: 'live', url: 'https://highenergy.app/objects/uploads/a.mp3', sort_order: 0, created_at: '1' },
  { id: 'lv', media_type: 'video', category: 'live', url: 'https://highenergy.app/objects/uploads/l.mov', poster_url: null, thumbnail_url: null, sort_order: 0, created_at: '2' },
  { id: 'f2', media_type: 'image', is_flyer: true, url: 'https://highenergy.app/objects/uploads/f2.jpeg', sort_order: 2, created_at: '3' },
  { id: 'f1', media_type: 'image', is_flyer: true, url: SB + 'me/f1.png', sort_order: 1, created_at: '4' },
  { id: 'pr', media_type: 'video', category: 'promo', url: 'https://highenergy.app/objects/reels/r.mp4', sort_order: 0, created_at: '5' },
  { id: 'dup', media_type: 'image', category: 'promo', url: '/storage/flyers/main.jpeg', sort_order: 0, created_at: '6' },
  { id: 'pend', media_type: 'video', category: 'promo', url: 'https://x/p.mp4', status: 'pending' },
  { id: 'bad', media_type: 'pdf', url: 'https://x/a.pdf' },
]
const items = eventMediaItems(ev, rows)
assert.deepEqual(items.map(i => i.key), ['flyer', 'f1', 'f2', 'lv', 'pr', 'au'], 'main, flyers in owner order, media, audio last; dup / pending / unknown dropped')
assert.deepEqual(items.map(i => `${i.type}:${i.role}`), ['image:flyer', 'image:flyer', 'image:flyer', 'video:live', 'video:promo', 'audio:live'])
assert.equal(rowItem({ id: 'r', media_type: 'video', category: 'recap', url: 'u' }).role, 'recap')
assert.equal(rowItem({ id: 'r', media_type: 'video', category: 'weird', url: 'u' }).role, 'promo')
assert.equal(rowItem({ id: 'r', media_type: 'video', url: 'u', status: 'rejected' }), null)
assert.deepEqual(eventMediaItems(ev, null).map(i => i.key), ['flyer'])

// the one resolver
const [main, f1, f2, lv, pr, au] = items
assert.equal(mediaUrl(main, { w: 1280 }), '/api/flyer?u=%2Fstorage%2Fflyers%2Fmain.jpeg&w=1280')
assert.equal(mediaUrl(main, { file: true, name: 'night' }), '/api/flyer?u=%2Fstorage%2Fflyers%2Fmain.jpeg&download=1&name=night')
assert.equal(mediaUrl(f1, { w: 640 }), '/api/flyer?s=me%2Ff1.png&w=640')
assert.equal(mediaUrl(f2, { w: 640 }), '/api/flyer?u=%2Fobjects%2Fuploads%2Ff2.jpeg&w=640')
assert.equal(mediaUrl(lv, { file: true }), '/api/flyer?u=%2Fobjects%2Fuploads%2Fl.mov&raw=1', 'legacy video: same-origin redirect')
assert.equal(mediaUrl(lv, { w: 960 }), '', 'no poster stored')
assert.equal(mediaUrl(pr, { file: true }), '/api/flyer?u=%2Fobjects%2Freels%2Fr.mp4&raw=1')
assert.equal(mediaUrl(au, { file: true }), '/api/flyer?u=%2Fobjects%2Fuploads%2Fa.mp3&raw=1')
assert.equal(mediaUrl(vf, { file: true }), SB + 'me/v.mp4', 'our bucket: direct')
assert.equal(mediaUrl(vf, { w: 960 }), '/api/flyer?s=me%2Fv-poster.jpg&w=960')
assert.equal(mediaUrl({ type: 'video', src: 'https://cdn.example/x.mp4' }, { file: true }), 'https://cdn.example/x.mp4')
assert.equal(mediaUrl(null), '')

// loading: only events that have approved media hit the RPC
let calls = []
const client = { rpc: async (fn, args) => { calls.push([fn, args]); return { data: rows.slice(0, 2), error: null } } }
assert.deepEqual(await loadEventMedia({ id: 'e', media_count: 0 }, client), [])
assert.equal(calls.length, 0)
assert.equal((await loadEventMedia(ev, client)).length, 2)
assert.deepEqual(calls[0], ['list_event_media', { p_event_id: 'e1' }])
assert.deepEqual(await loadEventMedia(ev, { rpc: async () => ({ data: null, error: { message: 'x' } }) }), [])
assert.deepEqual(await loadEventMedia(ev, { rpc: async () => { throw new Error('net') } }), [])
console.log('media tests OK')
