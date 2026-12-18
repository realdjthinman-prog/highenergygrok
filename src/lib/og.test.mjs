// Tests for the per-event link-preview middleware (middleware.js). Run: node src/lib/og.test.mjs
import assert from 'node:assert/strict'
import { flyerSrc, flyerAbsolute } from './flyer.js'
const mod = await import('../../middleware.js')
const { default: middleware, isCrawler, describeEvent, describeSharePreview, renderPreviewHtml, fetchEvent, resolveMergedId, config } = mod

// flyer URLs: legacy highenergy.app paths go through our same-origin proxy, full URLs are untouched
assert.equal(flyerSrc('/storage/flyers/a.jpeg'), '/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg')
assert.equal(flyerSrc('https://highenergy.app/objects/uploads/x-1.png', { w: 1600 }), '/api/flyer?u=%2Fobjects%2Fuploads%2Fx-1.png&w=1600')
assert.equal(flyerSrc('https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/me/a.png', { w: 640 }), '/api/flyer?s=me%2Fa.png&w=640')
assert.equal(flyerSrc('https://x.supabase.co/storage/v1/object/public/flyers/a.png'), 'https://x.supabase.co/storage/v1/object/public/flyers/a.png')
assert.equal(flyerSrc('//cdn.example/a.png'), 'https://cdn.example/a.png')
assert.equal(flyerSrc(''), ''); assert.equal(flyerSrc(null), '')
assert.equal(flyerAbsolute('/storage/flyers/a.jpeg'), 'https://highenergy.app/storage/flyers/a.jpeg')
assert.equal(flyerAbsolute('https://x.supabase.co/a.png'), 'https://x.supabase.co/a.png')
// proxy only fetches known legacy paths
const { parseRequest } = await import('../../api/flyer.js')
assert.deepEqual(parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg'), { url: 'https://highenergy.app/storage/flyers/a.jpeg', key: '/storage/flyers/a.jpeg', w: 960, download: false, name: 'flyer', raw: false, og: false })
assert.equal(parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg&w=99999').w, 1920)
// widths snap up to 320/480/640/960/1280/1920; the source is always the original, never a thumbnail
for (const [ask, got] of [[1, 320], [400, 480], [480, 480], [481, 640], [900, 960], [1000, 1280], [1600, 1920]]) assert.equal(parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg&w=' + ask).w, got, String(ask))
assert.equal(parseRequest('/api/flyer?u=%2Fobjects%2Fuploads%2Fa.jpeg-thumb.webp'), null)
assert.equal(parseRequest('/api/flyer?s=me%2Fa.png&w=640').url, 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/me/a.png')
for (const bad of ['../x', 'a/../../b', 'a b', 'https://evil.example/x', 'a.png-thumb.webp']) assert.equal(parseRequest('/api/flyer?s=' + encodeURIComponent(bad)), null, bad)
for (const bad of ['', 'https://evil.example/a.png', '/etc/passwd', '/storage/flyers/../../admin', '/storage/flyers//x', '//evil.example/storage/flyers/a', '/storage/flyers/a b']) assert.equal(parseRequest('/api/flyer?u=' + encodeURIComponent(bad)), null, bad)

// crawler detection
for (const ua of ['facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', 'Twitterbot/1.0', 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) facebookexternalhit/1.1 Facebot Twitterbot/1.0', 'WhatsApp/2.23.20.0', 'Slackbot-LinkExpanding 1.0', 'Mozilla/5.0 (compatible; Discordbot/2.0)', 'TelegramBot (like TwitterBot)', 'LinkedInBot/1.0']) assert.ok(isCrawler(ua), ua)
for (const ua of ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1', 'Mozilla/5.0 (Linux; Android 14) Chrome/124.0 Mobile Safari/537.36', 'curl/8.5.0', '', undefined]) assert.ok(!isCrawler(ua), String(ua))

// description / html
const ev = { id: 'abc-1', title: 'AFRO PLUS DANCEHALL "BASH" <3', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00', end_time: '02:00', venue: 'The Office Ultra Lounge', city: 'Detroit', flyer_url: '/storage/flyers/img_2838.jpeg', performers: ['DJ A', { name: 'B Sound' }, 'C', 'D', 'E'] }
const now = new Date('2026-12-03T17:00:00Z')
assert.equal(describeEvent(ev, now), 'Sat, Dec 12 at 9 PM – 2 AM · The Office Ultra Lounge, Detroit · Dancehall · With DJ A, B Sound, C, D and 1 more')
assert.equal(describeEvent({ event_date: '2026-12-12', venue: 'V' }, now), 'Sat, Dec 12 · V')
const html = renderPreviewHtml({ ev, id: 'abc-1', origin: 'https://hes.example', now })
for (const needle of [
  '<meta property="og:title" content="Afro Plus Dancehall &quot;Bash&quot; &lt;3">',
  '<meta name="description" content="Sat, Dec 12 at 9 PM – 2 AM · The Office Ultra Lounge, Detroit · Dancehall · With DJ A, B Sound, C, D and 1 more">',
  '<meta property="og:description" content="Dec 12 · The Office Ultra Lounge">',
  '<meta name="twitter:description" content="Dec 12 · The Office Ultra Lounge">',
  '<title>Afro Plus Dancehall &quot;Bash&quot; &lt;3 · Dancehall · The Office Ultra Lounge, Detroit · High Energy Events</title>',
  '<meta property="og:image" content="https://hes.example/api/flyer?u=%2Fstorage%2Fflyers%2Fimg_2838.jpeg&amp;og=1">',
  '<meta property="og:image:secure_url" content="https://hes.example/api/flyer?u=%2Fstorage%2Fflyers%2Fimg_2838.jpeg&amp;og=1">',
  '<meta property="og:image:type" content="image/jpeg">',
  '<meta property="og:url" content="https://highenergy.app/e/abc-1">',
  '<link rel="canonical" href="https://highenergy.app/e/abc-1">',
  '<meta name="twitter:card" content="summary_large_image">',
  '<meta name="theme-color" content="#080808">',
]) assert.ok(html.includes(needle), 'missing ' + needle)
assert.ok(!html.includes('<3"'), 'title is escaped')
// og:image size/type: known only when the flyer size is stored (never guessed); the default card has its own size
assert.ok(!html.includes('og:image:width'), 'no stored size -> no width/height')
const sized = renderPreviewHtml({ ev: { ...ev, flyer_width: 1200, flyer_height: 1500 }, id: 'abc-1', origin: 'https://hes.example', now })
for (const needle of ['<meta property="og:image:width" content="640">', '<meta property="og:image:height" content="800">']) assert.ok(sized.includes(needle), needle)
const other = renderPreviewHtml({ ev: { ...ev, flyer_url: 'https://cdn.example/a.png', flyer_width: 1200, flyer_height: 1500 }, id: 'abc-1', origin: 'https://hes.example', now })
assert.ok(other.includes('og:image" content="https://cdn.example/a.png"') && !other.includes('og:image:type') && !other.includes('og:image:width'), 'foreign host: used as is, nothing claimed about it')
const generic = renderPreviewHtml({ ev: null, id: 'zzz', origin: 'https://hes.example', now })
assert.ok(generic.includes('og:image:width" content="1200"') && generic.includes('og:image:type" content="image/png"'))
assert.ok(generic.includes('og:image" content="https://hes.example/og-default.png"') && generic.includes('og:title" content="High Energy Events"'), 'unknown event -> branded fallback')
const noFlyer = renderPreviewHtml({ ev: { ...ev, flyer_url: null }, id: 'abc-1', origin: 'https://hes.example', now })
assert.ok(noFlyer.includes('og:image" content="https://hes.example/og-default.png"'), 'no flyer -> branded fallback')

// the flyer on the preview page is a link to the same place as "Open in High Energy Events"
{
  const flyerLink = (page) => { const m = page.match(/<a href="([^"]*)"><img src="[^"]*" alt="Flyer for [^"]*" style="max-width:100%;height:auto"><\/a>/); return m ? m[1] : null }
  const captionOpen = (page) => (page.match(/<a href="([^"]*)" style="color:#e6a817">Open in High Energy Events<\/a>/) || [])[1]
  assert.ok(html.includes('<img '), 'event preview shows the flyer')
  assert.equal(flyerLink(html), '/?focus=abc-1&amp;app=1', 'flyer links to the event on the site')
  assert.equal(flyerLink(html), captionOpen(html), 'flyer link matches the caption link')
  assert.ok(!noFlyer.includes('<img '), 'no flyer -> no flyer image')
  const { packagePreview, invitePreview } = await import('./packagePreview.js')
  const { passPreview } = await import('./passPreview.js')
  const pk = { ...ev, id: 'abc-1', ticket_pricing_tiers: [{ id: 'birthday', name: 'Birthday Package', price: 150, package: { type: 'birthday', slug: 'birthday', seats: 4 } }] }
  const pp = packagePreview(pk, 'birthday')
  assert.ok(pp, 'package fixture'); if (pp) { const h = renderPreviewHtml({ ev: pk, id: 'abc-1', origin: 'https://hes.example', now, override: pp }); assert.equal(flyerLink(h), '/?focus=abc-1&amp;package=birthday&amp;app=1'); assert.equal(flyerLink(h), captionOpen(h)) }
  const ip = invitePreview({ honoree_first: 'Keisha', event_id: 'abc-1' }, ev, 'tokentokentoken1234')
  assert.ok(ip, 'invite fixture'); if (ip) { const h = renderPreviewHtml({ ev: ip.ev, id: 'abc-1', origin: 'https://hes.example', now, override: ip.override }); assert.equal(flyerLink(h), '/claim/tokentokentoken1234?app=1'); assert.equal(flyerLink(h), captionOpen(h)) }
  const ps = passPreview({ label: 'Thinman', event_id: 'abc-1' }, ev, 'benga')
  assert.ok(ps, 'pass fixture'); if (ps) { const h = renderPreviewHtml({ ev: ps.ev, id: 'abc-1', origin: 'https://hes.example', now, override: ps.override }); assert.equal(flyerLink(h), '/p/benga?app=1'); assert.equal(flyerLink(h), captionOpen(h)) }
  const custom = renderPreviewHtml({ ev, id: 'abc-1', origin: 'https://hes.example', now, override: { title: 'X', open: '/custom?app=1' } })
  assert.equal(flyerLink(custom), '/custom?app=1', 'override open destination is used')
  console.log('preview flyer link OK')
}

// middleware end to end with a stubbed Supabase
const real = globalThis.fetch
let calls = []
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), init })
  if (String(url).includes('id=eq.abc-1')) return new Response(JSON.stringify([ev]), { status: 200 })
  if (String(url).includes('id=eq.boom')) throw new Error('network')
  return new Response('[]', { status: 200 })
}
const req = (path, ua) => new Request('https://hes.example' + path, { headers: ua ? { 'user-agent': ua } : {} })
const FB = 'facebookexternalhit/1.1'
let r = await middleware(req('/e/abc-1', FB))
assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/html/); assert.match(r.headers.get('cache-control'), /s-maxage=300/)
assert.ok((await r.text()).includes('og:url" content="https://highenergy.app/e/abc-1"'), 'canonical names the production site on any host')
assert.ok(calls[0].url.includes('/rest/v1/events?id=eq.abc-1'), 'queries the public REST API')
assert.ok(calls[0].init.headers.apikey.includes('"anon"') === false && JSON.parse(Buffer.from(calls[0].init.headers.apikey.split('.')[1], 'base64url')).role === 'anon', 'only the anon key is ever sent')
r = await middleware(req('/e/abc-1/', 'Twitterbot/1.0'))
assert.ok((await r.text()).includes('og:title" content="Afro Plus Dancehall'), 'trailing slash ok')
r = await middleware(req('/e/%E0%A4%A', FB)); assert.equal(r.status, 200, 'malformed escape -> generic card')
// humans and the app hop pass through (next() -> x-middleware-next)
for (const rq of [req('/e/abc-1', 'Mozilla/5.0 Safari'), req('/e/abc-1'), req('/e/abc-1?app=1', FB)]) {
  const res = await middleware(rq)
  assert.equal(res.headers.get('x-middleware-next'), '1')
}
// bad ids never reach Supabase; Supabase failure still yields a valid branded page, never a 500
calls = []
r = await middleware(req('/e/..%2F..%2Fetc', FB)); assert.equal(r.status, 200); assert.equal(calls.length, 0)
r = await middleware(req('/e/boom', FB)); assert.equal(r.status, 200); assert.ok((await r.text()).includes('og-default.png'))
assert.equal(await fetchEvent('boom'), null)
// an event its owner removed previews like a missing one
const fakeRows = (row) => async () => ({ ok: true, json: async () => [row] })
assert.equal(await fetchEvent('x1', fakeRows({ id: 'x1', title: 'Gone', status: 'removed' })), null)
assert.equal(await fetchEvent('x1', fakeRows({ id: 'x1', title: 'Gone', removed_at: '2026-12-01T00:00:00Z' })), null)
assert.equal((await fetchEvent('x1', fakeRows({ id: 'x1', title: 'Here', status: 'active' }))).title, 'Here')
// an event an admin hid previews like a missing one; an archived one still previews (its link works, it is only noindex)
assert.equal(await fetchEvent('x1', fakeRows({ id: 'x1', title: 'Hidden', is_hidden: true })), null)
assert.equal((await fetchEvent('x1', fakeRows({ id: 'x1', title: 'Archived', is_discontinued: true }))).title, 'Archived')
// merged duplicates: the old link 301s to the kept event for crawlers; everything else keeps working
{
  const OLD = '11111111-1111-4111-8111-111111111111', KEEP = '22222222-2222-4222-8222-222222222222', FREE = '33333333-3333-4333-8333-333333333333'
  const rpc = async (url, init) => {
    assert.ok(String(url).endsWith('/rest/v1/rpc/resolve_event_id') && init.method === 'POST')
    const id = JSON.parse(init.body).p_id
    return new Response(JSON.stringify(id === OLD ? KEEP : id), { status: 200 })
  }
  assert.equal(await resolveMergedId(OLD, rpc), KEEP)
  assert.equal(await resolveMergedId(FREE, rpc), FREE, 'not merged -> same id')
  assert.equal(await resolveMergedId('abc-1', async () => { throw new Error('must not be called') }), 'abc-1', 'non-uuid ids are never looked up')
  assert.equal(await resolveMergedId(OLD, async () => { throw new Error('network') }), OLD, 'fails open')
  assert.equal(await resolveMergedId(OLD, async () => new Response('nope', { status: 404 })), OLD, 'function missing -> no redirect')
  const keep = globalThis.fetch
  globalThis.fetch = async (url, init) => String(url).includes('/rpc/resolve_event_id') ? rpc(url, init) : new Response(JSON.stringify([{ ...ev, id: KEEP }]), { status: 200 })
  let res = await middleware(req('/e/' + OLD, FB))
  assert.equal(res.status, 301); assert.equal(res.headers.get('location'), 'https://hes.example/e/' + KEEP)
  res = await middleware(req('/e/' + KEEP, FB)); assert.equal(res.status, 200, 'a kept event previews normally')
  res = await middleware(req('/e/' + OLD, 'Mozilla/5.0 Safari')); assert.equal(res.headers.get('x-middleware-next'), '1', 'browsers pass through (the app redirects)')
  globalThis.fetch = keep
}
globalThis.fetch = real

assert.equal(config.matcher.length, 1)
{
  const rx = new RegExp('^' + config.matcher[0] + '$')
  for (const p of ['/', '/e/abc', '/events/x', '/about', '/genre/dancehall', '/nope']) assert.ok(rx.test(p), 'matches ' + p)
  for (const p of ['/api/sitemap', '/assets/index.js', '/sitemap.xml', '/robots.txt', '/og-default.png']) assert.ok(!rx.test(p), 'skips ' + p)
}

// short link-preview description (og:description / twitter:description) vs full search-engine meta description
{
  const afro = { id: '9fc049cf-ee22-43af-9c8a-c61ebc38e6f3', title: 'AFROXMAS PARTY', slug: null, event_date: '2026-12-18T00:00:00+00:00', venue: 'CLUB CARIBBEAN', venue_address: '15331 FENKELL AVE', flyer_url: '/storage/flyers/afro.jpg' }
  assert.equal(describeSharePreview(afro, now), 'Dec 18 · CLUB CARIBBEAN')
  assert.equal(describeSharePreview({ event_date: '2026-12-19', ticket_price: 10, venue: 'The Village' }, now), 'Dec 19 · $10 · The Village')
  assert.equal(describeSharePreview({ event_date: '2026-12-19', ticket_pricing_tiers: [{ price: 25 }, { price: 10 }], venue: 'The Village' }, now), 'Dec 19 · $10 · The Village')
  assert.equal(describeSharePreview({ event_date: '2026-12-19', ticket_price: 0, venue: 'The Village' }, now), 'Dec 19 · The Village', 'bare 0 without FREE text never invents Free')
  assert.equal(describeSharePreview({ event_date: '2026-12-19', ticket_price: 0, ticket_price_raw: 'FREE before 11', venue: 'The Village' }, now), 'Dec 19 · Free · The Village')
  assert.equal(describeSharePreview({ event_date: '2026-12-18', venue: '', venue_address: '15331 FENKELL AVE' }, now), 'Dec 18 · 15331 FENKELL AVE', 'venue address fallback when no venue name')
  const h = renderPreviewHtml({ ev: afro, id: afro.id, origin: 'https://hes.example', now, pagePath: '/afroxmas-party' })
  assert.ok(h.includes('<meta property="og:title" content="Afroxmas Party">'))
  assert.ok(h.includes('<meta property="og:description" content="Dec 18 · CLUB CARIBBEAN">'))
  assert.ok(h.includes('<meta name="twitter:description" content="Dec 18 · CLUB CARIBBEAN">'))
  assert.ok(h.includes('<meta property="og:url" content="https://highenergy.app/afroxmas-party">'))
  assert.ok(h.includes('<link rel="canonical" href="https://highenergy.app/e/' + afro.id + '">'))
  assert.ok(h.includes('<meta name="description" content="Fri, Dec 18 · CLUB CARIBBEAN">'), 'search description unchanged')

  // root event-name URL /afroxmas-party resolves for WhatsApp crawler when not a pass link; pass links still win first
  const realFetch = globalThis.fetch
  const AFRO_ID = afro.id
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.pathname.endsWith('/api/rsvp/pass-where')) return new Response('not found', { status: 404 })
    if (u.pathname.endsWith('/rest/v1/rpc/pass_link_preview')) {
      const slug = JSON.parse(init?.body || '{}').p_slug
      if (slug === 'benga') return Response.json({ event_id: AFRO_ID, from_short: 'Benga', due_cents: 0, tier_name: 'VIP' })
      return Response.json(null)
    }
    if (u.pathname.endsWith('/rest/v1/rpc/resolve_event_id')) return Response.json(AFRO_ID)
    if (u.pathname.endsWith('/rest/v1/events')) {
      if (u.searchParams.get('slug') === 'eq.afroxmas-party') return Response.json([])
      return Response.json([afro])
    }
    return Response.json([])
  }
  try {
    const rEv = await middleware(new Request('https://hes.example/afroxmas-party', { headers: { 'user-agent': 'WhatsApp/2.23.20.0' } }))
    assert.equal(rEv.status, 200)
    const body = await rEv.text()
    assert.ok(body.includes('<meta property="og:title" content="Afroxmas Party">'))
    assert.ok(body.includes('<meta property="og:description" content="Dec 18 · CLUB CARIBBEAN">'))
    assert.ok(body.includes('https://highenergy.app/afroxmas-party'))
    // pass link at /benga still wins over event lookup
    const rPass = await middleware(new Request('https://hes.example/benga', { headers: { 'user-agent': 'WhatsApp/2.23.20.0' } }))
    assert.equal(rPass.status, 200)
    assert.ok((await rPass.text()).includes('https://highenergy.app/benga'))
  } finally { globalThis.fetch = realFetch }
}
console.log('og tests OK')

// viewer + download helpers
{
  const { flyerDownloadUrl, viewerWidth } = await import('./flyer.js')
  const { parseRequest, CACHE } = await import('../../api/flyer.js')
  assert.equal(flyerDownloadUrl('/storage/flyers/a.jpeg', 'best-of-2026-12-12'), '/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg&download=1&name=best-of-2026-12-12')
  assert.equal(flyerDownloadUrl('https://cdn.example/a.png', 'x'), '')
  assert.equal(viewerWidth({ innerWidth: 390, innerHeight: 844, devicePixelRatio: 3 }), 1920)
  assert.equal(viewerWidth({ innerWidth: 390, innerHeight: 844, devicePixelRatio: 1 }), 640)
  const d = parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpg&download=1&name=Best%20Of%20%22x%22%2F..%2F')
  assert.equal(d.download, true); assert.equal(d.name, 'best-of-x')
  assert.equal(parseRequest('/api/flyer?u=%2Fetc%2Fpasswd&download=1'), null)
  assert.equal(parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa-thumb.webp&download=1'), null)
  assert.match(CACHE, /immutable/)
  // media redirect mode (promo / live / recap video + audio)
  assert.equal(parseRequest('/api/flyer?u=%2Fobjects%2Freels%2Fa.mp4&raw=1').raw, true)
  assert.equal(parseRequest('/api/flyer?u=%2Fobjects%2Fuploads%2Fa.mov&raw=1').url, 'https://highenergy.app/objects/uploads/a.mov')
  assert.equal(parseRequest('/api/flyer?s=me%2Fv.mp4&raw=1').url, 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/me/v.mp4', 'raw: no poster swap')
  assert.equal(parseRequest('/api/flyer?s=me%2Fv.mp4').key, 'me/v-poster.jpg')
  assert.equal(parseRequest('/api/flyer?u=%2Fobjects%2Fprivate%2Fa.mp4&raw=1'), null)
  const { RAW_TARGET } = await import('../../api/flyer.js')
  assert.ok(RAW_TARGET.test('https://storage.googleapis.com/b/.private/reels/a.mp4?X-Goog-Signature=1'))
  for (const bad of ['http://storage.googleapis.com/x', 'https://storage.googleapis.com.evil.example/x', 'https://evil.example/storage.googleapis.com/x', '//storage.googleapis.com/x']) assert.ok(!RAW_TARGET.test(bad), bad)
  console.log('flyer viewer/download OK')
}
