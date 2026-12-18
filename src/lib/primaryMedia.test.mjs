// Cover ("primary") media: which rows qualify, how it replaces the flyer on an event, and the fallbacks. Run: node src/lib/primaryMedia.test.mjs
import assert from 'node:assert/strict'
import { coverFields, isCoverCandidate, withPrimaryMedia, applyPrimaryMedia, isCover } from './primaryMedia.js'
import { eventMediaItems, flyerItem } from './media.js'
import { eventMedia, ogVideoUrl } from './flyerMedia.js'

const SB = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/u/me/'
const ev = { id: 'e1', title: 'Night', flyer_url: SB + 'main.jpg', flyer_media_type: 'image', flyer_media_url: null, blur_data_url: 'data:image/webp;base64,AAA', flyer_width: 1000, flyer_height: 1250, media_count: 3, primary_media_id: null }
const pic = { id: 'm1', media_type: 'image', url: SB + 'promo.jpg', width: 800, height: 800, status: 'approved' }
const vid = { id: 'm2', media_type: 'video', url: SB + 'v.mp4', poster_url: SB + 'v-poster.jpg', width: 720, height: 1280 }
const gif = { id: 'm3', media_type: 'image', url: SB + 'a.gif', poster_url: SB + 'a-poster.jpg' }
const liveNoPoster = { id: 'm4', media_type: 'video', url: 'https://highenergy.app/objects/uploads/live.mov', poster_url: null, thumbnail_url: null }
const liveThumb = { id: 'm5', media_type: 'video', url: 'https://highenergy.app/objects/uploads/live2.mov', thumbnail_url: 'https://highenergy.app/objects/uploads/live2.jpg' }

// which rows can be a cover
assert.deepEqual(coverFields(pic), { flyer_url: SB + 'promo.jpg', flyer_media_type: 'image', flyer_media_url: null, flyer_width: 800, flyer_height: 800, blur_data_url: null })
assert.deepEqual(coverFields(vid), { flyer_url: SB + 'v-poster.jpg', flyer_media_type: 'video', flyer_media_url: SB + 'v.mp4', flyer_width: 720, flyer_height: 1280, blur_data_url: null })
assert.equal(coverFields(gif).flyer_media_type, 'gif'); assert.equal(coverFields(gif).flyer_url, SB + 'a-poster.jpg'); assert.equal(coverFields(gif).flyer_media_url, SB + 'a.gif')
assert.equal(coverFields(liveNoPoster), null, 'a video with no still image cannot be the cover')
assert.equal(coverFields(liveThumb).flyer_url, 'https://highenergy.app/objects/uploads/live2.jpg', 'thumbnail works as the still')
assert.equal(coverFields({ ...pic, status: 'pending' }), null, 'only approved media')
assert.equal(coverFields({ ...pic, status: 'rejected' }), null)
assert.equal(coverFields({ id: 'a', media_type: 'audio', url: 'https://x/a.mp3' }), null, 'audio is never a cover')
assert.equal(coverFields(null), null); assert.equal(coverFields({ media_type: 'image', url: '' }), null)
assert.equal(isCoverCandidate(pic), true); assert.equal(isCoverCandidate(liveNoPoster), false); assert.equal(isCoverCandidate({ ...pic, status: 'pending' }), false)
assert.equal(isCoverCandidate(null), false)

// no cover -> the very same object (the current behaviour, untouched)
assert.equal(withPrimaryMedia(ev, null), ev)
assert.equal(withPrimaryMedia(ev, liveNoPoster), ev, 'an unusable row changes nothing')
assert.equal(withPrimaryMedia(null, pic), null)

// a cover replaces what the card, viewer, share and link previews read
const c = withPrimaryMedia(ev, pic)
assert.equal(c.flyer_url, SB + 'promo.jpg'); assert.equal(c.blur_data_url, null, 'the old flyer\'s blur preview is dropped'); assert.equal(c.title, 'Night')
assert.equal(c.flyer_original.flyer_url, SB + 'main.jpg'); assert.equal(c.flyer_original.blur_data_url, ev.blur_data_url)
assert.equal(ev.flyer_url, SB + 'main.jpg', 'the input is not mutated')
// video cover: card shows the still, viewer / og:video use the file
const v = withPrimaryMedia(ev, vid)
assert.equal(v.flyer_url, SB + 'v-poster.jpg'); assert.equal(eventMedia(v).type, 'video'); assert.equal(eventMedia(v).mediaUrl, SB + 'v.mp4')
assert.equal(ogVideoUrl(v), SB + 'v.mp4', 'link previews use the cover video (MP4)')
assert.equal(flyerItem(v).type, 'video'); assert.equal(flyerItem(v).poster, SB + 'v-poster.jpg')
// switching covers keeps the ORIGINAL flyer, and clearing restores it exactly
const v2 = withPrimaryMedia(v, pic)
assert.equal(v2.flyer_original.flyer_url, SB + 'main.jpg'); assert.equal(v2.flyer_url, SB + 'promo.jpg'); assert.equal(v2.flyer_media_type, 'image')
const back = withPrimaryMedia(v2, null)
assert.equal(back.flyer_url, ev.flyer_url); assert.equal(back.blur_data_url, ev.blur_data_url); assert.equal(back.flyer_media_type, 'image')
assert.ok(!('flyer_original' in back) && !('primary_media_applied' in back), 'restored row carries no overlay marker')
assert.equal(isCover({ primary_media_id: 'm1' }, { id: 'm1' }), true); assert.equal(isCover({ primary_media_id: 'm1' }, { id: 'm2' }), false); assert.equal(isCover({}, { id: 'm1' }), false)

// the viewer list: the cover first, the main flyer next (once), the cover is not repeated from the rows
const rows = [
  { id: 'f1', media_type: 'image', is_flyer: true, url: SB + 'f1.png', sort_order: 1, created_at: '1' },
  { ...pic, category: 'promo', sort_order: 2, created_at: '2' },
  { id: 'mainRow', media_type: 'image', category: 'promo', url: SB + 'main.jpg', sort_order: 3, created_at: '3' },
]
assert.deepEqual(eventMediaItems(ev, rows).map(i => i.key), ['flyer', 'f1', 'm1'], 'no cover: as before')
const items = eventMediaItems(c, rows)
assert.deepEqual(items.map(i => i.key), ['flyer', 'flyer-main', 'f1'], 'cover, then the main flyer, then the rest; the cover row and the main-flyer copy are not repeated')
assert.equal(items[0].src, SB + 'promo.jpg'); assert.equal(items[1].src, SB + 'main.jpg')
const gifItems = eventMediaItems(withPrimaryMedia(ev, gif), [{ ...gif, category: 'promo', created_at: '1' }])
assert.deepEqual(gifItems.map(i => i.key), ['flyer', 'flyer-main'], 'an animated cover is not listed twice')

// applying covers to a loaded feed
let calls = 0
const client = (data, error = null) => ({ rpc: async (fn, args) => { calls++; assert.equal(fn, 'event_primary_media'); client.last = args; return { data, error } } })
const feed = [ev, { ...ev, id: 'e2', primary_media_id: 'm1' }, { ...ev, id: 'e3', primary_media_id: 'm2' }]
const out1 = await applyPrimaryMedia(client([{ event_id: 'e2', media_id: 'm1', ...pic }]), feed)
assert.equal(calls, 1); assert.deepEqual(client.last, { p_event_ids: ['e2', 'e3'] }, 'asks only about events that have a cover')
assert.equal(out1[0], ev, 'events without a cover are returned untouched')
assert.equal(out1[1].flyer_url, SB + 'promo.jpg')
assert.equal(out1[2].flyer_url, ev.flyer_url, 'a cover the database no longer returns (not approved / removed) falls back to the main flyer')
calls = 0
assert.deepEqual(await applyPrimaryMedia(client([]), [ev]), [ev]); assert.equal(calls, 0, 'no covers -> no request at all')
assert.equal((await applyPrimaryMedia(client(null, { message: 'function does not exist' }), feed))[1], feed[1], 'rpc error (migration not applied) -> main flyers')
assert.equal((await applyPrimaryMedia({ rpc: async () => { throw new Error('offline') } }, feed))[1], feed[1], 'network error -> main flyers')
console.log('primaryMedia tests passed')

// video cover without stored dimensions preserves the event's known flyer_width / flyer_height (avoids mobile layout shift)
const vidNoDims = { id: 'm6', media_type: 'video', url: SB + 'v2.mp4', poster_url: SB + 'v2-poster.jpg', width: null, height: null }
const vKeepDims = withPrimaryMedia(ev, vidNoDims)
assert.equal(vKeepDims.flyer_width, 1000)
assert.equal(vKeepDims.flyer_height, 1250)
assert.equal(vKeepDims.flyer_media_type, 'video')
assert.equal(vKeepDims.flyer_media_url, SB + 'v2.mp4')
