import assert from 'node:assert/strict'
import { rolloutItems, downloads } from './rollout.js'
const ev = { id: 'e', title: 'Night', flyer_url: 'https://x/f.jpg' }
const media = [
  { id: 'b', is_flyer: true, media_type: 'image', url: 'https://x/b.jpg', sort_order: 2, created_at: '2' },
  { id: 'a', is_flyer: true, media_type: 'image', url: 'https://x/a.jpg', sort_order: 1, created_at: '1' },
  { id: 'v', is_flyer: true, media_type: 'video', url: 'https://x/v.mp4', poster_url: 'https://x/v-poster.jpg', sort_order: 3 },
  { id: 'l', is_flyer: false, media_type: 'video', url: null, gated: true, category: 'live', thumbnail_url: 'https://x/t.jpg' },
  { id: 'au', is_flyer: false, media_type: 'audio', url: 'https://x/a.mp3', category: 'recap' },
]
let items = rolloutItems(ev, media)
assert.deepEqual(items.map(i => i.key), ['primary', 'a', 'b', 'v', 'l'], 'primary, owner order, then media (audio not in the strip)')
assert.equal(items[3].ev.flyer_media_type, 'video'); assert.equal(items[3].ev.flyer_url, 'https://x/v-poster.jpg')
assert.ok(items[4].gated, 'guest: live video gated'); assert.equal(items[4].downloadUrl, null)
items = rolloutItems(ev, [{ ...media[3], url: 'https://x/l.mp4', gated: true }], { signedIn: true })
assert.ok(!items[1].gated && items[1].downloadUrl === 'https://x/l.mp4', 'signed in: plays and downloads')
assert.deepEqual(downloads(media, false), []); assert.deepEqual(downloads(media, true).map(d => d.id), ['au'])
console.log('rollout tests passed')
import { moveItem } from './rollout.js'
assert.deepEqual(moveItem(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b'])
assert.deepEqual(moveItem(['a', 'b', 'c'], 0, -1), ['a', 'b', 'c'])
assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 1), ['a', 'b', 'c'])
console.log('moveItem tests passed')
