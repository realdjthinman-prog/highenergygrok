// TikTok Pixel (browser half; the server half is api/_lib/tiktokEvents.js). Mirrors the Meta Pixel (src/lib/metaPixel.js) and reuses its
// public-page list, address scrubbing and opt-out, so both pixels follow the same rules. OFF unless VITE_TIKTOK_PIXEL_ID is set at build
// time: with no id this module loads nothing, sets no cookie, makes no request.
//
// What fires (same moments as Meta):
//   Pageview (ttq.page)   on route changes of PUBLIC pages only; phones skip /e/<id> and /<event-slug> (they redirect to /?focus=<id>)
//   ViewContent           when an event has been on screen for ~1.2 s (once per event per visit): content_ids = [event id]
//   InitiateCheckout      when a ticket / reserve checkout starts. Its own event id is kept apart from Meta's, so Meta's dedupe is untouched.
//   Purchase              on the page Stripe returns to, once the payment is confirmed; event_id = the Stripe Checkout Session id, the same id
//                         the server's Events API Purchase uses, so TikTok counts it once.
// The TikTok ad click id (ttclid, from the landing address) and the pixel's _ttp cookie travel to the server in body.attr (tt: 1, ttclid, ttp),
// which stores them in the Stripe session metadata for the server Purchase.
// Privacy: honours Global Privacy Control / Do Not Track and the per-device ad-measurement opt-out on /privacy (the same switch as Meta).
// Automatic SPA page views are off (historyObserver: false); events are sent with the page address we intend (ticket links scrubbed).
import { isBotClient } from './trackAction.js'
import { isPublicPath, isEventPagePath, publicUrl, OPT_OUT_KEY, DESKTOP_QUERY, SESSION_ID } from './metaPixel.js'

export const TTCLID_KEY = 'he-ttclid'
const LIVE_HOSTS = ['highenergy.app', 'www.highenergy.app']
const SRC = 'https://analytics.tiktok.com/i18n/pixel/events.js'
// Pixel codes are upper-case letters and digits (e.g. DCLTQ93C77U232159SJ0)
export const TIKTOK_PIXEL_ID = /^[A-Z0-9]{10,40}$/
export const TTCLID = /^[A-Za-z0-9_.-]{6,500}$/
export const TTP = /^[A-Za-z0-9_.-]{6,200}$/
const METHODS = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent']

// TikTok's standard base-code stub: queues calls until events.js has loaded.
export function installStub(w) {
  w.TiktokAnalyticsObject = 'ttq'
  const ttq = (w.ttq = w.ttq || [])
  ttq.methods = METHODS
  ttq.setAndDefer = (t, e) => { t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))) } }
  for (const m of METHODS) ttq.setAndDefer(ttq, m)
  ttq.instance = (id) => { const e = ttq._i[id] || []; for (const m of METHODS) ttq.setAndDefer(e, m); return e }
  ttq.load = (id, opts) => {
    ttq._i = ttq._i || {}; ttq._i[id] = []; ttq._i[id]._u = SRC
    ttq._t = ttq._t || {}; ttq._t[id] = +(d_now())
    ttq._o = ttq._o || {}; ttq._o[id] = opts || {}
    const s = w.document.createElement('script'); s.type = 'text/javascript'; s.async = true; s.src = SRC + '?sdkid=' + id + '&lib=ttq'
    w.document.head.appendChild(s)
    return s
  }
  return ttq
}
const d_now = () => Date.now()

// deps (tests): env, win, hostname, nav, storage, session, cookie (string), matchMedia
export function createTikTokPixel(d = {}) {
  const w = d.win ?? (typeof window !== 'undefined' ? window : null)
  // Direct static member so Vite inlines it (see metaPixel.js).
  const viteId = import.meta.env?.VITE_TIKTOK_PIXEL_ID
  const env = d.env ?? { VITE_TIKTOK_PIXEL_ID: viteId }
  const id = String(env?.VITE_TIKTOK_PIXEL_ID || '').trim()
  const st = { loaded: false, failed: false, loading: false, queue: [], seenContent: new Set(), lastPage: '' }

  const storage = () => { try { return d.storage ?? w?.localStorage ?? null } catch { return null } }
  const session = () => { try { return d.session ?? w?.sessionStorage ?? null } catch { return null } }
  const nav = () => d.nav ?? (typeof navigator !== 'undefined' ? navigator : null)
  const hostOk = () => LIVE_HOSTS.includes(d.hostname ?? w?.location?.hostname ?? '')
  const isDesktop = () => { try { const mm = d.matchMedia ?? w?.matchMedia?.bind(w); return !!mm && !!mm(DESKTOP_QUERY)?.matches } catch { return false } }
  const configured = () => !!w && TIKTOK_PIXEL_ID.test(id) && hostOk()

  const optedOut = () => {
    try {
      if (storage()?.getItem(OPT_OUT_KEY) === '1') return true
      const n = nav()
      if (n?.globalPrivacyControl === true || n?.doNotTrack === '1' || w?.doNotTrack === '1') return true
    } catch { /* storage blocked: not opted out */ }
    return false
  }
  const enabled = () => configured() && !isBotClient(nav()) && !optedOut()

  const cookie = (name) => {
    try {
      const c = d.cookie ?? w?.document?.cookie ?? ''
      const m = new RegExp('(?:^|;\\s*)' + name + '=([^;]+)').exec(c)
      return m ? decodeURIComponent(m[1]) : ''
    } catch { return '' }
  }
  // ttclid from the landing address, kept for the visit (route changes drop it). A newer ad click replaces an older one.
  function rememberClick() {
    try {
      const t = new URLSearchParams(w?.location?.search || '').get('ttclid')
      if (t && TTCLID.test(t)) session()?.setItem(TTCLID_KEY, t)
    } catch { /* ignore */ }
  }
  function ttclid() {
    try { const t = new URLSearchParams(w?.location?.search || '').get('ttclid'); if (t && TTCLID.test(t)) return t } catch { /* ignore */ }
    try { const t = session()?.getItem(TTCLID_KEY) || ''; return TTCLID.test(t) ? t : '' } catch { return '' }
  }
  const ttp = () => { const c = cookie('_ttp'); return TTP.test(c) ? c : '' }

  // ── loading ──
  function ensureLoaded() {
    if (st.loaded || st.loading || st.failed) return
    try {
      st.loading = true
      const ttq = w.ttq && typeof w.ttq.load === 'function' ? w.ttq : installStub(w)
      const s = ttq.load(id, { historyObserver: false })   // we send Pageview ourselves, only for public pages
      if (s && typeof s === 'object') {
        s.onload = () => { st.loaded = true; st.loading = false; flush() }
        s.onerror = () => { st.failed = true; st.loading = false; st.queue = [] }
      } else { st.loaded = true; st.loading = false; flush() }
    } catch { st.failed = true; st.loading = false; st.queue = [] }
  }
  function atUrl(url, fn) {
    const loc = w.location, h = w.history
    const here = loc.pathname + loc.search
    if (!url || url === here || !h?.replaceState) { fn(); return }
    const keep = h.state, back = here + (loc.hash || '')
    try { h.replaceState(keep, '', url); fn() } finally { try { h.replaceState(keep, '', back) } catch { /* ignore */ } }
  }
  function flush() { const q = st.queue; st.queue = []; for (const j of q) { try { atUrl(j.url, j.fn) } catch { /* never surfaces */ } } }
  function send(url, fn) {
    ensureLoaded()
    if (st.failed) return
    if (st.loaded) { try { atUrl(url, fn) } catch { /* never surfaces */ } return }
    if (st.queue.length < 20) st.queue.push({ url, fn })
  }
  const here = () => (w?.location ? w.location.pathname + w.location.search : '/')

  // ── events ──
  function pageView(pathname) {
    try {
      if (!enabled()) return false
      rememberClick()
      if (!isPublicPath(pathname)) return false
      if (isEventPagePath(pathname) && !isDesktop()) return false
      const key = String(pathname)
      if (st.lastPage === key) return false
      st.lastPage = key
      send(here(), () => w.ttq.page())
      return true
    } catch { return false }
  }

  const contents = (eventId, title, category) => ({ content_type: 'product', ...(eventId ? { content_ids: [String(eventId)] } : {}),
    contents: [{ ...(eventId ? { content_id: String(eventId) } : {}), content_name: String(title || 'Ticket').slice(0, 120), content_category: category }] })

  function viewContent(ev) {
    try {
      if (!enabled() || !ev?.id || !isPublicPath(w.location.pathname) || st.seenContent.has(ev.id)) return false
      st.seenContent.add(ev.id)
      send(here(), () => w.ttq.track('ViewContent', contents(ev.id, ev.title, 'event')))
      return true
    } catch { return false }
  }

  function newEventId() {
    const rand = d.rand ?? ((a) => w.crypto.getRandomValues(a))
    return 'tt-ic-' + Array.from(rand(new Uint8Array(10)), b => b.toString(16).padStart(2, '0')).join('')
  }
  // A checkout starts. Returns what goes into body.attr for TikTok ({ tt: 1, ttclid?, ttp? } or { off: 1 }), or undefined when TikTok is off.
  function beginCheckout({ eventId, title, value, currency = 'USD', count, kind = 'ticket' } = {}) {
    try {
      if (!configured()) return undefined
      if (optedOut()) return { off: 1 }
      if (isBotClient(nav())) return undefined
      rememberClick()
      const data = { ...contents(eventId, title, kind), ...(Number.isFinite(count) && count > 0 ? { num_items: count } : {}),
        ...(Number.isFinite(value) && value > 0 ? { value: Math.round(value * 100) / 100, currency: String(currency).toUpperCase() } : {}) }
      const eid = newEventId()
      if (isPublicPath(w.location.pathname)) send(here(), () => w.ttq.track('InitiateCheckout', data, { event_id: eid }))
      const a = { tt: 1 }
      const c = ttclid(), p = ttp()
      if (c) a.ttclid = c
      if (p) a.ttp = p
      return a
    } catch { return undefined }
  }

  // The page Stripe returned to, once the payment is confirmed. Same rules as Meta's browser Purchase.
  function purchase({ sid, cents, currency, eventId, title } = {}) {
    try {
      if (!enabled() || !SESSION_ID.test(String(sid || ''))) return false
      const c = Number(cents)
      if (!Number.isInteger(c) || c <= 0 || c > 5000000) return false
      const cur = String(currency || 'usd').toLowerCase()
      if (!/^[a-z]{3}$/.test(cur)) return false
      const k = 'he-tiktok-purchase:' + sid
      try { if (session()?.getItem(k)) return false; session()?.setItem(k, '1') } catch { /* no storage: TikTok de-duplicates by id anyway */ }
      const data = { ...contents(eventId, title, 'ticket'), value: c / 100, currency: cur.toUpperCase() }
      send(publicUrl(here()), () => w.ttq.track('Purchase', data, { event_id: String(sid) }))
      return true
    } catch { return false }
  }

  return { enabled, optedOut, pageView, viewContent, beginCheckout, purchase, _state: st }
}

export const tiktokPixel = createTikTokPixel()
