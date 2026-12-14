// Meta Pixel (src/lib/metaPixel.js): off without an id, only public pages, scrubbed addresses, opt-out, event ids. Run: node src/lib/metaPixel.test.mjs
import assert from 'node:assert/strict'
import { createMetaPixel, isPublicPath, publicUrl, OPT_OUT_KEY } from './metaPixel.js'

const SID = 'cs_live_a1B2c3D4e5F6g7H8i9J0'
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) } }
function world({ path = '/', search = '', hostname = 'highenergy.app', env = { VITE_META_PIXEL_ID: '123456789012345' }, cookie = '', nav = { userAgent: 'Mozilla/5.0 (iPhone)' }, loadNow = false } = {}) {
  const calls = [], scripts = []
  const loc = { pathname: path, search, hash: '', hostname }
  const w = { location: loc, localStorage: mem(), sessionStorage: mem(), crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = (i * 37 + 11) & 255; return a } },
    history: { state: null, replaceState(s, t, url) { const u = new URL(url, 'https://x'); loc.pathname = u.pathname; loc.search = u.search } },
    document: { cookie, head: { appendChild: (s) => scripts.push(s) }, createElement: () => ({}) } }
  const px = createMetaPixel({ win: w, env, nav, hostname, cookie })
  const loadScript = () => { // the script arrives: the real fbevents replaces the stub's queue handling and reads the address at call time
    w.fbq.callMethod = (...a) => calls.push({ args: a, url: loc.pathname + loc.search }); scripts[0].onload()
  }
  return { px, w, loc, calls, scripts, loadScript, nav: (p, s = '') => { loc.pathname = p; loc.search = s } }
}
const tracks = (x) => x.calls.filter(c => c.args[0] === 'track' || c.args[0] === 'trackSingle')

// --- no id: nothing at all ---
let x = world({ env: {} })
assert.equal(x.px.enabled(), false); assert.equal(x.px.pageView('/'), false); assert.equal(x.px.viewContent({ id: 'e1' }), false); assert.equal(x.px.beginCheckout({ eventId: 'e1' }), undefined); assert.equal(x.px.purchase({ sid: SID, cents: 100 }), false)
assert.equal(x.scripts.length, 0, 'no script'); assert.equal(x.w.fbq, undefined, 'no fbq'); assert.equal(x.px.beginCheckout({}), undefined, 'no attr sent to the server')
x = world({ env: { VITE_META_PIXEL_ID: 'abc' } }); assert.equal(x.px.enabled(), false, 'a pixel id is digits')

// --- not the live site, bots, opt-outs ---
assert.equal(world({ hostname: 'localhost' }).px.enabled(), false); assert.equal(world({ hostname: 'x-git-feat.vercel.app' }).px.enabled(), false)
assert.equal(world({ nav: { userAgent: 'Googlebot/2.1' } }).px.enabled(), false); assert.equal(world({ nav: { userAgent: 'Mozilla', webdriver: true } }).px.enabled(), false)
assert.equal(world({ nav: { userAgent: 'Mozilla', globalPrivacyControl: true } }).px.enabled(), false, 'Global Privacy Control'); assert.equal(world({ nav: { userAgent: 'Mozilla', doNotTrack: '1' } }).px.enabled(), false, 'Do Not Track')
x = world(); assert.equal(x.px.enabled(), true); x.px.setOptOut(true); assert.equal(x.w.localStorage.getItem(OPT_OUT_KEY), '1'); assert.equal(x.px.enabled(), false)
assert.deepEqual(x.px.beginCheckout({ eventId: 'e1' }), { off: 1 }, 'opted out: the server is told, and sends no Purchase'); assert.equal(x.scripts.length, 0)
x.px.setOptOut(false); assert.equal(x.px.enabled(), true)

// --- public paths only ---
for (const p of ['/', '/calendar', '/this-weekend', '/genre/soca', '/dj/high-energy-sound', '/venue/x', '/p/y', '/events/abc/recap', '/privacy', '/terms']) assert.equal(isPublicPath(p), true, p)
for (const p of ['/admin/analytics', '/admin', '/signin', '/reset-password', '/ticket/abc', '/t/abc', '/claim/abc', '/pay/vip', '/reserve/abc', '/tickets', '/profile', '/me/calendar', '/me/events', '/create', '/import', '/shares', '/door/1', '/unsubscribe', '/e/abc', '/memorial/1', '/events/some-slug']) assert.equal(isPublicPath(p), false, p)
assert.equal(publicUrl('/t/7Fq2Lm9xKp0Z?paid=1&sid=cs_live_x'), '/t/:id'); assert.equal(publicUrl('/ticket/a1b2?paid=1'), '/ticket/:token'); assert.equal(publicUrl('/pay/vip-table?x=1'), '/pay/:slug'); assert.equal(publicUrl('/profile?token=abc'), '/profile')

// --- PageView: lazily loaded, once per public page, never on private pages ---
x = world(); assert.equal(x.scripts.length, 0, 'nothing loads until the first event')
assert.equal(x.px.pageView('/signin'), false); assert.equal(x.px.pageView('/admin/analytics'), false); assert.equal(x.px.pageView('/t/abc'), false); assert.equal(x.scripts.length, 0, 'a private page does not even load the script')
assert.equal(x.px.pageView('/'), true); assert.equal(x.scripts.length, 1); assert.equal(x.scripts[0].src, 'https://connect.facebook.net/en_US/fbevents.js')
assert.equal(x.px.pageView('/'), false, 'same page twice = once'); assert.equal(x.w.fbq.disablePushState, true, 'no automatic history PageViews')
assert.deepEqual(x.w.fbq.queue.map(a => Array.from(a)).slice(0, 2), [['set', 'autoConfig', false, '123456789012345'], ['init', '123456789012345']], 'automatic events off, init')
assert.equal(tracks(x).length, 0, 'nothing is sent before the script has loaded'); x.loadScript(); assert.equal(tracks(x).length, 1); assert.deepEqual(tracks(x)[0].args, ['trackSingle', '123456789012345', 'PageView'])
x.nav('/calendar'); assert.equal(x.px.pageView('/calendar'), true); assert.equal(tracks(x).length, 2, 'after load, sent at once')

// --- ViewContent ---
assert.equal(x.px.viewContent({ id: 'ev-1', title: 'Soca Fete' }), true); assert.equal(x.px.viewContent({ id: 'ev-1', title: 'Soca Fete' }), false, 'once per event')
assert.deepEqual(tracks(x).at(-1).args, ['track', 'ViewContent', { content_ids: ['ev-1'], content_type: 'product', content_name: 'Soca Fete', content_category: 'event' }])
x.nav('/profile'); assert.equal(x.px.viewContent({ id: 'ev-2', title: 'x' }), false, 'not on a private page')

// --- InitiateCheckout: attr for the server, event on public pages ---
x = world({ cookie: '_fbp=fb.1.1765000000000.1234567890; _fbc=fb.1.1765000000000.AbCd-12', search: '' })
let a = x.px.beginCheckout({ eventId: 'ev-1', title: 'Soca Fete', value: 30, count: 2 })
assert.match(a.eid, /^ic-[0-9a-f]{20}$/); assert.equal(a.fbp, 'fb.1.1765000000000.1234567890'); assert.equal(a.fbc, 'fb.1.1765000000000.AbCd-12')
x.loadScript(); const ic = tracks(x).find(c => c.args[1] === 'InitiateCheckout')
assert.deepEqual(ic.args.slice(0, 3), ['track', 'InitiateCheckout', { content_ids: ['ev-1'], content_type: 'product', content_name: 'Soca Fete', content_category: 'ticket', num_items: 2, value: 30, currency: 'USD' }]); assert.deepEqual(ic.args[3], { eventID: a.eid })
x.calls.length = 0; a = x.px.beginCheckout({ eventId: 'ev-1', title: 'T', kind: 'reserve' })
assert.ok(!('value' in tracks(x).at(-1).args[2]) && tracks(x).at(-1).args[2].content_category === 'reserve', 'a free reservation has no value')
// on a private page (pay link, ticket page): attr yes, Pixel event no
x = world({ path: '/pay/vip-table' }); a = x.px.beginCheckout({ eventId: 'ev-1', value: 50 }); assert.ok(a.eid); assert.equal(x.scripts.length, 0, 'no pixel event on a private page')
// the fbclid from an ad click survives route changes and becomes _fbc
x = world({ search: '?fbclid=IwAR0abc_DEF-9' }); x.px.pageView('/'); x.nav('/calendar', ''); a = x.px.beginCheckout({ eventId: 'e' }); assert.match(a.fbc, /^fb\.1\.\d{10,13}\.IwAR0abc_DEF-9$/)
x = world(); a = x.px.beginCheckout({ eventId: 'e' }); assert.ok(!('fbp' in a) && !('fbc' in a), 'no cookies, no fbp / fbc')
assert.equal(world({ cookie: '_fbp=<script>' }).px.beginCheckout({}).fbp, undefined, 'a bad cookie value is dropped')

// --- Purchase: confirmed payment only, session id = event id, address scrubbed ---
x = world({ path: '/t/7Fq2Lm9xKp0ZaBcDeFgHiJ', search: '?paid=1&sid=' + SID + '&pv=3000&pc=usd' })
assert.equal(x.px.purchase({ sid: 'nope', cents: 3000 }), false); assert.equal(x.px.purchase({ sid: SID, cents: 0 }), false); assert.equal(x.px.purchase({ sid: SID, cents: 'abc' }), false); assert.equal(x.px.purchase({ sid: SID, cents: 3000, currency: 'dollars' }), false)
assert.equal(x.px.purchase({ sid: SID, cents: 3000, currency: 'usd', eventId: 'ev-1', title: 'Soca Fete' }), true)
assert.equal(x.px.purchase({ sid: SID, cents: 3000, currency: 'usd' }), false, 'once per payment')
const addrBefore = x.loc.pathname; x.loadScript(); const pu = tracks(x).find(c => c.args[1] === 'Purchase')
assert.deepEqual(pu.args.slice(0, 3), ['track', 'Purchase', { value: 30, currency: 'USD', content_type: 'product', content_ids: ['ev-1'], content_name: 'Soca Fete' }]); assert.deepEqual(pu.args[3], { eventID: SID }, 'same id as the server')
assert.equal(pu.url, '/t/:id', 'the ticket address is scrubbed while the event is sent'); assert.equal(x.loc.pathname, addrBefore, 'and put back'); assert.match(x.loc.search, /sid=cs_live/)
x = world({ env: {}, path: '/t/abc' }); assert.equal(x.px.purchase({ sid: SID, cents: 3000 }), false)
// script blocked: nothing throws
x = world(); x.px.pageView('/'); x.scripts[0].onerror(); assert.equal(x.px.viewContent({ id: 'e9' }), true); assert.equal(tracks(x).length, 0)
console.log('meta pixel tests PASSED')
