// Action tracking: a few high-value taps (shares, ticket / reserve taps, My Calendar saves) counted in our own database through the
// public.track_action RPC (supabase/migrations/20270103000000_action_tracking.sql). Page views are Vercel Web Analytics, not this.
//
// Rules:
//   - fire and forget: trackAction() returns at once, never throws, never awaits. If the RPC does not exist yet (migration not applied)
//     or the network fails, nothing happens and the call is not retried this session.
//   - privacy: only a random anonymous session id (localStorage 'he-sid-v1') plus the action, event id, channel and a short ref. The
//     database adds the user id itself when signed in. No IP, no user agent, no names.
//   - skipped for automated browsers (navigator.webdriver / bot user agents), and anywhere but the live site (previews, localhost).
//   - the same action + event + channel within 3 s is sent once.
export const TRACK_ACTIONS = ['share', 'share_open', 'ticket_tap', 'reserve_tap', 'calendar_save', 'landing_view', 'picker_view']
export const SESSION_KEY = 'he-sid-v1'
export const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|facebookexternalhit|prerender|phantomjs|puppeteer|playwright|selenium/i
const LIVE_HOSTS = ['highenergy.app', 'www.highenergy.app']
const DEDUPE_MS = 3000

export function isBotClient(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return true
  return nav.webdriver === true || BOT_UA.test(nav.userAgent || '')
}

const mem = { sid: '', recent: new Map(), off: false }

// A random id kept on this device. Never derived from anything about the person.
export function sessionId(storage = typeof localStorage !== 'undefined' ? localStorage : null, rand = (a) => crypto.getRandomValues(a)) {
  try { const v = storage?.getItem(SESSION_KEY); if (v && /^[A-Za-z0-9_-]{8,64}$/.test(v)) return v } catch { /* fall through */ }
  if (mem.sid) return mem.sid
  const bytes = rand(new Uint8Array(16))
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  mem.sid = id
  try { storage?.setItem(SESSION_KEY, id) } catch { /* private mode: stays in memory */ }
  return id
}

const token = (s, max) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9_.:-]/g, '').slice(0, max) || null
const refOf = (s) => String(s ?? '').replace(/[^A-Za-z0-9_./:-]/g, '').slice(0, 80) || null

// The RPC is missing (migration not applied) or refused: stop trying for this page load.
export const isMissingRpc = (error) => !!error && (error.code === 'PGRST202' || error.code === '42883' || error.code === '42501' || /could not find the function|permission denied/i.test(error.message || ''))

// deps (tests): client, nav, storage, hostname, now. Returns true when a call was started.
export function trackAction(action, { eventId = null, channel = null, ref = null } = {}, deps = {}) {
  try {
    if (mem.off || !TRACK_ACTIONS.includes(action)) return false
    const host = deps.hostname ?? (typeof location !== 'undefined' ? location.hostname : '')
    if (!LIVE_HOSTS.includes(host)) return false
    if (isBotClient(deps.nav)) return false
    const id = eventId && /^[0-9a-f-]{36}$/i.test(String(eventId)) ? String(eventId) : null
    const ch = token(channel, 32)
    const key = [action, id, ch].join('|')
    const now = (deps.now ?? Date.now)()
    for (const [k, t] of mem.recent) if (now - t > DEDUPE_MS) mem.recent.delete(k)
    if (mem.recent.has(key)) return false
    mem.recent.set(key, now)
    const args = { p_action: action, p_event_id: id, p_channel: ch, p_ref: refOf(ref), p_session: sessionId(deps.storage) }
    const getClient = deps.client ? () => Promise.resolve(deps.client) : () => import('./supabase.js').then(m => m.supabase)
    getClient()
      .then(c => c.rpc('track_action', args))
      .then(res => { if (isMissingRpc(res?.error)) mem.off = true })
      .catch(() => { /* never surfaces */ })
    return true
  } catch { return false }
}

export function _resetTracking() { mem.sid = ''; mem.recent.clear(); mem.off = false }
