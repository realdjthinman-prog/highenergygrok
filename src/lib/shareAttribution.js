// Share links that say where a visit came from, and the small bookkeeping that follows a visitor to a RSVP, a ticket or a pass.
//
//   https://highenergy.app/e/<id>?utm_source=whatsapp&utm_medium=social&utm_campaign=<event-slug>&ref=<who>
//
// - utm_source is the BUTTON that made the link (whatsapp, instagram, facebook, x, sms, copy, native), utm_medium its kind, utm_campaign the event.
// - ref says WHO shared it, only when that is a signed-in promoter / DJ / admin ("u" + 8 letters of their account id, never an email or a name)
//   or a pass link ("pass-" + the link's address). Everyone else's links carry no ref.
// - Old links (?src=wa | story | copy | share | qr, see shareSource.js) still count: parseAttribution() maps them onto the same channels.
// Pure: no React, no network (the storage / rpc / clock are passed in by tests).
export const SHARE_CHANNELS = [
  { key: 'whatsapp', label: 'WhatsApp', medium: 'social' },
  { key: 'instagram', label: 'Instagram Story', medium: 'story' },
  { key: 'facebook', label: 'Facebook', medium: 'social' },
  { key: 'x', label: 'X', medium: 'social' },
  { key: 'sms', label: 'Text message', medium: 'sms' },
  { key: 'copy', label: 'Copy link', medium: 'link' },
  { key: 'native', label: 'Share sheet', medium: 'share' },
]
const MEDIUM_OF = Object.fromEntries(SHARE_CHANNELS.map(c => [c.key, c.medium]))
// the earlier ?src= tags -> the channel they count as
export const LEGACY_SRC = { wa: 'whatsapp', story: 'instagram', copy: 'copy', share: 'native', qr: 'qr' }
const SITE = 'https://highenergy.app'

const token = (s, max) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9_.:-]/g, '').slice(0, max)
const refToken = (s) => String(s ?? '').trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 80)

// The event's name for utm_campaign: its slug, else its title as a slug. Never empty.
export function campaignOf(ev, fallback = 'event') {
  const raw = ev?.slug || ev?.title || ''
  const s = String(raw).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')
  return s || fallback
}

// A signed-in promoter / DJ's share code: "u" + the first 8 hex digits of the account id.
export const userRef = (uid) => { const h = String(uid || '').replace(/-/g, '').toLowerCase(); return /^[0-9a-f]{8,}$/.test(h) ? 'u' + h.slice(0, 8) : '' }
// A pass link's share code (the address people open: /p/<key>).
export const passRef = (key) => { const k = String(key || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40); return k ? 'pass-' + k : '' }

// -> { source, medium, campaign, ref }  (an object a link builder takes)
export function makeAttribution(channel, ev, ref = '') {
  const source = SHARE_CHANNELS.some(c => c.key === channel) ? channel : 'native'
  return { source, medium: MEDIUM_OF[source], campaign: campaignOf(ev), ref: refToken(ref) }
}
export const isAttribution = (v) => !!v && typeof v === 'object' && typeof v.source === 'string'

// ?utm_source=...  (no leading ?, nothing when there is no source)
export function attributionQuery(att) {
  if (!isAttribution(att)) return ''
  const source = token(att.source, 32)
  if (!source) return ''
  const q = new URLSearchParams()
  q.set('utm_source', source)
  const medium = token(att.medium || MEDIUM_OF[source] || '', 32); if (medium) q.set('utm_medium', medium)
  const campaign = token(att.campaign, 60); if (campaign) q.set('utm_campaign', campaign)
  const ref = refToken(att.ref); if (ref) q.set('ref', ref)
  return q.toString()
}

// <origin><path>?utm... ; path like "/e/<id>" or "/p/<key>". Keeps a query the path already has.
export function attributedUrl(path, att, origin = SITE) {
  const base = String(origin || SITE).replace(/\/+$/, '') + path
  const q = attributionQuery(att)
  return q ? base + (path.includes('?') ? '&' : '?') + q : base
}
export const attributedEventUrl = (id, att, origin = SITE) => attributedUrl('/e/' + encodeURIComponent(id), att, origin)

// What a landing URL says about its visitor: { source, medium, campaign, ref } or null when it carries nothing we count.
export function parseAttribution(search) {
  let p
  try { p = new URLSearchParams(String(search || '')) } catch { return null }
  let source = token(p.get('utm_source'), 32)
  let medium = token(p.get('utm_medium'), 32)
  const campaign = token(p.get('utm_campaign'), 60)
  const ref = refToken(p.get('ref'))
  if (!source) { const legacy = LEGACY_SRC[token(p.get('src'), 12)]; if (legacy) { source = legacy; medium = medium || MEDIUM_OF[legacy] || '' } }
  if (!source && !ref) return null
  return { source: source || 'link', medium: medium || MEDIUM_OF[source] || '', campaign, ref }
}

// ---- touches: what a visitor arrived from, kept on the device until they RSVP / buy / claim, then handed to the database ----
export const TOUCH_KEY = 'he-touch-v1'
export const TOUCH_TTL_MS = 30 * 24 * 3600 * 1000
const MAX_TOUCHES = 20
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const defStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null)
function readTouches(storage, now) {
  try {
    const o = JSON.parse(storage?.getItem(TOUCH_KEY) || '{}')
    if (!o || typeof o !== 'object') return {}
    return Object.fromEntries(Object.entries(o).filter(([id, t]) => UUID.test(id) && t && now - Number(t.at) < TOUCH_TTL_MS && Number(t.at) <= now + 60000))
  } catch { return {} }
}
function writeTouches(storage, map) {
  try {
    const keep = Object.entries(map).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_TOUCHES)
    storage?.setItem(TOUCH_KEY, JSON.stringify(Object.fromEntries(keep)))
  } catch { /* private mode: nothing is kept */ }
}
// Remember how this device reached an event. A link with a ref is never replaced by a later one without (a promoter's link beats a plain copy).
export function rememberTouch(eventId, att, { storage = defStorage(), now = Date.now() } = {}) {
  if (!att || !UUID.test(String(eventId || ''))) return false
  const map = readTouches(storage, now)
  const old = map[eventId]
  if (old?.r && !att.ref) return false
  map[eventId] = { s: token(att.source, 32) || 'link', m: token(att.medium, 32), r: refToken(att.ref), at: now }
  writeTouches(storage, map)
  return true
}
export const pendingTouches = ({ storage = defStorage(), now = Date.now() } = {}) => Object.entries(readTouches(storage, now)).map(([eventId, t]) => ({ eventId, source: t.s, medium: t.m, ref: t.r, at: t.at }))

// The RPC is missing (SQL not applied yet) or not allowed: stop trying for this page load.
const state = { off: false, busy: false }
export const isMissingRpc = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42501' || /could not find the function|permission denied/i.test(e.message || ''))
export const resetTouchSync = () => { state.off = false; state.busy = false }

// Hand the remembered touches to the database for the signed-in account (share_touch RPC). Never throws. Returns how many were sent.
// A touch is dropped from the device once the database took it; if the RPC is missing they stay until the SQL is applied (or expire).
export async function syncTouches(client, { storage = defStorage(), now = Date.now() } = {}) {
  if (state.off || state.busy || !client) return 0
  const list = pendingTouches({ storage, now })
  if (!list.length) return 0
  state.busy = true
  let sent = 0
  try {
    for (const t of list) {
      let res
      try { res = await client.rpc('share_touch', { p_event_id: t.eventId, p_source: t.source, p_medium: t.medium || null, p_ref: t.ref || null, p_at: new Date(t.at).toISOString() }) } catch { break }
      if (isMissingRpc(res?.error)) { state.off = true; break }
      if (res?.error) continue
      const map = readTouches(storage, now); if (map[t.eventId]?.at === t.at) { delete map[t.eventId]; writeTouches(storage, map) }
      sent += 1
    }
  } finally { state.busy = false }
  return sent
}
