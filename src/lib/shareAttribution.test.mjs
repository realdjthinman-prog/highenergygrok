// Share links with utm_source / utm_medium / utm_campaign + ref, the visit side (parse, remember, hand over) and the link preview staying intact.
// Run: node src/lib/shareAttribution.test.mjs
import assert from 'node:assert/strict'
import { SHARE_CHANNELS, campaignOf, userRef, passRef, makeAttribution, attributionQuery, attributedUrl, attributedEventUrl, parseAttribution, rememberTouch, pendingTouches, syncTouches, resetTouchSync, TOUCH_KEY, TOUCH_TTL_MS, isMissingRpc } from './shareAttribution.js'
import { buildEventShare, eventShareUrl } from './eventShare.js'
import { eventLink as waLink, buildWhatsAppShare } from './whatsappShare.js'
import { eventLink, focusTarget } from './shareSource.js'
import { storyStickerLink } from './storyImage.js'

const ID = '6a718b46-53f1-43d3-9efb-83a51376f364'
const OTHER = '11111111-2222-4333-8444-555555555555'
const ev = { id: ID, title: 'Afro Plus Dancehall', slug: 'afro-plus-dancehall-jan-7', event_date: '2027-01-07', start_time: '21:00', venue: 'The Office', city: 'Detroit' }
const O = 'https://highenergy.app'

// channels
assert.deepEqual(SHARE_CHANNELS.map(c => c.key), ['whatsapp', 'instagram', 'facebook', 'x', 'sms', 'copy', 'native'])

// campaign = the event's slug, else its title as a slug, never empty
assert.equal(campaignOf(ev), 'afro-plus-dancehall-jan-7')
assert.equal(campaignOf({ title: 'Café Noël — Soca & Sound!' }), 'cafe-noel-soca-sound')
assert.equal(campaignOf({}), 'event')
assert.ok(campaignOf({ title: 'x'.repeat(200) }).length <= 60)

// refs
assert.equal(userRef('6a718b46-53f1-43d3-9efb-83a51376f364'), 'u6a718b46')
assert.equal(userRef(''), ''); assert.equal(userRef('nope'), '')
assert.equal(passRef('Benga'), 'pass-benga'); assert.equal(passRef(''), ''); assert.equal(passRef('a b/c<d>'), 'pass-abcd')

// links: source / medium / campaign (+ ref), in that order, on the public site
assert.equal(attributedEventUrl(ID, makeAttribution('whatsapp', ev), O), O + '/e/' + ID + '?utm_source=whatsapp&utm_medium=social&utm_campaign=afro-plus-dancehall-jan-7')
assert.equal(attributedEventUrl(ID, makeAttribution('instagram', ev, 'u6a718b46'), O), O + '/e/' + ID + '?utm_source=instagram&utm_medium=story&utm_campaign=afro-plus-dancehall-jan-7&ref=u6a718b46')
for (const [ch, medium] of [['facebook', 'social'], ['x', 'social'], ['sms', 'sms'], ['copy', 'link'], ['native', 'share']]) assert.ok(attributedEventUrl(ID, makeAttribution(ch, ev), O).includes('utm_source=' + ch + '&utm_medium=' + medium), ch)
assert.equal(makeAttribution('bogus', ev).source, 'native', 'an unknown button falls back to the share sheet')
assert.equal(attributionQuery(null), ''); assert.equal(attributionQuery({ source: '' }), '')
assert.equal(attributedUrl('/p/benga', makeAttribution('x', { slug: 'afro-night' }, 'pass-benga'), O), O + '/p/benga?utm_source=x&utm_medium=social&utm_campaign=afro-night&ref=pass-benga')
assert.equal(attributedUrl('/p/benga?k=1', makeAttribution('x', { slug: 'a' }), O), O + '/p/benga?k=1&utm_source=x&utm_medium=social&utm_campaign=a')
assert.ok(!attributionQuery({ source: 'x', ref: 'a b<script>' }).includes('<'), 'ref is cleaned')

// the older link builders accept an attribution object and still take the old tags
const wa = makeAttribution('whatsapp', ev, 'u6a718b46')
assert.equal(eventShareUrl(ev, O, wa), attributedEventUrl(ID, wa, O))
assert.equal(buildEventShare(ev, new Date('2026-12-03T17:00:00Z'), O, makeAttribution('copy', ev)).copyText.split('\n').pop(), attributedEventUrl(ID, makeAttribution('copy', ev), O))
assert.equal(waLink(ev, O, wa), attributedEventUrl(ID, wa, O))
assert.equal(buildWhatsAppShare([ev], { now: new Date('2026-12-03T17:00:00Z'), src: wa }).text, O + '/afro-plus-dancehall', 'single-event WhatsApp is link-only event-name URL with no tracking tags')
assert.equal(eventLink(ID, wa), attributedEventUrl(ID, wa, O))
assert.equal(eventShareUrl(ev, O, 'copy'), O + '/e/' + ID + '?src=copy', 'old tags unchanged')
assert.equal(storyStickerLink(ev, 'u6a718b46'), O + '/e/' + ID + '?utm_source=instagram&utm_medium=story&utm_campaign=afro-plus-dancehall-jan-7&ref=u6a718b46')
assert.equal(storyStickerLink(ev).includes('ref='), false, 'no ref for a plain account')

// the redirect into the swiper keeps every param (the id stays first)
const q = '?utm_source=whatsapp&utm_medium=social&utm_campaign=c&ref=u6a718b46'
assert.equal(focusTarget(ID, q), '/?focus=' + ID + '&utm_source=whatsapp&utm_medium=social&utm_campaign=c&ref=u6a718b46')

// reading a landing URL
assert.deepEqual(parseAttribution(q), { source: 'whatsapp', medium: 'social', campaign: 'c', ref: 'u6a718b46' })
assert.deepEqual(parseAttribution('?src=wa'), { source: 'whatsapp', medium: 'social', campaign: '', ref: '' }, 'old ?src=wa')
assert.equal(parseAttribution('?src=story').source, 'instagram'); assert.equal(parseAttribution('?src=share').source, 'native'); assert.equal(parseAttribution('?src=qr').source, 'qr')
assert.deepEqual(parseAttribution('?ref=pass-benga'), { source: 'link', medium: '', campaign: '', ref: 'pass-benga' }, 'a ref alone still counts')
assert.equal(parseAttribution(''), null); assert.equal(parseAttribution('?focus=' + ID), null); assert.equal(parseAttribution('?src=bogus'), null); assert.equal(parseAttribution('?utm_campaign=x'), null)
assert.equal(parseAttribution('?utm_source=WhatsApp%20!!&ref=a%20b').source, 'whatsapp', 'lower-cased and cleaned')
assert.ok(parseAttribution('?utm_source=' + 'a'.repeat(100)).source.length <= 32)
assert.ok(parseAttribution('?ref=' + 'a'.repeat(300)).ref.length <= 80)

// touches kept on the device
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m } }
{
  const st = mem(); const t0 = 1_800_000_000_000
  assert.equal(rememberTouch('not-a-uuid', { source: 'x' }, { storage: st, now: t0 }), false)
  assert.equal(rememberTouch(ID, null, { storage: st, now: t0 }), false)
  assert.equal(rememberTouch(ID, { source: 'whatsapp', medium: 'social', ref: 'u6a718b46' }, { storage: st, now: t0 }), true)
  assert.deepEqual(pendingTouches({ storage: st, now: t0 + 1000 }), [{ eventId: ID, source: 'whatsapp', medium: 'social', ref: 'u6a718b46', at: t0 }])
  assert.equal(rememberTouch(ID, { source: 'copy', medium: 'link', ref: '' }, { storage: st, now: t0 + 5 }), false, 'a promoter link is not replaced by a plain one')
  assert.equal(rememberTouch(ID, { source: 'sms', medium: 'sms', ref: 'u99999999' }, { storage: st, now: t0 + 10 }), true, 'another promoter link replaces it')
  assert.equal(pendingTouches({ storage: st, now: t0 + 20 })[0].source, 'sms')
  assert.deepEqual(pendingTouches({ storage: st, now: t0 + TOUCH_TTL_MS + 100 }), [], 'expires after 30 days')
  st._m.set(TOUCH_KEY, '{not json'); assert.deepEqual(pendingTouches({ storage: st, now: t0 }), [], 'bad storage is ignored')
  assert.equal(rememberTouch(ID, { source: 'x' }, { storage: null, now: t0 }), true, 'no storage: nothing breaks')
  // at most 20 are kept, newest first
  const s2 = mem()
  for (let i = 0; i < 30; i++) rememberTouch('00000000-0000-4000-8000-' + String(i).padStart(12, '0'), { source: 'x' }, { storage: s2, now: t0 + i })
  const kept = pendingTouches({ storage: s2, now: t0 + 40 }); assert.equal(kept.length, 20); assert.ok(kept.every(k => k.at >= t0 + 10))
}

// handing touches to the database: success clears them, a missing function keeps them and stops, an error keeps and goes on
{
  const t0 = Date.now()
  const calls = []
  const ok = { rpc: async (fn, args) => { calls.push([fn, args]); return { error: null } } }
  let st = mem(); rememberTouch(ID, { source: 'whatsapp', medium: 'social', ref: 'u6a718b46' }, { storage: st, now: t0 }); rememberTouch(OTHER, { source: 'x', medium: 'social', ref: '' }, { storage: st, now: t0 })
  resetTouchSync()
  assert.equal(await syncTouches(ok, { storage: st, now: t0 + 1000 }), 2)
  assert.equal(calls[0][0], 'share_touch'); assert.equal(calls[0][1].p_source.length > 0, true)
  assert.ok(calls.some(([, a]) => a.p_event_id === ID && a.p_ref === 'u6a718b46' && a.p_medium === 'social' && a.p_at === new Date(t0).toISOString()))
  assert.deepEqual(pendingTouches({ storage: st, now: t0 + 1000 }), [], 'sent touches are cleared')
  st = mem(); rememberTouch(ID, { source: 'x' }, { storage: st, now: t0 }); resetTouchSync()
  const missing = { rpc: async () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.share_touch' } }) }
  assert.equal(await syncTouches(missing, { storage: st, now: t0 + 1 }), 0)
  assert.equal(pendingTouches({ storage: st, now: t0 + 1 }).length, 1, 'kept until the SQL is applied')
  let n = 0; const counting = { rpc: async () => { n++; return { error: null } } }
  assert.equal(await syncTouches(counting, { storage: st, now: t0 + 2 }), 0); assert.equal(n, 0, 'stops trying for this page load once the function is missing')
  resetTouchSync()
  const boom = { rpc: async () => { throw new Error('offline') } }
  assert.equal(await syncTouches(boom, { storage: st, now: t0 + 3 }), 0); assert.equal(pendingTouches({ storage: st, now: t0 + 3 }).length, 1, 'offline: kept, no throw')
  assert.equal(await syncTouches(null, { storage: st }), 0)
  assert.ok(isMissingRpc({ code: '42883' }) && isMissingRpc({ message: 'permission denied for function' }) && !isMissingRpc({ code: '23503' }) && !isMissingRpc(null))
  resetTouchSync()
}

// link previews: the preview page of a share link with every param is the same card as the plain link (flyer image, title, canonical without params)
{
  const mod = await import('../../middleware.js')
  const real = globalThis.fetch
  const row = { id: 'abc-1', title: 'AFRO PLUS DANCEHALL', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00', venue: 'The Office', city: 'Detroit', flyer_url: '/storage/flyers/img_2838.jpeg' }
  globalThis.fetch = async (url) => new Response(String(url).includes('id=eq.abc-1') ? JSON.stringify([row]) : '[]', { status: 200 })
  const get = async (path, ua) => { const r = await mod.default(new Request('https://hes.example' + path, { headers: { 'user-agent': ua } })); return { r, html: await r.text() } }
  try {
    for (const ua of ['WhatsApp/2.24.1', 'facebookexternalhit/1.1', 'Twitterbot/1.0', 'Mozilla/5.0 (compatible; Applebot/0.1)']) {
      const plain = await get('/e/abc-1', ua)
      const tagged = await get('/e/abc-1?utm_source=whatsapp&utm_medium=social&utm_campaign=afro-plus&ref=u6a718b46', ua)
      assert.equal(tagged.r.status, 200, ua)
      assert.equal(tagged.html, plain.html, 'same preview with the tags: ' + ua)
      assert.ok(tagged.html.includes('og:image" content="https://hes.example/api/flyer?u=%2Fstorage%2Fflyers%2Fimg_2838.jpeg&amp;og=1"'), 'flyer image in og:image')
      assert.ok(tagged.html.includes('twitter:card" content="summary_large_image"') && tagged.html.includes('twitter:image'), 'twitter card with the flyer')
      assert.ok(tagged.html.includes('og:url" content="https://highenergy.app/e/abc-1"') && !tagged.html.includes('utm_'), 'canonical / og:url never carry the tags')
    }
    // a real browser with the tags is passed straight to the app (which counts the visit)
    const human = await get('/e/abc-1?utm_source=whatsapp&ref=u6a718b46', 'Mozilla/5.0 (iPhone) Safari')
    assert.equal(human.r.headers.get('x-middleware-next'), '1')
  } finally { globalThis.fetch = real }
}
console.log('shareAttribution tests passed')
