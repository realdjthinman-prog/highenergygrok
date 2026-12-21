// Meta Pixel (browser half; the server half is api/_lib/metaCapi.js). OFF unless VITE_META_PIXEL_ID is set at build time: with no id this
// module loads nothing, sets no cookie, makes no request.
//
// What fires, and where:
//   PageView          on route changes of PUBLIC pages only (an allow-list: home, calendar, this-weekend, genre / dj / venue / promoter pages, recap,
//                     privacy / terms), plus event pages: /e/<id>[/<package>] and root event-name addresses (/nye-ball). On phones those event links redirect to
//                     /?focus=<id>, so their PageView is skipped there and counted once on /. Never /admin, sign-in, tickets, claim / pay links, profile, create...
//   ViewContent       when an event has been on screen in the events swiper for ~1.2 s (once per event per visit): content_ids = [event id]
//   InitiateCheckout  when a ticket / reserve checkout starts (value + currency when it is a card payment). Its event id and the _fbp / _fbc
//                     values go to the server in body.attr, which stores them in the Stripe session metadata (api/_lib/metaCapi.js attrMeta).
//   Purchase          on the page Stripe returns to (/t/<id>?paid=1 or /ticket/<token>?paid=1), once the payment is confirmed. Its event id is the
//                     Stripe Checkout Session id, the same id the server's Conversions API Purchase uses, so Meta counts it once.
// Privacy: no cookie banner exists, so the Pixel honours the browser's Global Privacy Control / Do Not Track and a per-device opt-out
// (localStorage 'he-meta-optout', set from /privacy). Automatic events (button clicks, page metadata) are switched off (autoConfig false) and
// automatic history PageViews are off (disablePushState), so nothing fires from a page we did not choose. Events are sent only after the script
// has loaded, with the page address we intend (a ticket link is sent as /t/:id, never with its id or token).
import { isBotClient } from './trackAction.js'
import { eventSlugOf } from './eventSlug.js'

export const OPT_OUT_KEY = 'he-meta-optout'
export const FBCLID_KEY = 'he-fbclid'
const LIVE_HOSTS = ['highenergy.app', 'www.highenergy.app']
const SRC = 'https://connect.facebook.net/en_US/fbevents.js'
export const PUBLIC_PATHS = [/^\/$/, /^\/calendar\/?$/, /^\/this-weekend\/?$/, /^\/genre\/[^/]+\/?$/, /^\/(dj|venue|promoter|p)\/[^/]+\/?$/, /^\/events\/[^/]+\/recap\/?$/, /^\/(privacy|terms)(-policy|-of-service)?\/?$/]
// Event share links: /e/<id> and /e/<id>/<package> (e.g. /e/<id>/birthday). On desktop (lg+) these render the event's own page
// (EventPage); phones redirect to /?focus=<id>, which is counted there.
export const EVENT_LINK_PATH = /^\/e\/[^/?#]+(\/[^/?#]+)?\/?$/
// Root event-name addresses (highenergy.app/nye-ball): one segment in the event-slug shape that is not a reserved site page.
// eventSlugOf uses the same RESERVED_SLUGS list as the router (admin, me, door, tickets, profile, signin, signup, welcome, import, shares,
// unsubscribe, pass-stats, create, t, claim, ticket, reserve, pay, email, memorial, ...), so those pages are never event slugs.
// These names are refused as event slugs too but are not in that list, so they are excluded here as well.
const NEVER_EVENT_SLUGS = new Set(['edit', 'd', 'i', 'auth-callback', 'oauth', 'invite', 'invites', 'password', 'delete-account', 'data-deletion'])
export const isEventPagePath = (p) => {
  const path = String(p || '')
  if (EVENT_LINK_PATH.test(path)) return true
  const slug = eventSlugOf(path.split('?')[0].split('#')[0])
  return !!slug && !NEVER_EVENT_SLUGS.has(slug)
}
export const isPublicPath = (p) => PUBLIC_PATHS.some(re => re.test(String(p || ''))) || isEventPagePath(p)
// Same breakpoint as useDesktop (src/lib/useMedia.js): the desktop layouts start at 1024px.
export const DESKTOP_QUERY = '(min-width: 1024px)'
// the address a private page is reported as (nothing secret leaves the browser)
export const SCRUB = [[/^\/ticket\/[^/]+/, '/ticket/:token'], [/^\/claim\/[^/]+/, '/claim/:token'], [/^\/t\/[^/]+/, '/t/:id'], [/^\/pay\/[^/]+/, '/pay/:slug'], [/^\/reserve\/[^/]+/, '/reserve/:id']]
export const SESSION_ID = /^cs_(live|test)_[A-Za-z0-9]{8,200}$/
const PIXEL_ID = /^\d{5,20}$/

export const publicUrl = (path) => {
  for (const [re, to] of SCRUB) if (re.test(path)) return to
  return isPublicPath(String(path).split('?')[0]) ? path : String(path).split('?')[0].split('#')[0]
}

// deps (tests): env, win, hostname, nav, storage, cookie (string), now, rand
export function createMetaPixel(d = {}) {
  const w = d.win ?? (typeof window !== 'undefined' ? window : null)
  // The id must be read as a direct static member: Vite only reliably inlines import.meta.env.VITE_X written that way
  // (reading the whole import.meta.env object through a ternary compiled to an empty {} in the production bundle).
  const viteId = import.meta.env?.VITE_META_PIXEL_ID
  const env = d.env ?? { VITE_META_PIXEL_ID: viteId }
  const id = String(env?.VITE_META_PIXEL_ID || '').trim()
  const st = { loaded: false, failed: false, loading: false, queue: [], seenContent: new Set(), lastPage: '' }

  const storage = () => { try { return d.storage ?? w?.localStorage ?? null } catch { return null } }
  const session = () => { try { return d.session ?? w?.sessionStorage ?? null } catch { return null } }
  const nav = () => d.nav ?? (typeof navigator !== 'undefined' ? navigator : null)
  const hostOk = () => LIVE_HOSTS.includes(d.hostname ?? w?.location?.hostname ?? '')
  const isDesktop = () => { try { const mm = d.matchMedia ?? w?.matchMedia?.bind(w); return !!mm && !!mm(DESKTOP_QUERY)?.matches } catch { return false } }

  const optedOut = () => {
    try {
      if (storage()?.getItem(OPT_OUT_KEY) === '1') return true
      const n = nav()
      if (n?.globalPrivacyControl === true || n?.doNotTrack === '1' || w?.doNotTrack === '1') return true
    } catch { /* storage blocked: not opted out */ }
    return false
  }
  // The Pixel may run: an id is set, it is the live site, a real person's browser, and they did not opt out.
  const enabled = () => !!w && PIXEL_ID.test(id) && hostOk() && !isBotClient(nav()) && !optedOut()

  function setOptOut(on) { try { on ? storage()?.setItem(OPT_OUT_KEY, '1') : storage()?.removeItem(OPT_OUT_KEY) } catch { /* private mode */ } }

  const cookie = (name) => {
    try {
      const c = d.cookie ?? w?.document?.cookie ?? ''
      const m = new RegExp('(?:^|;\\s*)' + name + '=([^;]+)').exec(c)
      return m ? decodeURIComponent(m[1]) : ''
    } catch { return '' }
  }
  // fbclid from the landing address, kept for the visit (route changes drop it), so a checkout can still carry the ad click
  function rememberClick() {
    try {
      const q = new URLSearchParams(w?.location?.search || '')
      const f = q.get('fbclid')
      if (f && /^[A-Za-z0-9_-]{4,300}$/.test(f) && !session()?.getItem(FBCLID_KEY)) session()?.setItem(FBCLID_KEY, JSON.stringify({ f, t: (d.now ?? Date.now)() }))
    } catch { /* ignore */ }
  }
  function fbc() {
    const c = cookie('_fbc')
    if (/^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]{1,300}$/.test(c)) return c
    try {
      const j = JSON.parse(session()?.getItem(FBCLID_KEY) || 'null')
      if (j?.f) return 'fb.1.' + (j.t || (d.now ?? Date.now)()) + '.' + j.f
    } catch { /* none */ }
    return ''
  }
  const fbp = () => { const c = cookie('_fbp'); return /^fb\.\d\.\d{10,13}\.\d{1,20}$/.test(c) ? c : '' }

  // ── loading ──
  function ensureLoaded() {
    if (st.loaded || st.loading || st.failed) return
    try {
      st.loading = true
      if (!w.fbq) {
        const n = w.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments) }
        if (!w._fbq) w._fbq = n
        n.push = n; n.loaded = true; n.version = '2.0'; n.queue = []
      }
      w.fbq.disablePushState = true                 // we send PageView ourselves, only for public pages
      w.fbq('set', 'autoConfig', false, id)         // no automatic button-click / page-metadata events
      w.fbq('init', id)
      const s = w.document.createElement('script')
      s.async = true; s.src = SRC
      s.onload = () => { st.loaded = true; st.loading = false; flush() }
      s.onerror = () => { st.failed = true; st.loading = false; st.queue = [] }
      w.document.head.appendChild(s)
    } catch { st.failed = true; st.loading = false; st.queue = [] }
  }
  // run fn once the script is loaded, with the address bar showing "url" for that instant (so the page address Meta receives is the one we chose)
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
      // phones: /e/<id> and /<event-slug> redirect to the swiper (/?focus=...), whose PageView already counts the visit
      if (isEventPagePath(pathname) && !isDesktop()) return false
      const key = String(pathname)
      if (st.lastPage === key) return false
      st.lastPage = key
      // trackSingle, not track: fbevents sends only the FIRST PageView of a page load through 'track', so in-app route changes were silently dropped (verified live). trackSingle sends every one.
      send(here(), () => w.fbq('trackSingle', id, 'PageView'))
      return true
    } catch { return false }
  }

  function viewContent(ev) {
    try {
      if (!enabled() || !ev?.id || !isPublicPath(w.location.pathname) || st.seenContent.has(ev.id)) return false
      st.seenContent.add(ev.id)
      const data = { content_ids: [String(ev.id)], content_type: 'product', content_name: String(ev.title || '').slice(0, 120), content_category: 'event' }
      send(here(), () => w.fbq('track', 'ViewContent', data))
      return true
    } catch { return false }
  }

  function newEventId() {
    const rand = d.rand ?? ((a) => w.crypto.getRandomValues(a))
    return 'ic-' + Array.from(rand(new Uint8Array(10)), b => b.toString(16).padStart(2, '0')).join('')
  }
  // A checkout starts. Returns what the API call should carry as body.attr (or undefined when the Pixel is off, so nothing changes), and fires
  // InitiateCheckout on a public page. value: dollars of a card payment (omit for a free reservation).
  function beginCheckout({ eventId, title, value, currency = 'USD', count, kind = 'ticket' } = {}) {
    try {
      if (!w || !PIXEL_ID.test(id) || !hostOk()) return undefined
      if (optedOut()) return { off: 1 }
      if (isBotClient(nav())) return undefined
      rememberClick()
      const eid = newEventId()
      const data = { content_ids: eventId ? [String(eventId)] : [], content_type: 'product', content_name: String(title || '').slice(0, 120), content_category: kind,
        ...(Number.isFinite(count) && count > 0 ? { num_items: count } : {}), ...(Number.isFinite(value) && value > 0 ? { value: Math.round(value * 100) / 100, currency: String(currency).toUpperCase() } : {}) }
      if (isPublicPath(w.location.pathname)) send(here(), () => w.fbq('track', 'InitiateCheckout', data, { eventID: eid }))
      const a = { eid }
      const p = fbp(), c = fbc()
      if (p) a.fbp = p
      if (c) a.fbc = c
      return a
    } catch { return undefined }
  }

  // The page Stripe returned to, once the payment is confirmed. sid = the Checkout Session id from the return link (the dedupe id), cents + currency
  // from the same link. Once per session id per tab. Reported with the scrubbed page address.
  function purchase({ sid, cents, currency, eventId, title } = {}) {
    try {
      if (!enabled() || !SESSION_ID.test(String(sid || ''))) return false
      const c = Number(cents)
      if (!Number.isInteger(c) || c <= 0 || c > 5000000) return false
      const cur = String(currency || 'usd').toLowerCase()
      if (!/^[a-z]{3}$/.test(cur)) return false
      const k = 'he-meta-purchase:' + sid
      try { if (session()?.getItem(k)) return false; session()?.setItem(k, '1') } catch { /* no storage: Meta de-duplicates by id anyway */ }
      const data = { value: c / 100, currency: cur.toUpperCase(), content_type: 'product', ...(eventId ? { content_ids: [String(eventId)] } : {}), content_name: String(title || 'Ticket').slice(0, 120) }
      send(publicUrl(here()), () => w.fbq('track', 'Purchase', data, { eventID: String(sid) }))
      return true
    } catch { return false }
  }

  return { enabled, optedOut, setOptOut, pageView, viewContent, beginCheckout, purchase, _state: st }
}

export const metaPixel = createMetaPixel()
