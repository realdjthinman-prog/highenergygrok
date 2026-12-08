// Link previews use the owner-chosen cover (middleware.js applyCover) and fall back to the main flyer. Run: node src/lib/ogCover.test.mjs
import assert from 'node:assert/strict'
const { applyCover, renderPreviewHtml } = await import('../../middleware.js')

const SB = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/u/me/'
const ev = { id: '11111111-1111-4111-8111-111111111111', title: 'Night', event_date: '2026-12-19', flyer_url: SB + 'main.jpg', flyer_media_type: 'image', primary_media_id: 'm2' }
const reply = (rows, ok = true) => async (url, opts) => { reply.url = url; reply.body = opts?.body; return { ok, json: async () => rows } }

// no cover set -> no request, same object
const plain = { ...ev, primary_media_id: null }
assert.equal(await applyCover(plain, async () => { throw new Error('must not be called') }), plain)
assert.equal(await applyCover(null), null)

// a picture cover -> og:image is the cover
let c = await applyCover(ev, reply([{ event_id: ev.id, media_id: 'm2', media_type: 'image', url: SB + 'promo.jpg' }]))
assert.match(reply.url, /\/rest\/v1\/rpc\/event_primary_media$/); assert.deepEqual(JSON.parse(reply.body), { p_event_ids: [ev.id] })
let html = renderPreviewHtml({ ev: c, id: ev.id, origin: 'https://app.test' })
assert.match(html, /og:image" content="https:\/\/app\.test\/api\/flyer\?s=u%2Fme%2Fpromo\.jpg&amp;og=1"/) // our compressed copy of the cover
assert.ok(!html.includes('main.jpg'), 'the main flyer is not in the preview when a cover is chosen')

// a video cover -> og:image is its still, og:video its MP4
c = await applyCover(ev, reply([{ event_id: ev.id, media_id: 'm2', media_type: 'video', url: SB + 'v.mp4', poster_url: SB + 'v-poster.jpg' }]))
html = renderPreviewHtml({ ev: c, id: ev.id, origin: 'https://app.test' })
assert.match(html, /og:image" content="[^"]*v-poster\.jpg&amp;og=1"/); assert.match(html, /og:video" content="[^"]*v\.mp4"/)

// fall back to the main flyer: the cover is gone / not approved (no row), the request fails, or the network is down
for (const impl of [reply([]), reply(null, false), reply({ message: 'boom' }), async () => { throw new Error('offline') }]) {
  const r = await applyCover(ev, impl)
  assert.equal(r.flyer_url, ev.flyer_url)
  assert.match(renderPreviewHtml({ ev: r, id: ev.id, origin: 'https://app.test' }), /og:image" content="[^"]*main\.jpg&amp;og=1"/)
}
console.log('ogCover tests passed')
