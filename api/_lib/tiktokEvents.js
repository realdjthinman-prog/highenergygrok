// TikTok Events API 2.0: the server half of the TikTok Pixel (src/lib/tiktokPixel.js is the browser half). Mirrors api/_lib/metaCapi.js.
//
// After a Stripe Checkout payment is confirmed, the webhook (api/rsvp/[action].js) asks sendPurchase() to tell TikTok about the Purchase,
// so ad measurement works even when the browser blocks the Pixel. OFF unless the env vars are set:
//   TIKTOK_PIXEL_ID (or VITE_TIKTOK_PIXEL_ID)   the Pixel code (event_source_id)
//   TIKTOK_EVENTS_API_TOKEN                     Events API access token (secret, server only, never VITE_)
//   TIKTOK_TEST_EVENT_CODE                      optional: events go to Events Manager > Test events (also lets Stripe TEST payments through)
//
// POST https://business-api.tiktok.com/open_api/v1.3/event/track/ with header Access-Token; body { event_source: 'web', event_source_id,
// data: [{ event, event_time (Unix seconds), event_id, user, page, properties }] }. TikTok answers HTTP 200 with code 0 on success.
// Rules: never throws, short timeout, never logs the token, an email or an IP. event_id is the Stripe Checkout Session id, the same id the
// browser Purchase uses, so TikTok de-duplicates them.
import { hashEmail, SESSION_ID } from './metaCapi.js'

export const ENDPOINT = 'https://business-api.tiktok.com/open_api/v1.3/event/track/'
export const TIMEOUT_MS = 3000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PIXEL = /^[A-Z0-9]{10,40}$/
const TTCLID = /^[A-Za-z0-9_.-]{6,500}$/
const TTP = /^[A-Za-z0-9_.-]{6,200}$/
const IP = /^[0-9a-fA-F:.]{3,45}$/

export function tiktokConfig(env = {}) {
  const t = (k) => String(env?.[k] || '').trim()
  const pixelId = t('TIKTOK_PIXEL_ID') || t('VITE_TIKTOK_PIXEL_ID')
  const token = t('TIKTOK_EVENTS_API_TOKEN')
  if (!PIXEL.test(pixelId) || !token) return null
  return { pixelId, token, testCode: t('TIKTOK_TEST_EVENT_CODE').slice(0, 60) || null }
}

const ipOf = (req) => {
  const h = req?.headers || {}
  const raw = String(h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || '').trim()
  return IP.test(raw) ? raw : ''
}

// What the browser sent as body.attr for TikTok -> Stripe metadata keys.
//   attr.tt = 1 (+ ttclid, ttp)  -> tt_on=1, tt_clid, tt_ttp, tt_ip, tt_ua, tt_ev
//   attr.off = 1                -> tt_off=1 (the buyer turned ad measurement off on this device)
// No TikTok part (TikTok off in the browser) -> {} : nothing added.
export function tiktokAttrMeta(req, body, eventId = null) {
  try {
    const a = body && typeof body === 'object' ? body.attr : null
    if (!a || typeof a !== 'object') return {}
    if (a.off === 1 || a.off === true) return { tt_off: '1' }
    if (!(a.tt === 1 || a.tt === true)) return {}
    const out = { tt_on: '1' }
    if (TTCLID.test(String(a.ttclid || ''))) out.tt_clid = String(a.ttclid)
    if (TTP.test(String(a.ttp || ''))) out.tt_ttp = String(a.ttp)
    const ip = ipOf(req); if (ip) out.tt_ip = ip
    const ua = String(req?.headers?.['user-agent'] || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300); if (ua) out.tt_ua = ua
    if (UUID.test(String(eventId || ''))) out.tt_ev = String(eventId).toLowerCase()
    return out
  } catch { return {} }
}

// The Events API body for one paid Checkout Session. Pure; null when there is nothing to send.
export function buildPurchase(session, { testCode = null, origin = 'https://highenergy.app', now = Date.now() } = {}) {
  if (!session || session.object !== 'checkout.session' || session.payment_status !== 'paid') return null
  if (!SESSION_ID.test(String(session.id || ''))) return null
  const m = session.metadata || {}
  if (m.m_off === '1' || m.tt_off === '1') return null      // the buyer turned ad measurement off on this device
  const cents = Number.isInteger(session.amount_total) ? session.amount_total : null
  if (cents == null || cents <= 0) return null
  const pick = (...v) => v.find((x) => UUID.test(String(x || ''))) || null
  const evId = pick(m.tt_ev, m.m_ev, m.event_id)
  const user = {}
  const em = hashEmail(session.customer_details?.email || session.customer_email || '')
  if (em) user.email = em                                   // SHA-256 of the trimmed, lower-cased email, as TikTok requires
  if (TTCLID.test(String(m.tt_clid || ''))) user.ttclid = m.tt_clid
  if (TTP.test(String(m.tt_ttp || ''))) user.ttp = m.tt_ttp
  const ip = IP.test(String(m.tt_ip || '')) ? m.tt_ip : IP.test(String(m.m_ip || '')) ? m.m_ip : ''
  if (ip) user.ip = ip
  const ua = m.tt_ua || m.m_ua
  if (ua) user.user_agent = String(ua).slice(0, 300)
  const ev = {
    event: 'Purchase',
    event_time: Math.floor(now / 1000),
    event_id: session.id,
    user,
    page: { url: evId ? `${origin}/e/${evId}` : origin },
    properties: { value: Math.round(cents) / 100, currency: String(session.currency || 'usd').toUpperCase(), content_type: 'product',
      ...(evId ? { content_ids: [evId], contents: [{ content_id: evId, content_name: 'Ticket', content_category: 'ticket' }] } : {}) },
  }
  const body = { event_source: 'web', event_source_id: '', data: [ev] }
  if (testCode) body.test_event_code = testCode
  return body
}

// Tell TikTok about a paid session. Resolves { sent, reason } and NEVER throws. Stripe TEST payments are skipped unless a test event code is set.
export async function sendPurchase(session, { env = {}, fetch: fetchImpl = globalThis.fetch, log = () => {}, livemode = true, origin = 'https://highenergy.app', timeoutMs = TIMEOUT_MS } = {}) {
  try {
    const cfg = tiktokConfig(env)
    if (!cfg) return { sent: false, reason: 'off' }
    if (livemode === false && !cfg.testCode) return { sent: false, reason: 'stripe_test_mode' }
    const built = buildPurchase(session, { testCode: cfg.testCode, origin })
    if (!built) return { sent: false, reason: 'nothing_to_send' }
    built.event_source_id = cfg.pixelId
    const r = await fetchImpl(ENDPOINT, { method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', 'Access-Token': cfg.token }, body: JSON.stringify(built) })
    let j = null
    try { j = await r.json() } catch { /* not json */ }
    if (!r.ok || (j && Number(j.code) !== 0)) {
      const msg = String(j?.message || '').split(cfg.token).join('[token]').slice(0, 160)
      log({ action: 'tiktok_events', error: `status ${r.status}${j && j.code != null ? ' code ' + String(j.code).slice(0, 12) : ''}`, detail: msg })
      return { sent: false, reason: !r.ok ? `status_${r.status}` : `code_${String(j.code).slice(0, 12)}` }
    }
    return { sent: true, reason: 'ok' }
  } catch (e) {
    try { log({ action: 'tiktok_events', error: String(e?.name === 'TimeoutError' ? 'timeout' : e?.name || 'error').slice(0, 60) }) } catch { /* logging must not throw */ }
    return { sent: false, reason: 'error' }
  }
}
