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

// /i/<code> profile invites and named pass links (/p/<name>, /<name>) show the chosen cover too (AFRO Plus: the animated video
// flyer is its cover while the main flyer is a still picture).
{
  const { profileInvitePage, passPage } = await import('../../middleware.js')
  const { clearOgVideoCache } = await import('./flyerMedia.js')
  const R2 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/me/'
  const row = { id: ev.id, title: 'Afro Plus Dancehall', event_date: '2027-01-07', status: 'active', flyer_url: R2 + 'still.jpg', flyer_media_type: 'image', primary_media_id: 'm2' }
  const cover = { event_id: ev.id, media_id: 'm2', media_type: 'video', url: R2 + 'anim.mp4', poster_url: R2 + 'anim-poster.jpg', status: 'approved' }
  const fake = async (url, init = {}) => {
    const u = new URL(String(url))
    if (init.method === 'HEAD') return u.pathname.endsWith('-og.mp4') ? new Response(null, { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': '170000' } }) : new Response(null, { status: 404 })
    if (u.pathname.endsWith('/rpc/get_profile_invite_preview')) return Response.json({ display_name: 'Miracle', inviter_name: 'Thinman', vip_badge: true, event_id: ev.id })
    if (u.pathname.endsWith('/rpc/pass_link_preview')) return Response.json({ event_id: ev.id, label: 'Thinman' })
    if (u.pathname.endsWith('/rpc/event_primary_media')) return Response.json([cover])
    if (u.pathname.endsWith('/rest/v1/events')) return Response.json([row])
    if (u.pathname.endsWith('/api/rsvp/pass-where')) return Response.json({ open: true, event_id: ev.id })
    return Response.json([])
  }
  clearOgVideoCache()
  const ib = await (await profileInvitePage('pAXQLqQ9iU', 'https://highenergy.app', fake)).text()
  assert.match(ib, /og:image" content="[^"]*anim-poster\.jpg&amp;og=1"/, '/i/ uses the cover poster')
  assert.match(ib, /og:video" content="[^"]*anim-og\.mp4"/, '/i/ emits the compact cover video')
  assert.ok(!ib.includes('still.jpg'))
  const real = globalThis.fetch
  globalThis.fetch = fake
  try {
    for (const root of [false, true]) {
      const pb = await (await passPage('afro-jan7', 'https://highenergy.app', fake, { root })).text()
      assert.match(pb, /og:image" content="[^"]*anim-poster\.jpg&amp;og=1"/, 'named pass link uses the cover poster')
      assert.match(pb, /og:video" content="[^"]*anim-og\.mp4"/, 'named pass link emits the compact cover video')
    }
  } finally { globalThis.fetch = real }
  console.log('ogCover invite/pass tests passed')
}
