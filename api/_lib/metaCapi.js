// Meta Conversions API: the server half of the Meta Pixel (src/lib/metaPixel.js is the browser half).
//
// What it does: after a Stripe Checkout payment is confirmed, the webhook (api/rsvp/[action].js) asks sendPurchase() to tell Meta about the
// Purchase, so ad measurement works even when the browser blocks the Pixel. Everything here is OFF unless the env vars are set:
//   META_PIXEL_ID (or VITE_META_PIXEL_ID)   the Pixel / dataset id
//   META_CAPI_TOKEN                         Conversions API access token (secret, server only, never VITE_)
//   META_TEST_EVENT_CODE                    optional: events go to Events Manager > Test events instead of counting (also lets Stripe TEST payments through)
//   META_CAPI_VERSION                       optional Graph API version, default v26.0
//
// Rules: never throws, never delays the webhook for more than a few seconds, never logs the token, an email or an IP. The event_id is the
// Stripe Checkout Session id, so a webhook retry (and the browser Purchase, which uses the same id) is de-duplicated by Meta.
import { createHash } from 'node:crypto'

export const DEFAULT_VERSION = 'v26.0'
export const GRAPH_HOST = 'https://graph.facebook.com'
export const TIMEOUT_MS = 3000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EID = /^[A-Za-z0-9_.:-]{8,64}$/
const FBP = /^fb\.\d\.\d{10,13}\.\d{1,20}$/
const FBC = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]{1,300}$/
export const SESSION_ID = /^cs_(live|test)_[A-Za-z0-9]{8,200}$/

export const sha256 = (s) => createHash('sha256').update(s).digest('hex')
// Meta wants the email trimmed and lower-cased before it is hashed.
export const hashEmail = (e) => {
  const v = String(e ?? '').trim().toLowerCase()
  return /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v) ? sha256(v) : null
}

export function metaConfig(env = {}) {
  const t = (k) => String(env?.[k] || '').trim()
  const pixelId = t('META_PIXEL_ID') || t('VITE_META_PIXEL_ID')
  const token = t('META_CAPI_TOKEN')
  const version = /^v\d+\.\d+$/.test(t('META_CAPI_VERSION')) ? t('META_CAPI_VERSION') : DEFAULT_VERSION
  if (!/^\d{5,20}$/.test(pixelId) || !token) return null
  return { pixelId, token, version, testCode: t('META_TEST_EVENT_CODE').slice(0, 40) || null }
}

// The first address of x-forwarded-for / x-real-ip (Vercel sets them). Never stored beyond the checkout's metadata.
const ipOf = (req) => {
  const h = req?.headers || {}
  const raw = String(h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || '').trim()
  return /^[0-9a-fA-F:.]{3,45}$/.test(raw) ? raw : ''
}

// What the browser sent as body.attr -> Stripe metadata keys (all short strings, validated; anything else is dropped).
//   attr = { eid (InitiateCheckout event id), fbp, fbc, off: 1 }   -> m_eid, m_fbp, m_fbc, m_ip, m_ua, m_ev, or m_off=1
// No attr (the Pixel is off in the browser) -> {} : nothing added, today's behaviour. eventId = the event this checkout is for (optional).
export function attrMeta(req, body, eventId = null) {
  try {
    const a = body && typeof body === 'object' ? body.attr : null
    if (!a || typeof a !== 'object') return {}
    if (a.off === 1 || a.off === true) return { m_off: '1' }
    const out = {}
    if (EID.test(String(a.eid || ''))) out.m_eid = String(a.eid)
    if (FBP.test(String(a.fbp || ''))) out.m_fbp = String(a.fbp)
    if (FBC.test(String(a.fbc || ''))) out.m_fbc = String(a.fbc)
    if (!out.m_eid) return {}
    const ip = ipOf(req); if (ip) out.m_ip = ip
    const ua = String(req?.headers?.['user-agent'] || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300); if (ua) out.m_ua = ua
    if (UUID.test(String(eventId || ''))) out.m_ev = String(eventId).toLowerCase()
    const cleanUtm = (v) => String(v || '').trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 80)
    const us = cleanUtm(a.utm_source); if (us) out.m_utm_src = us
    const um = cleanUtm(a.utm_medium); if (um) out.m_utm_med = um
    const uc = cleanUtm(a.utm_campaign); if (uc) out.m_utm_cmp = uc
    return out
  } catch { return {} }
}

// success_url for a checkout the browser Pixel is watching: the return page needs the session id (the Purchase event id, so the browser
// and server events de-duplicate), the amount and the currency. Stripe fills {CHECKOUT_SESSION_ID}. Only added when attrMeta found an eid.
export function purchaseReturnPath(path, meta, cents, currency = 'usd') {
  if (!(meta?.m_eid || meta?.tt_on === '1') || !Number.isInteger(cents) || cents <= 0) return path   // tt_on: the browser TikTok Pixel is watching too
  const [p, ...hash] = String(path).split('#')
  const sep = p.includes('?') ? '&' : '?'
  return `${p}${sep}sid={CHECKOUT_SESSION_ID}&pv=${cents}&pc=${String(currency || 'usd').toLowerCase().replace(/[^a-z]/g, '').slice(0, 3)}${hash.length ? '#' + hash.join('#') : ''}`
}

// The Conversions API body for one paid Checkout Session (a Stripe object from the webhook). Pure; null when there is nothing to send.
export function buildPurchase(session, { pixelId, testCode = null, origin = 'https://highenergy.app', now = Date.now() } = {}) {
  void pixelId
  if (!session || session.object !== 'checkout.session' || session.payment_status !== 'paid') return null
  if (!SESSION_ID.test(String(session.id || ''))) return null
  const m = session.metadata || {}
  if (m.m_off === '1') return null                      // the buyer turned Meta measurement off on this device
  const cents = Number.isInteger(session.amount_total) ? session.amount_total : null
  if (cents == null || cents <= 0) return null
  const evId = UUID.test(String(m.m_ev || '')) ? m.m_ev : UUID.test(String(m.event_id || '')) ? m.event_id : null
  const ud = {}
  const em = hashEmail(session.customer_details?.email || session.customer_email || '')
  if (em) ud.em = [em]
  if (FBP.test(String(m.m_fbp || ''))) ud.fbp = m.m_fbp
  if (FBC.test(String(m.m_fbc || ''))) ud.fbc = m.m_fbc
  if (/^[0-9a-fA-F:.]{3,45}$/.test(String(m.m_ip || ''))) ud.client_ip_address = m.m_ip
  if (m.m_ua) ud.client_user_agent = String(m.m_ua).slice(0, 300)
  const ev = {
    event_name: 'Purchase',
    event_time: Math.floor(now / 1000),
    event_id: session.id,
    action_source: 'website',
    event_source_url: evId ? `${origin}/e/${evId}` : origin,
    user_data: ud,
    custom_data: { value: Math.round(cents) / 100, currency: String(session.currency || 'usd').toUpperCase(), ...(evId ? { content_ids: [evId], content_type: 'product' } : {}), content_name: 'Ticket' },
  }
  const body = { data: [ev] }
  if (testCode) body.test_event_code = testCode
  return body
}

// Tell Meta about a paid session. Resolves { sent, reason } and NEVER throws. Stripe TEST payments are skipped unless a test event code is set.
export async function sendPurchase(session, { env = {}, fetch: fetchImpl = globalThis.fetch, log = () => {}, livemode = true, origin = 'https://highenergy.app', timeoutMs = TIMEOUT_MS } = {}) {
  try {
    const cfg = metaConfig(env)
    if (!cfg) return { sent: false, reason: 'off' }
    if (livemode === false && !cfg.testCode) return { sent: false, reason: 'stripe_test_mode' }
    const built = buildPurchase(session, { pixelId: cfg.pixelId, testCode: cfg.testCode, origin })
    if (!built) return { sent: false, reason: 'nothing_to_send' }
    const body = { ...built, access_token: cfg.token }   // in the POST body, never in the URL (so it can't end up in a log)
    const url = `${GRAPH_HOST}/${cfg.version}/${cfg.pixelId}/events`
    const r = await fetchImpl(url, { method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) {
      let msg = ''
      try { const j = await r.json(); msg = String(j?.error?.message || '').replace(cfg.token, '[token]').slice(0, 160) } catch { /* not json */ }
      log({ action: 'meta_capi', error: `status ${r.status}`, detail: msg })
      return { sent: false, reason: `status_${r.status}` }
    }
    return { sent: true, reason: 'ok' }
  } catch (e) {
    try { log({ action: 'meta_capi', error: String(e?.name === 'TimeoutError' ? 'timeout' : e?.name || 'error').slice(0, 60) }) } catch { /* logging must not throw */ }
    return { sent: false, reason: 'error' }
  }
}
