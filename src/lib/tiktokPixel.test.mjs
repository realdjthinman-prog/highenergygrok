// TikTok Pixel (src/lib/tiktokPixel.js) and the Meta + TikTok checkout attribution (src/lib/adAttr.js). Run: node src/lib/tiktokPixel.test.mjs
import assert from 'node:assert/strict'
import { createTikTokPixel, installStub, TIKTOK_PIXEL_ID } from './tiktokPixel.js'
import { mergeAttr } from './adAttr.js'
import { createMetaPixel, OPT_OUT_KEY } from './metaPixel.js'

const PID = 'DCLTQ93C77U232159SJ0'
const SID = 'cs_live_a1B2c3D4e5F6g7H8i9J0'
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) } }
function world({ path = '/', search = '', hostname = 'highenergy.app', env = { VITE_TIKTOK_PIXEL_ID: PID }, cookie = '', nav = { userAgent: 'Mozilla/5.0 (iPhone)' }, desktop = false } = {}) {
  const calls = [], scripts = []
  const loc = { pathname: path, search, hash: '', hostname }
  const w = { location: loc, localStorage: mem(), sessionStorage: mem(), crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = (i * 37 + 11) & 255; return a } },
    history: { state: null, replaceState(s, t, url) { const u = new URL(url, 'https://x'); loc.pathname = u.pathname; loc.search = u.search } },
    matchMedia: () => ({ matches: desktop }),
    document: { cookie, head: { appendChild: (s) => scripts.push(s) }, createElement: () => ({}) } }
  const px = createTikTokPixel({ win: w, env, nav, hostname, cookie })
  const loadScript = () => { // events.js arrives: the real methods replace the queued stubs and read the address at call time
    for (const m of ['page', 'track']) w.ttq[m] = (...a) => calls.push({ args: [m, ...a], url: loc.pathname + loc.search })
    scripts[0].onload()
  }
  return { px, w, loc, calls, scripts, loadScript, nav: (p, s = '') => { loc.pathname = p; loc.search = s } }
}

// --- no id: nothing at all ---
let x = world({ env: {} })
assert.equal(x.px.enabled(), false); assert.equal(x.px.pageView('/'), false); assert.equal(x.px.viewContent({ id: 'e1' }), false)
assert.equal(x.px.beginCheckout({ eventId: 'e1' }), undefined); assert.equal(x.px.purchase({ sid: SID, cents: 100 }), false)
assert.equal(x.scripts.length, 0, 'no script'); assert.equal(x.w.ttq, undefined, 'no ttq')
assert.equal(world({ env: { VITE_TIKTOK_PIXEL_ID: 'bad id!' } }).px.enabled(), false)
assert.equal(TIKTOK_PIXEL_ID.test(PID), true)

// --- not the live site, bots, opt-outs (same rules as Meta) ---
assert.equal(world({ hostname: 'localhost' }).px.enabled(), false); assert.equal(world({ hostname: 'highenergygrok-git-feat.vercel.app' }).px.enabled(), false)
assert.equal(world({ nav: { userAgent: 'Googlebot/2.1' } }).px.enabled(), false); assert.equal(world({ nav: { userAgent: 'Mozilla', webdriver: true } }).px.enabled(), false)
assert.equal(world({ nav: { userAgent: 'Mozilla', globalPrivacyControl: true } }).px.enabled(), false, 'Global Privacy Control')
assert.equal(world({ nav: { userAgent: 'Mozilla', doNotTrack: '1' } }).px.enabled(), false, 'Do Not Track')
x = world(); x.w.localStorage.setItem(OPT_OUT_KEY, '1')
assert.equal(x.px.enabled(), false, 'the /privacy ad-measurement opt-out turns TikTok off too')
assert.deepEqual(x.px.beginCheckout({ eventId: 'e1' }), { off: 1 }, 'opted out: the server is told'); assert.equal(x.scripts.length, 0)

// --- Pageview: lazy, public pages only, once per page ---
x = world(); assert.equal(x.scripts.length, 0)
for (const p of ['/signin', '/admin/analytics', '/t/abc', '/ticket/abc', '/profile', '/me/events']) assert.equal(x.px.pageView(p), false, p)
assert.equal(x.scripts.length, 0, 'a private page does not load the script')
assert.equal(x.px.pageView('/e/552742ab-024b-4184-9423-0a79ceb35ddf'), false, 'phones: event link redirects to /?focus=, counted there')
assert.equal(x.px.pageView('/'), true); assert.equal(x.scripts.length, 1)
assert.equal(x.scripts[0].src, 'https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=' + PID + '&lib=ttq')
assert.deepEqual(x.w.ttq._o[PID], { historyObserver: false }, 'no automatic SPA page views')
assert.equal(x.px.pageView('/'), false, 'same page twice = once')
assert.equal(x.calls.length, 0, 'nothing sent before the script loads')
assert.ok(x.w.ttq.some(a => a[0] === 'page') === false)
x.loadScript(); assert.deepEqual(x.calls.map(c => c.args), [['page']])
x.nav('/calendar'); assert.equal(x.px.pageView('/calendar'), true); assert.equal(x.calls.length, 2)
x.nav('/privacy'); assert.equal(x.px.pageView('/privacy'), true)
assert.equal(world({ desktop: true, path: '/e/abc' }).px.pageView('/e/abc'), true, 'desktop event page counts')

// --- ViewContent ---
x = world(); assert.equal(x.px.viewContent({ id: 'ev-1', title: 'NYE Ball' }), true); x.loadScript()
assert.equal(x.px.viewContent({ id: 'ev-1', title: 'NYE Ball' }), false, 'once per event')
assert.deepEqual(x.calls[0].args, ['track', 'ViewContent', { content_type: 'product', content_ids: ['ev-1'], contents: [{ content_id: 'ev-1', content_name: 'NYE Ball', content_category: 'event' }] }])
x.nav('/profile'); assert.equal(x.px.viewContent({ id: 'ev-2' }), false, 'not on a private page')

// --- InitiateCheckout + ttclid / _ttp for the server ---
x = world({ path: '/e/ev-1', search: '?ttclid=E.C.P.abc123XYZ', cookie: 'foo=1; _ttp=ttp_Cookie-123.456' })
let a = x.px.beginCheckout({ eventId: 'ev-1', title: 'NYE Ball', value: 30, count: 2 })
assert.deepEqual(a, { tt: 1, ttclid: 'E.C.P.abc123XYZ', ttp: 'ttp_Cookie-123.456' })
x.loadScript()
assert.equal(x.calls[0].args[1], 'InitiateCheckout'); assert.match(x.calls[0].args[3].event_id, /^tt-ic-[0-9a-f]{20}$/)
assert.equal(x.calls[0].args[2].value, 30); assert.equal(x.calls[0].args[2].currency, 'USD'); assert.equal(x.calls[0].args[2].num_items, 2)
x.nav('/', '?focus=ev-1'); assert.equal(x.px.beginCheckout({ eventId: 'ev-1' }).ttclid, 'E.C.P.abc123XYZ', 'ttclid kept for the visit after route changes drop it')
x = world({ search: '?ttclid=<bad>' }); assert.deepEqual(x.px.beginCheckout({}), { tt: 1 }, 'invalid ttclid dropped, no cookie')

// --- Purchase: sid is the dedupe id, scrubbed address, once per session ---
x = world({ path: '/t/7Fq2Lm9xKp0Z', search: '?paid=1&sid=' + SID })
assert.equal(x.px.purchase({ sid: SID, cents: 2500, currency: 'usd', eventId: 'ev-1', title: 'NYE Ball' }), true)
x.loadScript()
assert.equal(x.calls.length, 1); assert.equal(x.calls[0].args[1], 'Purchase'); assert.deepEqual(x.calls[0].args[3], { event_id: SID })
assert.equal(x.calls[0].args[2].value, 25); assert.equal(x.calls[0].url, '/t/:id', 'ticket id scrubbed from the reported address')
assert.equal(x.loc.pathname + x.loc.search, '/t/7Fq2Lm9xKp0Z?paid=1&sid=' + SID, 'address bar restored')
assert.equal(x.px.purchase({ sid: SID, cents: 2500 }), false, 'once per session id')
assert.equal(world({ path: '/t/x' }).px.purchase({ sid: 'nope', cents: 100 }), false)
assert.equal(world({ path: '/t/x' }).px.purchase({ sid: SID, cents: 0 }), false)

// --- script fails: nothing throws ---
x = world(); x.px.pageView('/'); x.scripts[0].onerror(); x.px.pageView('/calendar'); assert.equal(x.scripts.length, 1, 'no retry after a failed load'); assert.equal(x.px._state.queue.length, 0)

// --- stub shape ---
const w2 = { document: { head: { appendChild() {} }, createElement: () => ({}) } }; const s = installStub(w2)
assert.equal(typeof s.page, 'function'); s.page(); assert.equal(s[0][0], 'page', 'calls queue until events.js loads')

// --- mergeAttr: Meta unchanged when TikTok is off ---
const M = { eid: 'ic-12345678', fbp: 'fb.1.1.2' }
assert.equal(mergeAttr(undefined, undefined), undefined); assert.equal(mergeAttr(M, undefined), M); assert.deepEqual(mergeAttr({ off: 1 }, undefined), { off: 1 })
assert.deepEqual(mergeAttr(M, { tt: 1, ttclid: 'abc123' }), { ...M, tt: 1, ttclid: 'abc123' })
assert.deepEqual(mergeAttr(undefined, { tt: 1 }), { tt: 1 }, 'TikTok alone still sends attr')
assert.deepEqual(mergeAttr({ off: 1 }, { off: 1 }), { off: 1 }); assert.deepEqual(mergeAttr(undefined, { off: 1 }), { off: 1 })
assert.deepEqual(mergeAttr(M, { off: 1 }), { off: 1 }, 'shared opt-out: nothing is reported')
// Meta pixel itself is untouched by the TikTok module
assert.equal(typeof createMetaPixel, 'function')
console.log('tiktok pixel tests PASSED')
